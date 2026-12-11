// 새 기준(파츠×작업)으로 지난 작업 지시서 소급(대표 2026-12-05 "지난 기록 보고서는 의미 없음. 새로 바뀌는 것을 기준으로 소급적용",
// "혹시 모를 백업으로 이전 공정 방식은 남긴다").
// - 예전 방식(steps) 지시서마다 옛 공정 줄을 work_step_backup 에 통째로 두고, 승인 견적 줄로 파츠×작업 칸을 새로 만든다.
// - 테크베이 차: 쌓인 관제 기록(rsc_log)으로 칸의 시작·끝·작업자를 그대로 채운다(실제 값).
// - 다른 차: 옛 공정의 시작·끝·담당을 새 작업으로 옮기고(조색·마스킹·도장·건조·연마 → 조색/도장), 걸린 시간은 같은 작업의
//   파츠 칸끼리 표준 시간 비율로 나눈다(추정, estimated=true). 옛 공정에 짝이 없는 칸은 끝난 지시서에만 0분으로 둔다.
// - 되돌리기: 백업을 다시 넣고 방식을 예전으로, 간소화 '파츠×작업 공정'을 끈다.
import { refreshCellStats } from "./parts-task-store";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  appConfig,
  appUser,
  estimateLine,
  rscLog,
  workOrder,
  workStep,
  workStepBackup,
} from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { followOpts, techbayRoIds } from "@/modules/partner/rsc-follow-state";
import {
  OLD_TO_NEW,
  planFollowParts,
  type CellDraft,
  type RscEventLite,
  type RscTaskLite,
} from "./parts-task";
import { cellsFor } from "./work";
import { minutesBetween, PROCESSES, splitMinutes } from "./work-rules";

const KEY = "work.parts_convert";
type Actor = { id: string; roles: readonly Role[] };
type Row = typeof workStep.$inferSelect;

export async function convertState(
  db: Db,
): Promise<{ at: string | null; n: number; revertedAt: string | null }> {
  const [c] = await db
    .select({ data: appConfig.data })
    .from(appConfig)
    .where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  return {
    at: typeof d.at === "string" ? d.at : null,
    n: typeof d.n === "number" ? d.n : 0,
    revertedAt: typeof d.revertedAt === "string" ? d.revertedAt : null,
  };
}
async function putState(db: Db, data: Record<string, unknown>, now: Date) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedAt: now })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { data, updatedAt: now },
    });
}

/** 관제 기록(rsc_log) → 관제 칸·기록(소급용) */
async function rscFromLog(db: Db, roId: string) {
  const logs = await db
    .select()
    .from(rscLog)
    .where(and(eq(rscLog.repairOrderId, roId), eq(rscLog.kind, "task")))
    .orderBy(asc(rscLog.at));
  const tasks = new Map<number, RscTaskLite>();
  const events: RscEventLite[] = [];
  for (const l of logs) {
    if (l.rscTaskId == null || !l.task || !l.partName) continue;
    const t = tasks.get(l.rscTaskId) ?? {
      id: l.rscTaskId,
      partName: l.partName,
      name: l.task,
      status: "대기",
      startedAt: null,
      workStartedAt: null,
      completedAt: null,
    };
    if (l.event === "started" && !t.workStartedAt) {
      t.workStartedAt = l.at;
      t.startedAt = l.at;
      if (t.status === "대기") t.status = "진행중";
    }
    if (l.event === "completed") {
      t.completedAt = l.at;
      t.status = "완료";
    }
    tasks.set(l.rscTaskId, t);
    events.push({
      taskId: l.rscTaskId,
      event: l.event,
      worker: l.worker,
      auto: l.auto,
      at: l.at,
    });
  }
  return { tasks: [...tasks.values()], events };
}

type NewCell = CellDraft & {
  startedAt?: Date | null;
  startedBy?: string | null;
  endedAt?: Date | null;
  endedBy?: string | null;
  assignee?: string | null;
  actualMinutes?: number | null;
  checks?: string[];
  photos?: string[];
  detail?: Record<string, string>;
  note?: string | null;
  rscAuto?: boolean;
  estimated?: boolean;
  workplaceId?: string | null;
};

