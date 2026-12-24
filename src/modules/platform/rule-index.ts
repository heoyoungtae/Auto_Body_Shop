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
/** 대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로": 코드 전체를 훑어 남은 기준을 묶음으로 나눔 */
export const RULE_BUNDLES: Record<number, string> = { 1: "견적 기준", 2: "작업·검사 기준", 3: "돈·구매 기준", 4: "인사·작업 배정 기준", 5: "품질·안전·설비 기준", 6: "고객·수리 나머지", 7: "법정 값·시스템 한도(보기만)" };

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
  { k: "catOrder", g: "estimate", name: "같은 번호 안 차례(탈부착 → 판금 → 도장…)", state: "settings", where: "설정 › 견적 기준", href: "/settings/estimate-basis" },
  { k: "calc", g: "estimate", name: "부분 도장·안쪽(내판) 비율, 작은 부품 낱말(몰딩·스포일러)", state: "settings", where: "설정 › 견적 기준", href: "/settings/estimate-basis" },
  { k: "detach", g: "estimate", name: "도장할 때 같이 넣는 탈부착", state: "settings", where: "설정 › 같이 넣는 작업", href: "/settings/estimate-rules" },
  { k: "labor", g: "estimate", name: "공임 기준표(시간당 공임·표준 시간·도장 단가·등급 계수)", state: "settings", where: "설정 › 공임 기준표", href: "/settings/labor" },
  { k: "sheetGrade", g: "estimate", name: "판금 단계표(테크베이 가이드라인: 경 3만·중 5만·심 5~15만). 테크베이 견적 판금 줄에서 단계를 고르면 이 금액, 업체 단가표 판금 칸 범위", state: "settings", where: "설정 › 견적 기준 › 판금 단계", href: "/settings/sheet-grade" },
  { k: "partner", g: "estimate", name: "업체 단가표(테크베이 등 업체 고객 고정 금액)", state: "settings", where: "설정 › 업체 단가표", href: "/settings/labor/partner" },
  { k: "partnerDetach", g: "estimate", name: "업체 단가표 탈부착 금액 기준: 뒷범퍼 탈부착 따로 단가(테크베이 국산·수입 5만), 뒷범퍼 뗄 때 리어램프(0원=포함, 이때 견적은 '뒷범퍼/리어램프(양쪽) 탈부착' 한 줄), 한 부위 탈부착 합계 상한(같은 부위의 작은 부품 번호까지 묶음, 테크베이 5만)", state: "settings", where: "설정 › 업체 단가표 › 탈부착(도장할 때)·탈부착 금액 기준", href: "/settings/labor/partner" },
  { k: "subParts", g: "estimate", name: "세부 부위 이름", state: "settings", where: "설정 › 차 부위·세부 부위", href: "/settings/body-parts" },
  { k: "learnClassify", g: "estimate", name: "고친 기록으로 배운 답(요청 문장 읽기·요청별 견적 줄·항목 구분·작업 자리)·기준·끄기·고정", state: "settings", where: "설정 › 배운 것", href: "/settings/learn" },
  { k: "noRepair", g: "work", name: "수리 없이 출고 까닭 목록·같은 차 다시 왔을 때 알리는 날수", state: "settings", where: "설정 › 작업·검사 기준 › 수리 없이 출고", href: "/settings/work-basis?tab=norepair" },
  { k: "techbay", g: "estimate", name: "테크베이 글 읽기 규칙·기억한 말", state: "settings", where: "설정 › 테크베이", href: "/settings/techbay?tab=words" },
  { k: "insurers", g: "estimate", name: "보험사별 계약 공임·부품 할인율", state: "settings", where: "설정 › 보험사·AOS", href: "/settings/insurers" },
  { k: "parts", g: "estimate", name: "차 부위 목록·코드·그림 면·차형", state: "view", where: "설정 › 견적 기준(보기만)", href: "/settings/estimate-basis", note: "차 그림과 그동안의 기록에 묶여 있어 개발로 더합니다. 없는 부위는 견적의 '목록에 없는 부위 넣기'로 씁니다." },
  { k: "repairMethods", g: "estimate", name: "쓰는 수리 방법(켬·끔·이름·색, 새 방법 더하기)", state: "settings", where: "설정 › 견적 기준 › 수리 방법", href: "/settings/estimate-basis?tab=methods" },
  { k: "lineCatRules", g: "estimate", name: "견적 항목 구분: 진단 조건별 규칙(범퍼 판금+한판 도장=범퍼 오버홀, 판 일부 도장=부분 도장, 범퍼 탈부착=범퍼 오버홀 등)", state: "settings", where: "설정 › 견적 기준 › 항목 구분 기준", href: "/settings/estimate-basis?tab=cats" },
  { k: "codeCat", g: "estimate", name: "견적 항목 구분: 공임 항목별 구분(판금·도장·탈부착·복원…)", state: "settings", where: "설정 › 견적 기준 › 항목 구분 기준", href: "/settings/estimate-basis?tab=cats" },
  { k: "lineCat", g: "estimate", name: "손으로 적은 견적 줄의 항목 구분(8가지)을 정하는 낱말", state: "settings", where: "설정 › 견적 기준 › 항목 구분 기준", href: "/settings/estimate-basis?tab=cats" },
  { k: "bodyType", g: "estimate", name: "차종 이름 → 차형(세단·SUV…) 짐작 낱말", state: "settings", where: "설정 › 견적 기준 › 차형 낱말", href: "/settings/estimate-basis?tab=words" },
  { k: "damageSheet", g: "estimate", name: "손상 부위도 인쇄(견적서·정비명세서 붙임)에서 위치·정도 감추기", state: "settings", where: "설정 › 정책값 › 고객·수리 업무", href: "/settings/policies?g=work" },
  // 작업·검사(2묶음)
  { k: "procChecks", g: "work", name: "공정별 자주 검사·사진 필수·기준 메모", state: "settings", where: "설정 › 작업·검사 기준", href: "/settings/work-basis" },
  { k: "inspect", g: "work", name: "최종 검사 항목(F-05-01)·차례·묻는 공정", state: "settings", where: "설정 › 작업·검사 기준", href: "/settings/work-basis?tab=inspect" },
  { k: "tbShare", g: "money", name: "거래명세서·청구서 단톡방 올리기 알림(켬·시각·받는 사람·모으는 기간)", state: "settings", where: "설정 › 테크베이 › 단톡방 올리기", href: "/settings/techbay?tab=share" },
  { k: "rscFill", g: "work", name: "관제에서 차량 정보 채우기(항목별 켬/끔·읽는 간격·기간)", state: "settings", where: "설정 › 테크베이 › 관제시스템", href: "/settings/techbay?tab=rsc" },
  { k: "shopSheet", g: "work", name: "입고 차량 현황표(관제 남은 작업 싣기·관제에만 있는 차·메모 칸·실시간 새로 보기 간격)", state: "settings", where: "설정 › 테크베이 › 관제시스템", href: "/settings/techbay?tab=rsc" },
  { k: "workEval", g: "people", name: "작업 효율 평가(배점·평가 조건·이상 기록 기준·기준 시간·품질/속도 점수 기준·판정 기준)", state: "settings", where: "설정 › 인사 기준 › 작업 효율 평가", href: "/settings/people-basis?tab=eval" },
  { k: "rscFollow", g: "work", name: "관제 따라 공정 진행(켬/끔·읽는 간격·못 읽을 때 자동 배정으로 돌아가는 시간·관제 작업→우리 공정 대응표·작업자 이름 연결·결과보고서 사진·관제 반영 되돌리기)", state: "settings", where: "설정 › 테크베이 › 관제시스템", href: "/settings/techbay?tab=rsc" },
  { k: "floorPlan", g: "work", name: "공장 배치도(구역 자리·바탕색·관제 위치 이름·작업장·우리 차 놓음·관제에 우리 차가 머물면 우리 자리로 켜기)·오래 머묾 기준·빈 방 알림(받는 사람·시각·간격)", state: "settings", where: "설정 › 배치도", href: "/settings/floor-plan" },
  { k: "intake", g: "work", name: "입고 점검 목록(차체 특이 사항·장착 단말기)", state: "settings", where: "설정 › 작업·검사 기준", href: "/settings/work-basis?tab=intake" },
  { k: "process", g: "work", name: "공정 이름·차례", state: "view", where: "설정 › 작업·검사 기준(보기만)", href: "/settings/work-basis", note: "견적 줄에서 작업 지시서 공정을 만드는 방식과 묶여 있어 보기만 합니다." },
  { k: "wp-kinds", g: "work", name: "공정별 작업장(작업장 자동 배정: 공정마다 1~3순위 작업장 종류)", state: "settings", where: "설정 › 작업·검사 기준 › 공정별 작업장", href: "/settings/work-basis?tab=wpkinds" },
  { k: "step-groups", g: "work", name: "공정 3묶음: 공정마다 들어갈 묶음·묶음 이름", state: "settings", where: "설정 › 작업·검사 기준 › 공정 묶음", href: "/settings/work-basis?tab=groups" },
  // 구매·돈(3묶음)
  { k: "smsWords", g: "money", name: "통장 문자를 입금·출금으로 읽는 낱말", state: "settings", where: "설정 › 돈·구매 기준 › 통장 문자·자동 분류", href: "/settings/money-basis#sms-words" },
  { k: "bankWords", g: "money", name: "통장 거래 자동 분류 낱말(카드 대금·4대보험·세금·이자·수수료·대출)", state: "settings", where: "설정 › 돈·구매 기준", href: "/settings/money-basis" },
  { k: "receipt", g: "money", name: "입고 검수 항목·묻는 때", state: "settings", where: "설정 › 돈·구매 기준", href: "/settings/money-basis?tab=receipt" },
  { k: "evalItems", g: "money", name: "협력업체 평가 항목 이름·배점(100점)", state: "settings", where: "설정 › 돈·구매 기준", href: "/settings/money-basis?tab=eval" },
  { k: "tradeWords", g: "money", name: "품명으로 소모품·도료·공구 가리는 낱말(거래보고 엑셀 새 품목)", state: "settings", where: "설정 › 돈·구매 기준 › 품목 구분 낱말", href: "/settings/money-basis?tab=kinds" },
  { k: "moneyNumbers", g: "money", name: "도료·소모품 '새 입고 때 다 씀'·업체 등록 기준 점수·긴급 평가 기한·유효기간 알림·단가 오름 알림·미수 독촉·정기 결의 차이", state: "settings", where: "설정 › 돈·구매 기준 › 숫자 기준(정책값)", href: "/settings/money-basis?tab=numbers" },
  { k: "ledger", g: "money", name: "거래처 청구 기간·거래명세서 양식(기본값·업체별)·자동 발행·발행 대기 알림·세금계산서 발행 때·늦어도 ○일·영수/청구", state: "settings", where: "설정 › 돈·구매 기준 › 거래처 청구", href: "/settings/money-basis?tab=ledger" },
  { k: "expense", g: "money", name: "지출 계정 20개·재고 단위", state: "view", where: "설정 › 돈·구매 기준(보기만)", href: "/settings/money-basis?tab=view", note: "회계 장부·세무 신고, 품목 기록·견적서 엑셀 양식과 묶여 있어 보기만 합니다." },
  // 인사·작업 배정(4묶음)
  { k: "assign", g: "people", name: "담당 자동 배정: 공정별 필요 역량, 배정 대상(처음: 기술자만), 차례(처음: 남은 공정 적은 사람 먼저), 변경 견적으로 더해진 공정도 같은 방법(묶음이면 그 묶음 담당 먼저)", state: "settings", where: "설정 › 인사 기준", href: "/settings/people-basis" },
  { k: "levels", g: "people", name: "단독 배정·지도자·최종 검사자 역량 단계", state: "settings", where: "설정 › 인사 기준 › 숫자 기준(정책값)", href: "/settings/people-basis?tab=numbers" },
  { k: "training", g: "people", name: "교육 기한·기준(채용 시 교육 14일·효과 확인 30일·합격 80점·미리 알림 3일·대상 입사 90일)", state: "settings", where: "설정 › 인사 기준 › 숫자 기준(정책값)", href: "/settings/people-basis?tab=numbers" },
  { k: "onboard", g: "people", name: "신입 온보딩 항목 이름·기한·누가, 점검 기간 120일", state: "settings", where: "설정 › 인사 기준", href: "/settings/people-basis?tab=onboard" },
  { k: "attendance", g: "people", name: "근태 기준(연장근무 사후 신청 7일·사후 신고 30일·병가 진단서 3일)", state: "settings", where: "설정 › 인사 기준 › 숫자 기준(정책값)", href: "/settings/people-basis?tab=numbers" },
  { k: "leaveKinds", g: "people", name: "근태 종류·역량 단계 이름", state: "view", where: "설정 › 인사 기준(보기만)", href: "/settings/people-basis?tab=view", note: "연차 계산·급여·근로기준법, 역량 표와 묶여 있어 보기만 합니다." },
  { k: "reviewItems", g: "people", name: "인사 평가 항목 이름·근거, 퇴직 점검 항목 이름", state: "settings", where: "설정 › 인사 기준", href: "/settings/people-basis?tab=items" },
  // 품질·안전·설비(5묶음)
  { k: "nc", g: "people", name: "부적합 처리 기한(5S 14일·검사 7일·설비 14일), 같은 유형 90일 안 3번이면 '수정으로 끝' 못 함", state: "settings", where: "설정 › 품질·안전 기준 › 숫자 기준(정책값)", href: "/settings/quality-basis?tab=numbers" },
  { k: "qms", g: "people", name: "품질목표 미달 2달 연속이면 부적합, 앞달 집계 고정 5일, 견적 초과 10%, 문서 검토 365일, 외부 문서 회신 7일", state: "settings", where: "설정 › 품질·안전 기준 › 숫자 기준(정책값)", href: "/settings/quality-basis?tab=numbers" },
  { k: "goals", g: "people", name: "품질목표 목표값(11개 지표)", state: "settings", where: "품질목표 화면", href: "/qms/goals" },
  { k: "fiveS", g: "people", name: "3정5S 구역 이름·일일 점검 항목", state: "settings", where: "설정 › 품질·안전 기준", href: "/settings/quality-basis" },
  { k: "survey", g: "people", name: "고객 만족도 설문 문항·응답 기간 30일·분기 3번 반복 불만", state: "settings", where: "설정 › 품질·안전 기준", href: "/settings/quality-basis?tab=survey" },
  { k: "safety", g: "people", name: "위험성 평가 대책 점수 4, 사고 보고 24시간, 제안 회신 14일", state: "settings", where: "설정 › 품질·안전 기준 › 숫자 기준(정책값)", href: "/settings/quality-basis?tab=numbers" },
  { k: "ppe", g: "people", name: "화학물질 분류별 기본 보호구", state: "settings", where: "설정 › 품질·안전 기준", href: "/settings/quality-basis?tab=ppe" },
  { k: "qualityView", g: "people", name: "5S 월간 평가 항목·점수, 불만 분류, 보호구·공구 점검 목록", state: "view", where: "설정 › 품질·안전 기준(보기만)", href: "/settings/quality-basis?tab=view", note: "품질목표·불만 집계·화학물질 기록·공구 대장과 묶여 있어 보기만 합니다." },
  { k: "notifyBasis", g: "common", name: "알림 분류·중요도(급함·보통·참고)·마지막 것만 남김·휴대폰 푸시 중요도", state: "settings", where: "설정 › 알림 기준", href: "/settings/notify-basis" },
  // 고객·수리 나머지(6묶음)
  { k: "consentLink", g: "estimate", name: "고객 동의 링크 3일·내 차 수첩 링크 90일·하루 주행 40km 추정", state: "settings", where: "설정 › 정책값", href: "/settings/policies" },
  { k: "carbookItems", g: "estimate", name: "내 차 수첩 소모품 기본 교체 주기", state: "settings", where: "설정 › 내 차 수첩", href: "/settings/carbook" },
  { k: "claimDun", g: "estimate", name: "보험 손해사정 요청 1영업일·청구 3영업일·미수 독촉 30일", state: "settings", where: "설정 › 정책값", href: "/settings/policies" },
  { k: "repairMisc", g: "estimate", name: "손상 사진 줄마다 6장, 국세청 휴·폐업 다시 확인 7일, 견적서 같은 품목 이름 닮음 72%", state: "settings", where: "설정 › 정책값", href: "/settings/policies" },
  // 12-04 뒤 새로 박혔던 기준(대표 2026-12-09 "옮긴다")
  { k: "reqCut", g: "estimate", name: "요청↔진단 맞춤 확인: 닮음 60% 넘으면 같은 요청, 1·2등 차이 20% 안이면 확인", state: "settings", where: "설정 › 정책값(estimate.req_*)", href: "/settings/policies?key=estimate.req_like_pct" },
  { k: "smallWords", g: "work", name: "파츠×작업 작은 부품 낱말(캐치·가니시·미러·램프·그릴·몰딩·엠블럼·스포일러·휠)", state: "settings", where: "설정 › 작업·검사 기준 › 파츠×작업", href: "/settings/work-basis?tab=parts" },
  { k: "rscTaskKey", g: "work", name: "관제 작업 → 우리 작업(탈거·부품·판금·샌딩·조색/도장·장착)", state: "settings", where: "설정 › 테크베이 › 관제 따라 진행(관제 작업 → 우리 공정)", href: "/settings/techbay" },
  { k: "rscFollow", g: "work", name: "관제 못 읽음 2번이면 알림, 출고 뒤 14일 더 읽기, 역량 관제 통계 30일", state: "settings", where: "설정 › 정책값(techbay.follow_*·competency.rsc_stat_days)", href: "/settings/policies?key=techbay.follow_alert_fails" },
  { k: "floorLearn", g: "work", name: "배치도 방 종류 배우기: 관제 작업 → 방 종류, 3번·절반 넘게, 최근 차 150대", state: "settings", where: "설정 › 작업장(관제 작업으로 방 종류 맞추기)·정책값(floor.learn_*)", href: "/settings/workplaces" },
  { k: "otherCo", g: "work", name: "다른 회사 구역(원진·모빌리티)", state: "settings", where: "설정 › 배치도(구역 색 '다른 회사')", href: "/settings/floor-plan", note: "이름 낱말은 예전 판 배치를 옮길 때만 씀" },
  { k: "tvIp", g: "people", name: "TV 현황판 주소를 공업사 주소로 보는 기준(30분 안 20번)", state: "settings", where: "설정 › 정책값(hr.tv_ip_*)", href: "/settings/policies?key=hr.tv_ip_hits" },
  { k: "reportBasis", g: "common", name: "보고서 처리 방법 묶음·그림 부위 12곳·리드타임 구간", state: "settings", where: "설정 › 보고서 기준", href: "/settings/report-basis" },
  // 공통
  { k: "policies", g: "common", name: "기한·주기·기준 점수 같은 숫자(정책값)", state: "settings", where: "설정 › 정책값", href: "/settings/policies" },
  { k: "delegation", g: "common", name: "업무·금액별 최종 승인자(전결 규정)", state: "settings", where: "설정 › 전결 규정", href: "/settings/delegation" },
  { k: "permissions", g: "common", name: "업무별로 할 수 있는 역할(권한표)", state: "settings", where: "설정 › 권한표", href: "/settings/permissions" },
  { k: "calendar", g: "common", name: "영업일·휴무일·공휴일", state: "settings", where: "설정 › 영업일·휴무일", href: "/settings/calendar" },
  { k: "simplify", g: "common", name: "간소화(자동 작업 지시서·모두 이상 없음 등)", state: "settings", where: "설정 › 간소화", href: "/settings/simplify" },
  { k: "punch", g: "common", name: "출퇴근 장소(와이파이 주소)", state: "settings", where: "설정 › 출퇴근 장소", href: "/settings/punch" },
  { k: "appLook", g: "common", name: "앱 이름·짧은 이름·강조색·설치한 앱 색·직원 처음 화면 모양", state: "settings", where: "설정 › 앱 설정(회사 전체)", href: "/settings/app-settings" },
  { k: "menuFav", g: "common", name: "☆ 자주 쓰는 메뉴 처음 차례(빈도순)·요즘 점수 줄이는 날 수", state: "settings", where: "설정 › 앱 설정(회사 전체)", href: "/settings/app-settings" },
  { k: "session", g: "common", name: "자리 비우기 잠금 시간·푸는 방법·로그인 유지 시간", state: "settings", where: "설정 › 앱 설정(회사 전체)", href: "/settings/app-settings" },
  // 법정
  { k: "legal", g: "legal", name: "세율·4대보험·최저임금·법정 서식·보존 기간", state: "view", where: "법령을 따름(보기만 화면은 7묶음)", note: "법령이 정한 값이라 공업사가 바꾸지 않습니다. 최저임금·공휴일은 앱이 스스로 갱신합니다." },
  { k: "legalNums", g: "legal", name: "현금영수증 의무 10만 원·간이영수증 3만 원·부가세 10%·성실신고 5억·주 연장근로 12시간·퇴직 정산 14일·취업규칙 10명·퇴직자 서류 3년", state: "view", where: "설정 › 법정 값·시스템 한도", href: "/settings/fixed-values", note: "법이 정한 값이라 보기만 합니다." },
  { k: "lawRefs", g: "legal", name: "앱 글 속 법령 근거와 그 조문(법 개정 때 조문 자동 갱신·신구조문대비표 알림), 계산 숫자는 새 값 후보로 대표 적용", state: "view", where: "설정 › 법령 근거", href: "/settings/laws", note: "조문은 법제처에서 매일 받습니다. 앱 글은 개정 확인 뒤 고칩니다." },
  { k: "limits", g: "common", name: "시스템 한도(사진·파일 크기, 한 쪽 줄 수, 문자 길이, 이력 보관 개수)", state: "view", where: "설정 › 법정 값·시스템 한도", href: "/settings/fixed-values", note: "업무 기준이 아니라 서버를 지키는 한도입니다. 보기만 합니다." },
];

export const ruleCounts = (list: readonly RuleEntry[] = RULES) => ({
  settings: list.filter((r) => r.state === "settings").length,
  builtin: list.filter((r) => r.state === "builtin").length,
  view: list.filter((r) => r.state === "view").length,
});
