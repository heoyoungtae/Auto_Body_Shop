// 업체별 단가표 규칙(대표 결정 2026-12-01, 테크베이 별도 단가). 화면과 서버가 같이 쓴다(DB 없음).
// - 업체 단가표는 공임 기준표(F-03-01) 항목마다 '고정 금액'(시간당 공임 계산 아님)을 국산·수입으로 나눠 적는다. 부가세 별도.
// - 정하지 않은 항목은 '단가 없음': 견적 줄 금액이 0원으로 들어가고 견적에서 적는다(설정에서 정해 두면 다음부터 자동).
// - 도장은 재료비를 따로 붙이지 않고 도장 등급(펄·3코트)도 곱하지 않는다. 부분 도장은 그 판 도장 단가의 정한 비율(처음 50%).
// - 판금은 부위 × 손상 종류(찌그러짐·찌그러짐+꺾임·부식)로 정한다. 테크베이 업체는 판금 단계표로 정한다(sheet, 대표 2026-12-09).
// - 단가를 바꿔도 이미 만든 견적·명세서·청구서는 그대로다(소급 없음). 견적은 입고일의 단가표를 쓴다.
import type { SheetGrade } from "./sheet-grade-rules";
import { GROUP_LABEL, LABOR_CATS, normLaborCat, type LaborCat, type LaborDef, type PartGroup } from "./labor";

export const ORIGINS = { dom: "국산", imp: "수입" } as const;
export type Origin = keyof typeof ORIGINS;
export const isOrigin = (s: string | null | undefined): s is Origin => !!s && s in ORIGINS;

/** 국산 제조사(쉐보레·르노는 국산으로 본다, 대표 2026-12-01). 목록에 없는 제조사는 수입 */
export const DOMESTIC_MAKERS = ["현대", "기아", "제네시스", "KG모빌리티", "KG", "쌍용", "르노코리아", "르노삼성", "르노", "삼성", "쉐보레", "한국GM", "GM대우", "대우"];

/** 제조사 → 국산·수입. 비었거나 '기타'면 모름(null) */
export function originOf(maker: string | null | undefined): Origin | null {
  const m = (maker ?? "").replace(/\s/g, "");
  if (!m || m === "기타") return null;
  return DOMESTIC_MAKERS.some((x) => m.startsWith(x.replace(/\s/g, ""))) ? "dom" : "imp";
}

/** 차량 → 국산·수입: 차량 칸(관제가 채움·사람이 고름) → 이은 차종 표 줄(설정 › 차종) → 제조사 이름으로 짐작. 모두 모르면 null */
export function originOfCar(v: { origin?: string | null; modelOrigin?: string | null; maker?: string | null } | null | undefined): Origin | null {
  return isOrigin(v?.origin) ? v.origin : isOrigin(v?.modelOrigin) ? v.modelOrigin : originOf(v?.maker);
}

/** 판금 손상 종류(진단 줄의 손상 종류·꺾임 표시로 정해진다) */
export const SHEET_KINDS = { dent: "찌그러짐", crease: "찌그러짐+꺾임(주름)", rust: "부식" } as const;
export type SheetKind = keyof typeof SHEET_KINDS;
export const sheetKindOf = (d: { kind?: string | null; crease?: boolean | null }): SheetKind => (d.kind === "R" ? "rust" : d.crease ? "crease" : "dent");
export const sheetCode = (baseCode: string, k: SheetKind) => `${baseCode}:${k}`;

/** 부분 도장 코드(SPOT-부위 묶음): 그 판 도장(PNT-부위) 단가 × 비율 */
export const SPOT_PREFIX = "SPOT-";
export const spotCode = (g: string) => `${SPOT_PREFIX}${g}`;
export const DEFAULT_SPOT_PCT = 50;

/** 업체 단가표에 안 나오는 기준표 항목: 시간당 공임·계수(고정 금액이라 안 씀), 도장 재료비(따로 안 붙임), 판 하나 기준 부분 도장(판마다 SPOT-부위로 나눔) */
const SKIP = (code: string) => code === "RATE" || code.startsWith("COEF-") || code.startsWith("MAT-") || code === "SPOT";

/** 업체 전용 항목(예: 번호판 브래킷 탈부착) */
export type PartnerItem = { code: string; section: string; name: string; cat: LaborCat };
/** rule: 견적 줄로 고르는 항목이 아니라 금액 기준(예: 한 번호 탈부착 상한) */
export type PartnerDef = { code: string; section: string; name: string; lineName: string; cat: LaborCat; spot?: boolean; custom?: boolean; hidden?: boolean; rule?: boolean };

export const PARTNER_SHEET_SECTION = "판금(부위 × 손상 종류)";
export const PARTNER_SPOT_SECTION = "부분 도장(판 단가의 비율)";
export const PARTNER_OWN_SECTION = "업체 전용 항목";
export const PARTNER_DETACH_RULE_SECTION = "탈부착 금액 기준";

