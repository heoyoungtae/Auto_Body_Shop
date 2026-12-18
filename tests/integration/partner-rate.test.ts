// 업체 단가표(테크베이 별도 단가) — 대표 결정 2026-12-01
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { customer, notification, repairOrder, roDamage, vehicle } from "@/db/schema";
import { updateBusiness, type BusinessInput } from "@/modules/customer/service";
import { createEstimate, getEstimate, rerateEstimate, rerateHint, saveEstimateHeader, saveLine, setSheetGrade } from "@/modules/repair/estimate";
import { saveGrade } from "@/modules/repair/sheet-grade";
import { DEFAULT_GRADE } from "@/modules/repair/sheet-grade-rules";
import { buildLines } from "@/modules/repair/estimate-rules";
import { defaultLaborTable } from "@/modules/repair/labor";
import { addPartnerItem, createPartnerTable, importPartnerSheet, partnerDefs, partnerSheet, ratePairs, rateContext, setPartnerRate, setSpotPct } from "@/modules/repair/partner-rate";
import { NO_RATE_NOTE, originOf, partnerWon, type PartnerRates } from "@/modules/repair/partner-rate-rules";
import { estimating } from "./flow";
import { seedShop, testDb } from "./db";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-01T01:00:00Z"); // 서울 2026-12-01
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

