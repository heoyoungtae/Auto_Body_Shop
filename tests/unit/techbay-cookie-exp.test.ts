// 상품화 로그인 쿠키(sessionid) 만료 저장(대표 2026-12-15 "sessionid의 만료 값을 저장하도록 하라")
import { describe, expect, it } from "vitest";
import { cookieExpiry } from "@/modules/partner/techbay";

describe("cookieExpiry", () => {
  const now = Date.parse("2026-12-15T14:00:00Z");
  it("Expires 를 읽는다", () => {
    expect(cookieExpiry("sessionid=abc; expires=Tue, 29 Dec 2026 14:00:00 GMT; HttpOnly; Path=/", now)).toBe("2026-12-29T14:00:00.000Z");
  });
  it("Max-Age 가 Expires 보다 앞선다", () => {
    expect(cookieExpiry("sessionid=abc; expires=Tue, 29 Dec 2026 14:00:00 GMT; Max-Age=86400; Path=/", now)).toBe("2026-12-16T14:00:00.000Z");
  });
  it("만료가 없으면 null", () => {
    expect(cookieExpiry("sessionid=abc; HttpOnly; Path=/", now)).toBeNull();
  });
});
