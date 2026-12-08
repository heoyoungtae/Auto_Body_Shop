// 판금 단계표(테크베이 판금 가이드라인 ver.2, 대표 2026-12-08 "테크베이 기준이다")와 사진 판독 시험의 계산.
// 대표 2026-12-08 "아직 직접 적용하지 말고 테스트 메뉴를 두고 확인", "외부 API 안쓰고 자체 알고리즘으로", "자 없이도 추정":
//  · 판독은 앱 안에서만 한다(사진을 밖으로 보내지 않음). 사진에서 기준(자·번호판·휠 등 크기를 아는 것)과 손상 끝을 눌러 크기를 재고,
//    직원이 고른 표시(라인 걸림·부식 등)와 크기·깊이로 아래 규칙이 단계·금액을 정한다.
//  · 규칙의 값(단계 금액·표시 목록·퍼티 기준·크기 기준·기준 물건 길이)은 모두 설정에서 고친다(대표 원칙 2026-12-04).
//  · 판독 결과는 시험 기록에만 남고 견적·진단에는 넣지 않는다. 확정 기록은 나중에 학습 판독기를 만들 재료가 된다.
// 화면과 서버가 같이 쓰므로 DB 를 부르지 않는다. 저장·불러오기는 sheet-grade.ts.

/** 단계 키(이름·금액·표시는 설정에서 고친다) */
export const GRADE_KEYS = ["putty", "basic", "bumper", "heavy", "agree"] as const;
export type GradeKey = (typeof GRADE_KEYS)[number];
export const isGradeKey = (s: string): s is GradeKey => (GRADE_KEYS as readonly string[]).includes(s);

export type GradeTier = {
  k: GradeKey;
  name: string;
  /** 금액(원). 퍼티만처럼 아직 안 정했으면 null. 협의 단계는 가장 낮은 금액 */
  won: number | null;
  /** 협의 단계의 가장 높은 금액(원). 나머지는 null */
  maxWon: number | null;
  /** 이 단계로 보는 손상(가이드라인 대표 사례 설명) */
  signs: string;
  /** 판독 때 고르는 표시. 하나라도 고르면 이 단계 이상으로 본다(한판 중상·협의만 씀) */
  marks: string[];
};

/** 크기를 재는 기준 물건(사진에 함께 찍힌 것)과 실제 길이 */
export type SizeRef = { name: string; cm: number };

export type SheetGrade = {
  tiers: GradeTier[];
  /** 퍼티만으로 되는 깊이·너비(이 값 미만) */
  puttyDepthMm: number;
  puttyWidthCm: number;
  /** 이 길이(cm) 이상이면 한판(중상). null 이면 크기로는 올리지 않음(가이드라인에 숫자가 없어 대표가 정함) */
  heavyFromCm: number | null;
  /** 이 깊이(mm) 이상이면 한판(중상). null 이면 깊이로는 올리지 않음 */
  heavyFromMm: number | null;
  /** 자 대신 쓰는 기준 물건. 자·휠(인치)은 화면에서 길이를 넣는다 */
  refs: SizeRef[];
};

