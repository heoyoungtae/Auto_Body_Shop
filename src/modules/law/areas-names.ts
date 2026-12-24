// 법령 근거 업무 분야 이름(화면·서버 같이 씀, DB 없음). 나누는 법은 areas.ts
export const LAW_AREAS = {
  hire: "채용·근로계약",
  pay: "급여·4대 보험",
  retire: "퇴직",
  tax: "세금·회계",
  repair: "정비업·견적",
  safety: "안전·보건",
  privacy: "고객 정보·문자",
} as const;
export type LawArea = keyof typeof LAW_AREAS;
export const isLawArea = (s: string): s is LawArea => s in LAW_AREAS;
