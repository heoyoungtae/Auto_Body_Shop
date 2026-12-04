import { describe, expect, it } from "vitest";
import { backFrom } from "@/app/_back-from";

describe("backFrom: 연 화면으로 돌아가기", () => {
  it("매출처 원장·거래명세서·매입처 원장 주소는 받는다", () => {
    expect(backFrom("/money/accounts/ledger?c=abc")).toEqual({ href: "/money/accounts/ledger?c=abc", label: "매출처 원장" });
    expect(backFrom("/money/accounts/trade-docs/x")?.label).toBe("거래명세서");
    expect(backFrom("/money/payables/ledger?s=1")?.label).toBe("매입처 원장");
  });
  it("바깥 주소·다른 화면·빈 값은 버린다", () => {
    for (const b of [undefined, "", "https://evil.test", "//evil.test/money/", "/repairs/1", "/money/\\evil", "/money/bank"]) expect(backFrom(b)).toBeNull();
  });
});
