import { describe, expect, it } from "vitest";
import { pickTechbayState } from "@/modules/partner/techbay";

describe("테크베이 주문 상세에서 입고완료 시각 찾기", () => {
  it("입고를 뜻하는 '_at' 칸을 쓰고 요청 시각은 쓰지 않는다", () => {
    const s = pickTechbayState({ status: "reception_completed", requested_at: "2026-12-01T09:00:00+09:00", reception_completed_at: "2026-12-02T10:30:00+09:00" });
    expect(s).toMatchObject({ status: "reception_completed", label: "입고완료", at: "2026-12-02T10:30:00+09:00" });
    expect(s.keys).toEqual(["requested_at", "reception_completed_at"]);
  });
  it("상태 이력 배열에서 입고완료 줄의 시각", () => {
    const s = pickTechbayState({ status: "repairing", status_display: "수리중", status_histories: [{ status: "requested", created_at: "2026-12-01T09:00:00" }, { status: "reception_completed", created_at: "2026-12-02 10:30:00" }] });
    expect(s).toMatchObject({ label: "수리중", at: "2026-12-02T10:30:00+09:00" });
  });
  it("못 찾으면 시각 없음", () => {
    expect(pickTechbayState({ status: "reception_completed", requested_at: "2026-12-01T09:00:00Z" }).at).toBeNull();
  });
});

describe("결과보고서 결과 세기(대표 2026-12-04)", () => {
  it("부품대기·작업불가·작업완료를 세고, 모르는 값은 따로 남긴다", async () => {
    const { resultCounts } = await import("@/modules/partner/techbay");
    const det = {
      groups: [
        { items: [{ result: "parts_pending" }, { result: "work_completed" }, { result: "" }] },
        { items: [{ result: "x1", result_display: "작업불가" }, { result: "done" }, { result: "weird" }] },
      ],
    };
    expect(resultCounts(det)).toEqual({ pending: 1, fail: 1, done: 2, unknown: ["weird"] });
    expect(resultCounts({})).toEqual({ pending: 0, fail: 0, done: 0, unknown: [] });
  });
});
