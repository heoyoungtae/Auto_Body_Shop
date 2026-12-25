import { describe, expect, it } from "vitest";
import { applyWords, isWorkRequest, checkCount, checkText, methodIn, parseLine, parseOrderItems, resolveCheck, wordFrom, zonesOfCheck } from "@/modules/partner/techbay-items";

const p = (s: string) => parseLine(1, "외판", s);

describe("테크베이 작업 항목 풀이", () => {
  it("한 줄의 여러 부위를 나누고 좌우를 쉼표 뒤로 잇는다", () => {
    const r = p("좌측 앞도어, 뒷도어 판금 도색");
    expect(r.items.map((i) => i.part)).toEqual(["l_f_door", "l_r_door"]);
    expect(r.method).toBe("partial");
    expect(r.status).toBe("ok");
    expect(p("좌측 앞휀다 및 우측 뒷도어 교환").items.map((i) => i.part)).toEqual(["l_f_fender", "r_r_door"]);
  });
  it("방법과 손상 종류", () => {
    expect(methodIn("앞범퍼 교환 후 도색")).toBe("replace");
    expect(methodIn("본넷 판금")).toBe("partial");
    expect(methodIn("운전석 문 덴트")).toBe("pdr");
    expect(methodIn("전체 광택")).toBe("polish");
    expect(p("앞범퍼 도색").items).toEqual([{ part: "f_bumper", kind: "S" }]);
    expect(p("본넷 판금 도색").items).toEqual([{ part: "hood", kind: "D" }]);
    expect(p("조수석 헤드램프 교환").items).toEqual([{ part: "r_headlamp", kind: "C" }]);
    expect(p("뒷범퍼 부식 도장").items).toEqual([{ part: "r_bumper", kind: "R" }]);
  });
  it("좌우·앞뒤를 모르면 확인 필요, 부위가 없으면 못 알아봄", () => {
    const a = p("휀다 판금");
    expect(a.status).toBe("check");
    expect(a.ask.side).toBe(true);
    const b = p("범퍼 도색");
    expect(b.status).toBe("check");
    expect(b.ask.fr).toBe(true);
    const c = p("실내 크리닝");
    expect(c.status).toBe("none");
    expect(c.items).toEqual([]);
  });
  it("덴트·광택은 우리가 하지 않는 작업이라 확인 필요", () => {
    const r = p("운전석 문 덴트");
    expect(r.items.map((i) => i.part)).toEqual(["l_f_door"]);
    expect(r.status).toBe("check");
    expect(r.issues[0]).toMatch(/하지 않는 작업/);
  });
  it("확인: 모든 줄을 정리해야 끝난다", () => {
    const items = [
      { type: "외판", content: "앞범퍼 도색" },
      { type: "외판", content: "운전석 문 덴트" },
      { type: "외판", content: "휀다 판금" },
      { type: "기타", content: "실내 크리닝" },
    ];
    expect(parseOrderItems(items).map((l) => l.status)).toEqual(["ok", "check", "check", "none"]);
    let r = resolveCheck(items, {});
    expect(r.open.map((o) => o.no)).toEqual([2, 3, 4]);
    r = resolveCheck(items, { 2: { asPartial: true }, 3: { read: "왼쪽 앞휀다 판금" }, 4: { skip: true } });
    expect(r.open).toEqual([]);
    expect(r.lines[1]).toMatchObject({ method: "partial", items: [{ part: "l_f_door", kind: "D" }] });
    expect(checkCount(r.lines)).toEqual({ total: 4, damage: 3, other: 1 });
    expect(checkText(r.lines).split("\n")).toEqual(["① 앞범퍼 긁힘 (도장만)", "② 운전석 앞도어 찌그러짐 (판금·도장)", "③ 운전석 앞펜더 찌그러짐 (판금·도장)"]);
    expect(zonesOfCheck(r.lines, "sedan").map((z) => z.part)).toEqual(["f_bumper", "l_f_door", "l_f_fender"]);
  });
  it("낱말 사전으로 다음부터 알아듣는다", () => {
    const w = wordFrom("운전석쪽 휀다 판금", [{ part: "l_f_fender", kind: "D" }]);
    expect(w).toEqual({ word: "운전석쪽 휀다", means: "운전석 앞펜더" });
    expect(wordFrom("가니쉬 교체", [{ part: "l_f_door", kind: "D" }])).toEqual({ word: "가니쉬", means: "운전석 앞도어" });
    expect(applyWords("가니쉬 교체", [{ word: "가니쉬", means: "왼쪽 앞도어" }]).used).toEqual(["가니쉬"]);
    const r = parseLine(1, "외판", "가니쉬 교체", { words: [{ word: "가니쉬", means: "왼쪽 앞도어" }] });
    expect(r).toMatchObject({ status: "ok", method: "replace", learned: ["가니쉬"] });
  });
  it("조·운 줄임말과 도색만 요청(대표 질문 2026-12-01, RO-2612-0005)", () => {
    const items = [
      { type: "판금/도색", content: "조 앞 범퍼 측면 긁힘 - 부분도색" },
      { type: "판금/도색", content: "조 앞 휀다 가니시 긁힘 다수 - 도색" },
      { type: "판금/도색", content: "조 앞 휀다 긁힘 다수 - 부분도색" },
    ];
    const ls = parseOrderItems(items, [], "suv");
    expect(ls.map((l) => l.status)).toEqual(["ok", "ok", "ok"]);
    expect(ls.map((l) => l.items)).toEqual([[{ part: "f_bumper", kind: "S", scope: "part", side: "r" }], [{ part: "r_f_fender", kind: "S", sub: "가니시" }], [{ part: "r_f_fender", kind: "S", scope: "part" }]]);
    // 판금이 적혀 있지 않으면 도장만
    expect(ls.map((l) => l.method)).toEqual(["paint", "paint", "paint"]);
    // 좌우 없는 범퍼의 '조수석'은 그쪽 칸으로(앞모습 그림 왼쪽, 대표 2026-12-10)
    expect(zonesOfCheck([{ no: 1, type: "", text: "", read: "", skip: false, method: "paint", items: ls[0].items }], "pickup")).toEqual([{ part: "f_bumper", view: "front", cell: 3, kind: "S" }]);
    expect(p("운 뒤 도어 찍힘 - 판금").items).toEqual([{ part: "l_r_door", kind: "D" }]);
    expect(p("조 뒤 휀다 찌그러짐 - 판금/도색")).toMatchObject({ method: "partial", items: [{ part: "r_quarter", kind: "D" }] });
    expect(p("조 앞,뒤 도어 긁힘 - 도색").items.map((i) => i.part)).toEqual(["r_f_door", "r_r_door"]);
    expect(p("운 앞 휠하우스 몰딩 긁힘 - 도색").items.map((i) => i.part)).toEqual(["l_f_fender"]);
    expect(p("조 앞 도어 엣지 까짐 - 터치업").method).toBe("paint");
    expect(p("앞 범퍼 교환").method).toBe("replace");
  });
  it("판금·도색 요청 줄인가", () => {
    expect(isWorkRequest("조 앞 휀다 긁힘 - 부분도색")).toBe(true);
    expect(isWorkRequest("트렁크 찍힘 - 판금")).toBe(true);
    expect(isWorkRequest("실내 크리닝")).toBe(false);
    expect(isWorkRequest("전체 광택")).toBe(false);
  });
});

