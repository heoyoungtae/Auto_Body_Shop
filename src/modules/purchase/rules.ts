import { josa } from "@/modules/platform/josa";
// 구매·자재·외주 규칙(STD-07) — 화면과 서버가 같이 쓰는 표와 계산(데이터베이스 없음)

export const SUPPLIER_KINDS = { parts: "부품", paint: "도료", consumable: "소모품", outsource: "외주 가공", waste: "폐기물 위탁" } as const;
export type SupplierKind = keyof typeof SUPPLIER_KINDS;
export const isSupplierKind = (s: string): s is SupplierKind => s in SUPPLIER_KINDS;

/** 4.1 확인 서류. need: 그 업종이면 꼭 확인 */
export const SUPPLIER_DOCS = {
  biz: { label: "사업자등록 확인", need: ["parts", "paint", "consumable", "outsource", "waste"] },
  price: { label: "단가표", need: ["parts", "paint", "consumable"] },
  tds: { label: "도료 TDS(기술 자료)", need: ["paint"] },
  msds: { label: "MSDS(물질안전보건자료)", need: ["paint"] },
  license: { label: "인허가(정비업·폐기물 처리 등)", need: ["outsource", "waste"] },
  insurance: { label: "보험 가입(배상 책임)", need: ["outsource"] },
  bankbook: { label: "통장 사본(입금 계좌)", need: [] },
} as const satisfies Record<string, { label: string; need: SupplierKind[] }>;
export type SupplierDoc = keyof typeof SUPPLIER_DOCS;

/** 입금 계좌 은행 고르기 도우미(목록에 없으면 직접 적음) */
export const BANKS = [
  "KB국민", "신한", "우리", "하나", "NH농협", "IBK기업", "SC제일", "한국씨티", "카카오뱅크", "토스뱅크", "케이뱅크",
  "부산", "경남", "대구(iM뱅크)", "광주", "전북", "제주", "수협", "새마을금고", "신협", "우체국", "산업", "지역농축협",
] as const;

/** 계좌번호: 숫자만 10~16자리. 하이픈·띄어쓰기는 빼고 저장 */
export function bankAccountIssue(no: string): string | null {
  const d = no.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(d)) return "계좌번호는 숫자와 - 만 적습니다";
  if (d.length < 10 || d.length > 16) return "계좌번호는 숫자 10~16자리입니다";
  return null;
}

/** 화면에 보일 가린 번호: 앞 3자리·끝 4자리만 */
export function maskAccount(no: string): string {
  const d = no.replace(/\D/g, "");
  return `${d.slice(0, 3)}${"*".repeat(Math.max(0, d.length - 7))}${d.slice(-4)}`;
}

/** 예금주가 업체 이름과 많이 다르면 저장 전에 경고(법인 표기·띄어쓰기는 무시) */
export function holderMismatch(holder: string, supplierName: string): boolean {
  const n = (x: string) => x.replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\s|[()]/g, "").toLowerCase();
  const h = n(holder);
  const s = n(supplierName);
  return !!h && !!s && !h.includes(s) && !s.includes(h);
}

export const SUPPLIER_STATUS = { candidate: "후보(평가 전)", proposed: "등록 승인 대기", registered: "등록", rejected: "등록 안 함", stopped: "거래 중지" } as const;
export type SupplierStatus = keyof typeof SUPPLIER_STATUS;
export const SUPPLIER_TONE: Record<SupplierStatus, "neutral" | "ok" | "warn" | "danger" | "accent"> = { candidate: "neutral", proposed: "warn", registered: "ok", rejected: "danger", stopped: "danger" };

/** 4.2 평가 항목과 배점(100점) */
export const EVAL_ITEMS = [
  { key: "quality", label: "품질", max: 30 },
  { key: "delivery", label: "납기", max: 25 },
  { key: "price", label: "가격", max: 20 },
  { key: "docs", label: "서류·인허가", max: 15 },
  { key: "safety", label: "안전·환경 준수", max: 10 },
] as const;
export type EvalKey = (typeof EVAL_ITEMS)[number]["key"];
// 등록 기준 점수·긴급 사용 뒤 평가 기한은 정책값(supplier.register_min·supplier.emergency_days)