const rankOf = (p: string) =>
  p in PROCESSES ? PROCESSES[p as keyof typeof PROCESSES].rank : 99;

/** 옛 공정 → 새 칸(추정) */
function fromOld(
  cells: CellDraft[],
  old: Row[],
  done: boolean,
  doneAt: Date | null,
): NewCell[] {
  const out: NewCell[] = [];
  const byNew = new Map<string, Row[]>();
  for (const s of old) {
    const p = OLD_TO_NEW[s.process] ?? s.process;
    byNew.set(p, [...(byNew.get(p) ?? []), s]);
  }
  const procs = [...new Set(cells.map((c) => c.process))];
  for (const p of procs) {
    const mine = cells.filter((c) => c.process === p);
    const src = byNew.get(p) ?? [];
    if (!src.length) {
      // 옛 공정에 짝이 없는 칸(새 기준에서 생긴 탈착·부품 등): 끝난 지시서는 0분으로 끝,
      // 진행 중 지시서도 더 뒤 공정을 이미 시작했으면 지나간 일로 보고 끝(안 잡은 칸 알림이 잘못 가지 않게)
      const later = old
        .filter(
          (s) =>
            s.startedAt &&
            rankOf(OLD_TO_NEW[s.process] ?? s.process) > rankOf(p),
        )
        .map((s) => s.startedAt!.getTime());
      const at = done
        ? doneAt
        : later.length
          ? new Date(Math.min(...later))
          : null;
      if (at)
        for (const c of mine)
          out.push({
            ...c,
            startedAt: at,
            endedAt: at,
            actualMinutes: 0,
            estimated: true,
            note: "새 기준 소급(옛 공정에 없던 칸)",
          });
      else out.push(...mine);
      continue;
    }
    const starts = src
      .map((s) => s.startedAt?.getTime())
      .filter((x): x is number => !!x);
    const ends = src
      .map((s) => s.endedAt?.getTime())
      .filter((x): x is number => !!x);
    const allEnded = src.every((s) => s.endedAt);
    const main = [...src].sort(
      (a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0),
    )[0];
    const total = src.reduce((a, s) => a + (s.actualMinutes ?? 0), 0);
    const mins = splitMinutes(
      total,
      mine.map((c) => c.stdMinutes),
    );
    mine.forEach((c, i) =>
      out.push({
        ...c,
        assignee: main.assignee,
        startedAt: starts.length ? new Date(Math.min(...starts)) : null,
        startedBy: main.startedBy,
        endedAt: allEnded && ends.length ? new Date(Math.max(...ends)) : null,
        endedBy: allEnded ? main.endedBy : null,
        actualMinutes: allEnded ? mins[i] : null,
        // 사진·자주 검사·기록은 첫 칸에 모아 둔다(옛 공정 단위로 남아 있던 것)
        ...(i === 0
          ? {
              photos: src.flatMap((s) => s.photos),
              checks: src.flatMap((s) =>
                s.checks.map((x) =>
                  x.includes("|") ? x : `${s.process}|${x}`,
                ),
              ),
              detail: Object.assign({}, ...src.map((s) => s.detail)),
              note:
                src
                  .map((s) => s.note)
                  .filter(Boolean)
                  .join(" / ") || null,
            }
          : {}),
        workplaceId: main.workplaceId,
        estimated: true,
      }),
    );
  }
  // 옛 공정 중 새 칸이 없는 것(재작업·외주 등 차 단위, 또는 견적 줄이 없어진 공정)은 그대로 옮긴다
  for (const [p, src] of byNew)
    if (!procs.includes(p as never))
      for (const s of src)
        out.push({
          part: null,
          process: p as CellDraft["process"],
          lineIds: s.lineIds,
          stdMinutes: s.stdMinutes,
          assignee: s.assignee,
          startedAt: s.startedAt,
          startedBy: s.startedBy,
          endedAt: s.endedAt,
          endedBy: s.endedBy,
          actualMinutes: s.actualMinutes,
          photos: s.photos,
          checks: s.checks,
          detail: s.detail,
          note: s.note,
          workplaceId: s.workplaceId,
          estimated: false,
        });
  return out;
}

