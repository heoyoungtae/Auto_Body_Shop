import { describe, expect, it } from "vitest";
import { seoulDateTimeLocal } from "@/modules/platform/time";

// 테크베이 요청 일시는 시간대 표시 없이 한국 시각으로 온다(대표 2026-12-09: 9시간 늦게 보였음)
describe("seoulDateTimeLocal", () => {
  it("시간대 없는 값은 한국 시각 그대로", () => {
    expect(seoulDateTimeLocal("2026-12-09T20:36:00")).toBe("2026-12-09 20:36");
    expect(seoulDateTimeLocal("2026-12-09T20:36:00.123456")).toBe("2026-12-09 20:36");
    expect(seoulDateTimeLocal("2026-12-09 20:36")).toBe("2026-12-09 20:36");
  });
  it("시간대가 붙은 값은 한국 시각으로 바꿈", () => {
    expect(seoulDateTimeLocal("2026-12-09T20:36:00+09:00")).toBe("2026-12-09 20:36");
    expect(seoulDateTimeLocal("2026-12-09T11:36:00Z")).toBe("2026-12-09 20:36");
  });
  it("알 수 없는 값은 그대로", () => {
    expect(seoulDateTimeLocal("모름")).toBe("모름");
  });
});
