// 보증 재작업(대표 2026-12-07 "테크베이 재접수 처리 방법·해결책"). 화면과 서버가 같이 쓴다(DB 없음).
// 테크베이 주문 메모에 '재접수건'만 적혀 오고 까닭은 카톡·전화로 듣는다. 직원이 빨리 하려고 '기타 · 차량 도장 검수 1원' 한 줄로
// 견적을 우회하자 요청 11줄이 견적과 이어지지 않았다(RO-2612-0044). 그래서:
//  · 불러올 때·입고 전 확인에서 같은 차의 지난 수리 건(보증 기간 안)·메모 낱말(설정)을 알린다(막지 않음).
//  · '보증 재작업' 단추 하나로 요청 줄이 견적 줄로 저절로 만들어지고 모두 0원(보증)이 된다. 유상인 줄만 직원이 푼다.
//  · 0원 줄은 보증 줄만 허용한다(원래 금액은 warranty_won 에 남겨 손해액을 센다).
//  · 재접수 까닭(누구에게·어떻게·내용)과 흠 종류를 적고, 불만 처리부(F-06-02)에 자동 접수해 원인을 남긴다.

/** 전부 보증(요청 줄 모두 0원) / 일부 보증(직원이 보증 줄을 고름) */
export const REWORK_MODES = { all: "전부 보증(무상)", part: "일부 보증" } as const;
export type ReworkMode = keyof typeof REWORK_MODES;
export const isReworkMode = (s: string): s is ReworkMode => s in REWORK_MODES;

/** 재접수 까닭을 들은 방법(대표 2026-12-07 "카톡이나 전화로 확인하는 것 같은데") */
export const REWORK_VIA = { phone: "전화", kakao: "카톡·문자", app: "그쪽 앱", visit: "직접 봄" } as const;
export type ReworkVia = keyof typeof REWORK_VIA;
export const isReworkVia = (s: string): s is ReworkVia => s in REWORK_VIA;

export type Rework = {
  mode: ReworkMode;
  /** 지난 수리 건(이번에 다시 고치는 작업을 했던 건) */
  priorRoId: string | null;
  priorDocNo: string | null;
  /** 재접수 까닭(들은 내용). 비어 있으면 '까닭 확인 안 됨' 할 일 */
  reason: string | null;
  via: ReworkVia | null;
  /** 들은 사람(그쪽 담당자) */
  from: string | null;
  at: string;
  by: string;
  /** 자동 접수한 불만 처리부 */
  complaintId?: string | null;
  /** 진단 줄(손상 부위)마다 흠 종류 */
  defects?: Record<string, string>;
  /** 메모 '불량N' 요청 줄 번호(일부 보증이면 이 요청 줄만 보증, 대표 2026-12-10) */
  badReqs?: number[];
  /** 메모 '사유N' 글로 짐작한 흠 종류(부위마다 처음 값) */
  defectGuess?: string | null;
};

export type ReworkConfig = {
  /** 불러올 때·입고 전 확인에서 알리기 */
  on: boolean;
  /** 메모에 이 낱말이 있으면 재접수로 본다 */
  words: string[];
  /** 흠 종류(최종 검사 항목과 같은 말) */
  defects: string[];
  /** 흠 종류마다 그 흠으로 볼 낱말(메모 '사유N' 글에서 흠 종류를 짐작, 대표 2026-12-10) */
  defectWords: Record<string, string[]>;
  /** 부적합 대책 보고서(F-Q-10) 자동 만들기(대표 2026-12-15) */
  nc: boolean;
  /** 보증 재작업으로 정하기 전이라도 주문 메모에 '불량N'이 있으면 만든다 */
  ncMemo: boolean;
  /** 자동으로 만든 보고서의 처리 기한(일) */
  ncDueDays: number;
};

export const DEFAULT_REWORK_CONFIG: ReworkConfig = {
  on: true,
  words: ["재접수", "재작업", "재입고", "재수리", "재도장", "AS", "A/S", "하자", "보증", "불량"],
  defects: ["색 차이", "먼지·이물", "흘러내림", "오렌지 필", "경계선·마스킹 자국", "광택 부족", "단차·간격", "샌딩·퍼티 자국", "들뜸·벗겨짐", "기타"],
  defectWords: {
    "색 차이": ["밝", "어둡", "조색", "색상", "색감", "색차", "이색", "톤"],
    "먼지·이물": ["먼지", "이물"],
    흘러내림: ["흘러", "흐름", "처짐"],
    "오렌지 필": ["오렌지", "귤껍질"],
    "경계선·마스킹 자국": ["경계", "마스킹", "테이프"],
    "광택 부족": ["광택", "뿌옇", "뿌연"],
    "단차·간격": ["단차", "간격", "유격"],
    "샌딩·퍼티 자국": ["샌딩", "퍼티", "연마"],
    "들뜸·벗겨짐": ["들뜸", "들떠", "벗겨", "박리", "기포"],
  },
  nc: true,
  ncMemo: true,
  ncDueDays: 7,
};

