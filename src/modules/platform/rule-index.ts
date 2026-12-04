// 규칙 한눈에(대표 2026-12-04 "내장된 기준은 알 수 없으므로 모든 규칙은 설정에서 관리"): 앱이 따르는 규칙이 어디서 정해지는지 한 목록으로.
// 설정에서 고침 / 앱 안에 박힘(옮길 묶음 번호) / 보기만(법령·차 그림에 묶임). 규칙을 설정으로 옮기면 여기 상태를 바꾼다.
export const RULE_GROUPS = { estimate: "견적·수리", work: "작업·검사", money: "구매·돈", people: "인사·품질", common: "공통", legal: "법정" } as const;
export type RuleGroup = keyof typeof RULE_GROUPS;
export const RULE_STATES = {
  settings: { label: "설정에서 고침", tone: "ok" },
  builtin: { label: "앱 안에 박힘", tone: "neutral" },
  view: { label: "보기만", tone: "accent" },
} as const;
export type RuleState = keyof typeof RULE_STATES;
/** 묶음 번호 → 이름(대표 2026-12-04 1묶음부터 선택) */
export const RULE_BUNDLES: Record<number, string> = { 1: "견적 기준", 2: "작업·검사 기준", 3: "돈·구매 기준", 4: "인사·품질 기준" };

export type RuleEntry = {
  /** 규칙 한눈에 안에서만 쓰는 키(바뀐 적 있는지 붙일 때) */
  k: string;
  g: RuleGroup;
  name: string;
  state: RuleState;
  /** 고치는 곳(화면 이름) */
  where: string;
  href?: string;
  /** 아직 앱 안에 박힌 규칙을 옮길 묶음 */
  bundle?: number;
  note?: string;
};

