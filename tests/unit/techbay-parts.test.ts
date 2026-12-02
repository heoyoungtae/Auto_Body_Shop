import { describe, expect, it } from "vitest";
import { findPartRequests } from "@/modules/partner/techbay";

describe("상품화 앱 부품 요청 찾기", () => {
  it("part_request 칸과 부품대기 결과를 센다", () => {
    const det = { hash_id: "a", part_requests: [{ id: 1 }, { id: 2 }], groups: [{ items: [{ content: "앞범퍼 도색" }] }] };
    const stmt = { groups: [{ items: [{ content: "운 사이드미러 교환", result: "part_waiting" }, { content: "앞범퍼 도색", result: "done" }] }] };
    expect(findPartRequests(det, stmt)).toEqual({ requests: 2, keys: ["part_requests(2)"], waiting: ["운 사이드미러 교환"], spots: [] });
    expect(findPartRequests({ return_location: { name: "[M2] A구역" } }, null).spots).toEqual(["return_location=[M2] A구역"]);
  });
  it("없으면 0", () => {
    expect(findPartRequests({ part_requests: [], memo: "" }, null)).toEqual({ requests: 0, keys: [], waiting: [], spots: [] });
  });
});

describe("임시 확인 원문 줄이기", async () => {
  const { compactJson } = await import("@/modules/partner/techbay");
  it("긴 주소는 자르고 긴 목록은 10개만", () => {
    const out = compactJson({ url: "x".repeat(100), list: Array.from({ length: 12 }, (_, i) => i) }, 5000);
    expect(out).toContain("…외 2개");
    expect(out).not.toContain("x".repeat(60));
    expect(compactJson(null, 10)).toBe("");
  });
});
