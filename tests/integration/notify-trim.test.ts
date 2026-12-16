// 알림 줄이기(대표 2026-12-16 "알림이 너무 많다", "40건도 많은데?"): 한 사람 한 번·본인이 누른 일·만들지 않을 알림·처음 한 번만
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { notification, userRole } from "@/db/schema";
import { notifyRole, notifyUser } from "@/modules/platform/notify";
import { saveNotifyBasis } from "@/modules/platform/notify-basis-store";
import { seedShop, testDb } from "./db";

const titles = async (db: Awaited<ReturnType<typeof testDb>>, id: string) => (await db.select({ t: notification.title }).from(notification).where(eq(notification.userId, id))).map((r) => r.t);

describe("알림 줄이기", () => {
  it("역할이 여러 개인 사람은 같은 알림을 한 번만, 본인이 누른 일은 안 받는다", async () => {
    const db = await testDb();
    const ids = await seedShop(db);
    await db.insert(userRole).values({ userId: ids.manager, role: "advisor" }).onConflictDoNothing();
    for (const r of ["advisor", "plant_manager"] as const) await notifyRole(db, r, "견적 승인: ES-1(RO-1) 100,000원 — 작업을 준비하세요", `est-answer-ES-1-${r}`, "/repairs/x");
    expect((await titles(db, ids.manager)).filter((t) => t.startsWith("견적 승인: ES-1"))).toHaveLength(1);
    // 공장장이 직접 누른 승인 → 공장장에게는 안 감, 상담원(다른 사람)에게는 감
    for (const r of ["advisor", "plant_manager"] as const) await notifyRole(db, r, "견적 승인: ES-2(RO-2) 100,000원 — 작업을 준비하세요", `est-answer-ES-2-${r}`, "/repairs/y", { actorId: ids.manager });
    expect((await titles(db, ids.manager)).some((t) => t.startsWith("견적 승인: ES-2"))).toBe(false);
    expect((await titles(db, ids.advisor)).some((t) => t.startsWith("견적 승인: ES-2"))).toBe(true);
    // 끄면 역할마다 받는다
    await saveNotifyBasis(db, { id: ids.owner, roles: ["owner"] }, { onePerPerson: false, skipSelf: false }, "시험");
    for (const r of ["advisor", "plant_manager"] as const) await notifyRole(db, r, "견적 승인: ES-3(RO-3) 100,000원 — 작업을 준비하세요", `est-answer-ES-3-${r}`, "/repairs/z", { actorId: ids.manager });
    expect((await titles(db, ids.manager)).filter((t) => t.startsWith("견적 승인: ES-3"))).toHaveLength(2);
  });

  it("만들지 않을 알림은 아무에게도 안 만들고(급함은 예외), 기한 지남은 처음 한 번만", async () => {
    const db = await testDb();
    const ids = await seedShop(db);
    await notifyRole(db, "plant_manager", "작업 지시서 자동 생성: WO-1(RO-1) — 담당 자동 배정 끝", "work-auto-1", "/work/x");
    await notifyRole(db, "plant_manager", "도장룸#1: 12가3456 3시간째 머묾(기준 3시간)", "floor-1", "/work");
    expect(await titles(db, ids.manager)).toEqual([]);
    await notifyRole(db, "plant_manager", "작업 지시서 자동 생성 실패: WO-2", "work-auto-2", "/work/y");
    expect(await titles(db, ids.manager)).toEqual(["작업 지시서 자동 생성 실패: WO-2"]);
    await notifyUser(db, ids.manager, "시정 조치 기한 지남 NC-1(2026-12-01)", "nc-over-1-2026-12-02", "/nc/1");
    await notifyUser(db, ids.manager, "시정 조치 기한 지남 NC-1(2026-12-01)", "nc-over-1-2026-12-03", "/nc/1");
    expect((await titles(db, ids.manager)).filter((t) => t.includes("기한 지남"))).toHaveLength(1);
    // 설정에서 '만들지 않을 알림'을 비우면 다시 만든다
    await saveNotifyBasis(db, { id: ids.owner, roles: ["owner"] }, { offWords: [] }, "시험");
    await notifyRole(db, "plant_manager", "작업 지시서 자동 생성: WO-3(RO-3) — 담당 자동 배정 끝", "work-auto-3", "/work/z");
    expect((await titles(db, ids.manager)).some((t) => t.startsWith("작업 지시서 자동 생성: WO-3"))).toBe(true);
  });
});
