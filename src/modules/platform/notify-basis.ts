// 알림 분류·중요도 기준(대표 2026-12-07 "분류도", "중요도도"). 처음 값은 여기, 대표가 설정 › 알림 기준에서 고친다
// (대표 원칙 2026-12-04: 모든 규칙은 설정에서). 알림 표에는 종류·중요도를 적지 않고, 볼 때마다 이 기준으로 나눈다.
// 그래서 기준을 고치면 이미 온 알림에도 바로 맞는다.

export const NOTICE_LEVELS = { urgent: "급함", normal: "보통", info: "참고" } as const;
export type NoticeLevel = keyof typeof NOTICE_LEVELS;
export const isLevel = (v: unknown): v is NoticeLevel => typeof v === "string" && v in NOTICE_LEVELS;
const LEVEL_RANK: Record<NoticeLevel, number> = { urgent: 2, normal: 1, info: 0 };
/** a 가 b 이상인가(급함 > 보통 > 참고) */
export const levelAtLeast = (a: NoticeLevel, b: NoticeLevel) => LEVEL_RANK[a] >= LEVEL_RANK[b];

export type NoticeKind = {
  key: string;
  label: string;
  /** 알림이 가리키는 화면 주소 앞부분(예: /repairs) */
  paths: string[];
  /** 주소로 못 나눌 때(가리키는 화면이 없을 때) 알림 글에 이 말이 있으면 이 종류 */
  words: string[];
  /** 이 종류의 기본 중요도(아래 말 규칙이 먼저) */
  level: NoticeLevel;
};

export type NotifyBasis = {
  kinds: NoticeKind[];
  /** 알림 글에 이 말이 있으면 급함(먼저 봄). * 는 아무 글자 */
  urgentWords: string[];
  /** 알림 글에 이 말이 있으면 참고 */
  infoWords: string[];
  /** 같은 모양 알림은 마지막 것만 안 읽음으로 남김(앞의 것은 저절로 읽음) */
  latestOnly: string[];
  /** 휴대폰으로 깨울 가장 낮은 중요도 */
  push: NoticeLevel;
  /** 작업자(역할이 기술자 하나뿐인 사람)에게는 이 낱말이 든 알림만 보낸다(대표 2026-12-11 "작업자에게 알람 폭탄을 보내면 안된다. 꼭 필요한 알람만").
   *  끄면(workerOnly false) 다른 직원과 같이 모두 보낸다 */
  workerOnly: boolean;
  workerWords: string[];
  /** 알림 줄이기(대표 2026-12-16 "알림이 너무 많다", "40건도 많은데?") */
  /** 한 사람이 역할이 여러 개라 같은 글을 잇달아 받으면 한 번만(같은 글이 sameMin 분 안에 또 오면 버림) */
  onePerPerson: boolean;
  sameMin: number;
  /** 본인이 누른 일로 생긴 알림은 본인에게 보내지 않는다(급함은 그대로) */
  skipSelf: boolean;
  /** 이 낱말이 든 알림은 만들지 않는다(보드·목록·메뉴 숫자로 본다). * 는 아무 글자 */
  offWords: string[];
  /** 이 낱말이 든 알림은 같은 글을 사람마다 처음 한 번만(날마다 되풀이 금지) */
  onceWords: string[];
  /** 관제에서 우리 직원이 아닌 계정(테크베이 쪽 등)이 시작한 칸을 우리 앱 기준으로 되돌릴 때는 알리지 않는다(작업 기록에는 남김) */
  quietRscOutsider: boolean;
};


/** 어느 종류에도 들지 않는 알림 */
export const ETC_KIND = { key: "etc", label: "기타" } as const;