export const RULES: RuleEntry[] = [
  // 견적·수리(1묶음)
  { k: "partOrder", g: "estimate", name: "차 부위 차례(진단 번호·견적 줄 차례)", state: "settings", where: "설정 › 견적 기준", href: "/settings/estimate-basis" },
  { k: "catOrder", g: "estimate", name: "같은 번호 안 차례(탈부착 → 판금 → 도색…)", state: "settings", where: "설정 › 견적 기준", href: "/settings/estimate-basis" },
  { k: "calc", g: "estimate", name: "부분도색·안쪽(내판) 비율, 작은 부품 낱말(몰딩·스포일러)", state: "settings", where: "설정 › 견적 기준", href: "/settings/estimate-basis" },
  { k: "detach", g: "estimate", name: "도장할 때 같이 넣는 탈부착", state: "settings", where: "설정 › 같이 넣는 작업", href: "/settings/estimate-rules" },
  { k: "labor", g: "estimate", name: "공임 기준표(시간당 공임·표준 시간·도장 단가·등급 계수)", state: "settings", where: "설정 › 공임 기준표", href: "/settings/labor" },
  { k: "partner", g: "estimate", name: "업체 단가표(테크베이 등 업체 고객 고정 금액)", state: "settings", where: "설정 › 업체 단가표", href: "/settings/labor/partner" },
  { k: "subParts", g: "estimate", name: "세부 부위 이름", state: "settings", where: "설정 › 차 부위·세부 부위", href: "/settings/body-parts" },
  { k: "techbay", g: "estimate", name: "테크베이 글 읽기 규칙·기억한 말", state: "settings", where: "설정 › 테크베이", href: "/settings/techbay?tab=words" },
  { k: "insurers", g: "estimate", name: "보험사별 계약 공임·부품 할인율", state: "settings", where: "설정 › 보험사·AOS", href: "/settings/insurers" },
  { k: "parts", g: "estimate", name: "차 부위 목록·코드·그림 면·차형", state: "view", where: "설정 › 견적 기준(보기만)", href: "/settings/estimate-basis", note: "차 그림과 그동안의 기록에 묶여 있어 개발로 더합니다. 없는 부위는 견적의 '목록에 없는 부위 넣기'로 씁니다." },
  { k: "lineCat", g: "estimate", name: "견적 항목 구분 8가지를 나누는 기준", state: "builtin", where: "설정 › 견적 기준(옮길 곳)", bundle: 1 },
  { k: "bodyType", g: "estimate", name: "차종 이름 → 차형(세단·SUV…) 알아보기", state: "builtin", where: "설정 › 견적 기준(옮길 곳)", bundle: 1 },
  // 작업·검사(2묶음)
  { k: "procChecks", g: "work", name: "공정별 자주 검사·사진 필수·기준 메모", state: "settings", where: "설정 › 작업·검사 기준", href: "/settings/work-basis" },
  { k: "inspect", g: "work", name: "최종 검사 항목(F-05-01)·차례·묻는 공정", state: "settings", where: "설정 › 작업·검사 기준", href: "/settings/work-basis?tab=inspect" },
  { k: "intake", g: "work", name: "입고 점검 목록(차체 특이 사항·장착 단말기)", state: "settings", where: "설정 › 작업·검사 기준", href: "/settings/work-basis?tab=intake" },
  { k: "process", g: "work", name: "공정 이름·차례·세 묶음", state: "view", where: "설정 › 작업·검사 기준(보기만)", href: "/settings/work-basis", note: "견적 줄에서 작업 지시서 공정을 만드는 방식과 묶여 있어 보기만 합니다." },
  // 구매·돈(3묶음)
  { k: "bankWords", g: "money", name: "통장 거래 자동 분류 낱말(카드 대금·4대보험·세금·이자·수수료·대출)", state: "settings", where: "설정 › 돈·구매 기준", href: "/settings/money-basis" },
  { k: "receipt", g: "money", name: "입고 검수 항목·묻는 때", state: "settings", where: "설정 › 돈·구매 기준", href: "/settings/money-basis?tab=receipt" },
  { k: "evalItems", g: "money", name: "협력업체 평가 항목 이름·배점(100점)", state: "settings", where: "설정 › 돈·구매 기준", href: "/settings/money-basis?tab=eval" },
  { k: "moneyNumbers", g: "money", name: "업체 등록 기준 점수·긴급 평가 기한·유효기간 알림·단가 오름 알림·미수 독촉·정기 결의 차이", state: "settings", where: "설정 › 돈·구매 기준 › 숫자 기준(정책값)", href: "/settings/money-basis?tab=numbers" },
  { k: "expense", g: "money", name: "지출 계정 20개·재고 단위", state: "view", where: "설정 › 돈·구매 기준(보기만)", href: "/settings/money-basis?tab=view", note: "회계 장부·세무 신고, 품목 기록·견적서 엑셀 양식과 묶여 있어 보기만 합니다." },
  // 인사·품질(4묶음)
  { k: "people", g: "people", name: "휴가 종류·평가 항목·5S 점검 항목·설문 문항", state: "builtin", where: "설정 › 인사·품질 기준(만들 곳)", bundle: 4 },
  // 공통
  { k: "policies", g: "common", name: "기한·주기·기준 점수 같은 숫자(정책값)", state: "settings", where: "설정 › 정책값", href: "/settings/policies" },
  { k: "delegation", g: "common", name: "업무·금액별 최종 승인자(전결 규정)", state: "settings", where: "설정 › 전결 규정", href: "/settings/delegation" },
  { k: "permissions", g: "common", name: "업무별로 할 수 있는 역할(권한표)", state: "settings", where: "설정 › 권한표", href: "/settings/permissions" },
  { k: "calendar", g: "common", name: "영업일·휴무일·공휴일", state: "settings", where: "설정 › 영업일·휴무일", href: "/settings/calendar" },
  { k: "simplify", g: "common", name: "간소화(자동 작업 지시서·모두 이상 없음 등)", state: "settings", where: "설정 › 간소화", href: "/settings/simplify" },
  { k: "punch", g: "common", name: "출퇴근 장소(와이파이 주소)", state: "settings", where: "설정 › 출퇴근 장소", href: "/settings/punch" },
  // 법정
  { k: "legal", g: "legal", name: "세율·4대보험·최저임금·법정 서식·보존 기간", state: "view", where: "법령을 따름(보기만 화면은 4묶음)", note: "법령이 정한 값이라 공업사가 바꾸지 않습니다. 최저임금·공휴일은 앱이 스스로 갱신합니다." },
];

export const ruleCounts = (list: readonly RuleEntry[] = RULES) => ({
  settings: list.filter((r) => r.state === "settings").length,
  builtin: list.filter((r) => r.state === "builtin").length,
  view: list.filter((r) => r.state === "view").length,
});
