// 견적 규칙(STD-03 4절, 법정 서식 별지 제89호의3). 화면과 서버가 같이 쓴다(DB 없음).
import { gradeWon, GROUP_LABEL, type LaborCat, laborWon, paintWon, partGroup, type LaborTable, type PaintGrade } from "./labor";
import { partName, type Issue } from "./rules";
import { baseMethod } from "./method-reg";
import { wayOfWorks } from "./works";
import { DETACH_CAP, LAMP_WITH_REAR, NO_RATE_NOTE, partnerWon, REAR, REAR_CODES, sheetCode, sheetKindOf, type PartnerRates } from "./partner-rate-rules";
import { sheetWonOf } from "./sheet-grade-rules";
import { DEFAULT_CALC, type EstimateCalc } from "./estimate-basis";
import { type CatRule, codeCat, DEFAULT_CAT_RULES, ruleCatOf } from "./line-cat-rules";

/** 항목 구분 기준(① 진단 조건별 규칙·② 공임 항목별 구분) */
export type LineCatBasis = { catRules: CatRule[]; codeCats: Record<string, LaborCat> };
export const DEFAULT_LINE_CAT_BASIS: LineCatBasis = { catRules: DEFAULT_CAT_RULES, codeCats: {} };

/** 법정 서식 부품 코드(서식 하단 7번) */
export const PART_CODES = { A: "A 신품(제작사·부품업체, 보증부품 포함)", B: "B 재제조품", C: "C 중고품(재생품 포함)", D: "D 인증대체부품", F: "F 수입부품" } as const;
export type PartCode = keyof typeof PART_CODES;
export const isPartCode = (s: string): s is PartCode => s in PART_CODES;

/** 상담의 부품 선호 → 처음 부품 코드. 고객이 고르지 않은 대체품은 쓰지 않는다(STD-03 4절) */
export function partCodeFromPref(pref: string | null | undefined): PartCode {
  if (!pref) return "A";
  if (pref.startsWith("품질인증")) return "D";
  if (pref.startsWith("친환경")) return "C";
  return "A";
}

/**
 * 견적 항목 구분(STD-03 4절, 대표 2026-12-02 8가지): 도장·판금·복원·범퍼 오버홀·탈부착·부분 도장·부품·기타.
 * 테크베이 거래명세서의 항목별 금액 칸과 같다(부품·기타는 한 칸). 덴트·광택은 하지 않는다(대표 2026-11-22).
 * - 도색: 판 전체(한판) 도장과 그 재료비·안쪽(내판) 도장
 * - 부분도색: 판의 일부만 칠하는 도장, 작은 부품(가니시·몰딩·스포일러 등) 도장, 붓펜 터치업
 * - 복원: 휠 복원(휠 판금·도장), 헤드램프 복원 등 부품을 바꾸지 않고 되살리는 일
 * - 범퍼 오버홀: 범퍼 한 개를 판금하고 한판 도장까지 하는 일(그 범퍼의 판금·도장·탈부착 줄을 묶음)
 * - 기타: 센서 보정·외주(프레임 계측·얼라인먼트)·탁송·세차 등. 예전 '외주' 구분은 기타로 옮겼다
 */
export const LINE_CATEGORIES = { paint: "도장", sheet: "판금", restore: "복원", bumper: "범퍼 오버홀", detach: "탈부착", spot: "부분 도장", part: "부품", etc: "기타" } as const;
export type LineCategory = keyof typeof LINE_CATEGORIES;
export const isLineCategory = (s: string): s is LineCategory => s in LINE_CATEGORIES;
/** 예전 구분 값(외주) → 지금 구분. 모르는 값은 기타 */
export const normCategory = (s: string | null | undefined): LineCategory => (s && isLineCategory(s) ? s : "etc");

export const ESTIMATE_KIND = { insurance: "보험", general: "일반" } as const;
export type EstimateKind = keyof typeof ESTIMATE_KIND;

export const ESTIMATE_STATUS_LABEL = { draft: "작성 중", review: "검토 요청", approved: "검토 끝·발급 가능", sent: "고객에게 보냄", accepted: "고객 승인", partial: "일부 승인", declined: "승인 안 함", void: "폐기" } as const;

export type LineDraft = {
  payer: EstimateKind;
  category: LineCategory;
  damageId: string | null;
  laborCode: string | null;
  name: string;
  partCode: PartCode | null;
  qty: number;
  unitWon: number;
  laborMinutes: number;
  laborWon: number;
  note?: string | null;
};

type Damage = {
  id: string;
  part: string;
  subPart?: string | null;
  sizeCm: number | null;
  method: string;
  calibrate: boolean;
  crease?: boolean | null;
  kind?: string | null;
  /** full=한판, part=부분 도장(판 단가의 절반) */
  paintScope?: string | null;
  /** 안쪽(내판)도 도장 */
  innerPanel?: boolean | null;
  /** 탈부착 함께 */
  withDetach?: boolean | null;
  /** 판금 단계·협의 금액(테크베이 판금 단계표, 대표 2026-12-09) */
  sheetGrade?: string | null;
  sheetWon?: number | null;
  /** 할 작업(works.ts). 도장이 없으면 판금·교환이어도 도장 줄을 넣지 않는다(대표 2026-12-12) */
  works?: string[] | null;
};

/** 도장하지 않는 부위 묶음(유리·램프·그릴·휠은 교환·탈부착만) */
const NO_PAINT = new Set(["wheel", "glass", "lamp", "grille"]);
/** 도장 없는 판금 줄 이름 끝(공정 칸 '판금(도장 없이)' 낱말과 맞음) */
export const SHEET_ONLY_SUFFIX = "(도장 없이)";

/**
 * 큰 판에 붙은 작은 부품(세부 부위 이름으로 안다): 가니시·몰딩·트림·클래딩·스커트·스키드플레이트는 몰딩 공임, 트렁크 스포일러는 스포일러 공임.
 * 큰 판 전체 도장으로 잡지 않는다(대표 2026-12-01, 테크베이 주문 분석). 낱말은 설정 › 견적 기준 › 계산 비율에서 고친다(대표 2026-12-04)
 */
const smallOf = (sub: string | null | undefined, calc: EstimateCalc) => smallPartOf(sub, calc);
export function smallPartOf(sub: string | null | undefined, calc: Pick<EstimateCalc, "moldingWords" | "spoilerWords" | "notSmallWords"> = DEFAULT_CALC): "molding" | "spoiler" | null {
  const t = (sub ?? "").replace(/\s+/g, "");
  if (!t) return null;
  const has = (ws: readonly string[]) => ws.some((w) => w && t.includes(w.replace(/\s+/g, "")));
  // 범퍼 하단 립·디퓨저는 범퍼의 일부(판금·도장은 범퍼로 잡는다)
  if (has(calc.notSmallWords)) return null;
  if (has(calc.spoilerWords)) return "spoiler";
  if (has(calc.moldingWords)) return "molding";
  return null;
}