export const DEFAULT_NOTIFY_BASIS: NotifyBasis = {
  kinds: [
    { key: "techbay", label: "테크베이", paths: ["/portal-orders", "/settings/techbay"], words: ["테크베이", "상품화"], level: "normal" },
    { key: "repair", label: "수리·견적", paths: ["/repairs", "/consults", "/customers", "/work", "/estimate", "/estimates", "/claims", "/reviews", "/verify"], words: ["견적", "수리", "상담", "작업 지시서", "출고"], level: "normal" },
    { key: "purchase", label: "구매·재고", paths: ["/purchases", "/stock", "/suppliers", "/outsource", "/tools", "/fixtures", "/equipment", "/chemicals"], words: ["발주", "재고", "협력업체", "외주", "치공구", "비품"], level: "normal" },
    { key: "quality", label: "품질", paths: ["/nc", "/complaints", "/corr", "/suggestions", "/five-s", "/std", "/qms", "/audits", "/risks", "/hazards", "/incidents", "/environment", "/legal", "/certificates", "/records"], words: ["부적합", "불만", "검사", "표준서", "3정5S"], level: "normal" },
    { key: "people", label: "사람·근태", paths: ["/staff", "/attendance", "/training", "/jobs", "/schedule", "/journal", "/payroll", "/my"], words: ["연차", "교육", "근로", "출퇴근", "업무일지", "직원"], level: "normal" },
    { key: "money", label: "돈", paths: ["/money", "/gifts"], words: ["입금", "통장", "청구서", "세금계산서", "미수"], level: "normal" },
    { key: "task", label: "업무지시·결재", paths: ["/tasks", "/approvals", "/todo", "/messages"], words: ["업무지시", "결재", "결과보고"], level: "normal" },
    { key: "server", label: "서버·새 버전", paths: ["/settings", "/homepage", "/site"], words: ["새 버전", "서버", "백업", "인증서", "도메인"], level: "normal" },
  ],
  urgentWords: ["불합격", "기한 지남", "실패", "끊겨", "멈춰", "바이러스", "서버 위험", "공격 의심", "중대 부적합", "사용 금지", "분실", "[긴급]", "맞지 않", "읽지 못했", "새 오류", "효과 없음", "근로시간 경고"],
  infoWords: ["새 버전*있음", "자동 생성", "에 반영(", "바꿨습니다", "자동 발행"],
  latestOnly: ["새 버전*있음"],
  push: "normal",
  workerOnly: true,
  // 작업자 본인이 해야 하거나 꼭 알아야 하는 것만: 받은 지시·보완 요청, 나에게 맡긴 작업, 연장근무 동의, 서명·결재 결과, 법정 연차 촉진,
  // 교육 배정·시한, 지급품 수령 확인, 내가 맡은 시정 조치·구역·윤활, 공용 일정 취소, 긴급. 손상 진단 대기·새 작업(칸 골라 잡기)·새 일정 등 '모두에게' 가는 것은 뺌
  // 2026-12-16 대표 "작업자 알림도 꼭 필요한 것으로만": 작업 배정(내 작업 화면에 보임)·결재 확정(휴가 신청 화면에 보임) 뺌
  workerWords: ["업무지시", "보완 요청", "연장근무 지시", "서명 요청", "반려됨", "연차", "교육 배정", "교육 시한", "지급", "시정 조치", "구역 담당", "개선하고", "윤활", "공용 일정 취소", "[긴급]"],
  onePerPerson: true,
  sameMin: 10,
  skipSelf: true,
  // 차 한 대가 단계를 넘을 때마다 오던 소식·보드에 이미 보이는 것(대표 2026-12-16): 작업 보드·입고 차량 현황·메뉴 숫자·배치도로 본다
  offWords: ["작업 지시서 자동 생성", "손상 진단 대기", "상품화 접수*새로 들어옴", "째 머묾(기준", "공정 칸 확인 필요"],
  onceWords: ["기한 지남"],
  quietRscOutsider: true,
};

/** 만들지 않을 알림인가(설정 '만들지 않을 알림'). 급함 낱말이 든 것은 늘 만든다 */
export const noticeOff = (b: Pick<NotifyBasis, "offWords" | "urgentWords">, title: string) => b.offWords.some((w) => wordHit(title, w)) && !b.urgentWords.some((w) => wordHit(title, w));

/** 이 알림을 작업자에게 보내나 */
export function workerPass(b: Pick<NotifyBasis, "workerOnly" | "workerWords">, title: string) {
  return !b.workerOnly || b.workerWords.some((w) => wordHit(title, w));
}

export const KINDS_MAX = 20;
export const WORDS_MAX = 60;

const cleanList = (v: unknown, max: number, len = 40) =>
  [...new Set((Array.isArray(v) ? v : []).map((s) => String(s ?? "").trim().slice(0, len)).filter(Boolean))].slice(0, max);

