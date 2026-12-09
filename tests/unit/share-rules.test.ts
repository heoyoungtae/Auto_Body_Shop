import { describe, expect, it } from "vitest";
import { cleanShareConfig, dayLabel, dueNow, SHARE_DEFAULT, seoulHm } from "@/modules/money/share-rules";

describe("단톡방 올리기 규칙", () => {
  it("빈 설정은 처음 값", () => {
    expect(cleanShareConfig(null)).toEqual(SHARE_DEFAULT);
  });
  it("잘못된 시각·역할·기간은 버림", () => {
    const c = cleanShareConfig({ tradeAt: "25:00", billAt: "07:05", roles: ["owner", "hacker", "owner", "accounting"], days: 999, tradeOn: false });
    expect(c.tradeAt).toBe("08:30");
    expect(c.billAt).toBe("07:05");
    expect(c.roles).toEqual(["owner", "accounting"]);
    expect(c.days).toBe(14);
    expect(c.tradeOn).toBe(false);
  });
  it("서울 시각과 보낼 때", () => {
    expect(seoulHm(new Date("2026-12-09T23:31:00Z"))).toBe("08:31");
    expect(dueNow("08:31", "08:30", true)).toBe(true);
    expect(dueNow("08:29", "08:30", true)).toBe(false);
    expect(dueNow("09:00", "08:30", false)).toBe(false);
  });
  it("날짜 요일", () => {
    expect(dayLabel("2026-12-09")).toBe("12-09(수)");
  });
});
