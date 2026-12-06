import { describe, expect, it } from "vitest";
import { scalarFields } from "@/modules/partner/techbay";

describe("임시 확인: 상품화 항목 번호 칸", () => {
  it("짧은 글·숫자만 남기고 사진 주소·긴 글·객체는 뺀다", () => {
    expect(scalarFields({ id: 2188039, hash_id: "abc", content: "가".repeat(80), url: "https://x/y.jpg", media: [], car: {} })).toEqual({ id: 2188039, hash_id: "abc" });
    expect(scalarFields(null)).toEqual({});
  });
});
