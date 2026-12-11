import { SIMPLIFY_KEYS } from "@/modules/platform/simplify";
import { DEFAULT_NOTIFY_BASIS } from "@/modules/platform/notify-basis";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { DEMO_PASSWORD, DEMO_USERS, seed } from "@/db/seed";
import { eq } from "drizzle-orm";

// 마이그레이션(120여 개)은 시험 파일마다 한 번만 돌리고, 시험마다 그 DB 를 복제해 쓴다(시험 시간 단축, 2026-12-11)
let template: Promise<PGlite> | undefined;
async function migratedTemplate(): Promise<PGlite> {
  const pg = new PGlite();
  await migrate(drizzle(pg, { schema }), { migrationsFolder: "src/db/migrations" });
  return pg;
}

export async function testDb(): Promise<Db> {
  template ??= migratedTemplate();
  const pg = (await (await template).clone()) as PGlite;
  return drizzle(pg, { schema }) as unknown as Db;
}

/** 역할별 시연 계정 8명. 키는 로그인 아이디 */
export async function seedShop(db: Db) {
  await seed(db, { DEMO_SEED: "1" });
  const ids = {} as Record<(typeof DEMO_USERS)[number]["loginId"], string>;

  for (const u of DEMO_USERS) {
    const [row] = await db.select({ id: schema.appUser.id }).from(schema.appUser).where(eq(schema.appUser.loginId, u.loginId));
    ids[u.loginId as keyof typeof ids] = row.id;
  }
  // 간소화(설정 › 간소화)는 처음 값이 '간편'이지만, 기존 시험은 표준 절차(전부 기록)를 본다. 간소화 시험은 simplify.test.ts 에서 켠다
  await db.insert(schema.policySetting).values(
    [...SIMPLIFY_KEYS.filter((k) => k.startsWith("simple.")), "simple.step_groups", "simple.parts_task"].filter((k, i, a) => a.indexOf(k) === i).map((key) => ({ key, value: 0, effectiveFrom: "2000-01-01", reason: "시험: 표준 절차", changedBy: ids.owner })),
  );
  // 작업자 알림 줄이기(대표 2026-12-11)는 처음 켬이지만, 기존 시험은 기술자에게 가는 알림을 본다. 줄이기 시험은 notify-worker.test.ts 에서 켠다
  await db.insert(schema.appConfig).values({ key: "notify.basis", data: { ...DEFAULT_NOTIFY_BASIS, workerOnly: false } });
  return { ...ids, password: DEMO_PASSWORD };
}