/** 차 안 문 손잡이(내캐치) 작은 부품인가 */
const isInnerCatch = (sub: string | null | undefined) => (sub ?? "").replace(/\s+/g, "").includes("내캐치");

/** 비율(%) 적용, 10원 단위 */
const pctOf = (won: number, pct: number) => Math.round((won * pct) / 100 / 10) * 10;

/**
 * 진단 줄 → 견적 항목(다시 적지 않게). 금액은 공임 기준표로 계산하고, 부품 단가만 비워 둔다.
 * 업체 단가표(p)가 있으면 모든 공임을 그 업체의 고정 금액으로 넣는다(시간 계산 없음, 도장 재료비 줄 없음, 등급 계수 없음).
 * 판금은 '부위 × 손상 종류' 단가를 쓴다. 단가표에 없는 항목은 0원으로 넣고 메모로 알린다(견적에서 적음).
 * 부분 도장은 판 단가의 50%(업체 단가표는 SPOT-부위), 안쪽(내판)은 판 도장의 50%, 작은 부품은 그 부품 공임(대표 2026-12-01).
 * 비율과 작은 부품 낱말은 설정 › 견적 기준 › 계산 비율(calc)에서 고친다.
 */
export function buildLines(damages0: Damage[], t: LaborTable, grade: PaintGrade, kind: EstimateKind, partsPref?: string | null, p?: PartnerRates | null, rules: DetachRule[] = DEFAULT_DETACH_RULES, calc: EstimateCalc = DEFAULT_CALC, pairOnce = true, cats: LineCatBasis = DEFAULT_LINE_CAT_BASIS, model: string | null = null, builtin: BuiltinRules = DEFAULT_BUILTIN): LineDraft[] {
  const smallPartOf = (sub: string | null | undefined) => smallOf(sub, calc);
  // 설정에서 더한 방법은 하는 일(기본 방법)과 같게 견적 줄을 만든다(대표 2026-12-10)
  const damages = damages0.map((d) => ({ ...d, method: baseMethod(d.method) }));
  // 작업 칸에 도장이 없으면(예: 도장된 새 부품 교환, 판금만) 도장 줄을 넣지 않는다. 작업 칸이 비면 예전대로 방법을 따른다
  const noPaint = (d: Damage) => !!d.works?.length && !d.works.includes("paint") && !d.works.includes("spot");
  const out: LineDraft[] = [];
  const base = { payer: kind, partCode: null, qty: 1, unitWon: 0, laborMinutes: 0, laborWon: 0 };
  const fixed = (code: string) => {
    const won = partnerWon(code, p!);
    return { laborMinutes: 0, laborWon: won ?? 0, ...(won == null ? { note: NO_RATE_NOTE } : {}) };
  };
  // 뒷범퍼 탈부착은 업체 단가표에 '뒷범퍼' 단가가 있으면 그 값(대표 2026-12-21, 처음 테크베이 국산·수입 5만)
  const rearCode = (code: string, part: string) => (p && part === "r_bumper" && (REAR_CODES as readonly string[]).includes(code) && partnerWon(`${code}${REAR}`, p) != null ? `${code}${REAR}` : code);
  const labor = (d: Damage, category: LineCategory, code: string, name: string, part = d.part): LineDraft | null => {
    if (t[code] == null) return null;
    if (p) {
      const c = code.startsWith("SHT-") ? sheetCode(code, sheetKindOf(d)) : rearCode(code, part);
      // 테크베이: 판금은 판금 단계표 금액(처음 경 — 견적 판금 줄에서 경·중·심을 바꾼다)
      // 견적엔 업체 금액만(표준 시간은 공정 칸이 공임 기준표에서 바로 읽음, 대표 2026-12-18)
      if (p.sheet && code.startsWith("SHT-")) return { ...base, damageId: d.id, category, laborCode: c, name, laborMinutes: 0, laborWon: sheetWonOf(p.sheet, d).won };
      return { ...base, damageId: d.id, category, laborCode: c, name, ...fixed(c) };
    }
    return { ...base, damageId: d.id, category, laborCode: code, name, laborMinutes: t[code], laborWon: laborWon(t[code], t) };
  };
  // 같은 판(같은 세부 부품)에 도장 줄이 둘 생기지 않게: 한판 도장이 있으면 같은 판 부분 도장은 넣지 않고, 같은 범위가 두 번이면 한 번만(대표 2026-12-01 '겹침')
  const paintKey = (d: Damage) => `${d.part}|${smallPartOf(d.subPart) ? (d.subPart ?? "").replace(/\s+/g, "") : ""}`;
  const paints = (m: string) => m === "partial" || m === "paint" || m === "replace";
  const fullKeys = new Set(damages.filter((d) => paints(d.method) && d.paintScope !== "part").map(paintKey));
  const painted = new Set<string>();
  /** 도장 줄. 구분: 부분 도장·작은 부품은 '부분 도장', 범퍼 오버홀 묶음이면 '범퍼 오버홀', 그 밖은 '도장'(대표 2026-12-02) */
  const paint = (d: Damage, cat?: LineCategory): LineDraft[] => {
    const g = partGroup(d.part);
    const name = partName(d.part, d.subPart);
    const small = smallPartOf(d.subPart);
    const key = paintKey(d);
    const part = d.paintScope === "part";
    if (painted.has(key) || (part && fullKeys.has(key))) return [];
    painted.add(key);
    const c: LineCategory = small || part ? "spot" : (cat ?? "paint");
    if (small) {
      // 내캐치(차 안 문 손잡이)는 따로 정한 도장 단가(대표 2026-12-24 5만), 없으면 몰딩 도장
      const code = small === "spoiler" ? "PNT-spoiler" : isInnerCatch(d.subPart) && t["PNT-innercatch"] != null ? "PNT-innercatch" : "PNT-molding";
      if (t[code] == null) return [];
      return [{ ...base, damageId: d.id, category: c, laborCode: code, name: `${name} 도장`, ...(p ? fixed(code) : { laborWon: gradeWon(t[code], grade, t) }) }];
    }
    if (t[`PNT-${g}`] == null) return [];
    const nm = part ? `${name} 부분 도장` : `${name} 도장`;
    if (p) {
      // 업체 단가: 재료비 줄 없음. 부분 도장은 SPOT-부위(판 단가 × 비율), 내판은 판 단가의 절반
      const lines: LineDraft[] = [{ ...base, damageId: d.id, category: c, laborCode: part ? `SPOT-${g}` : `PNT-${g}`, name: nm, ...fixed(part ? `SPOT-${g}` : `PNT-${g}`) }];
      if (d.innerPanel) {
        const f = fixed(`PNT-${g}`);
        lines.push({ ...base, damageId: d.id, category: c, laborCode: `INR-${g}`, name: `${name} 안쪽(내판) 도장`, ...f, laborWon: pctOf(f.laborWon, calc.innerPct) });
      }
      return lines;
    }
    const won = paintWon(g, grade, t)!;
    const lines: LineDraft[] = [{ ...base, damageId: d.id, category: c, laborCode: `PNT-${g}`, name: nm, laborWon: part ? pctOf(won, calc.spotPct) : won }];
    // 도장 재료비(도료·부자재)는 공임과 따로 적는다(보험 견적 관행). 부분 도장은 부분 도장 비율
    if (builtin.material && t[`MAT-${g}`] != null) {
      const mat = gradeWon(t[`MAT-${g}`], grade, t);
      lines.push({ ...base, damageId: d.id, category: c, laborCode: `MAT-${g}`, name: `${name} 도장 재료비`, laborWon: part ? pctOf(mat, calc.spotPct) : mat });
    }
    // 안쪽(내판)도 도장: 판 도장의 내판 비율(처음 50%)
    if (d.innerPanel) lines.push({ ...base, damageId: d.id, category: c, laborCode: `INR-${g}`, name: `${name} 안쪽(내판) 도장`, laborWon: pctOf(won, calc.innerPct) });
    return lines;
  };
  /** 탈부착: 작은 부품은 몰딩 탈부착, 범퍼·미러 등은 '탈부착(도장할 때)', 없으면 탈부착(교환) 공임 */
  const detach = (d: Damage, cat: LineCategory = "detach"): LineDraft | null => {
    const name = partName(d.part, d.subPart);
    // 내캐치는 트림과 묶어 떼었다 붙인다(대표 2026-12-24 '내캐치/트림' 세트 5만). 세트가 없으면 손잡이 탈부착
    if (isInnerCatch(d.subPart) && t["SET-innercatch-trim"] != null) {
      const won = p ? partnerWon("SET-innercatch-trim", p) : t["SET-innercatch-trim"];
      return { ...base, damageId: d.id, category: cat, laborCode: "SET-innercatch-trim", name: `${partName(d.part, null)} 내캐치/트림 탈부착`, laborMinutes: 0, laborWon: won ?? 0, ...(won == null ? { note: NO_RATE_NOTE } : {}) };
    }
    if (smallPartOf(d.subPart)) return labor(d, "detach", /캐치/.test(d.subPart ?? "") && t["RI-handle"] != null ? "RI-handle" : "RI-molding", `${name} 탈부착`);
    const g = partGroup(d.part);
    // 램프는 헤드·리어 따로(도장 때 함께 떼는 줄과 같은 공임 코드)
    if (g === "lamp") return labor(d, cat, d.part.endsWith("headlamp") ? "RI-headlamp" : "RI-taillamp", `${partName(d.part, null)} 탈부착`);
    return t[`RI-${g}`] != null ? labor(d, cat, `RI-${g}`, `${name} 탈부착`) : labor(d, cat, `RR-${g}`, `${name} 탈부착`);
  };
  const priced = (d: Damage, category: LineCategory, code: string, name: string): LineDraft => ({ ...base, damageId: d.id, category, laborCode: code, name, ...(p ? fixed(code) : { laborWon: t[code] }) });
  for (const d of damages) {
    const g = partGroup(d.part);
    const name = partName(d.part, d.subPart);
    const small = smallPartOf(d.subPart);
    const push = (x: LineDraft | null | LineDraft[]) => (Array.isArray(x) ? out.push(...x) : x && out.push(x));
    // 'none'(수리 안 함)은 견적 줄을 만들지 않는다
    if (small && (d.method === "partial" || d.method === "paint")) {
      // 작은 부품 도장: 그 부품 도장 + 떼었다 붙이기(가니시·몰딩류). 스포일러는 떼라고 했을 때만
      push(paint(d));
      if ((small === "molding" && builtin.smallDetach) || d.withDetach) push(detach(d));
    } else if (small && d.method === "replace") {
      // 작은 부품 교체(트림·스키드플레이트 등): 부품 + 탈부착만, 큰 판 교환·도장은 하지 않는다
      push(detach(d));
      out.push({ ...base, damageId: d.id, category: "part", laborCode: null, name: `${name} 부품`, partCode: partCodeFromPref(partsPref) });
    } else if (d.method === "partial") {
      // 범퍼 오버홀: 범퍼를 판금하고 한판 도장까지 하면 그 범퍼의 판금·도장·탈부착 줄을 '범퍼 오버홀'로 묶는다. 휠 판금은 '복원'(대표 2026-12-02)
      const ovh = g === "bumper" && d.paintScope !== "part";
      // 작업 칸에 도장이 없으면 '판금(도장 없이)': 공정 칸도 판금만(샌딩 없음, 설정 › 파츠×작업, 대표 2026-12-24). 휠 복원은 원래 도장 줄이 없어 그대로
      const bare = noPaint(d) && g !== "wheel";
      push(labor(d, ovh ? "bumper" : g === "wheel" ? "restore" : "sheet", `SHT-${g}`, `${name} 판금${bare ? SHEET_ONLY_SUFFIX : ""}`));
      if (!NO_PAINT.has(g) && !noPaint(d)) push(paint(d, ovh ? "bumper" : undefined));
      if (d.withDetach) push(detach(d, ovh ? "bumper" : "detach"));
    } else if (d.method === "paint") {
      // 도장만(판금 없음, 대표 2026-12-01): 판금 공임을 붙이지 않는다
      if (!NO_PAINT.has(g)) push(paint(d));
      if (d.withDetach) push(detach(d));
    } else if (d.method === "replace") {
      if (builtin.replaceDetach) push(labor(d, "detach", `RR-${g}`, `${name} 탈부착(교환)`));
      out.push({ ...base, damageId: d.id, category: "part", laborCode: null, name: `${GROUP_LABEL[g]} 부품(${name})`, partCode: partCodeFromPref(partsPref) });
      if (!NO_PAINT.has(g) && !noPaint(d)) push(paint(d));
    } else if (d.method === "detach") push(detach(d));
    else if (d.method === "outsource") out.push(priced(d, "etc", "OUT-DIAG", `${name} 외주 진단(프레임 계측)`));
    if (d.calibrate) out.push(priced(d, "etc", "CAL", `${name} 센서·카메라 보정`));
  }
  // 도장하려고 함께 떼는 부품(대표 2026-12-04, 규칙은 설정 › 견적 자동 규칙에서 관리). 기본: 앞펜더 → 같은 쪽 헤드램프·앞범퍼,
  // 뒤펜더(쿼터) → 같은 쪽 리어램프·뒷범퍼, 뒷범퍼 → 양쪽 리어램프·뒷범퍼. 이미 그 부품을 떼는 줄(탈부착·교환)이 있으면 더하지 않는다(앞펜더 양쪽이어도 앞범퍼는 한 줄).
  // 그 부품이 진단에 번호로 있으면 그 번호에, 없으면 도장하는 번호에 '돕는 작업'으로 붙인다(번호 어긋남 알림 안 남). 필요 없으면 견적에서 지우면 된다
  const byId = new Map(damages.map((d) => [d.id, d]));
  const detached = new Set<string>();
  const pairLines = new Map<string, LineDraft>();
  for (const l of out) {
    const d = l.damageId ? byId.get(l.damageId) : undefined;
    if (d && !smallPartOf(d.subPart) && l.laborCode && /^(RI|RR)-/.test(l.laborCode) && !SMALL_DETACH.test(l.laborCode)) detached.add(d.part);
  }
  // 미러가 든 세트(예: 캐치/트림/미러)를 넣는 쪽은 미러 탈부착 줄을 따로 넣지 않는다(세트가 대신, 대표 2026-12-16)
  const setCovers = new Set<string>();
  // 사이드미러 도장 → 사이드미러/트림 세트(대표 2026-12-24)는 그 미러 자신의 규칙이라 '덮는 세트'로 치지 않는다
  for (const d of damages)
    for (const r of rulesFor(d, rules, calc, p?.customerId, model))
      for (const it of r.items ?? []) if (it.code && isSetCode(it.code) && /mirror/.test(it.code) && !isMirror(d.part)) for (const side of sideOf(d.part)) setCovers.add(`${side}_mirror`);
  for (const d of damages) {
    for (const target of alsoDetach(d, rules, calc, p?.customerId, model)) {
      if (detached.has(target) || setCovers.has(target)) continue;
      // 좌우 램프는 한쪽이든 양쪽이든 한 줄·한 값(대표 2026-12-04 "양쪽 둘다 떼고 한쪽이든 양쪽이든 3만원", 설정에서 끌 수 있음)
      const pk = /^[lr]_(headlamp|taillamp)$/.exec(target)?.[1];
      const twin = pk && pairOnce ? pairLines.get(pk) : undefined;
      if (twin) {
        twin.name = `${partName(target, null).replace(/^(운전석|조수석|왼쪽|오른쪽)\s*/, "")}(양쪽) 탈부착`;
        detached.add(target);
        continue;
      }
      const host = damages.find((x) => x.part === target && !smallPartOf(x.subPart)) ?? d;
      const g = partGroup(target);
      const code = g === "lamp" ? (target.endsWith("headlamp") ? "RI-headlamp" : "RI-taillamp") : t[`RI-${g}`] != null ? `RI-${g}` : `RR-${g}`;
      const ovh = g === "bumper" && host.part === target && host.method === "partial" && host.paintScope !== "part";
      const line = labor(host, ovh ? "bumper" : "detach", code, `${partName(target, null)} 탈부착`, target);
      if (!line) continue;
      out.push(line);
      detached.add(target);
      if (pk) pairLines.set(pk, line);
    }
  }
  // 항목 구분(설정 › 견적 기준 › 항목 구분 기준, 대표 2026-12-08): ① 진단 조건별 → ② 공임 항목별. 부품 줄·규칙이 넣는 작업 항목(아래)은 그대로
  for (const l of out) {
    if (l.category === "part" || !l.laborCode) continue;
    const d = l.damageId ? byId.get(l.damageId) : undefined;
    const c = ruleCatOf(cats.catRules, l, d, (sub) => !!smallPartOf(sub), p?.customerId) ?? codeCat(l.laborCode, cats.codeCats);
    if (c) l.category = c;
  }
  // 규칙이 넣는 작업 항목(대표 2026-12-07): 같은 번호에 같은 작업 줄이 이미 있으면 넣지 않는다
  // 같은 부위를 이미 떼는 줄(교환 탈부착 등)이 있으면 그 부위 탈부착 항목은 넣지 않는다(대표 2026-12-16 앞범퍼 교환 때 '탈부착(교환)'과 '탈부착' 두 줄)
  // 세트(공임 기준표 '탈부착(세트)', 고정 금액)는 그 부위 이름을 붙여 한 줄로 넣는다(예: 운전석 앞도어 캐치/트림/미러 탈부착)
  for (const d of damages) {
    for (const r of rulesFor(d, rules, calc, p?.customerId, model)) {
      for (const it of r.items ?? []) {
        const k = lineKeyOf({ laborCode: it.code, name: it.name });
        if (out.some((l) => l.damageId === d.id && lineKeyOf(l) === k)) continue;
        // 세트 탈부착은 한 판에 한 번: 같은 판에 요청이 둘이어도 손잡이·트림은 한 번 떼었다 붙인다(대표 2026-12-24 '요청서에 맞게')
        if (it.code && isSetCode(it.code) && !smallPartOf(d.subPart) && out.some((l) => l.laborCode === it.code && byId.get(l.damageId ?? "")?.part === d.part)) continue;
        if (detached.has(d.part) && itemDetachesPart(it, d.part)) continue;
        // 같은 쪽 앞도어 세트(캐치/트림/미러)가 이미 미러를 떼면 사이드미러/트림 세트는 넣지 않는다
        if (it.code && isSetCode(it.code) && isMirror(d.part) && setCovers.has(d.part)) continue;
        const tag = r.learn ? { note: LEARNED_NOTE } : {};
        if (it.code && isSetCode(it.code)) {
          // 세트는 기본 공임 기준표의 고정 금액(대표 "기본 항목으로"): 업체 단가표에 따로 정한 값이 있으면 그 값, 없으면 기본 금액
          const won = p ? (partnerWon(it.code, p) ?? t[it.code]) : t[it.code];
          if (won != null) out.push({ ...base, damageId: d.id, category: it.cat, laborCode: it.code, name: setLineName(d.part, it.name), laborWon: won, ...tag });
          continue;
        }
        let line: LineDraft | null = null;
        if (it.code && p && partnerWon(it.code, p) != null) line = { ...base, damageId: d.id, category: it.cat, laborCode: rearCode(it.code, d.part), name: it.name, ...fixed(rearCode(it.code, d.part)) };
        else if (it.code && t[it.code] != null) line = labor(d, it.cat, it.code, it.name);
        line ??= { ...base, damageId: d.id, category: it.cat, laborCode: null, name: it.name, laborWon: Math.max(0, it.won) };
        if (r.learn) line.note = LEARNED_NOTE;
        out.push(line);
        if (it.code && itemDetachesPart(it, d.part)) detached.add(d.part);
      }
    }
  }
  // 차종별 배운 줄(대표 2026-12-24 '바로 넣고 배운 줄 딱지'): 그 견적에서 사람이 지우고 바꿔 넣은 자동 줄은 빼고 배운 줄만 남긴다
  for (const d of damages)
    for (const r of rulesFor(d, rules, calc, p?.customerId, model)) {
      if (!r.learn?.replaces.length) continue;
      for (let i = out.length - 1; i >= 0; i--) if (out[i].damageId === d.id && out[i].note !== LEARNED_NOTE && r.learn.replaces.includes(lineKeyOf(out[i]))) out.splice(i, 1);
    }
  if (p) detachMoney(out, p, detached.has("r_bumper") || out.some((l) => REAR_CODES.some((c) => l.laborCode === `${c}${REAR}`)), new Map(damages.map((d) => [d.id, d.part])));
  return out;
}