export function missingDocs(kinds: string[], docs: string[]): SupplierDoc[] {
  return (Object.keys(SUPPLIER_DOCS) as SupplierDoc[]).filter((d) => (SUPPLIER_DOCS[d].need as readonly string[]).some((k) => kinds.includes(k)) && !docs.includes(d));
}

/** 평가 항목 이름·배점(설정 › 돈·구매 기준). 항목 키 다섯 개는 그대로이고 이름·배점만 바뀐다 */
export type EvalItem = { key: EvalKey; label: string; max: number };

export function evalTotal(scores: Record<string, number>, items: readonly EvalItem[] = EVAL_ITEMS) {
  return items.reduce((s, i) => s + Math.max(0, Math.min(i.max, Math.round(scores[i.key] ?? 0))), 0);
}

export function evalIssues(scores: Record<string, number>, items: readonly EvalItem[] = EVAL_ITEMS): string[] {
  const out: string[] = [];
  for (const i of items) {
    const v = scores[i.key];
    if (v == null || !Number.isFinite(v)) out.push(`${i.label} 점수를 적어 주세요`);
    else if (v < 0 || v > i.max) out.push(`${i.label}${josa(i.label, "은")} 0~${i.max}점입니다`);
  }
  return out;
}

/**
 * 정기 평가 결과(4.5): 거래 중단 기준(정책값) 미만이 2년 연속이면 거래 중지, 한 해면 개선 요청,
 * 개선 기준 미만이면 개선 요청, 그 위면 유지
 */
export function annualOutcome(total: number, lastYearTotal: number | null, p: { improveBelow: number; stopBelow: number }): "ok" | "improve" | "stop" {
  if (total < p.stopBelow && lastYearTotal != null && lastYearTotal < p.stopBelow) return "stop";
  if (total < p.improveBelow) return "improve";
  return "ok";
}
export const OUTCOME_LABEL = { ok: "유지", improve: "개선 요청", stop: "거래 중지" } as const;

/** 앱 실적으로 정기 평가 참고 점수를 제안: 납기 준수율 → 납기 점수, 불량 입고 → 품질 점수 */
export function suggestScores(stats: { onTimePct: number | null; badLines: number; lines: number; claims: number }, items: readonly EvalItem[] = EVAL_ITEMS): Partial<Record<EvalKey, number>> {
  const out: Partial<Record<EvalKey, number>> = {};
  const max = (k: EvalKey) => items.find((i) => i.key === k)?.max ?? 0;
  if (stats.onTimePct != null) out.delivery = Math.round((max("delivery") * stats.onTimePct) / 100);
  if (stats.lines > 0) out.quality = Math.max(0, Math.round(max("quality") * (1 - stats.badLines / stats.lines)) - stats.claims * 3);
  return out;
}

// ── 발주 ──
export const PO_KINDS = { repair: "수리 건 부품", stock: "도료·소모품(재고)" } as const;
export type PoKind = keyof typeof PO_KINDS;
export const PO_STATUS = { draft: "작성 중", review: "승인 대기", approved: "승인(발주 전)", sent: "발주함", partial: "일부 입고", received: "입고 끝", cancelled: "취소" } as const;
export type PoStatus = keyof typeof PO_STATUS;
export const PO_TONE: Record<PoStatus, "neutral" | "ok" | "warn" | "danger" | "accent"> = { draft: "neutral", review: "warn", approved: "accent", sent: "accent", partial: "warn", received: "ok", cancelled: "neutral" };
/** 반품 전표(대표 2026-12-17): 작성 → 승인(발주와 같은 전결) → 업체에 보냄 → 업체 확인 */
export const RETURN_STATUS = { draft: "작성 중", review: "승인 대기", approved: "승인(보내기 전)", sent: "업체에 보냄", done: "반품 끝", cancelled: "취소" } as const;
export type ReturnStatus = keyof typeof RETURN_STATUS;
export const RETURN_TONE: Record<ReturnStatus, "neutral" | "ok" | "warn" | "danger" | "accent"> = { draft: "neutral", review: "warn", approved: "accent", sent: "accent", done: "ok", cancelled: "neutral" };
export const RETURN_VIA = { pickup: "업체가 가져감", deliver: "갖다줌", courier: "택배" } as const;
export type ReturnVia = keyof typeof RETURN_VIA;
export const isReturnVia = (s: string): s is ReturnVia => s in RETURN_VIA;

