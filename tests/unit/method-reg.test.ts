import { describe, expect, it } from "vitest";
import { baseMethod, DEFAULT_METHODS, methodChoices, methodName, methodOn, nextMethodKey, normMethods, setMethods } from "@/modules/repair/method-reg";
import { suggestMethod } from "@/modules/repair/rules";

describe("쓰는 수리 방법", () => {
  it("기본 6가지는 늘 있고 새 방법 키는 하는 일을 안다", () => {
    const c = normMethods({ defs: [{ key: "outsource", on: false }, { key: "replace~1", name: "교환(중고)", color: "#112233" }, { key: "bad~1", name: "x" }] });
    expect(c.defs.length).toBe(7);
    expect(c.defs.find((d) => d.key === "outsource")?.on).toBe(false);
    expect(baseMethod("replace~1")).toBe("replace");
    expect(nextMethodKey(c, "replace")).toBe("replace~2");
  });
  it("끈 방법은 목록에서 빠지되 이미 고른 값은 남고, 구조 손상은 교환을 제안", () => {
    setMethods(normMethods({ defs: [{ key: "outsource", on: false }, { key: "partial~1", name: "판금 특수", color: "#123456" }] }));
    expect(methodChoices().some((d) => d.key === "outsource")).toBe(false);
    expect(methodChoices("outsource").some((d) => d.key === "outsource")).toBe(true);
    expect(methodName("partial~1")).toBe("판금 특수");
    expect(methodOn("outsource")).toBe(false);
    expect(suggestMethod({ kind: "D", paintLayer: "none", crease: false, broken: false, structural: true, sizeCm: null }).method).toBe("replace");
    setMethods(DEFAULT_METHODS);
    expect(suggestMethod({ kind: "D", paintLayer: "none", crease: false, broken: false, structural: true, sizeCm: null }).method).toBe("outsource");
  });
});
