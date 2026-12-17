import { describe, expect, it } from "vitest";
import { isNetworkDropError } from "@/modules/platform/net-drop";
import { fingerprintOf } from "@/modules/platform/error-log";

describe("연결 끊김 가려내기(2026-12-17 /work/mine 'TypeError: network error')", () => {
  it("브라우저마다 다른 끊김 말을 알아본다", () => {
    for (const m of [
      "network error",
      "TypeError: network error",
      "Failed to fetch",
      "Load failed",
      "NetworkError when attempting to fetch resource.",
      "The network connection was lost.",
      "Connection closed.",
      "net::ERR_NETWORK_CHANGED",
    ])
      expect(isNetworkDropError(m), m).toBe(true);
    expect(isNetworkDropError(new TypeError("network error"))).toBe(true);
  });
  it("진짜 고장은 끊김으로 보지 않는다", () => {
    for (const m of ["Cannot read properties of undefined (reading 'id')", "Failed query: select 1", "network error in estimate 3", ""])
      expect(isNetworkDropError(m), m).toBe(false);
    expect(isNetworkDropError(null)).toBe(false);
    expect(isNetworkDropError(new Error("boom"))).toBe(false);
  });
  it("연결 끊김은 고장(브라우저)과 다른 묶음", () => {
    expect(fingerprintOf("net", "network error")).not.toBe(fingerprintOf("browser", "network error"));
  });
});