/**
 * 발주 줄마다 아직 돌려보낼 수 있는 수량. ok = 합격으로 받은 것 중, bad = 검수 불합격분 중.
 * 취소하지 않은 반품 전표에 이미 담은 수량은 뺀다
 */
export function returnable(lines: { id: string; receivedQty: number; rejectedQty: number }[], returns: { status: string; lines: { poLineId: string; qty: number; bad: boolean }[] }[]) {
  const live = returns.filter((r) => r.status !== "cancelled");
  const took = (id: string, bad: boolean) => live.reduce((a, r) => a + r.lines.filter((x) => x.poLineId === id && x.bad === bad).reduce((b, x) => b + x.qty, 0), 0);
  return new Map(lines.map((l) => [l.id, { ok: Math.max(0, l.receivedQty - took(l.id, false)), bad: Math.max(0, l.rejectedQty - took(l.id, true)), okTook: took(l.id, false), badTook: took(l.id, true) }]));
}

export const SENT_VIA = { phone: "전화", message: "문자·메신저", email: "메일", fax: "팩스", visit: "방문" } as const;
export type SentVia = keyof typeof SENT_VIA;
export const isSentVia = (s: string): s is SentVia => s in SENT_VIA;

/** 6.1~6.2 검수 확인 항목. paint: 도료가 있을 때만 */
export const RECEIPT_CHECKS = {
  match: { label: "발주서와 품번·수량 대조" },
  look: { label: "외관(파손·변형·도장면 흠)" },
  pack: { label: "포장 상태" },
  expiry: { label: "도료 유효기간·로트 번호", paint: true },
} as const;
export type ReceiptCheck = keyof typeof RECEIPT_CHECKS;
/** 설정 › 돈·구매 기준의 검수 항목 한 줄. paint: 도료가 있을 때만 묻는다 */
export type ReceiptCfg = { key: string; label: string; on: boolean; paint: boolean; builtin: boolean };
/** 이번 입고에서 물을 검수 항목 */
export const receiptNeed = (list: readonly ReceiptCfg[], hasPaint: boolean) => list.filter((c) => c.on && (!c.paint || hasPaint));