/** 가이드라인 그대로의 처음 값. 퍼티만 금액·한판(중상) 크기 기준은 가이드라인에 없어 비워 둔다(대표가 정함) */
export const DEFAULT_GRADE: SheetGrade = {
  puttyDepthMm: 3,
  puttyWidthCm: 3,
  heavyFromCm: null,
  heavyFromMm: null,
  // 자동차 번호판 법정 규격(긴 번호판 520×110mm, 짧은 번호판 335×155mm)
  refs: [
    { name: "번호판(긴 것) 가로", cm: 52 },
    { name: "번호판(짧은 것) 가로", cm: 33.5 },
  ],
  tiers: [
    { k: "putty", name: "퍼티만", won: null, maxWon: null, marks: [], signs: "단순 문콕 수준. 깊이 3mm·너비 3cm 미만이라 판금 없이 퍼티로만 작업(1시간 미만). 해당해도 퍼티만으로 안 되는 경우는 사전 협의" },
    { k: "basic", name: "한판(기본)", won: 30_000, maxWon: null, marks: [], signs: "문콕보다 심해 판금이 필요한 경미한 손상(1~2시간)" },
    { k: "bumper", name: "범퍼 복원", won: 30_000, maxWon: null, marks: [], signs: "플라스틱 범퍼를 복원해서 쓰는 경우" },
    {
      k: "heavy",
      name: "한판(중상)",
      won: 50_000,
      maxWon: null,
      marks: ["철판 패임", "길고 깊게 패임", "휀더·캐릭터 라인 걸림", "휀더 아치 변형", "사이드스커트 하부 박리·긁힘", "전 작업 미흡(퍼티 대충·내부 피스)", "사이드미러 오버홀"],
      signs: "철판이 패인 상태, 길고 깊게 패인 상태, 휀더 라인·캐릭터라인에 걸친 판금, 휀더 아치 변형, 사이드스커트 하부 박리·긁힘, 전 작업 미흡(퍼티로 대충 마감·내부 피스 고정), 사이드미러 오버홀 뒤 작업(2~3시간)",
    },
    {
      k: "agree",
      name: "기타(협의)",
      won: 50_000,
      maxWon: 150_000,
      marks: ["교환 수준 손상", "휀더-도어 경계부 상처", "도장 손상으로 표면 부식", "기존 퍼티 제거·단차 조정", "사이드실 하부 박리·부식", "철판 녹", "사이드스커트 교체 수준", "범퍼 탈거·오버홀+재생", "체결부 파손"],
      signs: "교환 수준 이상의 중대 손상: 휀더-도어 경계부 상처·도장 손상, 도장 손상으로 생긴 표면 부식, 기존 사고수리 퍼티 제거·단차 조정, 사이드실 하부 전반 박리·부식, 철판 녹, 사이드스커트 교체 수준, 범퍼 탈거·오버홀+재생, 체결부 파손(교환·부품값 별도)(3시간 넘음). 담당자와 협의해 금액을 정함",
    },
  ],
};

export const tierOf = (g: SheetGrade, k: string) => g.tiers.find((t) => t.k === k) ?? null;

const man = (n: number) => (n % 10_000 === 0 ? `${n / 10_000}만` : n.toLocaleString("ko-KR"));
/** 금액을 단계 글로: 3만 원 / 5만~15만 원(협의) / 금액 미정 */
export function tierWonText(t: GradeTier): string {
  if (t.won == null) return "금액 미정";
  if (t.maxWon != null && t.maxWon > t.won) return `${man(t.won)}~${man(t.maxWon)} 원(협의)`;
  return `${man(t.won)} 원`;
}

/** 실제 청구한 판금 금액을 단계로(맞춰 보기). 같은 금액 단계가 둘이면(한판 기본·범퍼 복원 3만) 부위로 가른다 */
export function tierOfWon(g: SheetGrade, won: number, isBumper = false): GradeKey | null {
  if (won <= 0) return g.tiers.some((t) => t.k === "putty") ? "putty" : null;
  const exact = g.tiers.filter((t) => t.won === won && (t.maxWon == null || t.maxWon === won));
  if (exact.length) return (exact.find((t) => (t.k === "bumper") === isBumper) ?? exact[0]).k;
  const range = g.tiers.find((t) => t.won != null && t.maxWon != null && won >= t.won && won <= t.maxWon);
  return range?.k ?? null;
}

/** 판독 단계와 실제 단계가 맞는지. 한판(기본)과 범퍼 복원은 금액이 같아 같은 것으로 본다 */
export function sameTier(g: SheetGrade, a: string | null | undefined, b: string | null | undefined): boolean | null {
  if (!a || !b) return null;
  if (a === b) return true;
  const ta = tierOf(g, a);
  const tb = tierOf(g, b);
  return !!ta && !!tb && ta.won != null && ta.won === tb.won && ta.maxWon == null && tb.maxWon == null;
}

