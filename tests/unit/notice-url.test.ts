import { describe, expect, it } from "vitest";
import { withParam } from "@/app/_lib/url-param";
import { seoulDateTime } from "@/modules/platform/time";

describe("되돌아갈 주소에 문구 붙이기", () => {
  it("#이 있으면 ?를 그 앞에 넣는다(테크베이 '작업 시작 등록함'이 반응 없던 원인)", () => {
    expect(withParam("/repairs/1#portal", "notice", "됨")).toBe(`/repairs/1?notice=${encodeURIComponent("됨")}#portal`);
    expect(withParam("/s?staff=2#staff", "error", "x")).toBe("/s?staff=2&error=x#staff");
  });
  it("#이 없으면 그대로 붙인다", () => {
    expect(withParam("/a", "notice", "x")).toBe("/a?notice=x");
    expect(withParam("/a?b=1", "notice", "x")).toBe("/a?b=1&notice=x");
  });
});

describe("한국 시각 표시", () => {
  it("저장된 UTC 시각을 한국 시각으로 보인다(입고 등록 시각이 9시간 이르게 보이던 것)", () => {
    expect(seoulDateTime("2026-12-02T07:59:30.000Z")).toBe("2026-12-02 16:59");
    expect(seoulDateTime("2026-12-02T15:10:00.000Z")).toBe("2026-12-03 00:10");
  });
  it("잘못된 값은 그대로", () => {
    expect(seoulDateTime("x")).toBe("x");
  });
});