/** 저장된 값(또는 손으로 고친 값)을 믿을 수 있는 모양으로. 빈 값은 처음 값 */
export function normNotifyBasis(raw: unknown): NotifyBasis {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kinds: NoticeKind[] = [];
  if (Array.isArray(d.kinds))
    for (const k of d.kinds as Record<string, unknown>[]) {
      const key = String(k?.key ?? "").trim();
      const label = String(k?.label ?? "").trim().slice(0, 12);
      if (!key || !label || key === ETC_KIND.key || kinds.some((x) => x.key === key)) continue;
      kinds.push({
        key,
        label,
        paths: cleanList(k.paths, 30).filter((p) => p.startsWith("/")),
        words: cleanList(k.words, 20),
        level: isLevel(k.level) ? k.level : "normal",
      });
    }
  return {
    kinds: kinds.length ? kinds.slice(0, KINDS_MAX) : DEFAULT_NOTIFY_BASIS.kinds,
    urgentWords: Array.isArray(d.urgentWords) ? cleanList(d.urgentWords, WORDS_MAX) : DEFAULT_NOTIFY_BASIS.urgentWords,
    infoWords: Array.isArray(d.infoWords) ? cleanList(d.infoWords, WORDS_MAX) : DEFAULT_NOTIFY_BASIS.infoWords,
    latestOnly: Array.isArray(d.latestOnly) ? cleanList(d.latestOnly, WORDS_MAX) : DEFAULT_NOTIFY_BASIS.latestOnly,
    push: isLevel(d.push) ? d.push : DEFAULT_NOTIFY_BASIS.push,
    workerOnly: typeof d.workerOnly === "boolean" ? d.workerOnly : DEFAULT_NOTIFY_BASIS.workerOnly,
    workerWords: Array.isArray(d.workerWords) ? cleanList(d.workerWords, WORDS_MAX) : DEFAULT_NOTIFY_BASIS.workerWords,
    onePerPerson: typeof d.onePerPerson === "boolean" ? d.onePerPerson : DEFAULT_NOTIFY_BASIS.onePerPerson,
    sameMin: Number.isFinite(Number(d.sameMin)) && d.sameMin !== null && d.sameMin !== "" ? Math.min(1440, Math.max(1, Math.round(Number(d.sameMin)))) : DEFAULT_NOTIFY_BASIS.sameMin,
    skipSelf: typeof d.skipSelf === "boolean" ? d.skipSelf : DEFAULT_NOTIFY_BASIS.skipSelf,
    offWords: Array.isArray(d.offWords) ? cleanList(d.offWords, WORDS_MAX) : DEFAULT_NOTIFY_BASIS.offWords,
    onceWords: Array.isArray(d.onceWords) ? cleanList(d.onceWords, WORDS_MAX) : DEFAULT_NOTIFY_BASIS.onceWords,
    quietRscOutsider: typeof d.quietRscOutsider === "boolean" ? d.quietRscOutsider : DEFAULT_NOTIFY_BASIS.quietRscOutsider,
  };
}

/** "새 버전*있음" 처럼 * 가 섞인 말이 글에 들어 있는가(대소문자 무시) */
export function wordHit(text: string, word: string): boolean {
  const w = word.trim();
  if (!w) return false;
  if (!w.includes("*")) return text.toLowerCase().includes(w.toLowerCase());
  const re = new RegExp(w.split("*").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*"), "i");
  return re.test(text);
}

const pathHit = (link: string, p: string) => {
  const path = link.split(/[?#]/)[0];
  return path === p || path.startsWith(p.endsWith("/") ? p : `${p}/`);
};

export type NoticeLike = { title: string; link?: string | null };
export type NoticeClass = { kind: string; kindLabel: string; level: NoticeLevel };

/**
 * 알림 하나를 나눈다.
 * 종류: 가리키는 화면 주소(위 종류부터 차례로) → 주소가 없거나 맞는 게 없으면 알림 글의 말 → 기타.
 * 중요도: 급함 말 → 참고 말 → 종류의 기본 중요도.
 */
export function classifyNotice(n: NoticeLike, b: NotifyBasis): NoticeClass {
  const link = n.link?.startsWith("/") ? n.link : "";
  const kind = (link && b.kinds.find((k) => k.paths.some((p) => pathHit(link, p)))) || b.kinds.find((k) => k.words.some((w) => wordHit(n.title, w)));
  const level: NoticeLevel = b.urgentWords.some((w) => wordHit(n.title, w)) ? "urgent" : b.infoWords.some((w) => wordHit(n.title, w)) ? "info" : (kind?.level ?? "normal");
  return { kind: kind?.key ?? ETC_KIND.key, kindLabel: kind?.label ?? ETC_KIND.label, level };
}

/** 이 알림이 '마지막 것만 남김' 모양인가. 맞으면 그 말을 준다 */
export const latestPattern = (title: string, b: NotifyBasis) => b.latestOnly.find((w) => wordHit(title, w));

/** 한 줄에 하나씩 적은 글 → 목록 */
export const linesOf = (s: string) => s.split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean);