/**
 * 뒷범퍼 탈부착 따로 단가(대표 2026-12-21 "뒷범퍼 탈부착 국산/수입 상관없이 5만원 테일램프 포함"): 범퍼 탈부착 코드 뒤에 ':rear'.
 * 값이 없으면 범퍼 탈부착(앞·뒤 같은) 단가를 쓴다. 공정·관제 칸은 코드 앞부분(RI-bumper)으로 읽어 그대로다
 */
export const REAR = ":rear";
export const REAR_CODES = ["RI-bumper", "RR-bumper"] as const;
/** 뒷범퍼를 뗄 때 리어램프 탈부착 단가(0원 = 뒷범퍼 탈부착에 포함) */
export const LAMP_WITH_REAR = "RI-taillamp:rear";
/** 한 번호(부위) 탈부착 합계 상한(대표 2026-12-21 "한 부위 탈부착 비용 5만원 상한"). 값이 없으면 상한 없음 */
export const DETACH_CAP = "CAP-detach";

/** 패널 도장(PNT-부위 묶음) 코드 → 부위 묶음. 패널 도장이 아니면 null */
export function panelGroup(code: string): PartGroup | null {
  const m = /^PNT-(\w+)$/.exec(code);
  return m && m[1] in GROUP_LABEL ? (m[1] as PartGroup) : null;
}

/** 업체 단가표 항목 목록: 기준표 항목(고정 금액으로) + 판금 부위×손상 + 부분 도장 + 업체 전용 항목 */
export function partnerCatalog(base: (LaborDef & { hidden?: boolean })[], own: PartnerItem[]): PartnerDef[] {
  const out: PartnerDef[] = [];
  const lineNameOfDef = (d: LaborDef) => {
    const sec = d.section.replace(/\(.*\)/, "").trim();
    return d.custom || ["기타", "작은 수리"].includes(sec) || d.name.includes(sec) ? d.name : `${d.name} ${sec}`;
  };
  for (const d of base) {
    if (!d.cat || SKIP(d.code)) continue;
    if (d.code.startsWith("SHT-")) {
      for (const k of Object.keys(SHEET_KINDS) as SheetKind[]) {
        out.push({ code: sheetCode(d.code, k), section: PARTNER_SHEET_SECTION, name: `${d.name} · ${SHEET_KINDS[k]}`, lineName: `${d.name} 판금`, cat: d.cat === "restore" ? "restore" : "sheet", hidden: d.hidden });
      }
      continue;
    }
    out.push({ code: d.code, section: d.section.replace("(패널당, 솔리드 기준)", "(판당, 재료비 포함)"), name: d.name, lineName: lineNameOfDef(d), cat: d.cat, custom: d.custom, hidden: d.hidden });
    if ((REAR_CODES as readonly string[]).includes(d.code)) out.push({ code: `${d.code}${REAR}`, section: d.section, name: "뒷범퍼(비우면 범퍼 단가)", lineName: d.code.startsWith("RR-") ? "뒷범퍼 탈부착(교환)" : "뒷범퍼 탈부착", cat: d.cat, hidden: d.hidden });
    if (d.code === "RI-taillamp") out.push({ code: LAMP_WITH_REAR, section: d.section, name: "리어램프(뒷범퍼 뗄 때, 0원 = 포함: 견적은 뒷범퍼/리어램프 한 줄)", lineName: "리어램프 탈부착", cat: d.cat, hidden: d.hidden });
    const g = panelGroup(d.code);
    if (g && d.section.startsWith("도장(패널당")) out.push({ code: spotCode(g), section: PARTNER_SPOT_SECTION, name: d.name, lineName: `${d.name} 부분 도장`, cat: "spot", spot: true, hidden: d.hidden });
  }
  for (const it of own) out.push({ code: it.code, section: it.section || PARTNER_OWN_SECTION, name: it.name, lineName: it.name, cat: normLaborCat(it.cat), custom: true });
  out.push({ code: DETACH_CAP, section: PARTNER_DETACH_RULE_SECTION, name: "한 부위 탈부착 합계 상한(작은 부품 번호까지 묶음, 비우면 상한 없음)", lineName: "", cat: "detach", rule: true });
  return out;
}

/** 국산·수입 단가 한 쌍. 수입을 비우면 국산과 같다 */
export type RatePair = { dom: number | null; imp: number | null };
export const pairWon = (p: RatePair | undefined, o: Origin): number | null => (p ? (o === "imp" ? (p.imp ?? p.dom) : p.dom) : null);

/** 견적 한 건에 적용할 업체 단가(국산·수입이 정해진 것) */
/** sheet: 테크베이 업체면 판금 단계표(판금 줄 금액을 단계로 정함, 대표 2026-12-09) */
export type PartnerRates = { customerId: string; name: string; onDate: string; origin: Origin; values: Record<string, number>; spotPct: number; sheet?: SheetGrade | null };
export const partnerLabel = (p: Pick<PartnerRates, "name" | "onDate" | "origin">) => `업체 단가표: ${p.name} (${ORIGINS[p.origin]}, ${p.onDate} 입고 기준)`;

