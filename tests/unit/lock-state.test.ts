// 잠금 풀면 보던 화면 그대로(대표 2026-12-23): 잠긴 동안 미뤄 둔 일·잠금 화면에서 돌아갈 주소
import { describe, expect, it } from "vitest";
import { appLocked, backAfterLock, setAppLocked, whenUnlocked } from "@/app/_lock-state";

describe("잠긴 동안 미뤄 두기", () => {
  it("잠겨 있으면 풀릴 때 한 번, 아니면 바로", () => {
    const ran: string[] = [];
    whenUnlocked(() => ran.push("바로"));
    expect(ran).toEqual(["바로"]);
    setAppLocked(true);
    expect(appLocked()).toBe(true);
    whenUnlocked(() => ran.push("풀린 뒤"));
    expect(ran).toEqual(["바로"]);
    setAppLocked(false);
    expect(appLocked()).toBe(false);
    expect(ran).toEqual(["바로", "풀린 뒤"]);
    setAppLocked(false);
    expect(ran).toEqual(["바로", "풀린 뒤"]);
  });
  it("곧 다른 주소로 떠나면 미뤄 둔 일은 버린다", () => {
    const ran: string[] = [];
    setAppLocked(true);
    whenUnlocked(() => ran.push("새로 고침"));
    setAppLocked(false, true);
    expect(ran).toEqual([]);
  });
});

describe("잠금 화면에서 풀면 돌아갈 주소", () => {
  it("앱 안 주소는 그대로(찾기 조건 포함)", () => {
    expect(backAfterLock("/repairs/123?tab=estimate")).toBe("/repairs/123?tab=estimate");
    expect(backAfterLock("/work/board")).toBe("/work/board");
  });
  it("없거나 바깥 주소·잠금·로그인·API 는 홈", () => {
    for (const s of [undefined, null, "", "https://evil.example", "//evil.example", "/\\evil", "javascript:alert(1)", "/lock", "/lock?next=/x", "/login", "/api/live"]) expect(backAfterLock(s)).toBe("/home");
  });
});
