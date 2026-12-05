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
    expect(resultCounts(det)).toMatchObject({ pending: 1, fail: 1, done: 2, unknown: ["weird"] });
    expect(resultCounts(det).items.map((i) => i.result)).toEqual(["부품대기", "작업완료", "", "작업불가", "작업완료", "weird"]);
    expect(resultCounts({})).toEqual({ pending: 0, fail: 0, done: 0, unknown: [], items: [] });
    const one = resultCounts({ groups: [{ type_display: "판금/도색", items: [{ content: "앞범퍼 도색", result: "parts_pending", result_memo: "부품 주문함", result_media_files: [1, 2] }] }] });
    expect(one.items[0]).toEqual({ type: "판금/도색", content: "앞범퍼 도색", result: "부품대기", memo: "부품 주문함", photos: 2, urls: [] });
  });
});

describe("결과 사진 주소 찾기(대표 2026-12-05)", () => {
  it("글 주소·이름 칸·안쪽 칸·'/…' 주소를 찾고, 번호만 있으면 빈 목록", async () => {
    const { mediaUrls, mediaShape } = await import("@/modules/partner/techbay");
    expect(mediaUrls(["https://a.example/1.jpg", { url: "https://a.example/2.jpg" }, { file: { original: "https://a.example/3.jpg" } }, { path: "/media/4.jpg" }])).toEqual([
      "https://a.example/1.jpg",
      "https://a.example/2.jpg",
      "https://a.example/3.jpg",
      "https://car-purchase-api.prnd.co.kr/media/4.jpg",
    ]);
    expect(mediaUrls([12, 13])).toEqual([]);
    expect(mediaUrls(["http://insecure/1.jpg"])).toEqual([]);
    expect(mediaShape({ id: 1, name: "a" })).toBe("id:number,name:string");
  });
});

describe("실제 결과보고서 모양(대표 2026-12-05 확인)", () => {
  it("result completed → 작업완료, image_url 사진을 모두 남긴다", async () => {
    const { resultCounts } = await import("@/modules/partner/techbay");
    const media = Array.from({ length: 19 }, (_, n) => ({ id: 4917180 + n, type: "image", image_url: `https://prnd-car-purchase.s3.ap-northeast-2.amazonaws.com/p${n}.jpg`, video_url: null, thumbnail_image_url: null }));
    const r = resultCounts({ groups: [{ type: "painting", type_display: "판금/도색", items: [{ hash_id: "S2fjOQmz", content: "운전석 앞 휀다 - 판금", result: "completed", result_memo: null, result_media_files: media }] }] });
    expect(r).toMatchObject({ done: 1, pending: 0, fail: 0, unknown: [] });
    expect(r.items[0]).toMatchObject({ type: "판금/도색", content: "운전석 앞 휀다 - 판금", result: "작업완료", memo: "", photos: 19 });
    expect(r.items[0].urls).toHaveLength(19);
    expect(r.mediaShapes).toBeUndefined();
  });
});

describe("결과보고서 전체 메모·사진(대표 2026-12-05 '메모는 없었나?')", () => {
  it("주문 상세 result.memo·result.images 를 따로 남긴다", async () => {
    const { resultCounts } = await import("@/modules/partner/techbay");
    const r = resultCounts({ groups: [], result: { memo: " 범퍼 가니쉬 부품 주문 ", images: [{ id: 1, type: "image", image_url: "https://prnd-car-purchase.s3.ap-northeast-2.amazonaws.com/w.jpg" }] } });
    expect(r.memo).toBe("범퍼 가니쉬 부품 주문");
    expect(r.images).toEqual(["https://prnd-car-purchase.s3.ap-northeast-2.amazonaws.com/w.jpg"]);
    expect(resultCounts({ groups: [], result: { memo: null, images: [] } }).memo).toBeUndefined();
  });
});