const words = (x: unknown, max: number) =>
  Array.isArray(x) ? [...new Set(x.map((w) => String(w ?? "").trim()).filter((w) => w && w.length <= 20))].slice(0, max) : null;

/** 저장값 → 설정(빠진 것은 처음 값) */
export function cleanReworkConfig(x: unknown): ReworkConfig {
  const o = (x ?? {}) as Partial<Record<keyof ReworkConfig, unknown>>;
  return {
    on: typeof o.on === "boolean" ? o.on : DEFAULT_REWORK_CONFIG.on,
    words: words(o.words, 40) ?? DEFAULT_REWORK_CONFIG.words,
    defects: words(o.defects, 30) ?? DEFAULT_REWORK_CONFIG.defects,
    defectWords: defectWordsOf(o.defectWords) ?? DEFAULT_REWORK_CONFIG.defectWords,
    nc: typeof o.nc === "boolean" ? o.nc : DEFAULT_REWORK_CONFIG.nc,
    ncMemo: typeof o.ncMemo === "boolean" ? o.ncMemo : DEFAULT_REWORK_CONFIG.ncMemo,
    ncDueDays: Number.isInteger(o.ncDueDays) && (o.ncDueDays as number) >= 1 && (o.ncDueDays as number) <= 60 ? (o.ncDueDays as number) : DEFAULT_REWORK_CONFIG.ncDueDays,
  };
}

function defectWordsOf(x: unknown): Record<string, string[]> | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(x as Record<string, unknown>).slice(0, 30)) {
    const ws = words(v, 20);
    if (k.trim() && ws?.length) out[k.trim()] = ws;
  }
  return out;
}

/** 설정 글 '색 차이: 밝, 어둡, 조색' 한 줄에 흠 종류 하나 → 표 */
export function defectWordsFrom(s: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const line of s.split("\n")) {
    const i = line.search(/[:：]/);
    if (i < 1) continue;
    const ws = wordsFrom(line.slice(i + 1));
    if (ws.length) out[line.slice(0, i).trim()] = ws;
  }
  return out;
}
export const defectWordsText = (m: Record<string, string[]>) =>
  Object.entries(m)
    .map(([k, v]) => `${k}: ${v.join(", ")}`)
    .join("\n");

/** 메모 '사유N' 글 → 흠 종류(설정 목록에 있는 것만, 낱말이 처음 걸리는 것) */
export function guessDefect(text: string | null | undefined, cfg: Pick<ReworkConfig, "defects" | "defectWords">): string | null {
  const t = (text ?? "").replace(/\s+/g, "");
  if (!t) return null;
  for (const d of cfg.defects) if ((cfg.defectWords[d] ?? []).some((w) => t.includes(w.replace(/\s+/g, "")))) return d;
  return null;
}

/** 쉼표·줄바꿈으로 적은 낱말 → 목록 */
export const wordsFrom = (s: string) => [...new Set(s.split(/[,，\n]/).map((w) => w.trim()).filter(Boolean))];

/** 메모에서 찾은 재접수 낱말(띄어쓰기·대소문자 무시). 'AS' 같은 영문은 앞뒤가 영문이 아닐 때만 */
export function memoHits(memo: string | null | undefined, list: readonly string[]): string[] {
  const t = (memo ?? "").replace(/\s+/g, "");
  if (!t) return [];
  const out: string[] = [];
  for (const w of list) {
    const k = w.replace(/\s+/g, "");
    if (!k) continue;
    if (/^[A-Za-z/]+$/.test(k)) {
      const re = new RegExp(`(^|[^A-Za-z])${k.replace(/[/]/g, "\\/")}($|[^A-Za-z])`, "i");
      if (re.test(t)) out.push(w);
    } else if (t.includes(k)) out.push(w);
  }
  return out;
}

