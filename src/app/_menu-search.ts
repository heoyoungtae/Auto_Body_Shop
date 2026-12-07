// 메뉴 찾기 — 사이드 메뉴 맨 위 검색칸의 거르기 규칙(사용자 확정 2026-11-11 "제안대로 만들기").
// 메뉴 이름·묶음 이름·표준서 번호·별칭(직원들이 흔히 쓰는 다른 말)으로 찾는다.
// 초성(ㄱㅈ → 견적), 치는 중인 글자(견저 → 견적), 한/영을 깜빡하고 친 영문 자판(ruswjr → 견적)도 알아듣는다.
// 띄어쓰기와 '·' 같은 기호는 무시한다. 권한 거르기는 이 파일이 아니라 사이드바(_sidebar.tsx)의 allowed 가 맡는다.
import { PAGE_HELP, ROUTE_HELP } from "@/modules/help/pages";
import { REPORTS } from "@/modules/report/catalog";
import { MENU, TOP, type MenuItem } from "./_menu";

/** 메뉴 이름 → 별칭. 새 메뉴를 만들면 여기에도 직원들이 부를 만한 말을 적는다(테스트가 모든 메뉴에 있는지 본다). */
export const MENU_ALIAS: Record<string, string[]> = {
  대시보드: ["홈", "첫화면", "현황"],
  "사내 표준서": ["표준서", "절차서", "규정", "매뉴얼", "품질매뉴얼", "총람", "양식집", "업무표준", "ISO"],
  "통계·보고서": ["통계", "매출", "리포트", "보고"],
  "내 할 일": ["할일", "해야할일", "처리할일"],
  일정표: ["달력", "캘린더", "스케줄"],
  업무지시: ["지시", "지시사항", "결과보고"],
  업무일지: ["일지", "일일보고"],
  직무기술서: ["직무", "직무설명", "업무분장", "역할", "자격조건", "채용공고", "JD"],
  "신입 오리엔테이션": ["오리엔테이션", "신입", "신입교육", "입사", "OJT", "수습"],
  결재: ["승인", "전자결재", "기안"],
  알림: ["공지", "새소식"],
  "상담·예약": ["예약", "상담", "전화상담", "문의"],
  "견적 요청함": ["홈페이지요청함", "견적요청", "온라인견적", "사진견적", "비밀답변", "누리집"],
  "자주 묻는 질문": ["FAQ", "질문", "홈페이지글", "누리집글"],
  공지사항: ["홈페이지공지", "게시판", "이벤트", "첫화면띠"],
  "작업 사례": ["수리사례", "전후사진", "번호판가리기", "포트폴리오"],
  기술자료: ["정비상식", "차량관리", "부식", "녹", "칼럼"],
  "후기·사진·인증": ["후기", "리뷰", "별점", "공업사사진", "인증", "자격", "첫화면배경"],
  "입고 차량 현황": ["현황표", "현황 인쇄", "입고현황", "차량현황", "아침 현황", "남은 작업"],
  "입고·진단": ["입고", "접수", "차량입고", "진단"],
  "견적·고객 승인": ["견적서", "견적", "고객승인", "동의"],
  "작업·공정": ["판금", "도색", "도장", "수리", "작업지시", "작업 지시서", "작업지시서", "지시서", "작업 공정", "작업공정", "공정"],
  "작업 보드": ["작업보드", "칸 잡기", "파츠", "내 작업", "작업 고르기", "관제처럼"],
  "검사·출고": ["출고", "품질검사", "인도", "출차"],
  "AOS 지급 엑셀 맞추기": ["AOS", "에이오에스", "지급", "엑셀", "입금", "보험", "맞추기"],
  "보험사·AOS": ["보험사", "AOS", "에이오에스", "공제조합", "렌터카", "공임", "단가"],
  "보험 청구": ["보험", "보험사", "청구", "손해사정"],
  "고객·차량": ["고객", "차량", "차량번호", "전화번호", "고객카드"],
  "보증 수리": ["보증", "재수리", "AS", "에이에스"],
  "만족도·불만": ["불만", "클레임", "민원", "설문", "해피콜"],
  "문자 발송": ["문자", "SMS", "단체문자"],
  "발송 이력": ["문자이력", "보낸문자"],
  "문구 서식": ["문자서식", "템플릿"],
  "기프티콘 발송": ["선물", "쿠폰"],
  "기프티콘 이력": ["보낸선물", "쿠폰이력"],
  "설비 대장": ["장비", "기계", "설비"],
  "일상 점검": ["점검표", "일일점검"],
  윤활: ["오일", "그리스", "주유"],
  예방정비: ["PM", "정기점검"],
  "측정 장비 교정": ["교정", "게이지", "측정기"],
  "3정5S 점검": ["5S", "정리정돈", "청소"],
  치공구: ["공구", "지그"],
  "개선 제안": ["제안", "아이디어", "건의"],
  품질목표: ["목표", "KPI"],
  "부적합·시정 조치": ["부적합", "시정조치", "NC", "재발방지"],
  "문서 목록": ["표준서", "문서", "양식"],
  "기록 보관함": ["기록", "기록찾기", "보관", "이력", "변경이력", "문서찾기", "파기", "보존기간"],
  "문서 수발신·공문": ["공문", "수신", "발신", "접수", "수발신", "회신", "관공서", "우편"],
  "문서 개정 요청": ["개정", "표준서수정"],
  "법규 대장": ["법규", "법령", "인허가"],
  "리스크·기회": ["리스크", "위험", "기회"],
  "내부 심사": ["심사", "감사", "내부감사"],
  "조직 상황 검토": ["이해관계자", "SWOT", "조직상황"],
  경영검토: ["경영회의", "경영"],
  협력업체: ["거래처", "업체", "공급업체", "협력사", "계좌"],
  "발주·입고": ["발주", "주문", "구매", "부품주문"],
  재고: ["품목", "품목등록", "부품", "부품등록", "자재", "자재등록", "재고조사", "페인트", "도료"],
  외주: ["외주수리", "위탁"],
  "비품·자산": ["비품", "자산"],
  "설비 라벨": ["라벨", "QR", "설비 스티커"],
  "감가상각 대장": ["감가상각", "상각", "장부가", "고정자산"],
  "연간 예산": ["예산", "예산 입력", "사업 계획", "목표 매출", "손익분기"],
  "회계 장부(기초 잔액·자금 전표)": ["회계 장부", "기초 잔액", "자금 전표", "자본금", "대출", "차입금", "이자", "분개", "계정과목"],
  "사고·아차사고": ["사고", "산재", "아차"],
  "화학물질·MSDS": ["MSDS", "화학물질", "도료", "유해물질"],
  위험성평가: ["위험성", "안전"],
  "환경 관리": ["폐기물", "폐유", "VOC", "배출"],
  "직원 명부·역량표": ["직원", "사원", "명부", "역량"],
  "계약서·서약서": ["근로계약서", "계약서", "서약서"],
  취업규칙: ["규칙", "사규"],
  "연차 사용 촉진": ["연차 촉진", "미사용 연차", "연차수당", "연차 소진"],
  "출퇴근·근태": ["출근", "퇴근", "근태", "연장근무", "지각"],
  "교육 훈련": ["교육", "훈련"],
  "사내 교재": ["교재", "교육자료", "매뉴얼"],
  인사평가: ["평가", "고과"],
  "퇴직 처리": ["퇴사", "퇴직금"],
  재직증명서: ["증명서", "경력증명"],
  급여대장: ["급여", "월급", "임금", "봉급"],
  "내 임금명세서": ["명세서", "월급명세", "급여명세"],
  "입출금": ["입금", "출금", "돈받기", "돈내기", "받은돈", "낸돈", "지급", "입출금전표"],
  "청구·수납": ["수납", "입금", "미수금", "받을돈"],
  "지출 결의": ["지출", "경비", "비용"],
  "정기 결의": ["매달", "임차료", "월세", "공과금", "고정비"],
  "통장·카드 내역": ["통장", "계좌", "입출금", "카드내역", "카드 승인", "문자 연동", "엑셀 올리기", "홈택스", "세금계산서 조회", "은행"],
  "매출처 원장": ["업체 외상", "외상매출금", "거래처 원장", "거래명세서", "외상매출금", "업체 청구", "거래처 청구서", "청구서", "월말 정산", "익월 정산", "업체 미수", "받을돈", "월합계 세금계산서"],
  "테크베이 상품화 접수": ["상품화 접수", "상품화접수", "테크베이 접수", "접수 불러오기", "입고완료 보내기", "놓친 건", "입고완료 주문", "업체 주문 앱", "techbay", "헤이딜러", "상품화", "업체 주문", "주문 확인", "거래처 앱"],
  테크베이: ["테크베이 설정", "테크베이 연결", "테크베이 로그인", "상품화 접수 감시", "감시", "기억한 말", "테크베이 TV"],
  "매입처 원장": ["외상매입금", "미지급금", "선입금", "협력업체 원장", "거래처 정산", "외상", "매입", "지급", "미지급", "줄돈", "원장", "거래처 원장"],
  마감: ["일마감", "월마감", "결산"],
  "세금·절세": ["세금", "절세", "부가세", "종합소득세", "법인세", "원천세", "신고 일정", "감면", "세무"],
  "사업장 정보": ["사업자등록", "회사정보", "사업장"],
  "규칙 한눈에": ["규칙한눈에", "규칙", "모든 규칙", "규칙 목록", "내장 기준", "앱 안 규칙", "기준 목록"],
  "인사 기준": ["인사기준", "작업 배정", "자동 배정", "담당 배정", "배정 기준", "필요 역량", "온보딩 항목", "인사 평가 항목", "퇴직 점검 항목", "교육 기한"],
  "법정 값·시스템 한도": ["법정값", "법정 기준", "시스템 한도", "파일 크기", "사진 크기", "현금영수증 의무", "주 52시간", "연장근로 한도", "문자 길이"],
  "품질·안전 기준": ["품질기준", "안전기준", "5S 구역", "구역 이름", "일일 점검 항목", "설문 문항", "만족도 설문", "기본 보호구", "보호구", "부적합 기한", "위험성 평가 점수", "문서 검토 주기"],
  "알림 기준": ["알림 분류", "알림 중요도", "급한 알림", "참고 알림", "푸시 기준", "알림 설정"],
  "돈·구매 기준": ["돈기준", "구매기준", "통장 자동 분류", "자동 분류 낱말", "입고 검수 항목", "업체 평가 항목", "평가 배점", "지출 계정", "재고 단위"],
  "작업·검사 기준": ["작업기준", "검사기준", "자주 검사", "최종 검사 항목", "출고 검사", "입고 점검 목록", "장착 단말기", "차체 특이 사항", "공정 검사"],
  "견적 기준": ["견적기준", "부위차례", "부위순서", "번호순서", "우선순위", "기준", "견적 자동 규칙", "탈부착 규칙", "함께 떼는 부품", "자동 견적", "견적 규칙", "헤드램프 탈부착", "테일램프"],
  "공임 기준표": ["공임", "시간당공임", "단가"],
  "업체 단가표": ["테크베이 단가", "업체 단가", "거래처 단가", "계약 단가", "판당 단가", "고정 단가", "수입차 단가"],
  간소화: ["간편 모드", "간편", "줄이기", "단순화"],
  정책값: ["기준값", "정책"],
  "전결 규정": ["전결", "위임"],
  "로그인 계정": ["직원·역할", "계정", "사용자", "아이디", "역할", "접속", "접속 현황", "비밀번호 초기화", "임시 비밀번호", "로그아웃", "잠금"],
  권한표: ["권한"],
  "문자 발송 서비스": ["문자설정"],
  "카카오 알림톡": ["카카오", "알림톡"],
  "기프티콘 공급사": ["기프티콘설정"],
  "영업일·휴무일": ["휴일", "공휴일", "휴무"],
  "차 부위·세부 부위": ["세부부위", "부품 이름", "차 부위", "파트", "적재함"],
  "TV 현황판": ["TV", "티비", "현황판", "전광판", "모니터", "작업현황"],
  "TV 현황판(테크베이)": ["테크베이", "techbay", "테크베이 TV", "업체 현황판", "PRND"],
  "본점·지점": ["지점", "본점", "분점", "지사", "사업장", "종사업장", "지점코드", "지점추가"],
  "배치도": ["공장배치도", "공장 배치", "배치", "위치현황", "관제위치", "도장룸", "샌딩룸", "구역"],
  "배운 것(자동 분류)": ["배운것", "학습", "자동분류", "자동 분류", "배운 답", "추천", "기억", "요청 문장", "항목 구분 학습", "작업 자리"],
  "작업장": ["작업공간", "판금동", "도장부스", "부스", "베이", "리프트", "창고", "하치장", "현장위치"],
  "TV 현황판 연결": ["TV링크", "티비링크", "크롬캐스트", "전송", "미니PC"],
  "앱 설정(이름·로고·모양)": ["로고", "아이콘", "파비콘", "심벌", "브랜드", "제이모터스", "홈화면", "앱 이름", "강조색", "상태줄"],
  "앱 설정(내 화면·알림)": ["다크모드", "어두운 화면", "밝은 화면", "밝기", "글자 크기", "글씨 크게", "테마", "스타일", "촘촘", "알림 소리", "클랙슨", "앱 설치"],
  "홈페이지 꾸미기": ["홈페이지설정", "누리집", "웹사이트", "jmotors", "개인정보처리방침", "개업일", "홈페이지메뉴", "바닥글", "첫화면단락", "홈페이지문구", "화면글"],
  "내 차 수첩(고객용)": ["차계부", "고객앱", "고객용", "고객화면", "손님화면", "마이페이지"],
  "서버·새 버전 올리기": ["서버", "업데이트", "새버전", "버전", "미니PC", "디스크", "백업상태", "서버정보"],
  "도메인(앱 주소)": ["도메인", "앱주소", "가비아", "클라우드플레어", "cloudflare", "토큰", "dns", "만료", "계정금고"],
  "출퇴근 장소(와이파이)": ["아이피", "IP", "와이파이", "wifi", "출근장소"],
  "도움말 센터": ["도움말", "사용법", "매뉴얼"],
  "내 계정·비밀번호": ["비밀번호", "비번", "내정보"],
};