/** 표시 목록 글(쉼표·줄바꿈으로 나눔) → 목록 */
export const splitMarks = (s: string) => [...new Set(s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))].slice(0, 30).map((x) => x.slice(0, 40));

/** 기준 물건 글(한 줄에 '이름 = 길이cm') → 목록. 못 읽은 줄은 오류 글 */
export function parseRefs(s: string): { ok: true; refs: SizeRef[] } | { ok: false; error: string } {
  const refs: SizeRef[] = [];
  for (const line of s.split("\n").map((x) => x.trim()).filter(Boolean)) {
    const m = /^(.+?)\s*[=:]\s*([\d.]+)\s*(cm)?$/i.exec(line);
    const cm = m ? Number(m[2]) : NaN;
    if (!m || !(cm > 0 && cm <= 300)) return { ok: false, error: `기준 물건 '${line}'를 읽지 못했습니다. '이름 = 길이' 모양으로 적어 주세요(예: 번호판(긴 것) 가로 = 52)` };
    refs.push({ name: m[1].trim().slice(0, 40), cm });
  }
  return { ok: true, refs: refs.slice(0, 20) };
}
export const refsText = (refs: readonly SizeRef[]) => refs.map((r) => `${r.name} = ${r.cm}`).join("\n");

/** 저장 전에 고친 값 다듬기. 이상하면 사람 말로 된 오류 글 */
export function cleanGrade(input: {
  tiers: { k: string; name: string; won: string; maxWon: string; signs: string; marks: string }[];
  puttyDepthMm: string;
  puttyWidthCm: string;
  heavyFromCm: string;
  heavyFromMm: string;
  refs: string;
}): { ok: true; grade: SheetGrade } | { ok: false; error: string } {
  const num = (s: string) => {
    const t = s.replace(/[,\s원]/g, "");
    return t === "" ? null : Number(t);
  };
  const depth = num(input.puttyDepthMm);
  const width = num(input.puttyWidthCm);
  const hCm = num(input.heavyFromCm);
  const hMm = num(input.heavyFromMm);
  if (depth == null || !Number.isFinite(depth) || depth < 0 || depth > 50) return { ok: false, error: "퍼티만 깊이는 0~50mm로 적어 주세요" };
  if (width == null || !Number.isFinite(width) || width < 0 || width > 100) return { ok: false, error: "퍼티만 너비는 0~100cm로 적어 주세요" };
  if (hCm != null && (!Number.isFinite(hCm) || hCm <= 0 || hCm > 300)) return { ok: false, error: "한판(중상) 길이 기준은 1~300cm로 적거나 비워 두세요" };
  if (hMm != null && (!Number.isFinite(hMm) || hMm <= 0 || hMm > 100)) return { ok: false, error: "한판(중상) 깊이 기준은 1~100mm로 적거나 비워 두세요" };
  if (hCm != null && hCm <= width) return { ok: false, error: "한판(중상) 길이 기준은 퍼티만 너비보다 커야 합니다" };
  const refs = parseRefs(input.refs);
  if (!refs.ok) return refs;
  const tiers: GradeTier[] = [];
  for (const k of GRADE_KEYS) {
    const r = input.tiers.find((t) => t.k === k);
    const base = tierOf(DEFAULT_GRADE, k)!;
    if (!r) {
      tiers.push(base);
      continue;
    }
    const name = r.name.trim() || base.name;
    const won = num(r.won);
    const maxWon = num(r.maxWon);
    if (won != null && (!Number.isInteger(won) || won < 0 || won > 5_000_000)) return { ok: false, error: `${name}: 금액은 0~500만 원 사이 숫자로 적어 주세요` };
    if (maxWon != null && (!Number.isInteger(maxWon) || maxWon < 0 || maxWon > 5_000_000)) return { ok: false, error: `${name}: 가장 높은 금액은 0~500만 원 사이 숫자로 적어 주세요` };
    if (maxWon != null && won == null) return { ok: false, error: `${name}: 가장 높은 금액을 적으려면 금액(가장 낮은 금액)도 적어 주세요` };
    if (maxWon != null && won != null && maxWon < won) return { ok: false, error: `${name}: 가장 높은 금액이 금액보다 작습니다` };
    tiers.push({
      k,
      name: name.slice(0, 30),
      won,
      maxWon: maxWon != null && won != null && maxWon > won ? maxWon : null,
      signs: r.signs.trim().slice(0, 600) || base.signs,
      marks: k === "heavy" || k === "agree" ? splitMarks(r.marks) : [],
    });
  }
  const seen = new Map<string, string>();
  for (const t of tiers)
    for (const m of t.marks) {
      if (seen.has(m)) return { ok: false, error: `표시 '${m}'가 ${seen.get(m)}과 ${t.name}에 함께 있습니다. 한 단계에만 두세요` };
      seen.set(m, t.name);
    }
  return { ok: true, grade: { tiers, puttyDepthMm: depth, puttyWidthCm: width, heavyFromCm: hCm, heavyFromMm: hMm, refs: refs.refs } };
}

