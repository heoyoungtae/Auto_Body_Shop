// 일용근로자(대표 2026-12-23 '추천대로 진행'): 등록(최저임금·주민번호 암호화)·근무 넣기(며칠·휴게·원천징수)·지급·신고 자료·권한
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { bankTx, dailyWork, dailyWorker } from "@/db/schema";
import { buildJournal } from "@/modules/acct/journal";
import { runMatching } from "@/modules/bank/service";
import { cashbook } from "@/modules/money/cashbook";
import { addDailyWork, dailyMonth, dailyReport, dailyWorkerDetail, listDailyWorkers, markDailyMust, markDailyPaid, removeDailyWork, saveDailyWorker, unmarkDailyPaid, type DailyWorkerInput } from "@/modules/staff/daily";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const input = (o: Partial<DailyWorkerInput> = {}): DailyWorkerInput => ({
  name: "김일용",
  phone: "010-1111-2222",
  rrn: "900101-1234567",
  address: "",
  bank: "",
  account: "",
  holder: "",
  hiredOn: "2026-12-01",
  job: "",
  jobCode: "",
  payType: "daily",
  payAmount: 200_000,
  workStart: "09:00",
  workEnd: "18:00",
  breakStart: "12:00",
  breakEnd: "13:00",
  helps: ["putty", "paint"],
  note: "",
  ...o,
});

