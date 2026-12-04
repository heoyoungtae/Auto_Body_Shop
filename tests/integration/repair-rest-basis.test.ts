// 6묶음(고객·수리 나머지): 구분·차형 낱말은 설정 › 견적 기준, 보험 청구 기한·링크 기한·사진 수 등은 정책값, 소모품 주기는 설정 › 내 차 수첩
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { policySetting } from "@/db/schema";
import { defaultPolicy, type PolicyKey } from "@/modules/platform/policy";
import { bodyGuess, DEFAULT_BODY_WORDS } from "@/modules/repair/body-map";
import { claimDeadlines, claimDaysOf } from "@/modules/repair/claim-rules";
import { DEFAULT_CAT_WORDS, normBasis } from "@/modules/repair/estimate-basis";
import { loadBasis, resetBasis, saveWordSets } from "@/modules/repair/estimate-basis-store";
import { ruleCategory } from "@/modules/repair/line-recategorize";
import { overrunOf } from "@/modules/repair/estimate-rules";
import { carbookConfig, saveCarbookConfig } from "@/modules/carbook/service";
import { DEFAULT_ITEM_INTERVALS, mileageGuess } from "@/modules/carbook/rules";
import { notUsedYet, NOT_USED_YET } from "@/modules/platform/policy-meta";
import { workedMinutes } from "@/modules/staff/punch";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-09T01:00:00Z");
const later = (m: number) => new Date(now.getTime() + m * 1000);
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const setPolicy = (key: PolicyKey, value: number) => db.insert(policySetting).values({ key, value, effectiveFrom: "2000-01-02", reason: "시험", changedBy: ids.owner });

describe("고객·수리 나머지 기준", () => {
  it("처음 값은 지금까지 앱에 있던 값", async () => {
    const b = await loadBasis(db);
    expect(b.catWords).toEqual(DEFAULT_CAT_WORDS);
    expect(b.bodyWords).toEqual(DEFAULT_BODY_WORDS);
    const p = defaultPolicy();
    expect([p["insurance.request_business_days"], p["insurance.claim_business_days"], p["insurance.dunning_days"], p["consult.consent_link_days"], p["carbook.link_days"], p["carbook.km_per_day"], p["diagnosis.damage_photo_max"], p["supplier.nts_fresh_days"], p["stock.quote_similar_pct"]]).toEqual([1, 3, 30, 3, 90, 40, 6, 7, 72]);
    expect(notUsedYet("insurance.dunning_days")).toBe(false);
    expect((await carbookConfig(db)).items).toEqual(DEFAULT_ITEM_INTERVALS);
    expect(DEFAULT_ITEM_INTERVALS.oil).toEqual({ km: 10000, months: 12 });
  });

  it("차형 낱말을 바꾸면 그 낱말로 짐작한다", async () => {
    expect(bodyGuess("아이오닉 6")).toBeNull();
    expect(bodyGuess("BMW X5 M")).toBe("suv");
    expect(bodyGuess("X50")).toBeNull();
    await saveWordSets(db, owner(), "bodyWords", { suv: [...DEFAULT_BODY_WORDS.suv, "오로라"].join(", ") }, now);
    const b = await loadBasis(db);
    expect(bodyGuess("오로라 1", b.bodyWords)).toBe("suv");
    expect(bodyGuess("오로라 1")).toBeNull();
    await resetBasis(db, owner(), "words", later(1));
    expect((await loadBasis(db)).bodyWords).toEqual(DEFAULT_BODY_WORDS);
  });

  it("구분 낱말로 손으로 적은 줄을 나눈다", async () => {
    const line = (name: string) => ({ category: "etc", laborCode: null, name });
    expect(ruleCategory(line("범퍼 재조립"))).toBe("detach");
    await saveWordSets(db, owner(), "catWords", { detach: "탈부착", etc: "외주, 보정, 탁송, 세차, 재조립" }, now);
    const { catWords } = await loadBasis(db);
    expect(ruleCategory(line("범퍼 재조립"), null, undefined, catWords)).toBe("etc");
    await expect(saveWordSets(db, owner(), "catWords", { 없는것: "x" }, later(1))).rejects.toThrow(/묶음/);
    expect(normBasis({ catWords: { detach: "" } }).catWords.detach).toEqual([]);
  });

  it("보험 청구 기한은 정책값", async () => {
    await setPolicy("insurance.dunning_days", 20);
    const p = (await import("@/modules/platform/policy")).loadPolicy;
    const d = claimDeadlines({ inDate: "2026-11-02", claimedDate: "2026-11-02" }, undefined, claimDaysOf(await p(db, "2026-11-09")));
    expect(d.dunFrom).toBe("2026-11-22");
    expect(d.dunDays).toBe(20);
  });

  it("안 쓰던 정책값을 앱이 쓴다(대표 2026-12-04 '앱이 쓰도록 연결')", async () => {
    expect([...NOT_USED_YET]).toEqual([]);
    // 견적 초과 허용: 변경 견적이 앞 승인보다 늘어난 비율과 허용 넘음(재승인은 그대로)
    expect(overrunOf(100000, 100000, 0)).toMatchObject({ diff: 0, over: false });
    expect(overrunOf(100000, 100001, 0)).toMatchObject({ over: true });
    expect(overrunOf(100000, 110000, 10)).toMatchObject({ diff: 10000, pct: 10, over: false });
    expect(overrunOf(100000, 110001, 10)).toMatchObject({ over: true });
    expect(overrunOf(100000, 90000, 0)).toMatchObject({ diff: -10000, pct: -10, over: false });
    expect(workedMinutes({ from: 8 * 60, to: 18 * 60 })).toBe(540);
    expect(workedMinutes({ from: 9 * 60, to: 14 * 60 })).toBe(270);
  });

  it("소모품 주기·하루 주행거리", async () => {
    expect(mileageGuess([{ on: "2026-11-01", km: 1000 }], "2026-11-11", 100)?.km).toBe(2000);
    await saveCarbookConfig(db, owner(), { enabled: true, notice: "", hours: "", items: { oil: { km: "8,000", months: "" } } }, now);
    const items = (await carbookConfig(db)).items;
    expect(items.oil).toEqual({ km: 8000, months: null });
    expect(items.tire).toEqual(DEFAULT_ITEM_INTERVALS.tire);
  });
});
