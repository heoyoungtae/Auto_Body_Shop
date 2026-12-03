// 설정 › 테크베이 '기본 규칙' 표(대표 요청 2026-12-03): 실제로 읽는 낱말표에서 만들어져야 한다
import { describe, expect, it } from "vitest";
import { techbayBaseRules } from "@/modules/partner/techbay-rules";
import { methodIn } from "@/modules/partner/techbay-items";
import { kindIn, sideOf } from "@/modules/repair/damage-text";

describe("테크베이 기본 규칙 보기", () => {
  const g = Object.fromEntries(techbayBaseRules().map((x) => [x.title, x]));
  it("묶음과 대표 예시가 들어 있다", () => {
    expect(Object.keys(g)).toEqual(["문장 읽는 순서", "요청 방법", "도장 범위·함께 하는 일", "좌우·앞뒤", "부위 이름", "작은 부품", "손상 종류"]);
    expect(g["좌우·앞뒤"].rows[0].words).toContain("운");
    expect(g["좌우·앞뒤"].rows[1].words).toContain("조");
    expect(g["좌우·앞뒤"].rows[1].words).toContain("우");
    expect(g["부위 이름"].rows.find((r) => r.words.includes("휀다"))?.means).toBe("펜더");
    expect(g["부위 이름"].rows.some((r) => r.words.some((w) => w.includes("(")))).toBe(false);
    expect(g["부위 이름"].rows.every((r) => /[가-힣]/.test(r.means))).toBe(true);
  });
  it("보여 주는 낱말은 실제로 그렇게 읽힌다", () => {
    for (const r of g["요청 방법"].rows) for (const w of r.words) expect(methodIn(w), w).not.toBeNull();
    expect(methodIn("도색")).toBe("paint");
    expect(methodIn("교환")).toBe("replace");
    expect(kindIn("찍힘", false)).toBe("D");
    expect(sideOf("운전석")).toBe("l");
    expect(sideOf("조앞휀다")).toBe("r");
  });
});