/** 관제 기록 → 새 칸(실제 값) */
async function fromRsc(
  db: Db,
  cells: CellDraft[],
  roId: string,
  old: Row[],
): Promise<NewCell[] | null> {
  const { tasks, events } = await rscFromLog(db, roId);
  if (!tasks.length) return null;
  const o = await followOpts(db);
  const users = await db
    .select({ id: appUser.id, name: appUser.name })
    .from(appUser);
  const userOf = (n: string | null) => {
    if (!n) return null;
    if (o.names[n]) return o.names[n];
    const same = users.filter(
      (u) => u.name.replace(/\s/g, "") === n.replace(/\s/g, ""),
    );
    return same.length === 1 ? same[0].id : null;
  };
  const tmp = cells.map((c, i) => ({
    id: `c${i}`,
    process: c.process,
    part: c.part,
    startedAt: null,
    endedAt: null,
    assignee: null,
  }));
  const { ups, drops } = planFollowParts(tmp, tasks, events);
  const out: NewCell[] = [];
  const keep = cells.filter((_, i) => !drops.includes(`c${i}`));
  for (const [i, c] of cells.entries()) {
    if (drops.includes(`c${i}`)) continue;
    const u = ups.find((x) => x.id === `c${i}`);
    out.push(u ? apply(c, u) : c);
  }
  // 관제 파츠 이름이 우리와 다르면(예: '차량전체') 빠진 우리 칸의 줄을 넘겨받는다(대표 2026-12-06)
  const kept = new Set(keep.flatMap((x) => x.lineIds));
  const orphan = [...new Set(cells.filter((_, i) => drops.includes(`c${i}`)).flatMap((x) => x.lineIds))].filter((id) => !kept.has(id));
  for (const u of ups.filter((x) => !x.id)) {
    const same = [
      ...new Set(
        keep.filter((x) => x.part === u.part).flatMap((x) => x.lineIds),
      ),
    ];
    const lineIds = same.length ? same : orphan;
    out.push(
      apply({ part: u.part, process: u.process, lineIds, stdMinutes: 0 }, u),
    );
  }
  function apply(c: CellDraft, u: (typeof ups)[number]): NewCell {
    const uid = u.auto ? null : userOf(u.worker);
    return {
      ...c,
      startedAt: u.start ?? null,
      startedBy: uid,
      endedAt: u.end ?? null,
      endedBy: u.end ? uid : null,
      assignee: uid,
      actualMinutes: u.end ? (u.minutes ?? 0) : null,
      rscAuto: u.auto,
      note: u.end
        ? `관제에서 가져옴(새 기준 소급)${u.worker ? ` · 관제 작업자 ${u.worker}` : u.auto ? " · 관제가 출고 때 저절로 완료(작업자 미상)" : ""}`
        : null,
    };
  }
  // 재작업 등 관제에 없는 옛 차 단위 공정은 그대로
  for (const s of old.filter(
    (x) =>
      x.process === "rework" ||
      x.process === "outsource" ||
      x.process === "calibrate",
  ))
    if (!out.some((x) => x.process === s.process && !x.part))
      out.push({
        part: null,
        process: s.process as CellDraft["process"],
        lineIds: s.lineIds,
        stdMinutes: s.stdMinutes,
        assignee: s.assignee,
        startedAt: s.startedAt,
        startedBy: s.startedBy,
        endedAt: s.endedAt,
        endedBy: s.endedBy,
        actualMinutes: s.actualMinutes,
        photos: s.photos,
        checks: s.checks,
        detail: s.detail,
        note: s.note,
      });
  // 옛 공정 사진은 잃지 않게 첫 칸에
  const photos = old.flatMap((s) => s.photos);
  if (photos.length && out.length)
    out[0] = { ...out[0], photos: [...(out[0].photos ?? []), ...photos] };
  return out;
}