/** 저장된 값(예전 모양·빠진 칸 포함)을 지금 모양으로 */
export function normGrade(raw: unknown): SheetGrade {
  const r = (raw ?? {}) as Partial<SheetGrade>;
  const tiers = GRADE_KEYS.map((k) => {
    const base = tierOf(DEFAULT_GRADE, k)!;
    const t = Array.isArray(r.tiers) ? r.tiers.find((x) => x?.k === k) : undefined;
    if (!t) return base;
    return {
      k,
      name: typeof t.name === "string" && t.name.trim() ? t.name : base.name,
      won: typeof t.won === "number" ? t.won : t.won === null ? null : base.won,
      maxWon: typeof t.maxWon === "number" ? t.maxWon : null,
      signs: typeof t.signs === "string" && t.signs.trim() ? t.signs : base.signs,
      marks: Array.isArray(t.marks) ? t.marks.filter((x): x is string => typeof x === "string") : base.marks,
    };
  });
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    tiers,
    puttyDepthMm: n(r.puttyDepthMm) ?? DEFAULT_GRADE.puttyDepthMm,
    puttyWidthCm: n(r.puttyWidthCm) ?? DEFAULT_GRADE.puttyWidthCm,
    heavyFromCm: n(r.heavyFromCm),
    heavyFromMm: n(r.heavyFromMm),
    refs: Array.isArray(r.refs) ? r.refs.filter((x): x is SizeRef => !!x && typeof x.name === "string" && typeof x.cm === "number" && x.cm > 0) : DEFAULT_GRADE.refs,
  };
}

// ── 크기 재기: 사진에서 누른 점(사진 폭·높이에 대한 0~1 비율)

export type Pt = { x: number; y: number };
export type Measure = {
  /** 사진 실제 칸 수(가로·세로) */
  w: number;
  h: number;
  /** 기준(자·번호판·휠 등) 위 두 점과 그 사이 실제 길이(cm), 기준 이름 */
  ruler: [Pt, Pt] | null;
  rulerCm: number | null;
  rulerName: string | null;
  /** 손상 가장 긴 곳 두 끝 */
  dmg: [Pt, Pt] | null;
};

const px = (m: Measure, a: Pt, b: Pt) => Math.hypot((a.x - b.x) * m.w, (a.y - b.y) * m.h);

/** 기준 길이로 손상 길이(cm, 소수 한 자리). 잴 수 없으면 null */
export function measureCm(m: Measure | null | undefined): number | null {
  if (!m || !m.ruler || !m.dmg || !m.rulerCm || m.rulerCm <= 0 || m.w <= 0 || m.h <= 0) return null;
  const r = px(m, m.ruler[0], m.ruler[1]);
  if (r < 5) return null; // 두 점이 너무 가까움
  return Math.round((px(m, m.dmg[0], m.dmg[1]) / r) * m.rulerCm * 10) / 10;
}