export const VAT = 0.1;
const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", hourCycle: "h23" });
/** 요청 납기 처음 값(대표 2026-12-10): 한국 시각으로 기준 시각(처음 17시) 전이면 오늘, 그 뒤면 다음 날 */
export function poDueDefault(now: Date, cutoffHour: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  if (Number(hourFmt.format(now)) < cutoffHour) return today;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function poTotals(lines: { qty: number; unitWon: number }[]) {
  const supply = lines.reduce((s, l) => s + l.qty * l.unitWon, 0);
  return { supply, total: supply + Math.round(supply * VAT) };
}

export function poIssues(o: { kind: string; supplierId: string | null; dueOn: string | null }, lines: { name: string; qty: number; unitWon: number; partCode: string | null; stockItemId?: string | null; itemKind?: string | null }[]): string[] {
  const out: string[] = [];
  if (!o.supplierId) out.push("업체를 골라 주세요");
  if (!o.dueOn) out.push("요청 납기를 적어 주세요");
  if (!lines.length) out.push("발주할 품목이 없습니다");
  lines.forEach((l, i) => {
    if (!l.name.trim()) out.push(`${i + 1}번 줄: 품명을 적어 주세요`);
    if (!(l.qty > 0)) out.push(`${i + 1}번 줄(${l.name}): 수량을 적어 주세요`);
    if (!(l.unitWon > 0)) out.push(`${i + 1}번 줄(${l.name}): 단가를 적어 주세요`);
    if (o.kind === "repair" && !l.partCode && l.itemKind !== "paint" && l.itemKind !== "consumable") out.push(`${i + 1}번 줄(${l.name}): 부품 코드(A·B·C·D·F)가 없습니다`);
    // 등록되지 않은 품목은 쓰지 않는다(대표 2026-12-01)
    if (l.stockItemId === null) out.push(`${i + 1}번 줄(${l.name}): 등록 품목에 연결되지 않았습니다. 줄의 '품목'에서 고르거나 새 품목으로 등록하세요`);
  });
  return out;
}

/** 납기 회신이 수리 건 출고 약속일보다 늦은지(5.6) */
export const lateForRepair = (replyDueOn: string | null, roDueOn: string | null) => !!(replyDueOn && roDueOn && replyDueOn > roDueOn);

// ── 재고 ──
export const STOCK_KINDS = { paint: "도료(퍼티·경화제 포함)", consumable: "소모품", part: "상비 부품", car_part: "차량 부품(주문형)" } as const;
export type StockKind = keyof typeof STOCK_KINDS;
export const isStockKind = (s: string): s is StockKind => s in STOCK_KINDS;
export const STOCK_UNITS = ["개", "통", "캔", "L", "kg", "롤", "장", "박스", "세트", "벌"] as const;
export const MOVE_REASON = { receive: "입고", use: "사용", count: "실사 조정", discard: "폐기(유효기간)", transfer: "지점 이동", return: "반품" } as const;
export const COUNT_KINDS = { monthly: "월말 실사(도료·고가 소모품)", quarterly: "분기 말 전체 실사" } as const;
export type CountKind = keyof typeof COUNT_KINDS;

/** 단가를 적은 방식. 저장은 늘 공급가(부가세 뺀 값) */
export const VAT_MODES = { excluded: "부가세 별도", included: "부가세 포함", none: "부가세 없음(면세·간이)" } as const;
export type VatMode = keyof typeof VAT_MODES;
export const isVatMode = (s: string): s is VatMode => s in VAT_MODES;
/** 적은 단가 → 공급가·부가세·합계. 포함이면 1.1로 나눠 원 단위 반올림 */
export function splitVat(won: number, mode: VatMode) {
  if (mode === "none") return { supply: won, vat: 0, total: won };
  if (mode === "included") {
    const supply = Math.round(won / (1 + VAT));
    return { supply, vat: won - supply, total: won };
  }
  const vat = Math.round(won * VAT);
  return { supply: won, vat, total: won + vat };
}
/** 저장된 공급가를 적은 방식대로 다시 보여 줄 값(고치기 화면) */
export const shownUnitWon = (supply: number, mode: VatMode) => (mode === "included" ? supply + Math.round(supply * VAT) : supply);

/** 한 단위의 용량·중량 단위 */
export const PACK_UNITS = ["ml", "L", "g", "kg"] as const;
export const isPackUnit = (s: string): s is (typeof PACK_UNITS)[number] => (PACK_UNITS as readonly string[]).includes(s);

/** 구분 → 지출 계정 기본값(money/rules EXP_CATEGORIES 키) */
export const KIND_EXP_CATEGORY: Record<StockKind, string> = { paint: "paint", consumable: "consumable", part: "parts", car_part: "parts" };
export const itemExpCategory = (i: { kind: string; expCategory: string | null }) => i.expCategory || KIND_EXP_CATEGORY[i.kind as StockKind] || "consumable";

/** 사용 중지 사유 */
export const STOP_REASONS = { discontinued: "단종(더 안 나옴)", replaced: "대체품으로 바꿈", unused: "더 안 씀", other: "기타", merged: "같은 품목으로 합침" } as const;
export type StopReason = keyof typeof STOP_REASONS;
export const isStopReason = (s: string): s is StopReason => s in STOP_REASONS;

/** 품목 문서(MSDS 는 화학물질 목록에서) */
export const ITEM_DOC_KINDS = { coa: "시험성적서", icp: "ICP 성적서(유해물질)", cert: "인증서", other: "기타" } as const;
export type ItemDocKind = keyof typeof ITEM_DOC_KINDS;
export const isItemDocKind = (s: string): s is ItemDocKind => s in ITEM_DOC_KINDS;
export const DOC_RESULTS = { pass: "적합", fail: "부적합" } as const;
/** 문서 유효기간 상태: 지남 / 30일 안에 끝남 / 괜찮음 / 기한 없음 */
export function docExpiry(expiresOn: string | null, today: string, soon: string): "expired" | "soon" | "ok" | "none" {
  if (!expiresOn) return "none";
  if (expiresOn < today) return "expired";
  if (expiresOn <= soon) return "soon";
  return "ok";
}

export const belowSafety = (i: { qty: number; safetyQty: number }) => i.safetyQty > 0 && i.qty < i.safetyQty;
/** 안전 재고까지 채우고 한 번 더 쓸 만큼(안전 재고의 두 배까지) 발주 제안 */
export const suggestOrderQty = (i: { qty: number; safetyQty: number }) => Math.max(0, i.safetyQty * 2 - i.qty);

/** 선입선출: 유효기간 빠른 로트부터 qty 만큼 뺀다. 남은 로트 수량을 돌려준다 */
export function fifoTake<T extends { id: string; expiresOn: string; qty: number }>(lots: T[], qty: number): { id: string; take: number }[] {
  const out: { id: string; take: number }[] = [];
  let left = qty;
  for (const l of [...lots].filter((x) => x.qty > 0).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))) {
    if (left <= 0) break;
    const take = Math.min(l.qty, left);
    out.push({ id: l.id, take });
    left -= take;
  }
  return out;
}

