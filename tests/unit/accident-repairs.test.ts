// 결과보고서 교환/판금 부위 체크(대표 2026-12-14): 진단에서 채우기·누르기·상품화 앱 보내기
import { describe, expect, it } from "vitest";
import { accDiff, accDiffText, accFromSp, accStart, accSuggest, accToggle, ACC_PARTS, DEFAULT_ACC_RULE } from "@/modules/repair/accident-repairs";
import { resultPatchBody } from "@/modules/partner/techbay";
import { accPlan } from "@/modules/repair/work-report-send";

describe("교환/판금 처음 값(진단 작업 체크)", () => {
  it("교환 → X, 판금 → W, 도장만·탈부착·작은 부품·수리 안 함은 없음", () => {
    const got = accSuggest([
      { part: "f_bumper", method: "replace", works: ["replace", "paint"] },
      { part: "l_f_door", method: "partial", works: ["sheet", "paint"] },
      { part: "l_r_door", method: "paint", works: ["paint"] },
      { part: "r_f_door", method: "detach", works: ["detach"] },
      { part: "hood", subPart: "molding", method: "replace", works: ["detach", "replace"] },
      { part: "roof", method: "none" },
      { part: "l_quarter", method: "partial" }, // 예전 줄(작업 칸 없음) → 수리 방법으로
    ]);
    expect(got).toEqual([
      { part: "bumper_front", repair: "exchange" },
      { part: "door_front_driver", repair: "weld" },
      { part: "fender_rear_driver", repair: "weld" },
    ]);
  });
  it("한 판에 교환·판금이 같이 있으면 교환, 설정 끄면 없음, 작은 부품 켜면 넣음", () => {
    const ds = [
      { part: "trunk", method: "partial", works: ["sheet", "paint"] },
      { part: "trunk", method: "replace", works: ["replace", "paint"] },
      { part: "r_sill", subPart: "garnish", method: "partial", works: ["sheet"] },
    ];
    expect(accSuggest(ds)).toEqual([{ part: "trunk_lid", repair: "exchange" }]);
    expect(accSuggest(ds, { ...DEFAULT_ACC_RULE, on: false })).toEqual([]);
    expect(accSuggest(ds, { ...DEFAULT_ACC_RULE, smallParts: true })).toContainEqual({ part: "side_sil_panel_passenger", repair: "weld" });
    expect(accSuggest(ds, { ...DEFAULT_ACC_RULE, exchange: false })).toEqual([{ part: "trunk_lid", repair: "weld" }]);
  });
  it("부위 15곳, 상품화 앱 이름과 짝", () => {
    expect(ACC_PARTS).toHaveLength(15);
    expect(new Set(ACC_PARTS.map((p) => p.sp)).size).toBe(15);
  });
});

describe("누르기·보일 값", () => {
  it("같은 것을 다시 누르면 빠지고, 다른 것은 바꾼다", () => {
    let l = accToggle([], "hood", "weld");
    expect(l).toEqual([{ part: "hood", repair: "weld" }]);
    l = accToggle(l, "hood", "exchange");
    expect(l).toEqual([{ part: "hood", repair: "exchange" }]);
    expect(accToggle(l, "hood", "exchange")).toEqual([]);
    expect(accToggle(l, "hood", null)).toEqual([]);
  });
  it("상품화 앱 값 읽기: 모르는 값은 버림", () => {
    expect(accFromSp([{ part: "hood", repair: "weld" }, { part: "x", repair: "paint" }, null, "a"])).toEqual([{ part: "hood", repair: "weld" }]);
    expect(accFromSp(undefined)).toEqual([]);
  });
  it("저장한 값 → 진단, 상품화 앱 값은 보이는 값으로 안 씀(대표 2026-12-14 우리 앱에 맞춤)", () => {
    const s = [{ part: "hood", repair: "weld" as const }];
    const sp = [{ part: "roof_panel", repair: "weld" as const }];
    const sg = [{ part: "trunk_lid", repair: "exchange" as const }];
    expect(accStart(s, sp, sg).from).toBe("saved");
    expect(accStart([], sp, sg)).toEqual({ list: [], from: "saved" });
    expect(accStart(null, sp, sg)).toEqual({ list: sg, from: "suggest" });
    expect(accStart(null, sp, [])).toEqual({ list: [], from: "suggest" });
    expect(accStart(null, [], []).from).toBe("none");
  });
  it("상품화 앱과 다른 부위 알림(232오2175: 진단엔 뒤휀다 판금만, 상품화엔 뒤도어도 W)", () => {
    const ours = [{ part: "bumper_front", repair: "exchange" as const }, { part: "fender_rear_driver", repair: "weld" as const }];
    const theirs = [...ours, { part: "door_rear_driver", repair: "weld" as const }];
    const d = accDiff(ours, theirs);
    expect(d).toEqual([{ part: "door_rear_driver", ours: null, theirs: "weld" }]);
    expect(accDiffText(d)).toBe("운전석 뒤 도어(상품화 W · 우리 없음)");
    expect(accDiff(ours, ours)).toEqual([]);
  });
});