const biz: BusinessInput = { bizNo: "220-81-62517", contactName: "김과장", taxEmail: "", payTerm: "next_day", payDay: 10, creditLimitWon: null, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" };

/** 테크베이 업체 고객의 견적 대기 수리 건(앞범퍼 교환·왼쪽 앞도어 부분 판금) */
async function techbayRo(maker = "BMW") {
  const roId = await estimating(db, ids, now);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  await updateBusiness(db, ids.advisor, ro.customerId, "business", biz);
  await db.update(vehicle).set({ maker }).where(eq(vehicle.id, ro.vehicleId));
  return { roId, customerId: ro.customerId };
}

describe("업체 단가표 규칙", () => {
  it("제조사로 국산·수입을 가른다(쉐보레·르노는 국산)", () => {
    expect(originOf("현대")).toBe("dom");
    expect(originOf("쉐보레")).toBe("dom");
    expect(originOf("르노코리아")).toBe("dom");
    expect(originOf("KG모빌리티")).toBe("dom");
    expect(originOf("BMW")).toBe("imp");
    expect(originOf("벤츠")).toBe("imp");
    expect(originOf("기타")).toBeNull();
    expect(originOf("")).toBeNull();
  });

  it("업체 단가표 견적 줄: 고정 금액, 재료비 줄 없음, 등급 계수 없음, 판금은 부위×손상, 단가 없으면 0원+메모", () => {
    const p: PartnerRates = { customerId: "c", name: "테크베이", onDate: "2026-12-01", origin: "imp", values: { "PNT-door": 120_000, "SHT-door:crease": 70_000, "RR-bumper": 50_000, "PNT-bumper": 120_000 }, spotPct: 50 };
    const lines = buildLines(
      [
        { id: "a", part: "f_bumper", sizeCm: 30, method: "replace", calibrate: false },
        { id: "b", part: "l_f_door", sizeCm: 8, method: "partial", calibrate: false, crease: true, kind: "D" },
        { id: "c", part: "r_f_door", sizeCm: 8, method: "partial", calibrate: false, kind: "R" },
      ],
      defaultLaborTable(),
      "pearl",
      "general",
      null,
      p,
    );
    expect(lines.map((l) => [l.laborCode, l.laborWon])).toEqual([
      ["RR-bumper", 50_000],
      [null, 0],
      ["PNT-bumper", 120_000], // 펄이어도 계수 없음, 재료비 줄 없음
      ["SHT-door:crease", 70_000],
      ["PNT-door", 120_000],
      ["SHT-door:rust", 0],
      ["PNT-door", 120_000],
      // 앞도어 판금·도장 → 캐치/트림/미러 세트(대표 2026-12-16): 업체 단가표에 없으면 기본 공임 기준표 금액
      ["SET-catch-trim-mirror", 50_000],
      ["SET-catch-trim-mirror", 50_000],
    ]);
    expect(lines[5].note).toBe(NO_RATE_NOTE);
    // 금액은 업체 단가, 표준 시간은 공임 기준표 시간 항목(탈부착·판금) 그대로(대표 2026-12-18). 도장은 금액 항목이라 0
    expect(lines.filter((l) => /^(RR-|SHT-)/.test(l.laborCode ?? "")).every((l) => l.laborMinutes > 0)).toBe(true);
    expect(lines.filter((l) => /^PNT-/.test(l.laborCode ?? "")).every((l) => l.laborMinutes === 0)).toBe(true);
    expect(partnerWon("SPOT-door", p)).toBe(60_000); // 부분 도장 = 판 단가의 50%
  });
});

describe("업체 단가표(DB)", () => {
  it("테크베이 단가로 만들고, 견적은 입고일 단가·수입차 값으로 저절로 계산한다", async () => {
    const { roId, customerId } = await techbayRo("BMW");
    await expect(createPartnerTable(db, advisor(), customerId, true, now)).rejects.toThrow(/대표·회계/);
    await createPartnerTable(db, owner(), customerId, true, now);
    const pairs = await ratePairs(db, customerId, "2026-12-01");
    expect(pairs["PNT-door"]).toEqual({ dom: 100_000, imp: 120_000 });
    expect(pairs["RI-handle"]).toEqual({ dom: 20_000, imp: 30_000 });
    expect(pairs["P-001"]).toBeUndefined(); // 외캐치·트림은 기본 세트로 합침(대표 2026-12-16)
    expect(pairs["SET-catch-trim"]).toEqual({ dom: 30_000, imp: 30_000 });
    expect(pairs["SHT-door:dent"]).toEqual({ dom: 30_000, imp: 30_000 });
    const defs = await partnerDefs(db, customerId);
    expect(defs.some((d) => d.section === "업체 전용 항목")).toBe(false);
    expect(defs.find((d) => d.code === "SET-catch-trim")?.name).toBe("캐치/트림");
    expect(defs.some((d) => d.code.startsWith("MAT-") || d.code === "RATE")).toBe(false);

    const { id } = await createEstimate(db, advisor(), roId, now);
    const e = await getEstimate(db, id);
    expect(e.rateCustomerId).toBe(customerId);
    expect(e.origin).toBe("imp");
    expect(e.rateOn).toBe("2026-12-01");
    expect(e.rateLabel).toMatch(/업체 단가표: .*수입/);
    const byCode = Object.fromEntries(e.lines.filter((l) => l.laborCode).map((l) => [l.laborCode, l.laborWon]));
    expect(byCode["RR-bumper"]).toBe(50_000);
    expect(byCode["PNT-bumper"]).toBe(120_000);
    expect(byCode["SHT-door:dent"]).toBe(30_000);
    expect(byCode["PNT-door"]).toBe(120_000);
    expect(e.lines.some((l) => l.laborCode?.startsWith("MAT-"))).toBe(false);

    // 국산으로 바꾸면 그 단가로 다시 계산
    await saveEstimateHeader(db, advisor(), id, { kind: e.kind, paintGrade: "pearl", dueDate: "", note: "", registeredOn: "", origin: "dom" }, now);
    const e2 = await getEstimate(db, id);
    expect(e2.origin).toBe("dom");
    const by2 = Object.fromEntries(e2.lines.filter((l) => l.laborCode).map((l) => [l.laborCode, l.laborWon]));
    expect(by2["RR-bumper"]).toBe(30_000);
    expect(by2["PNT-door"]).toBe(100_000); // 펄로 바꿔도 등급 계수 없음

    // 업체 전용 항목을 고르면 업체 단가로 들어간다
    const own = await addPartnerItem(db, owner(), { customerId, section: "", name: "번호판 브래킷 탈부착", cat: "detach", dom: 15_000, imp: null }, now);
    await saveLine(db, advisor(), id, { payer: "general", category: "detach", name: "번호판 브래킷 탈부착", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: null, note: "", laborCode: own }, now);
    const e3 = await getEstimate(db, id);
    expect(e3.lines.find((l) => l.laborCode === own)?.laborWon).toBe(15_000);
  });

  it("테크베이 판금 줄: 처음 경 3만, 중·심을 고르면 금액이 바뀌고 다시 계산해도 남는다(대표 2026-12-09)", async () => {
    const { roId, customerId } = await techbayRo("현대");
    await createPartnerTable(db, owner(), customerId, true, now);
    const { id } = await createEstimate(db, advisor(), roId, now);
    const sheetLine = () => getEstimate(db, id).then((e) => e.lines.find((l) => l.laborCode?.startsWith("SHT-"))!);
    const l = await sheetLine();
    expect(l.laborWon).toBe(30_000);
    const r = await setSheetGrade(db, advisor(), id, l.id, "mid", null);
    expect(r).toMatchObject({ won: 50_000 });
    expect((await sheetLine()).laborWon).toBe(50_000);
    await expect(setSheetGrade(db, advisor(), id, l.id, "heavy", 200_000)).rejects.toThrow(/50,000~150,000/);
    await setSheetGrade(db, advisor(), id, l.id, "heavy", 80_000);
    expect((await sheetLine()).laborWon).toBe(80_000);
    const [d] = await db.select().from(roDamage).where(eq(roDamage.id, l.damageId!));
    expect([d.sheetGrade, d.sheetWon]).toEqual(["heavy", 80_000]);
    // 다시 계산해도 고른 단계 금액
    await rerateEstimate(db, advisor(), id, now);
    expect((await sheetLine()).laborWon).toBe(80_000);
    // 판금 줄이 아니면 거절
    const paint = (await getEstimate(db, id)).lines.find((x) => x.laborCode?.startsWith("PNT-"))!;
    await expect(setSheetGrade(db, advisor(), id, paint.id, "mid", null)).rejects.toThrow(/판금 줄/);
    // 업체 단가표 판금 칸 범위는 단계표에서 읽는다
    await saveGrade(db, owner(), { tiers: DEFAULT_GRADE.tiers.map((t) => (t.k === "heavy" ? { ...t, maxWon: 250_000 } : t)) });
    await setPartnerRate(db, acct(), { customerId, code: "SHT-door:dent", dom: 200_000, imp: null, effectiveFrom: "2026-12-01", reason: "x" }, now);
  });

  it("단가를 바꿔도 이미 만든 견적은 그대로(소급 없음), 시행일은 오늘 이후, 회계가 바꾸면 대표 알림", async () => {
    const { roId, customerId } = await techbayRo("현대");
    await createPartnerTable(db, owner(), customerId, true, now);
    const { id } = await createEstimate(db, advisor(), roId, now);
    const before = (await getEstimate(db, id)).totalWon;
    await expect(setPartnerRate(db, acct(), { customerId, code: "PNT-door", dom: 110_000, imp: 130_000, effectiveFrom: "2026-11-30", reason: "인상" }, now)).rejects.toThrow(/오늘 이후/);
    await expect(setPartnerRate(db, acct(), { customerId, code: "SHT-door:dent", dom: 200_000, imp: null, effectiveFrom: "2026-12-01", reason: "x" }, now)).rejects.toThrow(/범위 밖/);
    await setPartnerRate(db, acct(), { customerId, code: "PNT-door", dom: 110_000, imp: null, effectiveFrom: "2026-12-01", reason: "인상 통보" }, now);
    expect((await ratePairs(db, customerId, "2026-12-01"))["PNT-door"]).toEqual({ dom: 110_000, imp: 110_000 });
    const notes = await db.select().from(notification).where(eq(notification.userId, ids.owner));
    expect(notes.some((n) => /업체 단가표 바뀜/.test(n.title))).toBe(true);
    // 이미 만든 견적은 그 자리 그대로
    expect((await getEstimate(db, id)).totalWon).toBe(before);
    // 부분 도장 비율·업체 전용 항목
    await setSpotPct(db, owner(), customerId, 60, now);
    const code = await addPartnerItem(db, owner(), { customerId, section: "", name: "번호판 탈부착", cat: "detach", dom: 10_000, imp: null }, now);
    expect(code).toBe("P-001");
  });

  it("보험 건은 업체 단가표를 쓰지 않고, 단가표가 나중에 생기면 다시 계산 단추로 맞춘다", async () => {
    const { roId, customerId } = await techbayRo("BMW");
    const { id } = await createEstimate(db, advisor(), roId, now);
    expect((await getEstimate(db, id)).rateLabel).toBe("기본 공임 기준표");
    await createPartnerTable(db, owner(), customerId, true, now);
    const e = await getEstimate(db, id);
    expect((await rerateHint(db, e, now)).differs).toBe(true);
    await rerateEstimate(db, advisor(), id, now);
    const e2 = await getEstimate(db, id);
    expect(e2.rateCustomerId).toBe(customerId);
    expect(e2.lines.some((l) => l.laborCode?.startsWith("MAT-"))).toBe(false);
    expect(e2.lines.find((l) => l.laborCode === "PNT-door")?.laborWon).toBe(120_000);
    expect(e2.lines.filter((l) => l.category === "part")).toHaveLength(1); // 부품 줄은 그대로
    // 보험 건
    await db.update(repairOrder).set({ insurance: "own", insurer: "삼성화재" }).where(eq(repairOrder.id, roId));
    expect((await rateContext(db, roId, now)).partner).toBeNull();
  });

  it("엑셀로 내려받아 고쳐 올리면 바뀐 줄만 바뀐다", async () => {
    const { customerId } = await techbayRo("BMW");
    await createPartnerTable(db, owner(), customerId, true, now);
    const { file } = await partnerSheet(db, customerId, "2026-12-01");
    expect(file.subarray(0, 2).toString()).toBe("PK");
    const csv = ["코드,구분,항목,국산(원),수입(원)", "PNT-door,도장,도어,100000,125000", "RI-bumper,탈부착,범퍼,,", "XX-1,?,?,1,1"].join("\n");
    const r = await importPartnerSheet(db, owner(), customerId, { bytes: new TextEncoder().encode(csv), fileName: "a.csv" }, "2026-12-02", "엑셀 갱신", now);
    expect(r.changed).toBe(1);
    expect(r.skipped).toEqual(["XX-1(없는 코드)"]);
    expect((await ratePairs(db, customerId, "2026-12-01"))["PNT-door"]).toEqual({ dom: 100_000, imp: 120_000 }); // 시행 전
    expect((await ratePairs(db, customerId, "2026-12-02"))["PNT-door"]).toEqual({ dom: 100_000, imp: 125_000 });
  });

  it("업체 고객이 아니면 단가표를 만들 수 없다", async () => {
    const roId = await estimating(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    await expect(createPartnerTable(db, owner(), ro.customerId, false, now)).rejects.toThrow(/업체 고객만/);
    void roDamage;
    void customer;
  });
});
