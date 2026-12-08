// 역량 표 ↔ 테크베이 관제 기록(대표 2026-12-06 "제안대로 진행").
// - 칸을 눌러 평가할 때 근거로 쓸 관제 실적(최근 30일 이 작업을 해낸 건수·재작업)을 만든다(근거를 다시 치지 않게).
// - 관제 기록으로 여러 번 해냈는데 역량표가 단독 기준 미만이면 공장장에게 알린다(설정 › 인사 기준 › 역량 직무·단계 '관제 실적 알림', 0 = 끔).
// 관제 작업 이름 → 우리 작업(RSC_TASK_KEY) → 필요한 직무(설정 › 인사 기준 › 작업 배정). 작업자 이름은 설정 › 테크베이 이름 연결 → 같은 이름 직원.
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, rscLog } from "@/db/schema";
import { notifyRole } from "@/modules/platform/notify";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { nameMap } from "@/modules/partner/rsc-follow";
import { followOpts } from "@/modules/partner/rsc-follow-state";
import { rscProc } from "@/modules/repair/parts-task";
import { skillLabel, skillOf } from "./people-basis";
import { loadPeopleBasis } from "./people-basis-store";
import { currentLevels } from "./service";
import { joinTasks, redoOf } from "./work-eval";

/** 처음 값. 정책값 competency.rsc_stat_days(대표 2026-12-09) */
export const RSC_STAT_DAYS = 30;
export type RscSkillStat = { n: number; redo: number; tasks: Record<string, number> };

/** 사람×직무마다 최근 days일 관제 실적. 열쇠 `${userId}|${skill}` */
export async function rscSkillStats(db: Db, now = new Date(), daysIn?: number) {
  const days = daysIn ?? (await loadPolicy(db, seoulDate(now)))["competency.rsc_stat_days"] ?? RSC_STAT_DAYS;
  const from = new Date(now.getTime() - days * 86400_000);
  const out = new Map<string, RscSkillStat>();
  const vs = (await db.selectDistinct({ v: rscLog.rscVehicleId }).from(rscLog).where(and(eq(rscLog.kind, "task"), gte(rscLog.at, from), lte(rscLog.at, now)))).map((x) => x.v);
  if (!vs.length) return { from, to: now, stats: out };
  const logs = await db.select().from(rscLog).where(and(eq(rscLog.kind, "task"), inArray(rscLog.rscVehicleId, vs)));
  const all = joinTasks(logs);
  const redo = redoOf(all);
  const [book, opts] = await Promise.all([loadPeopleBasis(db), followOpts(db)]);
  const userOf = await nameMap(db, opts);
  for (const t of all) {
    if (t.auto || !t.worker || t.end < from || t.end > now) continue;
    const proc = rscProc(t.task, opts.map);
    const skill = proc ? skillOf(book, proc) : null;
    const uid = userOf(t.worker);
    if (!skill || !uid) continue;
    const k = `${uid}|${skill}`;
    const s = out.get(k) ?? { n: 0, redo: 0, tasks: {} };
    s.n++;
    if (redo.has(t.id)) s.redo++;
    s.tasks[t.task] = (s.tasks[t.task] ?? 0) + 1;
    out.set(k, s);
  }
  return { from, to: now, stats: out };
}

/** 평가 근거 문장. 예: "관제 기록 11/6~12/5 탈착 18건·부착 15건, 재작업 0" */
export function rscNote(s: RscSkillStat, from: Date, to: Date) {
  const md = (d: Date) => seoulDate(d).slice(5).replace("-", "/").replace(/^0/, "").replace("/0", "/");
  const tasks = Object.entries(s.tasks)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${t} ${n}건`)
    .join("·");
  return `관제 기록 ${md(from)}~${md(to)} ${tasks}, 재작업 ${s.redo}`;
}

/** 매일: 관제로 여러 번 해냈는데 역량표가 단독 기준 미만인 칸을 공장장에게(같은 칸은 한 달에 한 번) */
export async function competencyRscDaily(db: Db, now = new Date()) {
  const book = await loadPeopleBasis(db);
  if (!book.rscAlertMin) return "역량 관제 실적 알림 꺼짐";
  const [{ stats }, levels, pol] = await Promise.all([rscSkillStats(db, now), currentLevels(db), loadPolicy(db, seoulDate(now))]);
  const minSolo = pol["competency.min_solo_level"];
  const hits = [...stats.entries()].filter(([k, s]) => {
    const [uid, skill] = k.split("|");
    return s.n >= book.rscAlertMin && (levels.get(uid)?.[skill] ?? 0) < minSolo;
  });
  if (!hits.length) return "역량 관제 실적 어긋남 0건";
  const users = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, [...new Set(hits.map(([k]) => k.split("|")[0]))]));
  const month = seoulDate(now).slice(0, 7);
  for (const [k, s] of hits) {
    const [uid, skill] = k.split("|");
    const name = users.find((u) => u.id === uid)?.name ?? "직원";
    const lv = levels.get(uid)?.[skill] ?? 0;
    await notifyRole(db, "plant_manager", `역량표 확인: ${name} '${skillLabel(book, skill)}' 관제 기록 ${s.n}건인데 역량표는 ${lv ? `${lv}단계` : "비어 있음"}`, `comp-rsc-${uid}-${skill}-${month}`, `/staff/competency?u=${uid}&s=${skill}`);
  }
  return `역량 관제 실적 어긋남 ${hits.length}건 알림`;
}
