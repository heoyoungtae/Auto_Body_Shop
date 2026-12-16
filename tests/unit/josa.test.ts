import { describe, expect, it } from "vitest";
import { josa, withJosa } from "@/modules/platform/josa";

describe("조사 고르기(받침 확인)", () => {
  it("한글 받침", () => {
    expect(withJosa("탈착", "이")).toBe("탈착이");
    expect(withJosa("샌딩", "을")).toBe("샌딩을");
    expect(withJosa("범퍼", "을")).toBe("범퍼를");
    expect(withJosa("도장", "은")).toBe("도장은");
    expect(withJosa("부착", "과")).toBe("부착과");
    expect(withJosa("판금", "으로")).toBe("판금으로");
    expect(withJosa("휠", "으로")).toBe("휠로");
    expect(withJosa("도어", "으로")).toBe("도어로");
    expect(withJosa("탈착·판금", "이")).toBe("탈착·판금이");
  });
  it("숫자·영문·괄호·따옴표", () => {
    expect(josa("RO-2612-0001", "을")).toBe("을");
    expect(josa("2026-12-03", "은")).toBe("은");
    expect(josa("12", "이")).toBe("가");
    expect(josa("1,000원", "이")).toBe("이");
    expect(josa("PDF", "을")).toBe("를");
    expect(josa("앞범퍼(교환)", "이")).toBe("가");
    expect(josa("'탈착'", "이")).toBe("이");
  });
  it("모르는 끝은 두 꼴", () => {
    expect(josa("", "이")).toBe("이(가)");
  });
});