/** 실사 차이 비율(금액 기준, %) */
export function countDiff(lines: { book: number; actual: number; unitWon: number }[]) {
  const bookWon = lines.reduce((s, l) => s + l.book * l.unitWon, 0);
  const diffWon = lines.reduce((s, l) => s + Math.abs(l.actual - l.book) * l.unitWon, 0);
  return { bookWon, diffWon, pct: bookWon > 0 ? Math.round((diffWon / bookWon) * 1000) / 10 : diffWon > 0 ? 100 : 0 };
}

// ── 외주 ──
export const OUT_TYPES = { frame: "프레임 교정", adas: "첨단운전보조(ADAS) 보정", glass: "유리 교환", electric: "전장 수리", wheel: "휠 복원", diag: "외주 진단(프레임 계측)", other: "기타" } as const;
export type OutType = keyof typeof OUT_TYPES;
export const isOutType = (s: string): s is OutType => s in OUT_TYPES;
export const OS_STATUS = { draft: "작성 중", review: "승인 대기", approved: "승인(의뢰 전)", requested: "의뢰함", out: "차량 반출", returned: "결과 받음(확인 대기)", accepted: "수용(끝)", cancelled: "취소" } as const;
export type OsStatus = keyof typeof OS_STATUS;
export const OS_TONE: Record<OsStatus, "neutral" | "ok" | "warn" | "danger" | "accent"> = { draft: "neutral", review: "warn", approved: "accent", requested: "accent", out: "warn", returned: "warn", accepted: "ok", cancelled: "neutral" };
export const OS_STEPS: OsStatus[] = ["draft", "review", "approved", "requested", "out", "returned", "accepted"];

// ── 비품·자산(9절) ──
export const FX_CATEGORIES = { tool: "공구", ppe: "보호구", it: "전산(저장장치 있음)", furniture: "집기·가구", vehicle: "운반·차량", other: "기타" } as const;
export type FxCategory = keyof typeof FX_CATEGORIES;
export const isFxCategory = (s: string): s is FxCategory => s in FX_CATEGORIES;
export const FX_STATUS = { pending: "입고 대기", in_use: "사용 중", lost: "분실", broken: "파손", disposed: "처분" } as const;
export type FxStatus = keyof typeof FX_STATUS;
export const FX_TONE: Record<FxStatus, "neutral" | "ok" | "warn" | "danger" | "accent"> = { pending: "accent", in_use: "ok", lost: "danger", broken: "warn", disposed: "neutral" };
export const FX_EVENT = { register: "등록", move: "위치·사용자 변경", receive: "수령 확인", check: "실물 확인", lost: "분실", broken: "파손", found: "되찾음·수리", dispose: "처분", label: "라벨 부착", arrive: "들어옴 확인", repair: "정비·수리", contract: "사용계약", return: "반납" } as const;
export const DISPOSE_METHODS = { sell: "매각", scrap: "폐기", donate: "기증" } as const;
export type DisposeMethod = keyof typeof DISPOSE_METHODS;
export const CHECK_RESULTS = { ok: "있음(이상 없음)", lost: "없음(분실)", broken: "파손" } as const;
export type CheckResult = keyof typeof CHECK_RESULTS;