const okPt = (p: unknown): p is Pt => !!p && typeof (p as Pt).x === "number" && typeof (p as Pt).y === "number" && (p as Pt).x >= 0 && (p as Pt).x <= 1 && (p as Pt).y >= 0 && (p as Pt).y <= 1;
const okPair = (v: unknown): [Pt, Pt] | null => (Array.isArray(v) && v.length === 2 && okPt(v[0]) && okPt(v[1]) ? [v[0], v[1]] : null);

/** 화면에서 받은 잰 값 다듬기(서버가 다시 계산) */
export function cleanMeasure(raw: unknown): Measure | null {
  const r = raw as Partial<Measure> | null;
  if (!r || typeof r !== "object") return null;
  const w = Number(r.w);
  const h = Number(r.h);
  if (!(w > 0 && h > 0 && w < 20_000 && h < 20_000)) return null;
  const rulerCm = typeof r.rulerCm === "number" && r.rulerCm > 0 && r.rulerCm <= 300 ? r.rulerCm : null;
  return { w, h, ruler: okPair(r.ruler), rulerCm, rulerName: typeof r.rulerName === "string" ? r.rulerName.slice(0, 40) : null, dmg: okPair(r.dmg) };
}

// ── 판정(자체 규칙)

export type JudgeInput = {
  /** 차 부위 id(범퍼면 범퍼 복원) */
  part: string | null;
  sizeCm: number | null;
  depthMm: number | null;
  /** 고른 표시(설정의 단계별 표시 글 그대로) */
  marks: string[];
  /** 협의 단계일 때 직원이 정한 금액(범위 안) */
  agreeWon?: number | null;
  /** 요청(테크베이 요구 사항)에 이미 판금으로 되어 있음: 퍼티만 단계는 보지 않고 판금 단계부터 판독(대표 2026-12-08) */
  sheetAsked?: boolean;
};
export type Judge = { tier: GradeKey; won: number | null; why: string[]; need: string[] };

export const isBumperPart = (part: string | null | undefined) => !!part && /bumper/.test(part);

/**
 * 판정 규칙(위에서부터 먼저 맞는 것):
 * 1 협의 단계 표시 → 기타(협의). 금액은 직원이 범위 안에서 정한 값, 없으면 가장 낮은 금액
 * 2 한판(중상) 표시, 또는 설정의 크기·깊이 기준 이상 → 한판(중상)
 * 3 너비가 퍼티 기준 미만이고 깊이도 미만(또는 모름) → 퍼티만(깊이를 모르면 '깊이 확인' 안내).
 *   단 요청에 이미 판금으로 되어 있으면 퍼티만은 건너뛴다(대표 2026-12-08 "거기서부터 이미 판금으로 결론")
 * 4 범퍼 부위 → 범퍼 복원
 * 5 그 밖 → 한판(기본)
 */
