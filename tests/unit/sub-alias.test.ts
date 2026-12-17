import { describe, expect, it } from "vitest";
import { BODY_PARTS, SUB_PARTS } from "@/modules/repair/body-map";
import { DEFAULT_ALIASES, fixWords, standardSubName, SUB_RENAMED } from "@/modules/repair/sub-alias";
import { parseAliases } from "@/modules/repair/sub-names";

const listed = (p: string) => SUB_PARTS[p] ?? [];

describe("세부 부위 표준 이름(대표 2026-12-17)", () => {
  it("세부 부위 이름에 큰 부위 낱말을 다시 넣지 않는다", () => {
    expect(SUB_PARTS.f_bumper).toContain("가니시");
    expect(SUB_PARTS.f_bumper).not.toContain("범퍼 가니시");
    expect(SUB_PARTS.l_mirror).toEqual(expect.arrayContaining(["상부 커버", "하부 커버"]));
    expect(SUB_PARTS.trunk).toContain("스포일러");
  });
  it("예전 이름은 모두 새 이름으로 이어지고, 새 이름은 목록 어딘가에 있다", () => {
    const all = new Set(BODY_PARTS.flatMap((b) => listed(b.id)));
    for (const [, to] of SUB_RENAMED) expect(all.has(to), to).toBe(true);
  });
  it("운영에 쌓인 '새로 적은 부위' 14개(테크베이 낱말)가 모두 목록 이름과 맞는다", () => {
    const fresh: [string, string][] = [
      ["r_mirror", "상부 커버"], ["f_bumper", "가니시"], ["l_mirror", "상부 커버"], ["f_bumper", "스키드플레이트"], ["r_r_door", "가니시"], ["f_bumper", "클래딩"], ["r_sill", "가니시"],
      ["r_f_fender", "가니시"], ["r_f_fender", "클래딩"], ["l_f_fender", "클래딩"], ["r_r_door", "클래딩"], ["r_bumper", "가니시"], ["r_quarter", "클래딩"], ["trunk", "스포일러"],
    ];
    const sq = (s: string) => s.replace(/\s+/g, "");
    for (const [p, n] of fresh) expect(listed(p).some((s) => sq(s) === sq(n)), `${p} ${n}`).toBe(true);
  });
  it("이름 전체가 다른 말이면 표준 이름, 그 부위 목록에 그대로 있으면 그대로", () => {
    expect(standardSubName("f_bumper", "범퍼 가니시", DEFAULT_ALIASES, listed("f_bumper"))).toBe("가니시");
    expect(standardSubName("l_mirror", "미러 커버", DEFAULT_ALIASES, listed("l_mirror"))).toBe("상부 커버");
    expect(standardSubName("f_bumper", "그릴 몰딩", DEFAULT_ALIASES, listed("f_bumper"))).toBe("그릴 몰딩");
    expect(standardSubName("grille", "그릴 몰딩", DEFAULT_ALIASES, listed("grille"))).toBe("몰딩");
    expect(standardSubName("l_r_door", "가니쉬", DEFAULT_ALIASES, listed("l_r_door"))).toBe("가니시");
    expect(standardSubName("l_r_door", "가니시", DEFAULT_ALIASES, listed("l_r_door"))).toBe("가니시");
  });
  it("그 부위만 바꾸는 줄이 모든 부위 줄보다 먼저", () => {
    const a = { names: [{ part: null, from: "커버", to: "A" }, { part: "l_mirror", from: "커버", to: "상부 커버" }], words: [] };
    expect(standardSubName("l_mirror", "커버", a, [])).toBe("상부 커버");
    expect(standardSubName("hood", "커버", a, [])).toBe("A");
  });
  it("낱말은 긴 것부터, 바뀐 말이 다시 걸리면 한 번 더", () => {
    expect(fixWords("전휀더 가니쉬 부분도장", DEFAULT_ALIASES.words)).toBe("앞펜더 가니시 부분도장");
    expect(fixWords("오른쪽 뒷도어 캐치,트립 탈부착", DEFAULT_ALIASES.words)).toBe("조수석 뒷도어 캐치,트림 탈부착");
    expect(fixWords("후데루 좌,우 탈부착", DEFAULT_ALIASES.words)).toBe("리어램프 좌,우 탈부착");
    expect(fixWords("앞범퍼 도장", DEFAULT_ALIASES.words)).toBe("앞범퍼 도장");
  });
  it("낱말 안의 낱말을 잘못 바꾸지 않는다: 프론트립 → 프런트 립, 웨더스트립 그대로(대표 2026-12-17)", () => {
    const w = DEFAULT_ALIASES.words;
    expect(fixWords("앞범퍼 프론트립", w)).toBe("앞범퍼 프런트 립");
    expect(fixWords("앞범퍼 프런트립", w)).toBe("앞범퍼 프런트 립");
    expect(fixWords("앞범퍼 프론트 립", w)).toBe("앞범퍼 프런트 립");
    expect(fixWords("도어 웨더스트립", w)).toBe("도어 웨더스트립");
    expect(fixWords("몰딩 스트립", w)).toBe("몰딩 스트립");
    expect(fixWords("캐치+트립", w)).toBe("캐치+트림");
    expect(fixWords("도어트립", w)).toBe("도어트림");
    expect(fixWords("프런트 범퍼 립", w)).toBe("프런트 범퍼 립");
    // 립 띄어쓰기 줄이 없어도 이미 바뀐 '프런트'에 걸쳐 '트립'을 걸지 않는다
    const bare = w.filter((x) => !x.from.endsWith("트립") || x.from === "트립");
    expect(fixWords("앞범퍼 프론트립", bare)).toBe("앞범퍼 프런트립");
    expect(fixWords("전휀더", bare)).toBe("앞펜더");
  });
  it("설정 글 읽기: '다른 말 = 표준 말', 부위 붙이기, 틀린 줄 알림", () => {
    const r = parseAliases("names", "범퍼 가니시 = 가니시\n운전석 사이드미러 › 미러 커버 = 상부 커버\n없는부위 › 가 = 나\n틀린 줄\n가 = 가");
    expect(r.rows).toEqual([{ part: null, from: "범퍼 가니시", to: "가니시" }, { part: "l_mirror", from: "미러 커버", to: "상부 커버" }]);
    expect(r.problems.length).toBe(3);
    expect(parseAliases("words", "앞범퍼 › 가 = 나").problems.length).toBe(1);
    expect(parseAliases("words", "스트립 = 스트립").rows).toEqual([{ from: "스트립", to: "스트립" }]);
  });
});