export type PriorRo = {
  id: string;
  docNo: string;
  status: string;
  inOn: string;
  /** 출고일(명세서). 출고 전이면 null */
  deliveredOn: string | null;
  /** 명세서에 적힌 보증 가운데 가장 늦은 날 */
  warrantyUntil: string | null;
};

/**
 * 같은 차의 지난 수리 건 가운데 보증 재작업일 수 있는 것: 출고했고 보증 기간 안, 또는 아직 출고 전(다른 수리 건 진행 중).
 * 최근 것부터. 취소한 건은 뺀다
 */
export function priorInWarranty(rows: readonly PriorRo[], today: string): PriorRo[] {
  return rows
    .filter((r) => r.status !== "cancelled" && (r.deliveredOn == null || (r.warrantyUntil != null && r.warrantyUntil >= today)))
    .sort((a, b) => (b.deliveredOn ?? "9999").localeCompare(a.deliveredOn ?? "9999") || b.inOn.localeCompare(a.inOn));
}

/** 알림 문장(불러온 주문 목록·입고 전 확인·공장장 알림) */
export function hintText(h: { words: string[]; prior: PriorRo[] }) {
  const parts: string[] = [];
  const p = h.prior.find((x) => x.deliveredOn) ?? h.prior[0];
  if (p) parts.push(p.deliveredOn ? `지난 수리 ${p.docNo}(${p.deliveredOn} 출고, 보증 ${p.warrantyUntil ?? "?"}까지)` : `수리 중인 ${p.docNo}`);
  if (h.words.length) parts.push(`메모 '${h.words.join("·")}'`);
  return parts.join(" · ");
}

type Amounts = { category: string; qty: number; unitWon: number; laborWon: number; warrantyWon?: number | null };

/** 보증 줄로: 원래 금액(공임 줄=공임, 부품 줄=단가)을 남기고 0원으로. 이미 보증이면 그대로 */
export function toWarranty<T extends Amounts>(l: T): T & { warrantyWon: number } {
  if (l.warrantyWon != null) return { ...l, warrantyWon: l.warrantyWon, unitWon: 0, laborWon: 0 };
  const won = l.category === "part" ? l.unitWon : l.laborWon;
  return { ...l, warrantyWon: won, unitWon: 0, laborWon: 0 };
}

/** 유상 줄로 되돌리기: 남긴 원래 금액을 다시 넣는다 */
export function fromWarranty<T extends Amounts>(l: T): T & { warrantyWon: null } {
  if (l.warrantyWon == null) return { ...l, warrantyWon: null };
  return { ...l, warrantyWon: null, ...(l.category === "part" ? { unitWon: l.warrantyWon, laborWon: 0 } : { laborWon: l.warrantyWon, unitWon: 0 }) };
}

/** 보증 줄 원래 금액 합(손해액, 부가세 별도) */
export function warrantyLoss(lines: readonly { category: string; qty: number; warrantyWon?: number | null }[]) {
  return lines.reduce((s, l) => s + (l.warrantyWon == null ? 0 : l.category === "part" ? l.qty * l.warrantyWon : l.warrantyWon), 0);
}

/** 보증 줄 표시(견적·명세서 이름 뒤) */
export const WARRANTY_MARK = "보증";

/** 보증 재작업 입력 검사. 까닭은 비워도 된다(나중에 적음, 할 일로 남음) */
export function reworkIssues(p: { mode: string; via: string; reason: string }): string[] {
  const out: string[] = [];
  if (!isReworkMode(p.mode)) out.push("전부 보증·일부 보증 가운데 골라 주세요");
  if (p.via && !isReworkVia(p.via)) out.push("들은 방법을 골라 주세요");
  if (p.reason.length > 1000) out.push("재접수 까닭은 1000자까지입니다");
  return out;
}

/** 폼 값(rework-fields 칸 이름) → 저장 입력 */
export function reworkFromForm(form: { get(k: string): unknown }) {
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const badReqs = s("rw_bad")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  return { mode: s("rw_mode"), priorRoId: s("rw_prior"), reason: s("rw_reason").slice(0, 1000), via: s("rw_via"), from: s("rw_from").slice(0, 40), badReqs, defectGuess: s("rw_defect") || null };
}

/** 고르기 목록 문구: 지난 수리 건 */
export const priorLabel = (p: PriorRo) => `${p.docNo} · ${p.deliveredOn ? `${p.deliveredOn} 출고${p.warrantyUntil ? `, 보증 ${p.warrantyUntil}까지` : ""}` : `입고 ${p.inOn}, 아직 출고 전`}`;