/** 지시서 하나 소급. 이미 파츠×작업이면 false */
export async function convertOne(db: Db, woId: string, now = new Date()) {
  const [w] = await db.select().from(workOrder).where(eq(workOrder.id, woId));
  if (!w || w.mode === "parts") return false;
  const old = await db
    .select()
    .from(workStep)
    .where(eq(workStep.workOrderId, woId))
    .orderBy(asc(workStep.seq));
  const lines = await db
    .select()
    .from(estimateLine)
    .where(
      and(
        eq(estimateLine.estimateId, w.estimateId),
        eq(estimateLine.approved, true),
      ),
    );
  const drafts = await cellsFor(db, lines);
  const tb = (await techbayRoIds(db, [w.repairOrderId])).has(w.repairOrderId);
  const cells =
    (tb ? await fromRsc(db, drafts, w.repairOrderId, old) : null) ??
    fromOld(drafts, old, w.status === "done", w.completedAt);
  const sig = (rows: Row[]) =>
    JSON.stringify(
      rows.map((r) => [
        r.id,
        r.assignee,
        r.startedAt?.getTime() ?? 0,
        r.endedAt?.getTime() ?? 0,
        r.photos.length,
        r.checks.length,
      ]),
    );
  const moved = await db.transaction(async (tx) => {
    // 읽는 사이에 작업자가 공정을 시작·끝냈으면 이번엔 건너뛰고 다음 차례에 다시(기록을 잃지 않게)
    const [lock] = await tx
      .select({ mode: workOrder.mode })
      .from(workOrder)
      .where(eq(workOrder.id, woId))
      .for("update");
    if (!lock || lock.mode === "parts") return false;
    const now2 = await tx
      .select()
      .from(workStep)
      .where(eq(workStep.workOrderId, woId))
      .orderBy(asc(workStep.seq));
    if (sig(now2) !== sig(old)) return false;
    await tx
      .insert(workStepBackup)
      .values({
        workOrderId: woId,
        mode: w.mode,
        rows: old as unknown as Record<string, unknown>[],
      })
      .onConflictDoNothing();
    if (old.length)
      await tx.delete(workStep).where(
        inArray(
          workStep.id,
          old.map((s) => s.id),
        ),
      );
    if (cells.length)
      await tx.insert(workStep).values(
        cells.map((c, i) => ({
          workOrderId: woId,
          seq: i + 1,
          process: c.process,
          part: c.part,
          lineIds: c.lineIds,
          stdMinutes: c.stdMinutes,
          assignee: c.assignee ?? null,
          startedAt: c.startedAt ?? null,
          startedBy: c.startedBy ?? null,
          endedAt: c.endedAt ?? null,
          endedBy: c.endedBy ?? null,
          actualMinutes:
            c.actualMinutes ??
            (c.startedAt && c.endedAt
              ? minutesBetween(c.startedAt, c.endedAt)
              : null),
          checks: c.checks ?? [],
          photos: c.photos ?? [],
          detail: c.detail ?? {},
          note: c.note ?? null,
          rscAuto: c.rscAuto ?? false,
          estimated: c.estimated ?? false,
          workplaceId: c.workplaceId ?? null,
        })),
      );
    await tx
      .update(workOrder)
      .set({ mode: "parts", updatedAt: now })
      .where(eq(workOrder.id, woId));
    return true;
  });
  if (!moved) return false;
  await refreshCellStats(db, woId);
  // 진행 중이던 지시서가 새 칸으로 모두 끝났으면 상태는 그대로 둔다(다음 작업 끝·관제 읽기 때 넘어감)
  await writeAudit(db, {
    actorId: null,
    action: "work.parts_convert",
    entityType: "work_order",
    entityId: w.docNo,
    after: { from: old.length, to: cells.length, rsc: tb },
  });
  return true;
}