describe("일용근로자", () => {
  it("등록: 주민번호는 암호화, 목록엔 가린 값, 최저임금 미만은 막음", async () => {
    const id = await saveDailyWorker(db, owner(), input());
    const [row] = await db.select().from(dailyWorker).where(eq(dailyWorker.id, id));
    expect(row.rrnEnc).not.toContain("900101");
    expect(row.job).toBe("작업 보조");
    const [v] = await listDailyWorkers(db, owner());
    expect(v.rrnMasked).toMatch(/^900101-1\*+$/);
    await expect(saveDailyWorker(db, owner(), input({ payAmount: 50_000 }))).rejects.toThrow(/최저임금/);
    await expect(saveDailyWorker(db, tech(), input())).rejects.toThrow();
  });

  it("근무 넣기: 며칠 한 번에, 일당·원천징수, 지급하면 못 지움, 신고 자료", async () => {
    const id = await saveDailyWorker(db, owner(), input());
    const r = await addDailyWork(db, owner(), { workerId: id, from: "2026-12-14", to: "2026-12-15", workStart: "09:00", workEnd: "18:00", helps: ["paint"], note: "" }, new Date("2026-12-15T09:00:00Z"));
    expect(r.days).toBe(2);
    const rows = await db.select().from(dailyWork).where(eq(dailyWork.workerId, id));
    expect(rows).toHaveLength(2);
    const d = rows[0];
    expect(d.minutes).toBeGreaterThan(0);
    expect(d.gross).toBeGreaterThan(0);
    expect(d.net).toBeLessThanOrEqual(d.gross);
    const m = await dailyMonth(db, owner(), "2026-12");
    expect(m.rows.length).toBe(2);
    await markDailyPaid(db, owner(), [d.id]);
    await expect(removeDailyWork(db, owner(), d.id)).rejects.toThrow(/지급/);
    await removeDailyWork(db, owner(), rows[1].id);
    const rep = await dailyReport(db, owner(), "2026-12");
    expect(rep).toHaveLength(1);
    expect(rep[0].rrn).toBe("900101-1234567");
    expect(rep[0].days).toBe(1);
    await expect(dailyReport(db, tech(), "2026-12")).rejects.toThrow();
  });

  it("31일 넘게 한 번에 넣지 않음", async () => {
    const id = await saveDailyWorker(db, owner(), input());
    await expect(addDailyWork(db, owner(), { workerId: id, from: "2026-11-01", to: "2026-12-05", workStart: "09:00", workEnd: "18:00", helps: ["paint"], note: "" }, new Date("2026-12-15T09:00:00Z"))).rejects.toThrow(/31일/);
  });

  it("꼭 할 일: 서명 받음·체류자격 확인 표시", async () => {
    const id = await saveDailyWorker(db, owner(), input({ foreigner: true }));
    let d = await dailyWorkerDetail(db, owner(), id);
    expect(d.musts.find((m) => m.key === "contract")?.state).toBe("todo");
    expect(d.musts.find((m) => m.key === "stay")?.state).toBe("todo");
    await markDailyMust(db, owner(), id, "contract", "2026-12-23");
    await markDailyMust(db, owner(), id, "stay", "2026-12-23");
    d = await dailyWorkerDetail(db, owner(), id);
    expect(d.musts.find((m) => m.key === "contract")?.state).toBe("done");
    expect(d.musts.find((m) => m.key === "stay")?.state).toBe("done");
    const other = await saveDailyWorker(db, owner(), input({ name: "박일용", rrn: "910101-1234567" }));
    await expect(markDailyMust(db, owner(), other, "stay", "2026-12-23")).rejects.toThrow(/외국인/);
    await expect(markDailyMust(db, tech(), id, "contract", "2026-12-23")).rejects.toThrow();
  });

  it("지급 표시하면 장부(잡급·복리후생비·예수금·보통예금/현금)·입출금·통장 잇기, 지급 취소하면 빠짐", async () => {
    const id = await saveDailyWorker(db, owner(), input());
    await addDailyWork(db, owner(), { workerId: id, from: "2026-12-14", to: "2026-12-15", workStart: "09:00", workEnd: "18:00", helps: ["paint"], note: "" }, new Date("2026-12-15T09:00:00Z"));
    const rows = await db.select().from(dailyWork).where(eq(dailyWork.workerId, id));
    expect(rows.every((r) => r.insEmployer != null)).toBe(true);
    const paidAt = new Date("2026-12-16T01:00:00Z");
    // 하루는 계좌 이체, 하루는 현금
    await markDailyPaid(db, owner(), [rows[0].id], paidAt, "transfer");
    await markDailyPaid(db, owner(), [rows[1].id], paidAt, "cash");
    const es = (await buildJournal(db, "2026-12-31")).filter((e) => e.src === "daily");
    expect(es).toHaveLength(2);
    for (const e of es) {
      expect(e.on).toBe("2026-12-16");
      expect(e.lines.reduce((t, l) => t + l.dr, 0)).toBe(e.lines.reduce((t, l) => t + l.cr, 0));
      expect(e.lines.find((l) => l.code === "805")?.dr).toBeGreaterThan(0);
    }
    const bank = es.find((e) => !e.memo.includes("현금"))!;
    const cash = es.find((e) => e.memo.includes("현금"))!;
    expect(bank.lines.find((l) => l.code === "103")?.cr).toBe(rows[0].net);
    expect(cash.lines.find((l) => l.code === "101")?.cr).toBe(rows[1].net);
    const cb = (await cashbook(db, "2026-12-01", "2026-12-31")).filter((r) => r.kind === "daily");
    expect(cb.map((r) => r.amountWon).sort()).toEqual([rows[0].net, rows[1].net].sort());
    // 통장 출금(이름·금액·날짜 맞음)은 저절로 이어진다
    await db.insert(bankTx).values({ kind: "out", on: "2026-12-16", amountWon: rows[0].net, party: "김일용", source: "sms", dedupeKey: "t1" });
    await runMatching(db, new Date("2026-12-17T01:00:00Z"));
    const [t] = await db.select().from(bankTx);
    expect(t).toMatchObject({ matchKind: "daily", matchId: `${id}:2026-12-16` });
    // 지급 취소: 장부에서 빠지고 통장 연결도 풀림
    await expect(unmarkDailyPaid(db, tech(), rows[0].id)).rejects.toThrow();
    await unmarkDailyPaid(db, owner(), rows[0].id);
    expect((await buildJournal(db, "2026-12-31")).filter((e) => e.src === "daily")).toHaveLength(1);
    expect((await db.select().from(bankTx))[0].matchKind).toBeNull();
  });
});
