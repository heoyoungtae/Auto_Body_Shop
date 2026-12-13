import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { notification } from "@/db/schema";
import { createDraft, submit, withdrawAndDiscard } from "@/modules/approval/service";
import { notifyStuckDrafts, stuckDrafts } from "@/modules/approval/stuck";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});

// 만든 시각은 DB 기본값(지금)이라 '10분 넘게 지난' 시점을 1시간 뒤로 잡는다
const later = () => new Date(Date.now() + 60 * 60 * 1000);
const leave = (drafterId: string, data: Record<string, unknown> = {}) =>
  createDraft(db, { formCode: "F-11-04", title: "출퇴근 정정 2026-12-02", data: { leaveKind: "punch_fix", fromDate: "2026-12-02", ...data }, drafterId });

describe("결재에 올라가지 못한 임시저장 문서(대표 2026-12-13)", () => {
  it("만들기만 된 문서만 찾고, 올린 문서·연장근무 지시·회수 뒤 문서·방금 만든 문서는 뺀다", async () => {
    const stuck = await leave(ids.tech1);
    const sent = await leave(ids.tech2);
    await submit(db, sent.id, ids.tech2);
    await leave(ids.tech2, { orderedBy: ids.manager });
    const w = await createDraft(db, { formCode: "F-Q-05", title: "개정", data: { body: "x" }, drafterId: ids.advisor });
    await submit(db, w.id, ids.advisor);
    expect((await stuckDrafts(db, later())).map((d) => d.id)).toEqual([stuck.id]);
    expect(await stuckDrafts(db, new Date())).toEqual([]);
  });

  it("쓴 사람(작업자라도)에게 한 번만 알리고, 올리면 더는 찾지 않는다", async () => {
    const d = await leave(ids.tech1);
    expect(await notifyStuckDrafts(db, later())).toBe(1);
    await notifyStuckDrafts(db, later());
    const notes = await db.select().from(notification).where(eq(notification.userId, ids.tech1));
    expect(notes.filter((n) => n.title.startsWith("결재에 올리지 못한 문서")).length).toBe(1);
    expect(notes[0].link).toBe(`/approvals/${d.id}`);
    await submit(db, d.id, ids.tech1);
    expect(await stuckDrafts(db, later())).toEqual([]);
  });

  it("버린 문서는 찾지 않는다", async () => {
    const d = await leave(ids.tech1);
    expect((await withdrawAndDiscard(db, d.id, ids.tech1)).status).toBe("discarded");
    expect(await stuckDrafts(db, later())).toEqual([]);
  });
});