describe("도장 없이 판금·램프 받침(대표 2026-12-24 88라6343)", () => {
  it("'도색 없이'는 도장이 아니라 판금만, 램프 '철판'은 받침(브래킷)·램프 탈부착", () => {
    const p = parseLine(1, "누락", "조 뒤 테일램프 철판 안쪽으로 밀림 ㄴ. 도색 없이 최대한 조정 필요");
    expect(p.method).toBe("sheet");
    expect(p.items).toMatchObject([{ part: "r_taillamp", sub: "브래킷", detach: true }]);
  });
  it("램프가 아닌 판의 '철판'은 그 판 그대로, 도색 낱말만 있으면 그대로 도장", () => {
    expect(parseLine(1, "", "조 뒤 도어 철판 찍힘 - 판금").items).toMatchObject([{ part: "r_r_door" }]);
    expect(parseLine(1, "", "조 뒤 도어 철판 찍힘 - 판금").items[0].sub).toBeUndefined();
    expect(parseLine(1, "", "앞 범퍼 긁힘 - 도색").method).toBe("paint");
    expect(parseLine(1, "", "앞 범퍼 찍힘 - 판금 후 도색").method).toBe("partial");
  });
});

describe("좌우만 적은 조각·같은 부위 한 줄(대표 2026-12-25 69나5372)", () => {
  const t = "운, 조 사이드스커트 상단 피스 구멍 + 사이드스커트 프레임 하단 부식으로 구멍 손상 - 판금";
  it("'운,'을 버리지 않고 다음 조각과 합쳐 양쪽으로 읽는다", () => {
    const p = parseLine(1, "판금/도색", t);
    expect(p.items.map((i) => i.part).sort()).toEqual(["l_sill", "r_sill"]);
  });
  it("같은 부위가 손상 종류만 다르게 두 번 나오면 한 줄(무거운 종류)로", () => {
    const p = parseLine(1, "판금/도색", t);
    expect(p.items).toHaveLength(2);
    expect(p.items.every((i) => i.kind === "R")).toBe(true);
  });
  it("앞 조각의 좌우는 그대로 이어진다", () => {
    const p = parseLine(1, "판금/도색", "좌측 앞도어, 뒷도어 찌그러짐 판금");
    expect(p.items.map((i) => i.part).sort()).toEqual(["l_f_door", "l_r_door"]);
  });
});