/** 남은 예전 방식 지시서를 소급(한 번에 limit 건). 소급한 수 */
export async function convertAll(
  db: Db,
  actor: Actor | null,
  limit = 1000,
  now = new Date(),
) {
  if (actor && !can(actor, "settings.edit"))
    throw new UserError("새 기준 소급은 대표가 합니다");
  const wos = await db
    .select({ id: workOrder.id })
    .from(workOrder)
    .where(eq(workOrder.mode, "steps"))
    .orderBy(desc(workOrder.createdAt))
    .limit(limit);
  let n = 0;
  for (const w of wos) if (await convertOne(db, w.id, now)) n++;
  const st = await convertState(db);
  const left = (
    await db
      .select({ id: workOrder.id })
      .from(workOrder)
      .where(eq(workOrder.mode, "steps"))
  ).length;
  await putState(
    db,
    {
      ...st,
      at: left ? st.at : now.toISOString(),
      n: st.n + n,
      revertedAt: null,
    },
    now,
  );
  if (actor)
    await writeAudit(db, {
      actorId: actor.id,
      action: "work.parts_convert_all",
      entityType: "app_config",
      entityId: KEY,
      after: { n, left },
    });
  return { n, left };
}

/** 미니 PC 1분 보고: 파츠×작업이 켜져 있고 아직 소급하지 않았으면 30건씩 소급(대표 2026-12-05) */
export async function convertTick(db: Db, on: boolean, now = new Date()) {
  if (!on) return 0;
  const st = await convertState(db);
  if (st.at || st.revertedAt) return 0;
  // 처음 소급 전에 관제 기록으로 한 번 학습해 둔다(다른 차 파츠 나누기에 씀)
  const { learnNow, loadPartsTask } = await import("./parts-task-store");
  if (!(await loadPartsTask(db)).learned.at) await learnNow(db, null, now);
  return (await convertAll(db, null, 30, now)).n;
}

/** 이전 방식으로 되돌리기(대표): 백업한 옛 공정 줄을 다시 넣고 '파츠×작업 공정'을 끈다 */
export async function revertAll(db: Db, actor: Actor, now = new Date()) {
  if (!can(actor, "settings.edit"))
    throw new UserError("이전 방식으로 되돌리기는 대표가 합니다");
  const backs = await db.select().from(workStepBackup);
  const dates = ["startedAt", "endedAt", "createdAt"];
  for (const b of backs) {
    await db.transaction(async (tx) => {
      await tx.delete(workStep).where(eq(workStep.workOrderId, b.workOrderId));
      if (b.rows.length)
        await tx
          .insert(workStep)
          .values(
            b.rows.map((r) =>
              Object.fromEntries(
                Object.entries(r).map(([k, v]) => [
                  k,
                  dates.includes(k) && typeof v === "string" ? new Date(v) : v,
                ]),
              ),
            ) as (typeof workStep.$inferInsert)[],
          );
      await tx
        .update(workOrder)
        .set({ mode: b.mode, updatedAt: now })
        .where(eq(workOrder.id, b.workOrderId));
      await tx.delete(workStepBackup).where(eq(workStepBackup.id, b.id));
    });
  }
  // 되돌리기 백업용: 설정 › 간소화에서는 뺐지만 정책값은 남아 있다
  const { changePolicy, loadPolicy } = await import("@/modules/platform/policy");
  const { seoulDate } = await import("@/modules/platform/time");
  const today = seoulDate(now);
  if ((await loadPolicy(db, today))["simple.parts_task"] !== 0)
    await changePolicy(db, actor.id, { key: "simple.parts_task", value: 0, effectiveFrom: today, reason: "이전 방식으로 되돌리기" }, today);
  await putState(db, { at: null, n: 0, revertedAt: now.toISOString() }, now);
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.parts_revert",
    entityType: "app_config",
    entityId: KEY,
    after: { workOrders: backs.length },
  });
  return backs.length;
}

export async function backupCount(db: Db) {
  return (await db.select({ id: workStepBackup.id }).from(workStepBackup))
    .length;
}
