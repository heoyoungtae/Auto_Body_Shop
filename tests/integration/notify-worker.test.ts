// 작업자에게는 꼭 필요한 알림만(대표 2026-12-11 "작업자에게 알람 폭탄을 보내면 안된다")
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { notification } from "@/db/schema";
import { notifyRole, notifyUser } from "@/modules/platform/notify";
import { saveNotifyBasis } from "@/modules/platform/notify-basis-store";
import { seedShop, testDb } from "./db";

const titles = async (db: Awaited<ReturnType<typeof testDb>>, id: string) => (await db.select({ t: notification.title }).from(notification).where(eq(notification.userId, id))).map((r) => r.t);

describe("작업자 알림 줄이기", () => {
  it("모두에게 가는 알림은 작업자에게 안 가고, 본인 일은 간다. 끄면 모두 간다", async () => {
    const db = await testDb();
    const ids = await seedShop(db);
    await saveNotifyBasis(db, { id: ids.owner, roles: ["owner"] }, { workerOnly: true }, "시험: 처음 값");
    await notifyRole(db, "technician", "손상 진단 대기: RO-1", "d1", "/repairs/x");
    await notifyUser(db, ids.tech1, "새 공용 일정 2026-12-12 회식", "s1", "/schedule/x");
    await notifyUser(db, ids.tech1, "업무지시 WI-1: 필터 교체 (기한 2026-12-12)", "w1", "/tasks/x");
    await notifyUser(db, ids.manager, "새 공용 일정 2026-12-12 회식", "s2", "/schedule/x");
    expect(await titles(db, ids.tech1)).toEqual(["업무지시 WI-1: 필터 교체 (기한 2026-12-12)"]);
    expect(await titles(db, ids.manager)).toHaveLength(1);
    await saveNotifyBasis(db, { id: ids.owner, roles: ["owner"] }, { workerOnly: false }, "시험");
    // 손상 진단 대기는 이제 '만들지 않을 알림'(대표 2026-12-16)이라 다른 모두에게 가는 알림으로 본다
    await notifyRole(db, "technician", "새 작업: RO-2", "d2", "/repairs/y");
    expect(await titles(db, ids.tech1)).toContain("새 작업: RO-2");
  });
});
