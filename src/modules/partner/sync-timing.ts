// 동기화 시간 설정 저장·읽기(대표 2026-12-11). 규칙은 sync-timing-rules.ts, 화면은 설정 › 테크베이 › 동기화 시간.
import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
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

/** 지금이 근무 시간인가(설정의 시각 + 설정 › 영업일·휴무일) */
export async function workNow(db: Db, t: SyncTiming, now: Date) {
  const hm = seoulDateTime(now).slice(11, 16);
  if (hm < t.from || hm >= t.to) return false;
  return isWorkTime(t, hm, isBusinessDay(await loadShopCalendar(db), seoulDate(now)));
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