/** 코드 → 업체 고정 금액(원). 정하지 않았으면 null(단가 없음) */
export function partnerWon(code: string, p: PartnerRates): number | null {
  if (code.startsWith(SPOT_PREFIX)) {
    const b = p.values[`PNT-${code.slice(SPOT_PREFIX.length)}`];
    return b == null ? null : Math.round((b * p.spotPct) / 100 / 10) * 10;
  }
  return p.values[code] ?? null;
}

export const NO_RATE_NOTE = "업체 단가표에 단가 없음: 금액을 적어 주세요(설정 › 공임 기준표 › 업체 단가표에서 정하면 다음부터 자동)";

export const RATE_MIN = 0;
export const RATE_MAX = 5_000_000;

export const isPartnerCat = (s: string): s is LaborCat => (LABOR_CATS as string[]).includes(s);

/** 테크베이가 준 단가(대표 2026-12-01). 업체 단가표를 처음 만들 때 '테크베이 단가로 채우기'를 고르면 이 값으로 시작한다 */
// 예전 업체 전용 '외캐치·트림 같이 탈부착'(P-001)은 기본 항목 '탈부착(세트) 캐치/트림'으로 합침(대표 2026-12-16, 마이그레이션 0134)
export const TECHBAY_OWN: PartnerItem[] = [];
export function techbaySeed(): Record<string, RatePair> {
  const out: Record<string, RatePair> = {};
  const set = (code: string, dom: number, imp: number) => (out[code] = { dom, imp: imp === dom ? null : imp });
  // 도장: 판당 국산 10만·수입 12만(재료비 포함, 등급 구분 없음). '부분'이 없으면 한판 도장
  // 미러 커버·필러·스포일러·몰딩(가니시·클래딩)도 같은 금액("모든 도장 금액은 재료비 포함 같은 금액")
  for (const g of ["bumper", "hood", "roof", "trunk", "door", "fender", "quarter", "sill", "mirror", "pillar", "spoiler", "molding"]) set(`PNT-${g}`, 100_000, 120_000);
  // 탈부착(도장할 때·교환할 때 같은 금액)
  set("RI-bumper", 30_000, 50_000);
  set("RR-bumper", 30_000, 50_000);
  set("RI-mirror", 30_000, 30_000);
  set("RR-mirror", 30_000, 30_000);
  set("RI-handle", 20_000, 30_000);
  set("RI-taillamp", 30_000, 30_000);
  // 뒷범퍼 탈부착은 국산·수입 같은 5만, 리어램프 포함(대표 2026-12-21). 한 번호 탈부착 합계는 5만까지
  set("RI-bumper:rear", 50_000, 50_000);
  set("RR-bumper:rear", 50_000, 50_000);
  set(LAMP_WITH_REAR, 0, 0);
  set(DETACH_CAP, 50_000, 50_000);
  // 그릴 탈부착 3만(대표 2026-12-04). 전면 하단 그릴은 앞범퍼로 읽어 앞범퍼 탈부착
  set("RR-grille", 30_000, 30_000);
  // 헤드램프 탈부착: 한쪽이든 양쪽이든 3만(대표 2026-12-04)
  set("RI-headlamp", 30_000, 30_000);
  set("RI-molding", 20_000, 20_000);
  // 탈부착 세트(대표 2026-12-16): 캐치/트림 3만, 캐치/트림/미러 5만
  set("SET-catch-trim", 30_000, 30_000);
  set("SET-catch-trim-mirror", 50_000, 50_000);
  // 내캐치(차 안 문 손잡이): 트림과 묶어 탈부착 5만, 도장 5만, 국산·수입 같음(대표 2026-12-24)
  set("SET-innercatch-trim", 50_000, 50_000);
  set("PNT-innercatch", 50_000, 50_000);
  // 사이드미러: 도장 국산 5만·수입 6만, 떼려면 도어 트림까지 떼어 사이드미러/트림 세트 5만(대표 2026-12-24)
  set("PNT-mirror", 50_000, 60_000);
  set("SET-mirror-trim", 50_000, 50_000);
  // 판금: 부위·손상별로 대표가 정한다(3만~15만). 처음 값은 최저 3만
  for (const g of ["bumper", "hood", "roof", "trunk", "door", "fender", "quarter", "mirror", "wheel", "sill", "pillar"]) for (const k of Object.keys(SHEET_KINDS) as SheetKind[]) set(sheetCode(`SHT-${g}`, k), 30_000, 30_000);
  return out;
}

/** 엑셀 머리줄 */
export const RATE_SHEET_HEAD = ["코드", "구분", "항목", "국산(원)", "수입(원)"];