/** 뒷범퍼를 떼는 견적에서 리어램프 탈부착이 0원(뒷범퍼 탈부착에 포함)일 때 줄 메모 */
export const REAR_LAMP_INCLUDED = "뒷범퍼 탈부착에 포함";

/** 탈부착 줄인가(공임 코드 RI-·RR-·SET-, 코드 없으면 이름) */
const isDetachDraft = (l: LineDraft) => l.category !== "part" && (/^(RI|RR|SET)-/.test(l.laborCode ?? "") || (!l.laborCode && /탈부착|탈착|탈거/.test(l.name)));

/**
 * 업체 단가표의 탈부착 금액 기준(대표 2026-12-21, 설정 › 공임 기준표 › 업체 단가표 › 탈부착 금액 기준):
 * ① 뒷범퍼를 떼는 견적이면 리어램프 탈부착은 '뒷범퍼 뗄 때' 단가(처음 0원 = 포함)
 * ② 한 부위(같은 판의 작은 부품 번호까지 묶음)의 탈부착 줄 합계가 상한을 넘으면 넘는 만큼 뒤 줄부터 줄인다(줄은 남겨 공정 칸은 그대로)
 */
export function detachMoney(out: LineDraft[], p: PartnerRates, rearOff: boolean, partOf?: Map<string, string>) {
  const lamp = partnerWon(LAMP_WITH_REAR, p);
  if (rearOff && lamp != null)
    for (const l of out)
      if (l.laborCode === "RI-taillamp") {
        l.laborCode = LAMP_WITH_REAR;
        l.laborWon = lamp;
        l.note = lamp ? null : REAR_LAMP_INCLUDED;
      }
  // 리어램프가 뒷범퍼 탈부착에 포함(0원)이면 뒷범퍼 줄 하나로 합친다: "뒷범퍼/리어램프(양쪽) 탈부착"(대표 2026-12-24 55가7729 '세트 한 줄, 칸은 둘').
  // 공정 칸은 그 한 줄에서 범퍼 칸과 램프 칸 둘을 만든다(parts-task lampSet). 뒷범퍼 줄을 못 찾으면 0원 줄을 메모와 함께 그대로 둔다
  const inc = out.filter((l) => l.laborCode === LAMP_WITH_REAR && !l.laborWon);
  const rear = inc.length ? out.find((l) => l.damageId && partOf?.get(l.damageId) === "r_bumper" && /^(RI|RR)-bumper/.test(l.laborCode ?? "") && /^뒷범퍼\s/.test(l.name)) : undefined;
  if (rear) {
    const tags = inc.map((l) => l.name.replace(/\s*탈부착.*$/, "").trim());
    const tag = tags.length > 1 || tags.some((t) => t.includes("양쪽")) ? "리어램프(양쪽)" : tags[0];
    rear.name = rear.name.replace(/^뒷범퍼\s*/, `뒷범퍼/${tag} `);
    for (const l of inc) out.splice(out.indexOf(l), 1);
  }
  const cap = partnerWon(DETACH_CAP, p);
  if (cap == null || cap <= 0) return;
  // 같은 부위(예: 앞범퍼와 그 가니시·클래딩·스키드 번호들)는 묶어 상한을 본다(대표 2026-12-24 "범퍼 클래딩 가니시 3개가 다같이 있으면 묶어서 5만원")
  const sum = new Map<string, number>();
  for (const l of out) {
    if (!l.damageId || !isDetachDraft(l)) continue;
    const k = partOf?.get(l.damageId) ?? l.damageId;
    const before = sum.get(k) ?? 0;
    const room = Math.max(0, cap - before);
    if (l.laborWon > room) {
      // 배운 줄 딱지는 남긴다(지움 세기에 씀)
      if (l.note !== LEARNED_NOTE) l.note = room ? `한 부위 탈부착 상한 ${cap.toLocaleString("ko-KR")}원(${l.laborWon.toLocaleString("ko-KR")}원에서 줄임)` : `한 부위 탈부착 상한 ${cap.toLocaleString("ko-KR")}원에 포함`;
      l.laborWon = room;
    }
    sum.set(k, before + l.laborWon);
  }
}

