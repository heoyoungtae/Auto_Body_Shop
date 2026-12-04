// 설정 › 품질·안전 기준(5묶음): 5S 구역 이름·일일 점검 항목, 설문 문항, 기본 보호구, 품질·안전 숫자는 정책값
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { eq } from "drizzle-orm";
import { policySetting, suggestion } from "@/db/schema";
import { submitSuggestion } from "@/modules/equipment/suggestion";
import { defaultPolicy, type PolicyKey } from "@/modules/platform/policy";
import { DEFAULT_QUALITY_BASIS, normQualityBasis, zoneLabel } from "@/modules/quality/quality-basis";
import { loadQualityBasis, qualityBasisHistory, resetQualityBasis, revertQualityBasis, saveDailyItems, savePpe, saveSurveyTexts, saveZoneNames } from "@/modules/quality/quality-basis-store";
import { listZones, recordDaily } from "@/modules/quality/five-s";
import { DAILY_ITEMS, FIVE_S_ZONES } from "@/modules/quality/rules";
import { SURVEY_QUESTIONS } from "@/modules/cs/rules";
import { PPE_BY_CATEGORY } from "@/modules/safety/rules";
import { hazardTone } from "@/modules/safety/rules";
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
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const setPolicy = (key: PolicyKey, value: number) => db.insert(policySetting).values({ key, value, effectiveFrom: "2000-01-02", reason: "시험", changedBy: ids.owner });

describe("품질·안전 기준", () => {
  it("처음 값은 지금까지 앱에 있던 값", async () => {
    const qb = await loadQualityBasis(db);
    expect(qb).toEqual(DEFAULT_QUALITY_BASIS);
    expect(qb.zones).toEqual(FIVE_S_ZONES);
    expect(qb.daily).toEqual([...DAILY_ITEMS]);
    expect(qb.survey).toEqual(SURVEY_QUESTIONS.map((q) => q.q));
    expect(qb.ppe["퍼티"]).toEqual(PPE_BY_CATEGORY["퍼티"]);
    expect(zoneLabel(qb, "C")).toBe("C 도장 부스");
    const p = defaultPolicy();
    expect([p["nc.due_five_s"], p["nc.due_inspect"], p["nc.due_equipment"], p["qms.goal_miss_months"], p["qms.goal_snapshot_day"], p["qms.goal_overrun_pct"], p["qms.doc_review_days"], p["qms.corr_due_days"], p["survey.open_days"], p["survey.repeat_per_quarter"], p["risk.ha_measure_score"], p["risk.inc_report_hours"], p["proposal.reply_days"]]).toEqual([14, 7, 14, 2, 5, 10, 365, 7, 30, 3, 4, 24, 14]);
    expect(hazardTone(4)).toBe("warn");
    expect(hazardTone(4, 5)).toBe("ok");
  });

  it("구역 이름을 바꾸면 5S 구역 표도 같은 이름", async () => {
    await expect(saveZoneNames(db, boss(), { A: "판금실" })).rejects.toThrow(/대표/);
    await listZones(db);
    await saveZoneNames(db, owner(), { A: "판금실" }, now);
    expect((await loadQualityBasis(db)).zones.A).toBe("판금실");
    expect((await listZones(db)).find((z) => z.code === "A")?.name).toBe("판금실");
    await expect(saveZoneNames(db, owner(), { A: " " }, later(1))).rejects.toThrow(/비울 수 없/);
    const hs = await qualityBasisHistory(db);
    await revertQualityBasis(db, owner(), hs[0].at, later(2));
    expect((await listZones(db)).find((z) => z.code === "A")?.name).toBe("판금");
  });

  it("일일 점검 항목을 바꾸면 다음 점검이 그 항목을 쓴다", async () => {
    await saveDailyItems(db, owner(), "통로 비움\n공구 제자리\n통로 비움\n\n", now);
    expect((await loadQualityBasis(db)).daily).toEqual(["통로 비움", "공구 제자리"]);
    await expect(recordDaily(db, boss(), "A", { results: [true, true, true] }, now)).rejects.toThrow(/모두/);
    await recordDaily(db, boss(), "A", { results: [true, true] }, now);
    await expect(saveDailyItems(db, owner(), "", later(1))).rejects.toThrow(/한 개 이상/);
    await resetQualityBasis(db, owner(), "daily", later(2));
    expect((await loadQualityBasis(db)).daily).toEqual([...DAILY_ITEMS]);
  });

  it("설문 문항 글·기본 보호구를 고친다", async () => {
    const texts = [...DEFAULT_QUALITY_BASIS.survey];
    texts[0] = "색상과 마감이 마음에 드십니까?";
    await saveSurveyTexts(db, owner(), texts, now);
    expect((await loadQualityBasis(db)).survey[0]).toBe("색상과 마감이 마음에 드십니까?");
    await expect(saveSurveyTexts(db, owner(), texts, later(1))).rejects.toThrow(/바뀐 것이 없습니다/);
    await savePpe(db, owner(), { 퍼티: ["방진 마스크", "보안경", "없는 보호구"] }, later(2));
    expect((await loadQualityBasis(db)).ppe["퍼티"]).toEqual(["방진 마스크", "보안경"]);
    await expect(savePpe(db, owner(), { 없는분류: [] }, later(3))).rejects.toThrow(/분류/);
    // 깨진 값은 처음 값으로 읽는다
    expect(normQualityBasis({ daily: [], survey: ["", 3] }).daily).toEqual([...DAILY_ITEMS]);
    expect(normQualityBasis({ survey: ["", 3] }).survey).toEqual(DEFAULT_QUALITY_BASIS.survey);
  });

  it("숫자 기준은 정책값을 따른다", async () => {
    await setPolicy("proposal.reply_days", 21);
    const { id } = await submitSuggestion(db, boss(), { title: "공구 걸이", area: "", problem: "공구가 흩어짐", proposal: "걸이를 단다", effect: "" }, now);
    const [sg] = await db.select().from(suggestion).where(eq(suggestion.id, id));
    expect(sg.replyDue).toBe("2026-11-30");
  });
});