describe("상품화 앱으로 보내기", () => {
  const det = (acc: unknown[]) => ({ revision: 3, result: { accident_repairs: acc }, groups: [{ type: "painting", items: [{ hash_id: "h1", result: null, result_memo: null, result_media_files: [] }] }] });
  it("우리 값을 주면 15부위는 우리 값, 그림에 없는 부위(필러 등)는 그쪽 값 그대로", () => {
    const d = det([{ part: "hood", repair: "weld" }, { part: "a_pillar_driver", repair: "weld" }]);
    expect(resultPatchBody(d, new Map()).result_accident_repairs).toEqual(d.result.accident_repairs);
    expect(resultPatchBody(d, new Map(), [{ part: "roof_panel", repair: "exchange" }]).result_accident_repairs).toEqual([
      { part: "roof_panel", repair: "exchange" },
      { part: "a_pillar_driver", repair: "weld" },
    ]);
  });
  it("보낼지: 같으면 안 보냄, 다르면 그쪽이 바꾼 값이어도 우리 값으로 고침", () => {
    const hood = [{ part: "hood", repair: "weld" as const }];
    const roof = [{ part: "roof_panel", repair: "weld" as const }];
    expect(accPlan(null, null, det(roof))).toEqual({ send: null, seen: null, kept: false });
    expect(accPlan(hood, null, det(hood))).toEqual({ send: null, seen: hood, kept: false });
    expect(accPlan(hood, null, det(roof))).toEqual({ send: hood, seen: hood, kept: false });
    expect(accPlan(hood, roof, det(roof))).toEqual({ send: hood, seen: hood, kept: false });
    expect(accPlan(hood, hood, det(roof))).toEqual({ send: hood, seen: hood, kept: false });
    // 우리가 모두 뺌 → 빈 값 보냄
    expect(accPlan([], hood, det(hood))).toEqual({ send: [], seen: [], kept: false });
  });
});

describe("판금/도색 묶음", () => {
  it("묶음이 있을 때만 painting, 모양을 모르면 비움", async () => {
    const { resultCounts } = await import("@/modules/partner/techbay");
    expect(resultCounts({ groups: [{ type: "painting", items: [] }] }).painting).toBe(true);
    expect(resultCounts({ groups: [{ type: "parts", items: [] }] }).painting).toBe(false);
    expect(resultCounts({}).painting).toBeUndefined();
  });
  it("판 진단의 교환이 작은 부품 교환 줄뿐이면 X가 아니라 판금 W(대표 2026-12-14 180두8049 가니쉬 교환)", () => {
    const d = { part: "r_r_door", method: "replace", works: ["detach", "sheet", "replace", "paint"] };
    expect(accSuggest([{ ...d, replaceSmallOnly: true }])).toEqual([{ part: "door_rear_passenger", repair: "weld" }]);
    expect(accSuggest([d])).toEqual([{ part: "door_rear_passenger", repair: "exchange" }]);
    expect(accSuggest([{ ...d, replaceSmallOnly: true }], { ...DEFAULT_ACC_RULE, smallParts: true })).toEqual([{ part: "door_rear_passenger", repair: "exchange" }]);
  });
});