/** 규칙 항목이 이 부위를 떼는 줄인가(공임 코드가 그 부위 탈부착이거나, 이름이 그 부위 이름으로 시작하고 '탈부착·탈거'이 들어 있음) */
function itemDetachesPart(it: RuleItem, part: string) {
  const g = partGroup(part);
  if (it.code) return it.code === `RI-${g}` || it.code === `RR-${g}`;
  const n = it.name.replace(/\s+/g, "");
  const full = partName(part, null).replace(/\s+/g, "");
  const bare = full.replace(/^(운전석|조수석|왼쪽|오른쪽)/, "");
  return /탈부착|탈착|탈거/.test(n) && (n.startsWith(full) || n.startsWith(bare));
}
/** 좌우 부위의 쪽(l·r). 가운데 부위는 없음 */
const sideOf = (part: string) => (/^[lr]_/.test(part) ? [part[0]] : []);
/**
 * 앱 기본 규칙(대표 2026-12-16 "앱에 박힌 것도 기본 항목으로"): 견적 자동 규칙 표에 '앱 기본' 줄로 보이고 켜고 끈다.
 * smallDetach: 작은 부품(가니시·몰딩) 도장 → 그 부품 탈부착, replaceDetach: 판 교환 → 탈부착(교환), material: 일반 견적 도장 → 도장 재료비 줄
 */