/** 다음 관리 번호(FX-001, FX-002 …) */
export function nextFxNo(existing: string[]) {
  const n = existing.map((x) => Number(/^FX-(\d+)$/.exec(x)?.[1] ?? 0)).reduce((a, b) => Math.max(a, b), 0) + 1;
  return `FX-${String(n).padStart(3, "0")}`;
}

// ── 재고 관리 방식·묶음 입수(대표 결정 2026-11-20) ──

/**
 * 관리 방식. restock 새 입고 때 다 씀(대표 2026-12-16: 도료·소모품은 새로 들어오는 날 앞서 남은 양을 다 쓴 것으로 본다.
 * 사용 기록·실사 없음, 입고 금액만으로 사용 금액·재고회전율이 나온다) /
 * qty 수량 관리(입고 +, 쓸 때마다 사용 기록 −, 안전 재고 알림) /
 * count 실사로 관리(사용 기록 없이 월말 실사로 남은 양만 셈. 사용량 = 기초 + 입고 − 기말) /
 * none 관리 안 함(산 날 비용, 수량을 세지 않음. 발주·단가표에는 나옴)
 */
export const TRACK_MODES = { restock: "새 입고 때 다 씀", qty: "수량 관리", count: "실사로 관리", none: "관리 안 함" } as const;
export type TrackMode = keyof typeof TRACK_MODES;
export const isTrackMode = (s: string): s is TrackMode => s in TRACK_MODES;
export const TRACK_HINT: Record<TrackMode, string> = {
  restock: "새로 입고되는 날 앞서 남은 양은 다 쓴 것으로 봅니다. 쓸 때·실사 때 적지 않습니다",
  qty: "입고하면 늘고, 쓸 때마다 사용 기록으로 뺍니다",
  count: "쓸 때 적지 않고 월말 실사로 남은 양만 셉니다",
  none: "산 날 비용으로 끝. 수량을 세지 않습니다",
};

/** 관리 방식 추천과 이유. unitWon = 사는 단위(박스·캔) 공급가 */
export function recommendTrack(
  i: { kind: string; unitWon: number; buyQty?: number | null; expiryTracked?: boolean; chemicalId?: string | null; safetyQty?: number },
  p: { low: number; high: number; restockPaint?: boolean; restockConsumable?: boolean },
): { mode: TrackMode; reason: string } {
  const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  // 설정 › 돈·구매 기준 › 숫자 기준(stock.restock_paint·stock.restock_consumable)이 켜져 있으면 금액과 상관없이 '새 입고 때 다 씀'
  if (i.kind === "paint" && p.restockPaint) return { mode: "restock", reason: "도료는 새로 입고되는 날 앞서 남은 양을 다 쓴 것으로 봅니다(설정)" };
  if (i.kind === "consumable" && p.restockConsumable) return { mode: "restock", reason: "소모품은 새로 입고되는 날 앞서 남은 양을 다 쓴 것으로 봅니다(설정)" };
  if (i.kind === "paint") return { mode: "qty", reason: "도료·퍼티·경화제·신나는 유효기간·로트·MSDS 때문에 수량 관리" };
  if (i.expiryTracked || i.chemicalId) return { mode: "qty", reason: "유효기간·화학물질 품목은 수량 관리" };
  if (i.kind === "part") return { mode: "qty", reason: "상비 부품은 수리 건에 바로 쓰므로 수량 관리" };
  if (i.kind === "car_part") return { mode: "qty", reason: "차량 부품은 들어오면 그 수리 건에 바로 쓰고, 남는 것(취소·반품 대기)만 재고에 남습니다" };
  if (i.unitWon >= p.high) return { mode: "qty", reason: `단가 ${won(i.unitWon)}${josa(won(i.unitWon), "으로")} ${won(p.high)} 이상` };
  if ((i.buyQty ?? 1) >= 10) return { mode: "count", reason: `묶음(입수 ${i.buyQty})으로 사서 조금씩 쓰는 소모품` };
  if (i.unitWon >= p.low) return { mode: "count", reason: `단가 ${won(i.unitWon)}${josa(won(i.unitWon), "으로")} ${won(p.low)}~${won(p.high)} 사이 소모품` };
  if ((i.safetyQty ?? 0) > 0) return { mode: "count", reason: "안전 재고를 두었으므로 실사로 관리" };
  return { mode: "none", reason: `단가 ${won(i.unitWon)}${josa(won(i.unitWon), "으로")} ${won(p.low)} 미만 소모품` };
}

