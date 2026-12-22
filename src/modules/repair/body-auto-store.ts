// 차체 탈거·장착 자동 채우기(대표 2026-12-22): 칸이 바뀔 때(시작·끝·되돌리기)와 1분마다 차체 칸을 다른 파츠 칸으로 다시 정한다.
// 바꾸는 날 이미 사람이 누른 차체 칸(body_manual)은 누른 그대로 둔다. 테크베이 차는 바뀐 순간 관제에도 보낸다(설정 › 파츠×작업 '차체 탈거·장착 자동').
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { workOrder, workStep } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { bodyAutoPlan, bodyMoves, sameBody, type BodyMove } from "./body-auto";
import { isBodyAutoCell } from "./parts-task";
import { loadPartsTask } from "./parts-task-store";
import { processLabel } from "./work-rules";

/** 사람이 누르지 않는 차체 자동 칸(바꾸는 날 이미 누른 칸은 빼고) */
export const autoLocked = (c: { part: string | null; process: string; stat?: string | null; bodyManual?: boolean | null }) => isBodyAutoCell(c) && !c.bodyManual;

export type BodyChange = { id: string; process: string; part: string | null; moves: BodyMove[]; workerId: string | null; workplaceId: string | null; rscTaskId: number | null; rscLocal: boolean };

/**
 * 한 작업 지시서의 차체 자동 칸을 다시 정한다. 바꾼 칸 수.
 * force = 끝난 지시서도(관제 먼저 출고 때 칸을 채운 뒤). send = 테크베이 차면 관제에 보냄(처음 값 설정대로)
 */
export async function syncBodyAuto(db: Db, woId: string, now = new Date(), opts: { force?: boolean; send?: boolean; f?: typeof fetch; actorId?: string | null; /** 부른 쪽이 지시서 끝을 따로 봄(칸 끝내기) */ noClose?: boolean } = {}): Promise<number> {
  const cfg = await loadPartsTask(db);
  if (!cfg.bodyAuto.on) return 0;
  const [w] = await db.select({ id: workOrder.id, docNo: workOrder.docNo, status: workOrder.status, mode: workOrder.mode, roId: workOrder.repairOrderId }).from(workOrder).where(eq(workOrder.id, woId));
  if (!w || w.mode !== "parts") return 0;
  if (!opts.force && w.status !== "planned" && w.status !== "working") return 0;
  const cells = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
  const targets = cells.filter(autoLocked);
  if (!targets.length) return 0;
  const plan = bodyAutoPlan(cells);
  const changes: BodyChange[] = [];
  const log: Record<string, unknown>[] = [];
  for (const c of targets) {
    const want = plan[c.process as "detach" | "assemble"];
    if (want === undefined || sameBody(c, want)) continue;
    const secs = want?.endedAt ? Math.max(0, Math.round((want.endedAt.getTime() - want.startedAt.getTime()) / 1000)) : null;
    await db
      .update(workStep)
      .set({
        startedAt: want?.startedAt ?? null,
        startedBy: want?.startedBy ?? null,
        assignee: want?.startedBy ?? null,
        workplaceId: want ? (want.workplaceId ?? c.workplaceId) : c.workplaceId,
        endedAt: want?.endedAt ?? null,
        endedBy: want?.endedAt ? want.endedBy : null,
        actualSeconds: secs,
        actualMinutes: secs == null ? null : Math.round(secs / 60),
        rscAuto: false,
        ...(want?.endedAt ? {} : { checks: [] }),
      })
      .where(eq(workStep.id, c.id));
    const moves = bodyMoves(c, want);
    changes.push({ id: c.id, process: c.process, part: c.part, moves, workerId: want?.startedBy ?? c.startedBy ?? null, workplaceId: want?.workplaceId ?? c.workplaceId, rscTaskId: c.rscTaskId, rscLocal: c.rscLocal });
    log.push({ cell: `${c.part ?? ""} ${processLabel(c.process)}`.trim(), before: { startedAt: c.startedAt?.toISOString() ?? null, startedBy: c.startedBy, endedAt: c.endedAt?.toISOString() ?? null, endedBy: c.endedBy }, after: { startedAt: want?.startedAt.toISOString() ?? null, startedBy: want?.startedBy ?? null, endedAt: want?.endedAt?.toISOString() ?? null, endedBy: want?.endedBy ?? null } });
  }
  if (!changes.length) return 0;
  await writeAudit(db, { actorId: opts.actorId ?? null, action: "work.body_auto", entityType: "work_order", entityId: w.docNo, after: { cells: log } });
  // 지시서 상태: 차체 칸이 마지막으로 끝나면 검사 대기, 끝난 지시서의 차체 칸이 다시 열리면 작업 중
  const work = await import("./work");
  if (w.status === "done" && changes.some((x) => x.moves.includes("reopen") || x.moves.includes("unstart"))) await work.reopenWorkOrder(db, w.id, now);
  else if (!opts.noClose && (w.status === "planned" || w.status === "working")) await work.completeWorkIfDone(db, { id: w.id, docNo: w.docNo, repairOrderId: w.roId }, now);
  if (opts.send !== false && cfg.bodyAuto.send && !opts.force) {
    const sends = changes.filter((x) => x.moves.length && !x.rscLocal);
    if (sends.length) await sendBody(db, w, sends, now, opts.f);
  }
  return changes.length;
}

/** 관제에 보내기(테크베이 차만). 실패해도 우리 앱 칸은 그대로 두고 공장장에게 알린다(차 한 대 하루 한 번) */
async function sendBody(db: Db, w: { id: string; docNo: string; roId: string }, sends: BodyChange[], now: Date, f?: typeof fetch) {
  const { rscBodyAuto } = await import("./tablet-rsc");
  for (const x of sends)
    for (const m of x.moves) {
      try {
        await rscBodyAuto(db, w.id, x, m, f, now);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await notifyRole(db, "plant_manager", `${w.docNo} ${x.part ?? ""} ${processLabel(x.process)}(자동): 관제에 보내지 못했습니다 — ${msg}. 관제 작업 보드에서 확인해 주세요`, `body-auto-send-${w.roId}-${seoulDate(now)}`, `/repairs/${w.roId}`).catch(() => {});
      }
    }
}

/** 1분마다: 진행 중인 파츠×작업 지시서의 차체 자동 칸(관제 따라가기·데이터 고치기 등 다른 길로 바뀐 칸도 1분 안에) */
export async function bodyAutoTick(db: Db, now = new Date()) {
  const cfg = await loadPartsTask(db);
  if (!cfg.bodyAuto.on) return 0;
  const ws = await db
    .select({ id: workOrder.id })
    .from(workOrder)
    .where(and(eq(workOrder.mode, "parts"), inArray(workOrder.status, ["planned", "working"])));
  let n = 0;
  for (const x of ws) n += await syncBodyAuto(db, x.id, now).catch(() => 0);
  return n;
}