export type BuiltinRules = { smallDetach: boolean; replaceDetach: boolean; material: boolean };
export const DEFAULT_BUILTIN: BuiltinRules = { smallDetach: true, replaceDetach: true, material: true };
export const BUILTIN_RULES: { key: keyof BuiltinRules; paint: string; when: string; adds: string }[] = [
  { key: "smallDetach", paint: "작은 부품(가니시·몰딩)", when: "도장", adds: "그 부품 탈부착" },
  { key: "replaceDetach", paint: "판(범퍼·도어·후드 등)", when: "교환", adds: "그 판 탈부착(교환)" },
  { key: "material", paint: "판", when: "도장(일반 견적, 업체 단가표 견적은 재료비 포함이라 없음)", adds: "도장 재료비 줄 따로" },
];
/** 진단에서 직접 고르는 것(끄는 단추 없이 보기만) */
export const BUILTIN_FIXED: { paint: string; when: string; adds: string }[] = [
  { paint: "진단 줄", when: "'탈부착 함께' 체크", adds: "그 부위 탈부착" },
  { paint: "진단 줄", when: "'보정' 체크", adds: "센서·카메라 보정" },
  { paint: "진단 줄", when: "'안쪽(내판)' 체크", adds: "안쪽(내판) 도장" },
];
/** 탈부착 세트 공임 코드(공임 기준표 '탈부착(세트)', 대표 2026-12-16): 고정 금액 */
export const isSetCode = (code: string) => code.startsWith("SET-");
/** 차종 이름에 낱말이 들어 있나(띄어쓰기·대소문자 무시) */
export const modelHit = (model: string | null | undefined, words: readonly string[]) => {
  const m = (model ?? "").replace(/\s+/g, "").toLowerCase();
  return !!m && words.some((w) => w.trim() && m.includes(w.replace(/\s+/g, "").toLowerCase()));
};

