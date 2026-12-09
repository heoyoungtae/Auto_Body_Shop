// 견적 줄 ↔ 진단 번호 어긋남(대표 2026-12-03 캡처: RO-2612-0011 그랜저, 줄 이름이 한 칸씩 밀림)
import { describe, expect, it } from "vitest";
import { damageForName, lineDamageIssues, lineDamageNotices, lineMismatches, methodForLine, mismatchMsg, reqMismatches, textLike, neighborInGroup, orderedLines, partsInLine } from "@/modules/repair/line-damage";
import { BODY_PARTS, partName } from "@/modules/repair/body-map";

const D = [
  { id: "d1", seq: 1, part: "roof", subPart: null },
  { id: "d2", seq: 2, part: "f_bumper", subPart: null },
  { id: "d3", seq: 3, part: "l_f_fender", subPart: null },
  { id: "d4", seq: 4, part: "r_sill", subPart: null },
  { id: "d5", seq: 5, part: "r_f_fender", subPart: null },
];
// 캡처 그대로: 자동 줄 9개 이름을 테크베이 요청 순서로 덮어쓰고 2줄은 새로 넣음
const L = [
  ["탑실링 탈부착", "d1", "detach"],
  ["샤크 안테나 탈부착", "d1", "detach"],
  ["루프 판금", "d2", "paint"],
  ["루프 도장", "d2", "paint"],
  ["앞범퍼 탈부착", "d3", "detach"],
  ["앞범퍼 보수", "d3", "detach"],
  ["앞범퍼 도장", "d4", "paint"],
  ["라이트 탈부착", "d5", "detach"],
  ["운전석 앞휀더 도장", "d5", "paint"],
  ["조수석 앞휀더 도장", null, "paint"],
  ["조수석 사이드 스커트 도장", null, "paint"],
].map(([name, damageId, category], i) => ({ id: `l${i + 1}`, name: name!, damageId, category: category! }));

describe("견적 줄 번호 어긋남", () => {
  it("부위 이름 사전: 조·운·휀다·루프·탑실링", () => {
    expect(partsInLine("조수석 앞휀더 도장")).toEqual(["r_f_fender"]);
    expect(partsInLine("운전석 앞휀더 도장")).toEqual(["l_f_fender"]);
    expect(partsInLine("탑실링 탈부착")).toEqual(["roof"]);
    expect(partsInLine("라이트 탈부착")).toEqual([]);
  });

  it("진단 자동 줄 이름(모든 부위)은 자기 번호와 맞는다", () => {
    for (const p of BODY_PARTS) expect(partsInLine(`${partName(p.id, null)} 도장`)).toContain(p.id);
  });

  it("캡처의 어긋난 줄을 모두 찾고 맞는 번호를 권한다", () => {
    const m = Object.fromEntries(lineMismatches(L, D).map((x) => [x.name, x.suggest?.seq ?? null]));
    expect(m).toEqual({
      "루프 판금": 1,
      "루프 도장": 1,
      "앞범퍼 탈부착": 2,
      "앞범퍼 보수": 2,
      "앞범퍼 도장": 2,
      "운전석 앞휀더 도장": 3,
      "조수석 앞휀더 도장": 5,
      "조수석 사이드 스커트 도장": 4,
    });
    // 부위를 알 수 없는 '라이트 탈부착'은 번호가 있으니 판단하지 않는다
  });

  it("번호 없는 작업 줄은 막고, 기타는 번호 없이 둔다", () => {
    const lines = [
      { id: "a", name: "광택 마무리", damageId: null, category: "paint" },
      { id: "b", name: "탁송", damageId: null, category: "etc" },
    ];
    const m = lineMismatches(lines, D);
    expect(m.map((x) => [x.lineId, !!x.missing])).toEqual([["a", true]]);
    expect(lineDamageIssues(lines, D)[0].msg).toContain("부위 번호가 없습니다");
    // 진단이 없는 수리 건은 묻지 않는다
    expect(lineMismatches(lines, [])).toEqual([]);
  });

  it("진단에 없는 부위의 돕는 작업은 그 번호에 둔다(뒤펜더 도장하려고 뒤범퍼 탈부착)", () => {
    const d = [{ id: "q", seq: 1, part: "r_quarter" }];
    const lines = [
      { id: "a", name: "뒤범퍼 탈부착", damageId: "q", category: "detach" },
      { id: "b", name: "오른쪽 뒤펜더(쿼터) 도장", damageId: "q", category: "paint" },
    ];
    expect(lineMismatches(lines, d)).toEqual([]);
    // 뒤범퍼가 진단에 따로 있으면 그쪽을 권한다
    const d2 = [...d, { id: "rb", seq: 2, part: "r_bumper" }];
    expect(lineMismatches(lines, d2).map((m) => m.suggest?.seq)).toEqual([2]);
  });

  it("범퍼 오버홀로 구분된 탈부착 줄도 돕는 작업으로 본다(대표 2026-12-09 앞펜더 규칙의 앞범퍼 탈부착)", () => {
    const d = [{ id: "f", seq: 1, part: "l_f_fender" }];
    const lines = [
      { id: "a", name: "앞범퍼 탈부착·재조립", damageId: "f", category: "bumper", laborCode: "RI-bumper" },
      { id: "b", name: "앞범퍼 탈부착·재조립", damageId: "f", category: "bumper", laborCode: null },
      { id: "c", name: "앞범퍼 도장", damageId: "f", category: "bumper", laborCode: "PNT-bumper" },
    ];
    expect(lineMismatches(lines, d).map((m) => m.lineId)).toEqual(["c"]);
  });

  it("도장·판금·부품 줄은 이름의 부위가 진단에 없으면 새 번호를 더하라고 알린다(대표 2026-12-03 A필러)", () => {
    const d = [{ id: "q", seq: 3, part: "l_quarter" }];
    const lines = [{ id: "a", name: "운전석 A필러 한판도색", damageId: "q", category: "paint" }];
    const m = lineMismatches(lines, d);
    expect(m.map((x) => x.absent)).toEqual([["l_a_pillar"]]);
    // 알림만, 검토 요청은 막지 않음(대표 2026-12-04 "입력 도움은 어디까지나 도움")
    expect(lineDamageIssues(lines, d)).toEqual([]);
    expect(lineDamageNotices(lines, d)[0]).toContain("새 번호로 더하기");
  });

  it("검토 요청은 기타가 아닌 줄에 번호가 없을 때만 막는다(대표 2026-12-04)", () => {
    const d = [{ id: "q", seq: 1, part: "l_quarter" }, { id: "h", seq: 2, part: "hood" }];
    const lines = [
      { id: "a", name: "운전석 뒤펜더 도색", damageId: "h", category: "paint" }, // 어긋남 → 알림
      { id: "b", name: "후드 판금", damageId: null, category: "sheet" }, // 번호 없음 → 막음
      { id: "c", name: "실내 크리닝", damageId: null, category: "etc" }, // 기타 → 괜찮음
    ];
    expect(lineDamageIssues(lines, d).map((i) => i.msg)).toEqual([expect.stringContaining("'후드 판금' 줄")]);
    expect(lineDamageNotices(lines, d)).toEqual([expect.stringContaining("'운전석 뒤펜더 도색' 줄")]);
  });

  it("새 부위를 더할 때 줄 구분으로 수리 방법을 정한다", () => {
    expect(methodForLine("detach")).toEqual({ method: "detach", paintScope: "full" });
    expect(methodForLine("spot")).toEqual({ method: "paint", paintScope: "part" });
    expect(methodForLine("part").method).toBe("replace");
    expect(methodForLine("sheet").method).toBe("partial");
  });

  it("바로잡은 뒤에는 경고가 없다", () => {
    const fixed = L.map((l) => ({ ...l, damageId: damageForName(l.name, D)?.id ?? l.damageId }));
    expect(lineMismatches(fixed, D)).toEqual([]);
  });
});

