// 작업장 종류 이름·이름 추천(화면·설정·서버가 함께 쓴다)
import type { WorkplaceKind } from "@/db/schema/branch";

export const WORKPLACE_KIND_LABEL: Record<WorkplaceKind, string> = {
  panel: "판금",
  sand: "샌딩·준비",
  paint: "도장",
  mix: "조색",
  wash: "세차",
  inspect: "검사·출고",
  storage: "보관(창고)",
  waiting: "차량 대기",
  other: "기타",
};

/** 종류를 고르면 이름 칸에 먼저 보여 줄 이름(입력도우미) */
export const WORKPLACE_NAME_SUGGEST: Record<WorkplaceKind, string[]> = {
  panel: ["판금동", "판금 1번 베이"],
  sand: ["샌딩룸", "준비실"],
  paint: ["도장룸", "도장 부스", "건조실"],
  mix: ["조색실"],
  wash: ["세차장"],
  inspect: ["검사장", "출고 대기장"],
  storage: ["부품 창고", "도료 창고", "폐기물 보관장"],
  waiting: ["입고 대기 주차장"],
  other: [],
};