export function judgeSheet(g: SheetGrade, x: JudgeInput): Judge {
  const why: string[] = [];
  const need: string[] = [];
  const t = (k: GradeKey) => tierOf(g, k)!;
  const has = (k: GradeKey) => x.marks.filter((m) => t(k).marks.includes(m));
  if (x.sizeCm == null) need.push("크기를 재지 않았습니다(사진에서 기준과 손상 끝을 누르거나 cm를 적기)");
  const agree = has("agree");
  if (agree.length) {
    const a = t("agree");
    let won = a.won;
    if (x.agreeWon != null && a.won != null) won = Math.min(Math.max(x.agreeWon, a.won), a.maxWon ?? x.agreeWon);
    why.push(`표시: ${agree.join(", ")}`);
    if (x.agreeWon == null) need.push(`협의 단계라 금액은 담당자가 ${tierWonText(a)} 안에서 정합니다(지금은 가장 낮은 금액)`);
    return { tier: "agree", won, why, need };
  }
  const heavy = has("heavy");
  if (heavy.length) why.push(`표시: ${heavy.join(", ")}`);
  if (g.heavyFromCm != null && x.sizeCm != null && x.sizeCm >= g.heavyFromCm) why.push(`길이 ${x.sizeCm}cm ≥ ${g.heavyFromCm}cm`);
  if (g.heavyFromMm != null && x.depthMm != null && x.depthMm >= g.heavyFromMm) why.push(`깊이 ${x.depthMm}mm ≥ ${g.heavyFromMm}mm`);
  if (why.length) return { tier: "heavy", won: t("heavy").won, why, need };
  const smallW = x.sizeCm != null && x.sizeCm < g.puttyWidthCm;
  const smallD = x.depthMm != null && x.depthMm < g.puttyDepthMm;
  if (x.sheetAsked) why.push("요청이 판금");
  if (!x.sheetAsked && smallW && (smallD || x.depthMm == null)) {
    why.push(`너비 ${x.sizeCm}cm < ${g.puttyWidthCm}cm${x.depthMm != null ? `, 깊이 ${x.depthMm}mm < ${g.puttyDepthMm}mm` : ""}`);
    if (x.depthMm == null) need.push(`깊이를 재지 않았습니다. ${g.puttyDepthMm}mm 이상이면 판금입니다(직자를 대고 확인)`);
    return { tier: "putty", won: t("putty").won, why, need };
  }
  if (x.sizeCm != null && !x.sheetAsked) why.push(`너비 ${x.sizeCm}cm${x.sizeCm >= g.puttyWidthCm ? ` ≥ ${g.puttyWidthCm}cm` : ""}${x.depthMm != null && x.depthMm >= g.puttyDepthMm ? `, 깊이 ${x.depthMm}mm ≥ ${g.puttyDepthMm}mm` : ""} → 판금`);
  if (!x.sheetAsked && x.sizeCm != null && Math.abs(x.sizeCm - g.puttyWidthCm) <= Math.max(1, g.puttyWidthCm * 0.3)) need.push(`너비가 퍼티 기준(${g.puttyWidthCm}cm) 근처입니다. 자 없이 잰 값이면 직접 확인하세요`);
  if (isBumperPart(x.part)) {
    why.push("범퍼 부위");
    return { tier: "bumper", won: t("bumper").won, why, need };
  }
  why.push("중상·협의 표시가 없음");
  return { tier: "basic", won: t("basic").won, why, need };
}

// ── 시험 기록

export type LabSettings = { photoMax: number };
export const DEFAULT_LAB: LabSettings = { photoMax: 4 };

/** 판독 결과 한 건(시험 기록) */
export type LabRun = {
  id: string;
  at: string;
  by: string;
  /** upload = 직접 올린 사진, ro = 지난 수리 건 사진 */
  src: "upload" | "ro";
  roId?: string;
  docNo?: string;
  damageId?: string;
  /** 진단 줄 이름(①앞펜더 등) */
  label?: string;
  part?: string | null;
  memo?: string | null;
  photos: string[];
  /** 잰 사진(photos 안 하나)과 누른 점 */
  measurePhoto?: string | null;
  measure?: Measure | null;
  input: JudgeInput;
  result: Judge;
  /** 실제 청구한 판금 금액(지난 수리 건) */
  actualWon?: number | null;
  actualTier?: GradeKey | null;
};

export const LAB_KEEP = 300;

/** 예전(외부 판독기 시절) 기록은 빼고 지금 모양만 */
export const normRuns = (raw: unknown): LabRun[] => (Array.isArray(raw) ? (raw as LabRun[]).filter((r) => r && r.input && r.result && isGradeKey(r.result.tier) && Array.isArray(r.result.why)) : []);

/** 맞춰 본 결과 모음: 맞은 수·비교한 수·금액 차이 합 */
export function labScore(g: SheetGrade, runs: readonly LabRun[]) {
  let tried = 0;
  let hit = 0;
  let wonGap = 0;
  for (const r of runs) {
    if (r.src !== "ro" || r.actualTier == null) continue;
    tried++;
    if (sameTier(g, r.result.tier, r.actualTier)) hit++;
    if (r.result.won != null && r.actualWon != null) wonGap += Math.abs(r.result.won - r.actualWon);
  }
  return { tried, hit, wonGap, pct: tried ? Math.round((hit / tried) * 100) : null };
}