/** 작은 부품 떼기 공임(이것만으로는 그 부위를 뗀 것이 아님) */
const SMALL_DETACH = /^RI-(molding|handle|emblem|trim)$/;

/**
 * 도장할 때 함께 떼는 부품 규칙(대표 2026-12-04 "모든 규칙은 설정에서 관리"). 설정 › 견적 자동 규칙에서 더하기·고치기·끄기·지우기.
 * paint: 도장하는 부위, detach: 함께 떼었다 붙일 부위들, spot: 부분 도장일 때도 넣는가, on: 켜짐
 */
export type DetachRule = {
  id: string;
  paint: string;
  detach: string[];
  spot: boolean;
  on: boolean;
  /** 적용할 수리 방법(진단 줄 method). 없으면 도장이 들어가는 작업(판금+도장·도장만·교환+도장) */
  when?: RuleWhen[];
  /** 함께 넣는 작업 항목(대표 2026-12-07 "자동 견적과 다르게 추가되는 것을 바로 규칙으로"): 예 도어 도장 → 캐치/트림 탈부착 */
  items?: RuleItem[];
  /** 이 업체 단가표로 계산한 견적에서만(업체 고객 id). 없으면 모든 견적 */
  rate?: string;
  /** 차종 이름에 이 낱말이 든 차에서만(대표 2026-12-16 "포터만"). 없으면 모든 차 */
  models?: string[];
  /**
   * 작은 부품(가니시·클래딩·스키드 등)만 고칠 때 쓰는 규칙(대표 2026-12-24 "범퍼 가니시·클래딩만인데 범퍼 탈부착"):
   * 세부 부위 이름에 이 낱말이 든 진단 줄에만 건다. 없으면 판(큰 부위)을 고칠 때만
   */
  subs?: string[];
  /** 차종별 배운 줄(설정 › 견적 자동 규칙 › 차종별 배운 줄에서 온 규칙, 저장하지 않음). replaces = 이 줄로 바꿔 넣은 자동 줄 열쇠 */
  learn?: { id: string; replaces: string[] };
};
/** 배운 줄 딱지(견적 줄 메모) */
export const LEARNED_NOTE = "배운 줄(같은 차종 지난 견적에서 손으로 더한 줄)";
const isMirror = (part: string) => /^[lr]_mirror$/.test(part);
/** 세부 부위 이름에 낱말이 들어 있나(띄어쓰기 무시) */
export const subHit = (sub: string | null | undefined, words: readonly string[]) => {
  const t = (sub ?? "").replace(/\s+/g, "");
  return !!t && words.some((w) => w.trim() && t.includes(w.replace(/\s+/g, "")));
};
/** 세트 줄 이름: 부위 이름 + 세트 이름. 세트 이름이 그 부위 이름으로 시작하면(사이드미러/트림) 쪽만 붙인다 */
export function setLineName(part: string, item: string) {
  const full = partName(part, null);
  const side = /^(운전석|조수석)\s*/.exec(full)?.[0] ?? "";
  const bare = full.slice(side.length).replace(/\s+/g, "");
  return bare && item.replace(/\s+/g, "").startsWith(bare) ? `${side}${item}` : `${full} ${item}`;
}
/** 규칙이 넣는 작업 줄. code 가 단가표(공임 기준표·업체 단가표)에 있으면 그 금액, 없으면 won */
export type RuleItem = { code: string | null; name: string; cat: LineCategory; won: number };
/** 규칙을 걸 수 있는 작업(대표 2026-12-04 "도장할 때만? 다른 작업은?"): 진단 줄 수리 방법 */
export const RULE_WHEN = { partial: "판금 있음", paint: "도장만", replace: "교환+도장", detach: "탈부착만·도장 없는 교환" } as const;
export type RuleWhen = keyof typeof RULE_WHEN;
export const isRuleWhen = (s: string): s is RuleWhen => s in RULE_WHEN;
export const DEFAULT_WHEN: RuleWhen[] = ["partial", "paint", "replace"];
export const whenOf = (r: { when?: RuleWhen[] }) => (r.when?.length ? r.when : DEFAULT_WHEN);
/**
 * 대표 2026-12-16: 앞도어 도장 → 캐치/트림/미러 세트, 뒷도어 도장 → 캐치/트림 세트(도어 교환 때는 교환 공임에 옮겨 다는 일이 들어 있어 넣지 않음).
 * 포터만 앞범퍼 도장 → 헤드램프 탈부착(양쪽이어도 한 줄·한 값). 운영 설정에는 마이그레이션 0133이 같은 규칙을 더한다
 */
