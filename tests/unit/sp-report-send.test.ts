// 결과보고서 → 상품화 앱 보내기(대표 2026-12-10): 저장 몸통·항목 짝·사진 올리기 순서
import { describe, expect, it } from "vitest";
import { createTechbay, resultPatchBody } from "@/modules/partner/techbay";
import { spItemOf } from "@/modules/repair/work-report-send";

const det = {
  revision: 7,
  result: { accident_repairs: [{ a: 1 }] },
  groups: [
    { type: "exterior", items: [{ hash_id: "h1", content: "앞범퍼 도색", result: null, result_memo: null, result_media_files: [{ id: 11 }] }] },
    { type: "parts", items: [{ hash_id: "h2", content: "사이드미러 교체", result: "completed", result_memo: "끝", result_media_files: [] }] },
  ],
};

describe("상품화 결과보고서 보내기", () => {
  it("고친 항목만 바꾸고 나머지·사고 수리·판은 그대로", () => {
    const b = resultPatchBody(det, new Map([["h1", { result: "pending", memo: " 부품 주문 ", addIds: [21, 11] }]]));
    expect(b.revision).toBe(7);
    expect(b.result_accident_repairs).toEqual([{ a: 1 }]);
    expect(b.groups[0].items[0]).toEqual({ hash_id: "h1", result: "parts_pending", result_memo: "부품 주문", result_media_file_ids: [11, 21] });
    expect(b.groups[1].items[0]).toEqual({ hash_id: "h2", result: "completed", result_memo: "끝", result_media_file_ids: [] });
    // 우리 값이 비면 그쪽 값 유지
    const b2 = resultPatchBody(det, new Map([["h2", { result: "", memo: "", addIds: [] }]]));
    expect(b2.groups[1].items[0]).toMatchObject({ result: "completed", result_memo: "끝" });
    const b3 = resultPatchBody(det, new Map([["h2", { result: "fail", memo: "", addIds: [] }]]));
    expect(b3.groups[1].items[0].result).toBe("impossible");
    // 우리가 일부러 비운 칸은 그쪽에서도 비운다(점검 ③)
    const b4 = resultPatchBody(det, new Map([["h2", { result: "", memo: "", clearResult: true, clearMemo: true, addIds: [] }]]));
    expect(b4.groups[1].items[0]).toMatchObject({ result: null, result_memo: null });
  });
  it("같은 사진 번호는 숫자·글자가 달라도 한 번만 붙인다(대표 2026-12-11 '같은 사진·동영상을 여러 번 연결할 수 없습니다' 거절)", () => {
    const d = { ...det, groups: [{ type: "exterior", items: [{ hash_id: "h1", content: "앞범퍼 도색", result: null, result_memo: null, result_media_files: [{ id: 11 }, { id: 12 }] }] }] };
    const b = resultPatchBody(d, new Map([["h1", { result: "done", memo: "", addIds: ["11", "12", 13, 13, "13"] }]]));
    expect(b.groups[0].items[0].result_media_file_ids).toEqual([11, 12, 13]);
  });
  it("우리 앱에서 뺀 사진(우리가 올린 번호)만 그쪽에서도 뺀다", () => {
    const d = { ...det, groups: [{ type: "exterior", items: [{ hash_id: "h1", content: "앞범퍼 도색", result: null, result_memo: null, result_media_files: [{ id: 11 }, { id: 21 }, { id: 31 }] }] }] };
    const b = resultPatchBody(d, new Map([["h1", { result: "", memo: "", addIds: [41], dropIds: ["21"] }]]));
    expect(b.groups[0].items[0].result_media_file_ids).toEqual([11, 31, 41]);
  });
  it("항목 짝: 요청 줄 짝 번호 먼저, 없으면 같은 글", () => {
    const sp = [
      { hashId: "h1", content: "앞범퍼 도색" },
      { hashId: "h2", content: "사이드미러 교체" },
    ];
    const lines = [
      { no: 1, text: "앞범퍼 도색(고침)", ext: "h1" },
      { no: 2, text: "사이드미러 교체" },
      { no: 3, text: "없는 줄" },
    ];
    expect(spItemOf("req:1", lines, sp)).toBe("h1");
    expect(spItemOf("req:2", lines, sp)).toBe("h2");
    expect(spItemOf("req:3", lines, sp)).toBeNull();
    expect(spItemOf("sp:h2", [], sp)).toBe("h2");
    expect(spItemOf("dmg:x", lines, sp)).toBeNull();
  });
  it("사진 올리기: 자리 → 저장소 PUT → 올림 끝 → 처리 기다림", async () => {
    const calls: string[] = [];
    let polls = 0;
    const f = (async (u: string, init?: RequestInit) => {
      const m = init?.method ?? "GET";
      calls.push(`${m} ${u.replace(/^https:\/\/[^/]+(\/reconditioning)?/, "")}`);
      if (u.startsWith("https://s3.example.com")) {
        expect((init?.headers as Record<string, string>)["x-amz-acl"]).toBe("public-read");
        return new Response("", { status: 200 });
      }
      if (u.endsWith("/car_media_files/")) return Response.json({ id: 55, upload_url: "https://s3.example.com/up?sig=1" });
      if (u.endsWith("/complete_upload/")) return Response.json({ process_task_id: "t1" });
      if (u.includes("/process/")) return Response.json({ status: ++polls < 2 ? "PENDING" : "SUCCESS" });
      return Response.json({});
    }) as typeof fetch;
    const tb = createTechbay({ fetch: f, url: "https://techbay-reconditioning.prnd.co.kr", getSession: async () => ({ cookies: { sessionid: "s", csrftoken: "c" }, shop: "", phone: "", at: "" }), putSession: async () => {}, getPending: async () => null, putPending: async () => {} });
    const id = await tb.uploadResultMedia("ord1", "result.jpg", "photo", new Uint8Array([1, 2]), "image/jpeg", async () => {});
    expect(id).toBe(55);
    expect(calls).toEqual(["POST /car_media_files/", "PUT /up?sig=1", "POST /car_media_files/55/complete_upload/", "GET /car_media_files/55/process/t1/", "GET /car_media_files/55/process/t1/"]);
  });
});