/** 사는 단위 1개에 든 낱개 수(입수). 묶음이 아니면 1 */
export const packOf = (i: { buyQty?: number | null }) => (i.buyQty && i.buyQty > 1 ? i.buyQty : 1);
/** 사는 단위 이름(묶음이 아니면 재고 단위) */
export const buyUnitOf = (i: { unit: string; buyUnit?: string | null; buyQty?: number | null }) => (packOf(i) > 1 && i.buyUnit ? i.buyUnit : i.unit);
/** '1박스 = 40롤' */
export const packLabel = (i: { unit: string; buyUnit?: string | null; buyQty?: number | null }) => (packOf(i) > 1 ? `1${buyUnitOf(i)} = ${packOf(i)}${i.unit}` : "");
/** 낱개 수량을 '3박스 20롤(140롤)'처럼 */
export function fmtPackQty(qty: number, i: { unit: string; buyUnit?: string | null; buyQty?: number | null }) {
  const n = packOf(i);
  if (n <= 1) return `${qty.toLocaleString("ko-KR")}${i.unit}`;
  const box = Math.floor(qty / n);
  const rest = qty - box * n;
  const parts = [box ? `${box}${buyUnitOf(i)}` : "", rest ? `${rest}${i.unit}` : ""].filter(Boolean).join(" ") || `0${i.unit}`;
  return `${parts}(${qty.toLocaleString("ko-KR")}${i.unit})`;
}
/** 발주 제안 수량(사는 단위, 올림) */
export const suggestBuyQty = (i: { qty: number; safetyQty: number; buyQty?: number | null }) => Math.ceil(suggestOrderQty(i) / packOf(i));

// ── 견적 ↔ 수리 건 발주 맞추기(대표 2026-12-17 "견적이 수정되어 부품이 변경되면 자동발주도 그에 따라 취소/변경/추가")
/** 승인 견적의 부품 줄 하나: 처음 줄(root)·품목·이름·수량 */
export type OrderNeed = { lineId: string; root: string; itemId: string | null; name: string; qty: number };
/** 이 수리 건 발주 줄 하나: 이어진 견적 줄의 처음 줄·품목·이름·지금 살아 있는 수량(반품한 것 뺌) */
export type OrderHave = { poLineId: string; root: string; itemId: string | null; name: string; live: number };

const samePart = (a: { itemId: string | null; name: string }, b: { itemId: string | null; name: string }) =>
  a.itemId && b.itemId ? a.itemId === b.itemId : a.name.replace(/\s+/g, "") === b.name.replace(/\s+/g, "");

/**
 * 견적 부품 줄과 발주 줄을 맞춘다. 같은 처음 줄이라도 품목이 바뀌었으면 다른 부품으로 본다(줄을 고쳐 부품을 바꾼 경우).
 * 1) 같은 처음 줄·같은 부품 2) 처음 줄이 달라도 같은 부품(줄을 지우고 같은 부품을 새 줄로 넣은 경우)끼리 수량을 채운다.
 * short: 견적 줄마다 더 발주할 수량, excess: 발주 줄마다 견적에 없어 뺄 수량
 */
export function matchOrders(needs: OrderNeed[], haves: OrderHave[]) {
  const left = new Map(haves.map((h) => [h.poLineId, Math.max(0, h.live)]));
  const want = new Map(needs.map((n) => [n.lineId, n.qty]));
  const take = (n: OrderNeed, sameRoot: boolean) => {
    for (const h of haves) {
      const w = want.get(n.lineId)!;
      if (w <= 0) return;
      if (sameRoot && h.root !== n.root) continue;
      if (!samePart(h, n)) continue;
      const got = Math.min(w, left.get(h.poLineId)!);
      if (got <= 0) continue;
      left.set(h.poLineId, left.get(h.poLineId)! - got);
      want.set(n.lineId, w - got);
    }
  };
  for (const n of needs) take(n, true);
  for (const n of needs) take(n, false);
  const short = new Map([...want].filter(([, q]) => q > 0));
  const excess = new Map([...left].filter(([, q]) => q > 0));
  return { short, excess };
}
