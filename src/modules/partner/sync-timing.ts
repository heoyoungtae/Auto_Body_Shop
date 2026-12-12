// 동기화 시간 설정 저장·읽기(대표 2026-12-11). 규칙은 sync-timing-rules.ts, 화면은 설정 › 테크베이 › 동기화 시간.
import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, workDay } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { isBusinessDay } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { UserError } from "@/modules/platform/errors";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { checkSync, isWorkTime, normSync, type LegacyEvery, type SyncTiming } from "./sync-timing-rules";

export const SYNC_KEY = "sync.timing";

export async function loadSync(db: Db): Promise<SyncTiming> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, SYNC_KEY));
  const raw = (c?.data ?? {}) as Record<string, unknown>;
  return normSync(raw, raw.spNew && raw.rscFill && raw.floor ? {} : await legacyEvery(db));
}

/** 점검 ⑧ 전 각 화면에 있던 간격(상품화 접수 감시·관제 차량 정보 채우기·배치도 알림). 동기화 시간에 저장하기 전까지 그 값을 쓴다 */
async function legacyEvery(db: Db): Promise<LegacyEvery> {
  const rows = await db.select({ key: appConfig.key, data: appConfig.data }).from(appConfig).where(inArray(appConfig.key, ["techbay", "techbay-rsc", "floor-plan"]));
  const of = (k: string) => (rows.find((r) => r.key === k)?.data ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const n = (v: unknown) => (typeof v === "number" ? v : undefined);
  return { spNew: n(of("techbay").watch?.every), rscFill: n(of("techbay-rsc").fill?.every), floor: n(of("floor-plan").alert?.every) };
}

/** 퇴근을 잊은 기록이 밤새 '근무 중'으로 남지 않게: 출근하고 이만큼 지나면 퇴근한 것으로 본다 */
export const OPEN_PUNCH_HOURS = 16;

/**
 * 지금이 근무 시간인가(대표 2026-12-12 "근무시간은 모두 퇴근한 시각까지를 봐야 한다").
 * 오늘 출퇴근 기록이 있으면 기록으로: 아직 퇴근하지 않은 사람이 한 명이라도 있으면 근무 시간, 모두 퇴근했으면 쉬는 시간.
 * 오늘 아무도 출근을 누르지 않았으면 설정의 시각(영업일 from~to)으로 본다. 쉬는 날에 나와 일해도 기록이 있으면 근무 시간
 */
export async function workNow(db: Db, t: SyncTiming, now: Date) {
  const p = await punchedNow(db, now);
  if (p !== null) return p;
  const hm = seoulDateTime(now).slice(11, 16);
  if (hm < t.from || hm >= t.to) return false;
  return isWorkTime(t, hm, isBusinessDay(await loadShopCalendar(db), seoulDate(now)));
}

/** 출퇴근 기록으로 본 근무 중: true=아직 퇴근 안 한 사람 있음, false=오늘 나온 사람이 모두 퇴근, null=오늘 기록 없음(시각으로) */
export async function punchedNow(db: Db, now: Date): Promise<boolean | null> {
  const since = new Date(now.getTime() - OPEN_PUNCH_HOURS * 3600_000);
  const [open] = await db.select({ id: workDay.id }).from(workDay).where(and(isNull(workDay.outAt), gte(workDay.inAt, since))).limit(1);
  if (open) return true;
  const [today] = await db.select({ id: workDay.id }).from(workDay).where(eq(workDay.day, seoulDate(now))).limit(1);
  return today ? false : null;
}

export async function saveSync(db: Db, actor: { id: string; roles: string[] }, input: Record<string, unknown>) {
  if (!actor.roles.includes("owner")) throw new UserError("동기화 시간은 대표가 정합니다");
  const next = normSync(input);
  const bad = checkSync(next, input);
  if (bad) throw new UserError(bad);
  const before = await loadSync(db);
  await db
    .insert(appConfig)
    .values({ key: SYNC_KEY, data: next, updatedBy: actor.id, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actor.id, updatedAt: new Date() } });
  await writeAudit(db, { actorId: actor.id, action: "sync.timing", entityType: "app_config", entityId: SYNC_KEY, before, after: next });
  return next;
}
