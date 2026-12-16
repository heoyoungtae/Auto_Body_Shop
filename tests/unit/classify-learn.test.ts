// 고친 기록으로 자동 분류 배우기(대표 결정 2026-12-07)
import { describe, expect, it } from "vitest";
import { DEFAULT_LEARN, entryState, learnEst, learnOne, normLearn, pickEst, pickOne, replayEst, replayOne, type Sample, SEP, textKey } from "@/modules/learn/classify-learn";
import { cellOfLabel, outcomeKey, reqSuggestions } from "@/modules/learn/classify-learn-store";
import { chooseWorkplace } from "@/modules/platform/branch";

const s = (key: string, ans: string, at: string, rule = "R"): Sample => ({ key, keyLabel: key, ans, label: ans, at, rule });

describe("세기", () => {
  it("문장 꼴은 띄어쓰기·문장부호를 무시한다", () => {
    expect(textKey("앞 범퍼, 스크래치 - 도색")).toBe(textKey("앞범퍼 스크래치-도색"));
  });
  it("규칙과 다른 답이 많은 꼴만 남기고, 몇 번 중 몇 번인지 센다", () => {
    const e = learnOne([s("a", "X", "1"), s("a", "X", "2"), s("a", "R", "3"), s("b", "R", "1"), s("b", "R", "2")]);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ key: "a", ans: "X", n: 3, hit: 2 });
  });
  it("기준(몇 번 이상·몇 % 이상)을 넘어야 쓰고, 끔·고정이 먼저다", () => {
    const cfg = { ...DEFAULT_LEARN, learned: { ...DEFAULT_LEARN.learned, req: learnOne([s("a", "X", "1"), s("a", "X", "2"), s("a", "X", "3"), s("a", "R", "4")]) } };
    expect(pickOne(cfg, "req", "a")).toBeNull(); // 3/4 = 75% < 80%
    expect(pickOne({ ...cfg, pct: 75 }, "req", "a")?.ans).toBe("X");
    expect(pickOne({ ...cfg, pct: 75, ov: { "req:a": { off: true } } }, "req", "a")).toBeNull();
    expect(pickOne({ ...cfg, ov: { "req:a": { fix: "X" } } }, "req", "a")).toMatchObject({ ans: "X", fixed: true });
    // 종류를 꺼도 고정한 줄은 쓴다
    expect(entryState({ ...cfg, pct: 75, on: { ...cfg.on, req: false } }, "req", cfg.learned.req[0]).state).toBe("low");
  });
  it("설정 값을 다듬는다", () => {
    const c = normLearn({ min: 0, pct: 20, on: { cat: false }, ov: { "cat:x": { fix: "sheet" }, "cat:y": {} } });
    expect(c.min).toBe(1);
    expect(c.pct).toBe(50);
    expect(c.on.cat).toBe(false);
    expect(Object.keys(c.ov)).toEqual(["cat:x"]);
  });
});

describe("요청별 견적 줄", () => {
  const e = (at: string, ks: string[]) => ({ key: "q", keyLabel: "앞범퍼 긁힘 - 도색", at, tpls: ks.map((k) => ({ k, label: k, payload: { name: k } })) });
  it("요청마다 함께 넣은 줄을 세어 후보로 낸다", () => {
    const samples = [e("1", ["c:PNT-f_bumper", "c:RR-f_bumper"]), e("2", ["c:PNT-f_bumper", "c:RR-f_bumper"]), e("3", ["c:PNT-f_bumper"])];
    const learned = learnEst(samples);
    const cfg = { ...DEFAULT_LEARN, learned: { ...DEFAULT_LEARN.learned, est: learned } };
    expect(pickEst(cfg, "q").map((p) => p.ans)).toEqual(["c:PNT-f_bumper"]); // RR 2/3 = 67%
    expect(pickEst({ ...cfg, pct: 60 }, "q").map((p) => p.ans).sort()).toEqual(["c:PNT-f_bumper", "c:RR-f_bumper"]);
    expect(learned.find((x) => x.ans === "c:RR-f_bumper")?.key).toBe(`q${SEP}c:RR-f_bumper`);
    const r = replayEst([...samples, e("4", ["c:PNT-f_bumper", "c:RR-f_bumper"])], 3, 80);
    expect(r).toMatchObject({ total: 4, suggested: 1, right: 1 });
  });
});

describe("지난 기록으로 재 보기", () => {
  it("그 앞 기록만으로 배운 답을 쓰고, 규칙만 썼을 때와 견준다", () => {
    const r = replayOne([s("a", "X", "1"), s("a", "X", "2"), s("a", "X", "3"), s("a", "X", "4"), s("a", "R", "5")], 3, 80);
    // 4번째부터 배운 답 X: 4번째 맞음, 5번째(R) 틀림
    expect(r).toEqual({ total: 5, rule: 1, withLearn: 1, suggested: 2, right: 1 });
  });
});

describe("① 요청 문장 읽기 추천", () => {
  it("배운 답으로 풀어 기본 풀이와 다를 때만 채운다", () => {
    const items = [{ type: "외판", content: "앞범퍼 하단 긁힘 - 정비" }, { type: "외판", content: "운전석 앞도어 긁힘 - 도색" }];
    const learned = { "앞범퍼하단긁힘-정비": { ans: "x", label: "", payload: { method: "paint" }, n: 4, hit: 4, fixed: false }, "운전석앞도어긁힘-도색": { ans: "x", label: "", payload: {}, n: 4, hit: 4, fixed: false } } as Record<string, { ans: string; label: string; payload: unknown; n: number; hit: number; fixed: boolean }>;
    const out = reqSuggestions(DEFAULT_LEARN, items, [], undefined, null, (k) => learned[k] ?? null);
    expect(Object.keys(out)).toEqual(["1"]);
    expect(out[1].d).toEqual({ method: "paint" });
    expect(out[1].label).toContain("도장만");
    expect(outcomeKey({ skip: true, method: null, items: [] })).toBe("skip");
  });
});

describe("④ 작업 자리", () => {
  it("예전 감사 기록의 칸 이름에서 작업·파츠를 읽는다", () => {
    expect(cellOfLabel("앞범퍼 판금·용접")).toEqual({ process: "sheet", part: "앞범퍼" });
    expect(cellOfLabel("판금·용접")).toEqual({ process: "sheet", part: null });
    expect(cellOfLabel("앞범퍼 판금")).toEqual({ process: "sheet", part: "앞범퍼" });
    expect(cellOfLabel("없는 칸")).toBeNull();
  });
  it("배운 자리가 비어 있으면 앞 공정 자리보다 먼저, 꽉 찼으면 원래대로", () => {
    const wps = [
      { id: "b1", kind: "paint" as const, bays: 1, sortOrder: 1, name: "부스1" },
      { id: "b2", kind: "paint" as const, bays: 1, sortOrder: 2, name: "부스2" },
    ];
    const kinds = { paint: ["paint"] } as never;
    expect(chooseWorkplace("paint", wps, new Map(), "b1", kinds, "b2")).toBe("b2");
    expect(chooseWorkplace("paint", wps, new Map([["b2", 1]]), "b1", kinds, "b2")).toBe("b1");
    expect(chooseWorkplace("paint", wps, new Map(), "b1", kinds)).toBe("b1");
  });
});