// ── 한글 낱자
const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const JONG = ["", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
const BASE = 0xac00;
const isSyllable = (c: string) => c >= "가" && c <= "힣";
const isCho = (c: string) => CHO.includes(c);
const parts = (c: string) => {
  const n = c.charCodeAt(0) - BASE;
  return { cho: Math.floor(n / 588), jung: Math.floor((n % 588) / 28), jong: n % 28 };
};

/** 글자마다 초성으로: "견적" → "ㄱㅈ" (한글이 아닌 글자는 그대로) */
export const chosung = (s: string) => [...s].map((c) => (isSyllable(c) ? CHO[parts(c).cho] : c)).join("");

/** 띄어쓰기·기호를 빼고 영문은 소문자로 */
export const normalize = (s: string) => s.toLowerCase().replace(/[\s·・.,\-_()/~]+/g, "");

// ── 영문 자판으로 친 글자를 한글로(두벌식)
const KEY: Record<string, string> = {
  q: "ㅂ", w: "ㅈ", e: "ㄷ", r: "ㄱ", t: "ㅅ", y: "ㅛ", u: "ㅕ", i: "ㅑ", o: "ㅐ", p: "ㅔ",
  a: "ㅁ", s: "ㄴ", d: "ㅇ", f: "ㄹ", g: "ㅎ", h: "ㅗ", j: "ㅓ", k: "ㅏ", l: "ㅣ",
  z: "ㅋ", x: "ㅌ", c: "ㅊ", v: "ㅍ", b: "ㅠ", n: "ㅜ", m: "ㅡ",
  Q: "ㅃ", W: "ㅉ", E: "ㄸ", R: "ㄲ", T: "ㅆ", O: "ㅒ", P: "ㅖ",
};
const V2: Record<string, string> = { ㅗㅏ: "ㅘ", ㅗㅐ: "ㅙ", ㅗㅣ: "ㅚ", ㅜㅓ: "ㅝ", ㅜㅔ: "ㅞ", ㅜㅣ: "ㅟ", ㅡㅣ: "ㅢ" };
const C2: Record<string, string> = { ㄱㅅ: "ㄳ", ㄴㅈ: "ㄵ", ㄴㅎ: "ㄶ", ㄹㄱ: "ㄺ", ㄹㅁ: "ㄻ", ㄹㅂ: "ㄼ", ㄹㅅ: "ㄽ", ㄹㅌ: "ㄾ", ㄹㅍ: "ㄿ", ㄹㅎ: "ㅀ", ㅂㅅ: "ㅄ" };
const C2_SPLIT: Record<string, [string, string]> = Object.fromEntries(Object.entries(C2).map(([k, v]) => [v, [k[0], k[1]]]));

/** "ruswjr" → "견적". 자판 글자가 아닌 것이 섞이면 null */
export function qwertyToHangul(s: string): string | null {
  if (!/^[a-zA-Z]+$/.test(s)) return null;
  const jamo = [...s].map((c) => KEY[c] ?? KEY[c.toLowerCase()]);
  let out = "";
  let cho: string | null = null;
  let jung: string | null = null;
  let jong: string | null = null;
  const flush = () => {
    if (cho && jung) out += String.fromCharCode(BASE + CHO.indexOf(cho) * 588 + JUNG.indexOf(jung) * 28 + JONG.indexOf(jong ?? ""));
    else out += (cho ?? "") + (jung ?? "");
    cho = jung = jong = null;
  };
  for (const j of jamo) {
    if (isCho(j)) {
      if (cho && jung && !jong && JONG.includes(j)) jong = j;
      else if (cho && jung && jong && C2[jong + j]) jong = C2[jong + j];
      else {
        flush();
        cho = j;
      }
    } else if (jong) {
      // 받침이 다음 글자의 첫소리로 넘어간다: 견ㅈ+ㅓ → 견저
      const [keep, move]: [string | null, string] = C2_SPLIT[jong] ?? [null, jong];
      jong = keep;
      flush();
      cho = move;
      jung = j;
    } else if (jung && V2[jung + j]) jung = V2[jung + j];
    else if (cho && !jung) jung = j;
    else {
      flush();
      jung = j;
    }
  }
  flush();
  return out;
}

/** 찾는 말의 한 글자 c 가 메뉴의 한 글자 t 와 맞는가. last 는 아직 치는 중인 마지막 글자(받침 없음) */
const charHit = (t: string, c: string, last: boolean) => {
  if (t === c) return true;
  if (!isSyllable(t)) return false;
  if (isCho(c)) return CHO[parts(t).cho] === c;
  if (last && isSyllable(c)) {
    const a = parts(t);
    const b = parts(c);
    return b.jong === 0 && a.cho === b.cho && a.jung === b.jung;
  }
  return false;
};

/** text 안에서 q 가 처음 맞는 자리(못 찾으면 -1). 둘 다 normalize 한 값 */
export function findIn(text: string, q: string): number {
  const t = [...text];
  const c = [...q];
  for (let i = 0; i + c.length <= t.length; i++) if (c.every((ch, k) => charHit(t[i + k], ch, k === c.length - 1))) return i;
  return -1;
}

export type MenuEntry = MenuItem & {
  group?: string;
  groupId?: string;
  /** 메뉴 안의 화면(예: 재고 › 재고 품목 등록)이면 그 메뉴 이름 */
  parent?: string;
  /** 보고서 한 줄 설명(보고서는 이름 다음으로 설명 낱말로도 찾는다) */
  desc?: string;
};
export type MenuHit = MenuEntry & {
  score: number;
  /** 메뉴 이름에서 맞은 글자 자리(굵게 표시). 별칭·번호로 맞으면 없음 */
  mark?: { start: number; end: number };
  /** 이름이 아닌 것으로 맞았을 때 그 말(예: 별칭 '도색') */
  via?: string;
};

/** 메뉴 전체(맨 위 화면 + 묶음 안 화면)를 한 줄로 */
// 다른 묶음에 보이는 바로가기(also)는 빼고 원래 자리만 찾는다
export const ALL_ENTRIES: MenuEntry[] = [...TOP.map((i) => ({ ...i })), ...MENU.flatMap((g) => g.items.filter((i) => !i.also).map((i) => ({ ...i, group: g.label, groupId: g.id })))];

/**
 * 메뉴에는 없지만 메뉴 안에서 들어가는 화면(등록·점검·사용 등). 화면 도움말 제목으로 찾게 한다.
 * 예: '품목 등록'은 재고 화면 안의 단추라 메뉴 이름에 없지만, 화면 제목 '재고 품목 등록'으로 찾아 바로 연다.
 * 보이는 권한은 그 화면이 든 메뉴를 따른다. 번호가 들어가는 화면([id])과 메뉴 밖 화면(로그인·고객용)은 뺀다.
 */
export const SUB_ENTRIES: MenuEntry[] = Object.entries(ROUTE_HELP)
  .filter(([route]) => !route.includes("["))
  .flatMap(([route, key]) => {
    if (ALL_ENTRIES.some((e) => e.href?.split("?")[0] === route)) return [];
    const parent = ALL_ENTRIES.filter((e) => e.href && !e.href.includes("?") && route.startsWith(e.href + "/")).sort((a, b) => b.href!.length - a.href!.length)[0];
    if (!parent) return [];
    const { title } = PAGE_HELP[key] as { title: string };
    return [{ label: title, href: route, group: parent.group, groupId: parent.groupId, std: parent.std, perm: parent.perm, roles: parent.roles, parent: parent.label }];
  });

/**
 * 보고서 센터 안의 보고서 하나하나(대표 2026-12-05 "관제 기록 분석이 메뉴 검색에 안 나온다" → 진행).
 * 이름(예: 관제 기록 분석)과 설명 낱말로 찾아 그 보고서를 바로 연다. 보이는 권한은 보고서마다의 권한을 따른다
 */
export const REPORT_ENTRIES: MenuEntry[] = (() => {
  const top = ALL_ENTRIES.find((e) => e.href === "/reports");
  return REPORTS.filter((r) => !r.phase).map((r) => ({ label: r.title, href: `/reports/${r.id}`, group: top?.group, groupId: top?.groupId, std: r.std, perm: [r.perm], parent: top?.label ?? "통계·보고서", desc: r.desc }));
})();

/** 이름의 normalize 한 글자 자리를 원래 글자 자리로 바꾼다(굵게 표시용) */
function markOf(label: string, start: number, len: number) {
  const idx: number[] = [];
  [...label].forEach((ch, i) => {
    if (normalize(ch)) idx.push(i);
  });
  return { start: idx[start], end: idx[start + len - 1] + 1 };
}

/** 한 낱말이 메뉴 하나에 맞는 점수(0이면 안 맞음) */
function scoreWord(e: MenuEntry, w: string): { score: number; mark?: { start: number; end: number }; via?: string } {
  const label = normalize(e.label);
  const at = findIn(label, w);
  if (at >= 0) return { score: (at === 0 ? 100 : 80) - Math.min(at, 10) - (e.parent ? 5 : 0), mark: markOf(e.label, at, [...w].length) };
  for (const a of MENU_ALIAS[e.label] ?? []) {
    const p = findIn(normalize(a), w);
    if (p >= 0) return { score: p === 0 ? 60 : 50, via: a };
  }
  // 보고서는 설명 낱말로도(예: 병목 → 관제 기록 분석)
  if (e.desc && [...w].length >= 2 && findIn(normalize(e.desc), w) >= 0) return { score: 35, via: "보고서 내용" };
  // 메뉴 안 화면은 제목으로만 찾는다(번호·묶음으로는 그 메뉴가 나오면 충분하다). 같은 점수면 메뉴가 앞에
  if (e.parent) return { score: 0 };
  if (e.std && findIn(normalize(e.std), w) >= 0) return { score: 45, via: e.std };
  if (e.group && findIn(normalize(e.group), w) >= 0) return { score: 30, via: e.group };
  return { score: 0 };
}

/** 찾는 말 하나를 그대로·영문 자판→한글로 바꿔 두 번 맞춰 보고 나은 쪽 */
function scoreQuery(e: MenuEntry, raw: string) {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  let total = 0;
  let mark: MenuHit["mark"];
  let via: string | undefined;
  for (const word of words) {
    const tries = [normalize(word), normalize(qwertyToHangul(word) ?? "")].filter(Boolean);
    const best = tries.map((w) => scoreWord(e, w)).sort((a, b) => b.score - a.score)[0];
    if (!best || !best.score) return null;
    total += best.score;
    mark ??= best.mark;
    via ??= best.via;
  }
  return { score: total, mark, via };
}

/** 찾기: 맞는 메뉴를 점수 높은 순으로(같으면 메뉴 순서). 거르기(권한·개발 예정)는 부르는 쪽에서 */
export function searchMenu(q: string, entries: MenuEntry[] = [...ALL_ENTRIES, ...SUB_ENTRIES, ...REPORT_ENTRIES]): MenuHit[] {
  return entries
    .map((e, order) => ({ e, order, r: scoreQuery(e, q) }))
    .filter((x) => x.r)
    .sort((a, b) => b.r!.score - a.r!.score || a.order - b.order)
    .map(({ e, r }) => ({ ...e, ...r! }));
}
