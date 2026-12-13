// 테크베이 휴일 반납(대표 2026-12-14): 주문 메모에 '<휴일 반납 시> A구역·D구역 빈 칸에 주차, 반납 위치(구역·상세 위치 A30·차량 사진)'가 있으면
// 결과보고서 창에 '반납 위치' 줄을 두고, 휴일 반납인데 빠진 것이 있으면 상품화 완료 창에 노란 경고만 띄운다("막지 마라").
// 상품화 앱에는 아직 반납 위치 기능이 없어(12-14 상품화 앱 화면 코드 확인) 우리 앱에만 적는다.
// 기준(켜기·메모 낱말·구역·칸 모양·사진 수)은 설정 › 작업장 태블릿 '휴일 반납'에서 고친다.

export type ReturnCfg = {
  /** 켜기(처음 켬) */
  on: boolean;
  /** 주문 메모에 이 낱말이 있는 차만(처음 '휴일 반납') */
  keyword: string;
  /** 주차할 수 있는 구역(처음 A구역·D구역) */
  zones: string[];
  /** 상세 위치를 영문+숫자(예 A30)로만 받기(처음 켬) */
  spotCheck: boolean;
  /** 차량 사진 몇 장 이상(처음 1장) */
  minPhotos: number;
};

export const RETURN_DEFAULTS: ReturnCfg = { on: true, keyword: "휴일 반납", zones: ["A구역", "D구역"], spotCheck: true, minPhotos: 1 };

export function normReturn(raw: unknown): ReturnCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const zones = Array.isArray(d.zones) ? [...new Set(d.zones.map((z) => String(z ?? "").trim().slice(0, 20)).filter(Boolean))].slice(0, 12) : RETURN_DEFAULTS.zones;
  const kw = typeof d.keyword === "string" ? d.keyword.trim().slice(0, 30) : RETURN_DEFAULTS.keyword;
  const n = typeof d.minPhotos === "number" && Number.isFinite(d.minPhotos) ? Math.max(0, Math.min(10, Math.round(d.minPhotos))) : RETURN_DEFAULTS.minPhotos;
  return { on: d.on !== false, keyword: kw || RETURN_DEFAULTS.keyword, zones, spotCheck: d.spotCheck !== false, minPhotos: n };
}

/** 반납 기록(work_report.ret). kind 를 안 골랐으면 오늘 달력으로 정한 값을 쓴다 */
export type ReturnPhoto = { path: string; at: string; by: string };
export type ReturnSpot = { kind?: "holiday" | "business"; zone?: string; spot?: string; photos?: ReturnPhoto[]; by?: string; at?: string };

/** 상세 위치 = 영문 1~2자 + 숫자 1~3자리(예 A30). 소문자·띄어쓰기는 고쳐 받는다 */
export const normSpot = (v: string) => v.replace(/\s+/g, "").toUpperCase().slice(0, 10);
export const spotOk = (v: string) => /^[A-Z]{1,2}\d{1,3}$/.test(normSpot(v));

/** 이 주문이 휴일 반납 안내를 받은 차인가(메모·기타 요구 글에 낱말이 있음, 띄어쓰기 무시) */
export function returnAsked(cfg: ReturnCfg, text: string | null | undefined): boolean {
  if (!cfg.on || !text) return false;
  const flat = (s: string) => s.replace(/\s+/g, "");
  return flat(text).includes(flat(cfg.keyword));
}

/** 오늘이 휴일이면 '휴일 반납', 아니면 '영업일 반납'을 먼저 골라 둔다(고른 값이 있으면 그것) */
export const returnKind = (ret: ReturnSpot | null | undefined, closedToday: string | null): "holiday" | "business" => ret?.kind ?? (closedToday ? "holiday" : "business");

/** 휴일 반납인데 빠진 것(상품화 완료 창 노란 경고, 막지 않음) */
export function returnGaps(cfg: ReturnCfg, ret: ReturnSpot | null | undefined, closedToday: string | null): string[] {
  if (returnKind(ret, closedToday) !== "holiday") return [];
  const out: string[] = [];
  const zone = ret?.zone ?? "";
  if (!zone) out.push(`구역(${cfg.zones.join("·")})을 안 고름`);
  else if (cfg.zones.length && !cfg.zones.includes(zone)) out.push(`구역 '${zone}'은 주차 구역(${cfg.zones.join("·")})이 아님`);
  const spot = ret?.spot ?? "";
  if (!spot) out.push("상세 위치(실제 주차 칸, 예 A30)를 안 넣음");
  else if (cfg.spotCheck && !spotOk(spot)) out.push(`상세 위치 '${spot}'이 영문+숫자(예 A30)가 아님`);
  const n = ret?.photos?.length ?? 0;
  if (n < cfg.minPhotos) out.push(`차량 사진 ${cfg.minPhotos}장 이상 필요(지금 ${n}장)`);
  return out.length ? [`휴일 반납 위치: ${out.join(" · ")}`] : [];
}
