// 알림 화면 개선(대표 2026-12-07 '진행'): 누르면 읽음, 한 건씩 읽음·안 읽음, 새 버전은 마지막 것만, 참고는 종 숫자·푸시에서 뺌, 기준은 대표만
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { notification } from "@/db/schema";
import { listNotifications, notifyUser, openNotice, setNoticeRead, unreadCount } from "@/modules/platform/notify";
import { loadNotifyBasis, resetNotifyBasis, saveNotifyBasis } from "@/modules/platform/notify-basis-store";
import { pushPending, subscribeStaffPush } from "@/modules/platform/staff-push";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const mine = async (u: string) => listNotifications(db, u);

describe("알림 읽음·중요도", () => {
  it("누르면 읽음이 되고 가리키는 화면으로, 남의 알림은 못 엶, ●/○ 로 한 건씩", async () => {
    await notifyUser(db, ids.tech1, "견적 승인: ES-1", "e1", "/repairs/x");
    const [n] = await mine(ids.tech1);
    expect(await openNotice(db, ids.advisor, n.id)).toBeNull();
    expect(await openNotice(db, ids.tech1, n.id)).toBe("/repairs/x");
    expect((await mine(ids.tech1))[0].readAt).toBeTruthy();
    await setNoticeRead(db, ids.tech1, n.id, false);
    expect((await mine(ids.tech1))[0].readAt).toBeNull();
    await setNoticeRead(db, ids.advisor, n.id, true);
    expect((await mine(ids.tech1))[0].readAt).toBeNull();
  });

  it("새 버전 알림은 마지막 것만 안 읽음, 참고는 종 숫자에서 뺀다", async () => {
    await notifyUser(db, ids.owner, "새 버전 26.12.07-6 있음: a", "s6", "/settings/server");
    await notifyUser(db, ids.owner, "새 버전 26.12.07-7 있음: b", "s7", "/settings/server");
    await notifyUser(db, ids.owner, "최종 검사 불합격(1차): RO-1", "q1", "/repairs/1");
    const list = await mine(ids.owner);
    const unread = list.filter((n) => !n.readAt).map((n) => n.title);
    expect(unread).toContain("새 버전 26.12.07-7 있음: b");
    expect(unread).not.toContain("새 버전 26.12.07-6 있음: a");
    expect(await unreadCount(db, ids.owner)).toBe(1); // 새 버전(참고)은 세지 않음
  });

  it("참고 알림은 휴대폰을 깨우지 않는다(처음 값 '보통 이상')", async () => {
    await subscribeStaffPush(db, ids.owner, "https://push.example.com/o", null);
    await notifyUser(db, ids.owner, "새 버전 1 있음: x", "s1", "/settings/server");
    let sent = 0;
    const f = (async () => {
      sent++;
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    expect(await pushPending(db, new Date(), f)).toEqual({ users: 0, sent: 0 });
    expect(sent).toBe(0);
    const [n] = await db.select().from(notification).where(eq(notification.userId, ids.owner));
    expect(n.pushedAt).toBeTruthy();
  });

  it("기준은 대표만 바꾸고, 바꾸면 지난 알림에도 바로 맞는다", async () => {
    await notifyUser(db, ids.owner, "재고 부족: 클립", "st1", "/stock");
    expect(await unreadCount(db, ids.owner)).toBe(1);
    await expect(saveNotifyBasis(db, tech(), { infoWords: ["재고 부족"] }, "x")).rejects.toThrow("대표");
    await saveNotifyBasis(db, owner(), { infoWords: ["재고 부족"] }, "x");
    expect(await unreadCount(db, ids.owner)).toBe(0);
    await expect(saveNotifyBasis(db, owner(), { infoWords: ["재고 부족"] }, "x")).rejects.toThrow("바뀐 것이 없습니다");
    await resetNotifyBasis(db, owner());
    expect((await loadNotifyBasis(db)).infoWords).not.toContain("재고 부족");
  });
});

describe("마지막 것만 남김 정리", () => {
  it("규칙 전에 쌓인 새 버전 알림은 알림 화면을 열 때 가장 새 것만 안 읽음으로 남는다", async () => {
    const t0 = Date.now();
    for (let i = 1; i <= 3; i++) await db.insert(notification).values({ userId: ids.owner, title: `새 버전 v${i} 있음: x`, link: "/settings/server", createdAt: new Date(t0 - (10 - i) * 60_000) });
    await db.insert(notification).values({ userId: ids.owner, title: "견적 승인: ES-1", link: "/repairs/1" });
    const { tidyLatest } = await import("@/modules/platform/notify");
    expect(await tidyLatest(db, ids.owner)).toBe(2);
    const unread = (await mine(ids.owner)).filter((n) => !n.readAt).map((n) => n.title);
    expect(unread.sort()).toEqual(["견적 승인: ES-1", "새 버전 v3 있음: x"]);
    expect(await tidyLatest(db, ids.owner)).toBe(0);
  });
});