const SET_FRONT: RuleItem = { code: "SET-catch-trim-mirror", name: "캐치/트림/미러 탈부착", cat: "detach", won: 0 };
const SET_REAR: RuleItem = { code: "SET-catch-trim", name: "캐치/트림 탈부착", cat: "detach", won: 0 };
/** 사이드미러 도장 → 사이드미러/트림 탈부착 세트 5만(대표 2026-12-24 "미러도장만 5만원+미러,트림 탈부착 5만원") */
const SET_MIRROR: RuleItem = { code: "SET-mirror-trim", name: "사이드미러/트림 탈부착", cat: "detach", won: 0 };
/** 범퍼 가니시·클래딩·스키드플레이트만 고쳐도 범퍼를 뗀다(대표 2026-12-24, 스키드 교환 포함). 한 부위 탈부착 상한(5만)으로 묶임 */
export const BUMPER_SMALL_SUBS = ["가니시", "가니쉬", "클래딩", "스키드"];
export const DOOR_AND_PORTER_RULES: DetachRule[] = [
  { id: "d6", paint: "l_f_door", detach: [], spot: true, on: true, when: ["partial", "paint"], items: [SET_FRONT] },
  { id: "d7", paint: "r_f_door", detach: [], spot: true, on: true, when: ["partial", "paint"], items: [SET_FRONT] },
  { id: "d8", paint: "l_r_door", detach: [], spot: true, on: true, when: ["partial", "paint"], items: [SET_REAR] },
  { id: "d9", paint: "r_r_door", detach: [], spot: true, on: true, when: ["partial", "paint"], items: [SET_REAR] },
  { id: "d10", paint: "f_bumper", detach: ["l_headlamp", "r_headlamp"], spot: true, on: true, models: ["포터"] },
];
/** 대표 2026-12-24(12월 견적 대조 뒤 '1~6 진행'). 운영 설정에는 마이그레이션 0176이 더한다 */
export const MIRROR_AND_SMALL_RULES: DetachRule[] = [
  { id: "d11", paint: "l_mirror", detach: [], spot: true, on: true, when: ["partial", "paint"], items: [SET_MIRROR] },
  { id: "d12", paint: "r_mirror", detach: [], spot: true, on: true, when: ["partial", "paint"], items: [SET_MIRROR] },
  { id: "d13", paint: "f_bumper", detach: ["f_bumper"], spot: true, on: true, when: ["partial", "paint", "replace", "detach"], subs: BUMPER_SMALL_SUBS },
  { id: "d14", paint: "r_bumper", detach: ["r_bumper"], spot: true, on: true, when: ["partial", "paint", "replace", "detach"], subs: BUMPER_SMALL_SUBS },
];
/** 처음 규칙(대표 2026-12-04). 뒷범퍼는 양쪽 리어램프 아래까지 이어져 있어 두 쪽 모두 뗀다(Claude 판단, 설정에서 고칠 수 있음) */
// 앞펜더 → 앞범퍼, 운전석 뒤펜더 → 뒷범퍼는 뺐다(대표 2026-12-24: 12월 최종 견적에서 앞범퍼 4/10, 운전석 뒷범퍼 1/9만 남김)
export const DEFAULT_DETACH_RULES: DetachRule[] = [
  { id: "d1", paint: "l_f_fender", detach: ["l_headlamp"], spot: true, on: true },
  { id: "d2", paint: "r_f_fender", detach: ["r_headlamp"], spot: true, on: true },
  { id: "d3", paint: "l_quarter", detach: ["l_taillamp"], spot: true, on: true },
  { id: "d4", paint: "r_quarter", detach: ["r_taillamp"], spot: true, on: true },
  { id: "d5", paint: "r_bumper", detach: ["l_taillamp", "r_taillamp", "r_bumper"], spot: true, on: true },
  ...DOOR_AND_PORTER_RULES,
  ...MIRROR_AND_SMALL_RULES,
];
/** 도장할 수 있는 부위(규칙의 '도장하는 부위'로 고를 수 있는 것) */
export const paintable = (part: string) => !NO_PAINT.has(partGroup(part));

/** 이 진단 줄의 작업(규칙에서 고른 수리 방법)에 함께 떼었다 붙일 부위. 작은 부품(몰딩 등)만 고치면 없음 */
export function alsoDetach(d: { part: string; subPart?: string | null; method: string; paintScope?: string | null; works?: string[] | null }, rules: DetachRule[] = DEFAULT_DETACH_RULES, calc: EstimateCalc = DEFAULT_CALC, rate?: string | null, model?: string | null): string[] {
  const out: string[] = [];
  for (const r of rulesFor(d, rules, calc, rate, model)) for (const x of r.detach) if (!out.includes(x)) out.push(x);
  return out;
}

/** 이 진단 줄에 걸리는 켜진 규칙들. rate = 이 견적의 업체 단가표(업체 고객 id), 업체 규칙은 그 업체 견적에서만 */
export function rulesFor(d: { part: string; subPart?: string | null; method: string; paintScope?: string | null; works?: string[] | null }, rules: DetachRule[] = DEFAULT_DETACH_RULES, calc: EstimateCalc = DEFAULT_CALC, rate?: string | null, model?: string | null): DetachRule[] {
  // 할 작업 체크가 있으면 작업에서 읽는다(대표 2026-12-12): 도장이 없는 교환(도장된 새 부품)은 도장 때 떼는 규칙에 걸리지 않는다
  const way = wayOfWorks(d.works, true);
  const m = way ? way.method : baseMethod(d.method);
  const scope = way ? way.paintScope : d.paintScope;
  if (!isRuleWhen(m)) return [];
  // 작은 부품만 고치면 '작은 부품 낱말'(subs) 규칙만 건다(예: 범퍼 가니시 → 범퍼 탈부착). 판을 고치면 subs 없는 규칙만
  const small = !!smallPartOf(d.subPart, calc);
  const paints = m !== "detach";
  return rules.filter((r) => r.on && r.paint === d.part && (small ? !!r.subs?.length && subHit(d.subPart, r.subs) : !r.subs?.length) && whenOf(r).includes(m) && !(paints && scope === "part" && !r.spot) && (!r.rate || r.rate === rate) && (!r.models?.length || modelHit(model, r.models)));
}

/** 견적 줄 열쇠(같은 작업인지): 코드가 있으면 코드, 없으면 띄어쓰기 뺀 이름 */
export const lineKeyOf = (l: { laborCode: string | null; name: string }) => (l.laborCode ? `c:${l.laborCode}` : `n:${l.name.replace(/\s+/g, "")}`);

/** 합계: 부품 = 수량 × 단가, 공임 = 공임 금액, 부가세 10%(원 단위 반올림) */
export function totals(lines: { qty: number; unitWon: number; laborWon: number; approved?: boolean | null }[], onlyApproved = false) {
  const use = onlyApproved ? lines.filter((l) => l.approved !== false) : lines;
  const parts = use.reduce((s, l) => s + l.qty * l.unitWon, 0);
  const labor = use.reduce((s, l) => s + l.laborWon, 0);
  const vat = Math.round((parts + labor) / 10);
  return { parts, labor, sum: parts + labor, vat, total: parts + labor + vat };
}

/**
 * 변경 견적이 앞 승인 금액보다 얼마나 늘었는지(정책값 estimate.overrun_pct, 대표 2026-12-04 "앱이 쓰도록 연결").
 * 허용 비율 안이어도 고객 재승인은 그대로 받는다. 화면에 늘어난 비율과 허용 넘음만 보여 준다.
 */
export function overrunOf(approvedWon: number, newWon: number, allowPct: number) {
  const diff = newWon - approvedWon;
  const pct = approvedWon > 0 ? Math.round((diff / approvedWon) * 1000) / 10 : diff > 0 ? 100 : 0;
  return { diff, pct, allowPct, over: diff > 0 && approvedWon * allowPct < diff * 100 };
}

