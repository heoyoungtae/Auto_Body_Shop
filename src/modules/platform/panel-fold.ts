// 내가 접고 편 패널(계정별 서버 저장, 대표 2026-12-06). 값·계산은 panel-fold-rules.ts.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { EMPTY_FOLDS, normFolds, setFold, type FoldDevice, type UserFolds } from "./panel-fold-rules";

export * from "./panel-fold-rules";

const key = (userId: string) => `ui.fold:${userId}`;

export async function loadUserFolds(db: Db, userId: string): Promise<UserFolds> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, key(userId)));
  return c ? normFolds(c.data) : EMPTY_FOLDS;
}

/** 패널 하나를 접었다·폈다(null = 회사 처음 값과 같아져 지움) */
export async function saveUserFold(db: Db, userId: string, device: FoldDevice, pref: string, v: 0 | 1 | null, now = new Date()): Promise<UserFolds> {
  const data = setFold(await loadUserFolds(db, userId), device, pref, v);
  await db
    .insert(appConfig)
    .values({ key: key(userId), data, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: userId, updatedAt: now } });
  return data;
}

/** 내 설정 '접은 패널 처음대로' */
export async function clearUserFolds(db: Db, userId: string) {
  await db.delete(appConfig).where(eq(appConfig.key, key(userId)));
}
