import { describe, expect, it } from "vitest";
import { colorCodeOf, dueFromMemo, memoLines, memoWithoutHolidayNote, parseTechbayNeeds } from "@/modules/partner/techbay-needs";

const MEMO =
  "12/02 (수) 까지 필히 반납 부탁드립니다. 부품 수급이 불가하여 반납일까지 완료가 어려운 차량이 있다면, 카톡방에 공유 부탁드립니다. <휴일 반납 시> ‘A구역’과 ‘D구역’ 중 빈 주차구역에 주차해주시고, 공업사 앱 결과보고서에서 반납 위치를 반드시 변경해주세요. 1. 결과보고서 > 반납 위치 변경 2. 구역 선택 (예: [M2] A구역) 3. 상세 위치에 실제 주차 칸 입력 (알파벳+숫자, 예: A30) 4. 차량 사진 첨부";

describe("테크베이 기타 요구 나누기(2026-12-01)", () => {
  it("메모를 문장·제목·번호 단계로", () => {
    const m = memoLines(MEMO);
    expect(m.map((x) => x.text.slice(0, 8))).toEqual(["12/02 (수", "부품 수급이 불", "<휴일 반납 시"]);
    expect(m[2].steps).toHaveLength(4);
    expect(m[2].steps[1]).toBe("구역 선택 (예: [M2] A구역)");
    expect(memoLines("누락1 : 트렁크 리드 내부 사유1 : 고지없음 누락2 : 뒤범퍼 은색 트림 교체 12/02 (수) 까지 필히 반납 부탁드립니다.").map((x) => x.text)).toEqual([
      "누락1 : 트렁크 리드 내부",
      "사유1 : 고지없음",
      "누락2 : 뒤범퍼 은색 트림 교체",
      "12/02 (수) 까지 필히 반납 부탁드립니다.",
    ]);
  });
  it("저장 글(줄바꿈)과 예전 한 줄 글 모두", () => {
    const saved = `테크베이 주문 (요청 2026-12-01)\n[판금/도색] 트렁크 스포일러 - 한판도색\n메모: ${MEMO}\n외장: 세레니티 화이트 펄(W6H)`;
    const a = parseTechbayNeeds(saved)!;
    expect(a.items).toEqual([{ type: "판금/도색", content: "트렁크 스포일러 - 한판도색" }]);
    expect(a.memo).toHaveLength(3);
    expect(a.color).toBe("세레니티 화이트 펄(W6H)");
    // 메모 안의 [M2] 는 작업 항목이 아니다
    const b = parseTechbayNeeds(saved.replace(/\n/g, " "))!;
    expect(b.items).toHaveLength(1);
    expect(b.color).toBe("세레니티 화이트 펄(W6H)");
    expect(parseTechbayNeeds("부분 도장 희망")).toBeNull();
  });
  it("반납일 → 희망 납기", () => {
    expect(dueFromMemo(MEMO, "2026-12-01")).toBe("2026-12-02");
    expect(dueFromMemo("11/23(월) 까지 반납 부탁 드립니다.", "2026-11-20")).toBe("2026-11-23");
    expect(dueFromMemo("01/05 (화) 까지", "2026-12-20")).toBe("2027-01-05");
    expect(dueFromMemo("광택 포함", "2026-12-01")).toBeNull();
    expect(dueFromMemo("13/40 까지", "2026-12-01")).toBeNull();
  });
});

describe("외장 색 → 색상 코드(대표 결정 2026-12-04)", () => {
  it("괄호 안 영문·숫자 코드만 읽는다", () => {
    expect(colorCodeOf("판테라 그레이(PG9)")).toBe("PG9");
    expect(colorCodeOf("어비스 블랙 펄 ( a2b )")).toBe("A2B");
    expect(colorCodeOf("스노우 화이트 펄（SWP）")).toBe("SWP");
    expect(colorCodeOf("NKA")).toBe("NKA");
    expect(colorCodeOf("회색")).toBeNull();
    expect(colorCodeOf("흰색(펄)")).toBeNull();
    expect(colorCodeOf("검정(2023)")).toBeNull();
    expect(colorCodeOf("")).toBeNull();
  });
});

// 대표 2026-12-14 "휴일반납 안내는 늘 동일하니 제거"
describe("memoWithoutHolidayNote", () => {
  const M = "메모누락1 : 루프 한판도색\n사유1 : 랩핑 노후\n\n12/15 (화) 까지 필히 반납 부탁드립니다.\n\n부품 수급이 불가하여 반납일까지 완료가 어려운 차량이 있다면,\n카톡방에 공유 부탁드립니다.\n\n<휴일 반납 시>\n‘A구역’과 ‘D구역’ 중 빈 주차구역에 주차해주시고,\n공업사 앱 결과보고서에서 반납 위치를 반드시 변경해주세요.\n\n1. 결과보고서 > 반납 위치 변경\n2. 구역 선택 (예: [M2] A구역)\n3. 상세 위치에 실제 주차 칸 입력 (알파벳+숫자, 예: A30)\n4. 차량 사진 첨부\n";
  it("휴일 반납 안내 문단만 뺀다", () => {
    const out = memoWithoutHolidayNote(M);
    expect(out).toBe("메모누락1 : 루프 한판도색\n사유1 : 랩핑 노후\n\n12/15 (화) 까지 필히 반납 부탁드립니다.");
  });
  it("안내 뒤 다른 글은 남긴다", () => {
    expect(memoWithoutHolidayNote(M + "\n추가: 키 2개")).toContain("추가: 키 2개");
  });
  it("한 줄로 온 메모도 뺀다", () => {
    expect(memoWithoutHolidayNote(MEMO)).toBe("12/02 (수) 까지 필히 반납 부탁드립니다.");
  });
  it("안내가 없으면 그대로", () => {
    expect(memoWithoutHolidayNote(" 반납 12/02 ")).toBe("반납 12/02");
  });
});