describe("견적 줄 순서(번호순 + ▲▼)", () => {
  const ds = [
    { id: "d1", seq: 1 },
    { id: "d2", seq: 2 },
  ];
  // 캡처(RO 1번 뒷도어 탈부착이 아래쪽)처럼 흩어진 줄
  const lines = [
    { id: "a", seq: 1, damageId: "d1", category: "sheet" },
    { id: "b", seq: 2, damageId: "d1", category: "paint" },
    { id: "c", seq: 3, damageId: "d2", category: "part" },
    { id: "x", seq: 4, damageId: null, category: "etc" },
    { id: "e", seq: 5, damageId: "d1", category: "detach" },
    { id: "f", seq: 6, damageId: "d2", category: "detach" },
  ];
  it("번호순으로 묶고 같은 번호 안은 지금 순서", () => {
    expect(orderedLines(lines, ds).map((l) => l.id)).toEqual(["a", "b", "e", "c", "f", "x"]);
  });
  it("정렬하면 같은 번호 안은 탈부착 → 판금 → 도장 → 부품", () => {
    expect(orderedLines(lines, ds, true).map((l) => l.id)).toEqual(["e", "a", "b", "f", "c", "x"]);
  });
  it("▲▼는 같은 번호 안에서만", () => {
    const o = orderedLines(lines, ds);
    expect(neighborInGroup(o, "b", "up")?.id).toBe("a");
    expect(neighborInGroup(o, "e", "down")).toBeNull();
    expect(neighborInGroup(o, "c", "up")).toBeNull();
  });
});

describe("업체 요청 글로 보는 어긋남(대표 2026-12-06 08어8149)", () => {
  const ds = [
    { id: "d1", seq: 1, part: "f_bumper", reqNos: [2] },
    { id: "d2", seq: 2, part: "grille", reqNos: [1] },
  ];
  const reqs = [
    { no: 1, text: "하단 라디에이터그릴 유격 - 재조립" },
    { no: 2, text: "전면 범퍼 프론트립 파손 - 정비" },
  ];
  it("요1 글과 같은 줄이 ①(요2)에 묶이면 ②를 권한다", () => {
    const lines = [
      { id: "a", damageId: "d1", name: "앞범퍼 탈부착", category: "detach" },
      { id: "b", damageId: "d1", name: "앞범퍼 프론트립", category: "part" },
      { id: "c", damageId: "d1", name: "전면 하단 라디에이터 그릴 유격 - 보수", category: "repair" },
    ];
    const m = reqMismatches(lines, ds, reqs);
    expect(m.map((x) => [x.lineId, x.suggest?.id, x.req?.no])).toEqual([["c", "d2", 1]]);
    expect(mismatchMsg(m[0])).toContain("요1");
  });
  it("맞는 번호에 있으면 알리지 않는다", () => {
    const lines = [{ id: "c", damageId: "d2", name: "전면 하단 라디에이터 그릴 유격 - 보수", category: "repair" }];
    expect(reqMismatches(lines, ds, reqs)).toEqual([]);
  });
  it("글이 닮은 정도", () => {
    expect(textLike("전면 하단 라디에이터 그릴 유격 - 보수", "하단 라디에이터그릴 유격 - 재조립")).toBeGreaterThan(0.8);
    expect(textLike("앞범퍼 탈부착", "하단 라디에이터그릴 유격 - 재조립")).toBeLessThan(0.3);
  });
});
