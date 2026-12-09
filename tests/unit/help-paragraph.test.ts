import { describe, expect, it } from "vitest";
import { splitSentences } from "@/modules/help/paragraph";

describe("splitSentences", () => {
  it("짧은 글은 그대로", () => {
    expect(splitSentences("한 줄입니다. 두 줄입니다.")).toEqual(["한 줄입니다. 두 줄입니다."]);
  });
  it("긴 글은 문장 끝에서 나누고 괄호 안은 나누지 않는다", () => {
    const t = "첫 문장은 꽤 길게 적어서 나눠야 하는 설명입니다(괄호 안에서 끝납니다. 여기는 그대로). 둘째 문장도 길게 적어 둔 설명으로 읽기 쉽게 나눕니다. 셋째 문장은 마지막이며 충분히 길게 이어지는 설명 글입니다. 넷째 문장으로 길이를 채웁니다 충분히.";
    const p = splitSentences(t, 50);
    expect(p[0]).toBe("첫 문장은 꽤 길게 적어서 나눠야 하는 설명입니다(괄호 안에서 끝납니다. 여기는 그대로).");
    expect(p.length).toBe(3); // 짧은 끝 조각은 앞 문장에 붙음
  });
  it("줄바꿈이 있는 글은 그대로", () => {
    const t = "가".repeat(200) + "\n다음";
    expect(splitSentences(t)).toEqual([t]);
  });
});