/** 검토 요청 전에 빠진 것 */
export function estimateIssues(lines: { category: string; name: string; partCode: string | null; unitWon: number; qty: number; laborWon: number; stockItemId?: string | null; warrantyWon?: number | null }[], v: { registeredOn: string | null; mileage: number | null }): Issue[] {
  const out: Issue[] = [];
  if (!lines.length) out.push({ field: "lines", msg: "견적 항목이 없습니다" });
  for (const l of lines) {
    // 0원은 보증 재작업 줄만(대표 2026-12-07): 원래 금액은 warrantyWon 에 남는다
    const free = l.warrantyWon != null;
    if (l.category === "part" && !l.partCode) out.push({ field: "lines", msg: `${l.name}: 부품 코드(A·B·C·D·F)를 골라야 합니다(법정 서식)` });
    if (l.category === "part" && l.stockItemId === null) out.push({ field: "lines", msg: `${l.name}: 등록 품목을 고르거나 그 줄에서 간편 등록해야 합니다(등록되지 않은 부품은 쓰지 않음)` });
    if (l.category === "part" && !free && l.unitWon <= 0) out.push({ field: "lines", msg: `${l.name}: 부품 단가를 넣어야 합니다(납품 단가, 견적일 기준)` });
    if (l.category !== "part" && !free && l.laborWon <= 0) out.push({ field: "lines", msg: `${l.name}: 공임 금액이 0원입니다(보증 재작업이면 수리 건 화면에서 '보증 재작업'을 정하면 0원 보증 줄이 됩니다)` });
    if (l.qty < 1) out.push({ field: "lines", msg: `${l.name}: 수량은 1 이상입니다` });
  }
  // 등록년월일(최초 등록일)은 선택 칸이다(대표 2026-11-24). 비어 있으면 견적서 그 칸이 빈칸으로 인쇄된다
  if (v.mileage == null) out.push({ field: "mileage", msg: "주행거리가 없습니다(입고 점검에서 넣음)" });
  return out;
}

// ── 고객 승인(STD-03 5절). 화면과 서버가 함께 쓴다
/** 승인 받은 방법. 전화로만 받은 승인은 인정하지 않는다(기록이 남는 방법만).
 *  partner: 간소화 '업체 고객 담당자 승인 기록'(대표 2026-12-03)을 켰을 때 업체 고객만. 받은 곳·담당자·기록한 직원을 남긴다 */
export const APPROVAL_METHOD = { link: "문자 링크(고객 휴대폰)", store: "매장에서 고객 서명", insurer: "보험사 회신(손해사정)", partner: "업체 담당자 승인" } as const;
/** 업체 담당자 승인을 받은 곳(대표 2026-12-03: 테크베이 앱이나 전화·카톡) */
export const PARTNER_CHANNELS = { app: "그쪽 앱(테크베이 등)", phone: "전화", kakao: "카톡·문자" } as const;
export type PartnerChannel = keyof typeof PARTNER_CHANNELS;
export const isPartnerChannel = (s: string): s is PartnerChannel => s in PARTNER_CHANNELS;
export type ApprovalMethod = keyof typeof APPROVAL_METHOD;
export const isApprovalMethod = (s: string): s is ApprovalMethod => s in APPROVAL_METHOD;

type GroupLine = { id: string; damageId: string | null; name: string; qty: number; unitWon: number; laborWon: number; approved?: boolean | null };
export type ApprovalGroup = { key: string; lineIds: string[]; names: string[]; sum: number; withVat: number; approved: boolean | null };

/** 승인은 작업 묶음 단위: 같은 손상에서 나온 줄(탈부착·부품·도장·보정)은 함께 하거나 함께 빼야 수리가 된다. 직접 넣은 줄은 한 줄씩 */
export function approvalGroups(lines: GroupLine[]): ApprovalGroup[] {
  const map = new Map<string, GroupLine[]>();
  for (const l of lines) {
    const k = l.damageId ?? `line:${l.id}`;
    map.set(k, [...(map.get(k) ?? []), l]);
  }
  return [...map.entries()].map(([key, ls]) => {
    const sum = ls.reduce((s, l) => s + l.qty * l.unitWon + l.laborWon, 0);
    const a = ls.map((l) => l.approved ?? null);
    return { key, lineIds: ls.map((l) => l.id), names: ls.map((l) => l.name), sum, withVat: sum + Math.round(sum / 10), approved: a.every((x) => x === true) ? true : a.every((x) => x === false) ? false : null };
  });
}

/**
 * 수리 건 견적 칸의 차수별 구분(대표 질문 2026-12-01 '1차는?'): 보관된 차수도 보이고, 어느 것이 지금 유효한지 표시.
 * current=지금 유효(고객 승인, 작업 근거 / 승인 전이면 최근 차수), change=승인 뒤 고치는 변경 견적, archived=보관(새 차수로 바뀜·폐기)
 */
export function estimateRoles(list: { id: string; rev: number; status: string }[]): Record<string, "current" | "change" | "archived" | null> {
  const live = list.filter((e) => e.status !== "void").sort((a, b) => b.rev - a.rev);
  const ok = live.find((e) => e.status === "accepted" || e.status === "partial");
  const out: Record<string, "current" | "change" | "archived" | null> = {};
  for (const e of list) out[e.id] = e.status === "void" ? "archived" : null;
  if (ok) {
    out[ok.id] = "current";
    for (const e of live) if (e.rev > ok.rev && e.status !== "declined") out[e.id] = "change";
  } else if (live[0]) out[live[0].id] = "current";
  return out;
}

/** 묶음 고른 결과 → 견적 상태 */
export function approvalOutcome(approved: number, all: number): "accepted" | "partial" | "declined" {
  return approved === 0 ? "declined" : approved === all ? "accepted" : "partial";
}

const AUTO_CODE = /^(SHT-|RR-|RI-|PNT-|SPOT-|MAT-|INR-|OUT-|SET-|BLEND$|CAL$)/;
const lineKey = (l: { damageId: string | null; category: string; laborCode: string | null }) => `${l.damageId}|${l.category}|${l.category === "part" ? "" : (l.laborCode ?? "")}`;

/**
 * 진단과 견적 줄 비교: 진단에서 지운 부위의 줄과, 수리 방법이 바뀌어 이제 맞지 않는 자동 줄은 빼고, 새로 필요한 자동 줄은 더한다.
 * 손으로 넣은 줄(진단 줄과 이어지지 않은 줄)과 이미 있는 줄의 단가·공임 고친 값은 그대로 둔다.
 */
export function diagnosisDiff(
  lines: { id: string; damageId: string | null; category: string; laborCode: string | null; name: string }[],
  want: LineDraft[],
  damageIds: Set<string>,
) {
  const wantKeys = new Set(want.map(lineKey));
  const remove = lines.filter((l) => l.damageId && (!damageIds.has(l.damageId) || ((l.category === "part" || (l.laborCode && AUTO_CODE.test(l.laborCode))) && !wantKeys.has(lineKey(l)))));
  const gone = new Set(remove.map((l) => l.id));
  const have = new Set(lines.filter((l) => !gone.has(l.id)).map(lineKey));
  const add = want.filter((w) => !have.has(lineKey(w)));
  return { remove, add };
}
