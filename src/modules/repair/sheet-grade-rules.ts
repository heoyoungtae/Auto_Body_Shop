// 판금 단계표(테크베이 판금 가이드라인 ver.2, 대표 2026-12-08 "테크베이 기준이다")와 사진 판독 시험의 계산.
// 화면과 서버가 같이 쓰므로 DB 를 부르지 않는다. 저장·불러오기·판독은 sheet-grade.ts.
// 대표 2026-12-08 "아직 직접 적용하지 말고 테스트 메뉴를 두고 확인하여 보자": 판독 결과는 견적·진단에 넣지 않는다.
import { z } from "zod";

/** 단계 키(이름·금액·표시는 설정에서 고친다). none = 판금할 손상이 아님·사진으로 알 수 없음 */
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
  /** 이 단계로 보는 손상(가이드라인 대표 사례). 판독 때 그대로 알려 준다 */
  signs: string;
};

export type SheetGrade = {
  tiers: GradeTier[];
  /** 퍼티만으로 되는 깊이·너비(이 값 미만) */
  puttyDepthMm: number;
  puttyWidthCm: number;
};

/** 가이드라인 그대로의 처음 값. 퍼티만 금액은 가이드라인에 없어 비워 둔다(대표가 정함) */
export const DEFAULT_GRADE: SheetGrade = {
  puttyDepthMm: 3,
  puttyWidthCm: 3,
  tiers: [
    { k: "putty", name: "퍼티만", won: null, maxWon: null, signs: "단순 문콕 수준. 깊이 3mm·너비 3cm 미만이라 판금 없이 퍼티로만 작업(1시간 미만). 해당해도 퍼티만으로 안 되는 경우는 사전 협의" },
    { k: "basic", name: "한판(기본)", won: 30_000, maxWon: null, signs: "문콕보다 심해 판금이 필요한 경미한 손상(1~2시간)" },
    { k: "bumper", name: "범퍼 복원", won: 30_000, maxWon: null, signs: "플라스틱 범퍼를 복원해서 쓰는 경우" },
    {
      k: "heavy",
      name: "한판(중상)",
      won: 50_000,
      maxWon: null,
      signs: "철판이 패인 상태, 길고 깊게 패인 상태, 휀더 라인·캐릭터라인에 걸친 판금, 휀더 아치 변형, 사이드스커트 하부 박리·긁힘, 전 작업 미흡(퍼티로 대충 마감·내부 피스 고정), 사이드미러 오버홀 뒤 작업(2~3시간)",
    },
    {
      k: "agree",
      name: "기타(협의)",
      won: 50_000,
      maxWon: 150_000,
      signs: "교환 수준 이상의 중대 손상: 휀더-도어 경계부 상처·도장 손상, 도장 손상으로 생긴 표면 부식, 기존 사고수리 퍼티 제거·단차 조정, 사이드실 하부 전반 박리·부식, 철판 녹, 사이드스커트 교체 수준, 범퍼 탈거·오버홀+재생, 체결부 파손(교환·부품값 별도)(3시간 넘음). 담당자와 협의해 금액을 정함",
    },
  ],
};

export const tierOf = (g: SheetGrade, k: string) => g.tiers.find((t) => t.k === k) ?? null;

/** 금액을 단계 글로: 3만 원 / 5~15만 원(협의) / 금액 미정 */
export function tierWonText(t: GradeTier): string {
  const man = (n: number) => (n % 10_000 === 0 ? `${n / 10_000}만` : n.toLocaleString("ko-KR"));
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

/** 저장 전에 고친 값 다듬기. 이상하면 사람 말로 된 오류 글 */
export function cleanGrade(input: { tiers: { k: string; name: string; won: string; maxWon: string; signs: string }[]; puttyDepthMm: string; puttyWidthCm: string }): { ok: true; grade: SheetGrade } | { ok: false; error: string } {
  const num = (s: string) => {
    const t = s.replace(/[,\s원]/g, "");
    return t === "" ? null : Number(t);
  };
  const depth = num(input.puttyDepthMm);
  const width = num(input.puttyWidthCm);
  if (depth == null || !Number.isFinite(depth) || depth < 0 || depth > 50) return { ok: false, error: "퍼티만 깊이는 0~50mm로 적어 주세요" };
  if (width == null || !Number.isFinite(width) || width < 0 || width > 100) return { ok: false, error: "퍼티만 너비는 0~100cm로 적어 주세요" };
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
    tiers.push({ k, name: name.slice(0, 30), won, maxWon: maxWon != null && won != null && maxWon > won ? maxWon : null, signs: r.signs.trim().slice(0, 600) || base.signs });
  }
  return { ok: true, grade: { tiers, puttyDepthMm: depth, puttyWidthCm: width } };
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
    };
  });
  return {
    tiers,
    puttyDepthMm: typeof r.puttyDepthMm === "number" ? r.puttyDepthMm : DEFAULT_GRADE.puttyDepthMm,
    puttyWidthCm: typeof r.puttyWidthCm === "number" ? r.puttyWidthCm : DEFAULT_GRADE.puttyWidthCm,
  };
}

// ── 사진 판독(시험)

/** 고를 수 있는 판독 모델. 처음 값은 가장 정확한 것(대표가 사용료를 보고 바꾼다) */
export const LAB_MODELS = {
  "claude-opus-5-5": { label: "Claude Opus 5.5(가장 정확)", inUsd: 4, outUsd: 20 },
  "claude-sonnet-5-5": { label: "Claude Sonnet 5.5(중간)", inUsd: 2, outUsd: 10 },
  "claude-haiku-5-5": { label: "Claude Haiku 5.5(가장 쌈)", inUsd: 0.1, outUsd: 0.5 },
} as const;
export type LabModel = keyof typeof LAB_MODELS;
export const isLabModel = (s: string): s is LabModel => s in LAB_MODELS;

export type LabSettings = {
  on: boolean;
  model: LabModel;
  /** 한 달에 판독할 수 있는 횟수(사용료 상한) */
  monthMax: number;
  /** 한 번에 보내는 사진 수 */
  photoMax: number;
  /** 사용료를 원으로 보일 때 쓰는 환율(원/달러) */
  usdKrw: number;
};
export const DEFAULT_LAB: LabSettings = { on: false, model: "claude-opus-5-5", monthMax: 200, photoMax: 4, usdKrw: 1450 };

export function normLab(raw: unknown): LabSettings {
  const r = (raw ?? {}) as Partial<LabSettings>;
  const n = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : d);
  return {
    on: r.on === true,
    model: typeof r.model === "string" && isLabModel(r.model) ? r.model : DEFAULT_LAB.model,
    monthMax: n(r.monthMax, DEFAULT_LAB.monthMax, 0, 10_000),
    photoMax: n(r.photoMax, DEFAULT_LAB.photoMax, 1, 8),
    usdKrw: n(r.usdKrw, DEFAULT_LAB.usdKrw, 500, 5000),
  };
}

/** 쓴 토큰으로 사용료(원, 어림). 이미지도 입력 토큰에 들어 있다 */
export function costWon(model: string, inTok: number, outTok: number, usdKrw: number): number {
  const m = isLabModel(model) ? LAB_MODELS[model] : LAB_MODELS["claude-opus-5-5"];
  return Math.round(((inTok * m.inUsd + outTok * m.outUsd) / 1_000_000) * usdKrw);
}

/** 판독기가 돌려주는 모양(구조화 출력) */
export const JudgeSchema = z.object({
  tier: z.enum(["putty", "basic", "bumper", "heavy", "agree", "none"]),
  won: z.number().int().nullable(),
  sizeCm: z.number().nullable(),
  sizeHow: z.enum(["ruler", "guess", "unknown"]),
  depth: z.enum(["under", "over", "unknown"]),
  signs: z.array(z.string()),
  reason: z.string(),
  confidence: z.enum(["high", "mid", "low"]),
  photoTip: z.string(),
});
export type Judge = z.infer<typeof JudgeSchema>;

export const SIZE_HOW = { ruler: "사진 속 자로 잼", guess: "주변 부품 크기로 어림", unknown: "알 수 없음" } as const;
export const DEPTH_WORD = { under: "기준 미만으로 보임", over: "기준 이상으로 보임", unknown: "사진으로 알 수 없음" } as const;
export const CONFIDENCE = { high: "높음", mid: "보통", low: "낮음" } as const;

/** 판독기에게 주는 기준(설정 값으로 만든다. 설정을 고치면 다음 판독부터 바뀐다) */
export function judgeSystem(g: SheetGrade): string {
  const lines = g.tiers.map((t) => `- ${t.k} "${t.name}" (${tierWonText(t)}): ${t.signs}`);
  return [
    "당신은 자동차 외판 판금 견적 담당자입니다. 손상 부위 사진을 보고 아래 판금 단계표(테크베이 판금 가이드라인) 중 하나로 판정합니다.",
    "",
    "판금 단계표:",
    ...lines,
    `- none: 판금할 찌그러짐이 없음(긁힘만 있어 도장만 하면 됨 등)이거나 사진으로 손상을 알아볼 수 없음`,
    "",
    `퍼티만 기준: 깊이 ${g.puttyDepthMm}mm 미만이고 너비 ${g.puttyWidthCm}cm 미만. 그 밖은 판금입니다.`,
    "",
    "판정 규칙:",
    "- 사진에 보이는 것만으로 판정하고 지어내지 마세요. 보이지 않으면 unknown 을 고르고 confidence 를 낮추세요.",
    "- 크기(sizeCm, 가장 긴 길이): 사진에 자·눈금 스티커가 보이면 그것으로 재고 sizeHow=ruler. 자가 없으면 문 손잡이·주유구·램프 같은 주변 부품 크기로 어림하고 sizeHow=guess. 어림도 어려우면 null, unknown.",
    "- 깊이(depth): 정면 사진으로는 깊이를 알기 어렵습니다. 직자를 대고 옆에서 찍은 사진처럼 깊이가 보일 때만 under/over 를 고르고, 아니면 unknown.",
    "- won: 고른 단계의 금액. 협의 단계는 범위 안에서 손상 정도에 맞는 금액(1만 원 단위). 금액이 정해지지 않은 단계나 none 이면 null.",
    "- signs: 사진에서 본 단계 판단 근거를 짧은 낱말로(예: 캐릭터라인 걸림, 철판 패임, 표면 부식, 기존 퍼티).",
    "- reason: 왜 그 단계인지 한두 문장. 쉬운 우리말로.",
    "- photoTip: 더 정확히 판정하려면 어떻게 찍으면 좋을지 한 문장(필요 없으면 빈 글).",
    "- 사진에 작업 뒤(도장 끝난) 모습이 섞여 있으면 작업 전 손상 사진을 기준으로 판정하세요.",
    "- 모든 글은 한국어로 씁니다.",
  ].join("\n");
}

/** 판독기에게 같이 주는 정보(부위·메모) */
export function judgeAsk(x: { part?: string | null; memo?: string | null; photos: number }): string {
  const bits = [`손상 부위 사진 ${x.photos}장입니다.`];
  if (x.part) bits.push(`부위: ${x.part}.`);
  if (x.memo) bits.push(`직원 메모: ${x.memo}`);
  bits.push("판금 단계표에 따라 판정해 주세요.");
  return bits.join(" ");
}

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
  model: string;
  result?: Judge;
  error?: string;
  /** 실제 청구한 판금 금액(지난 수리 건) */
  actualWon?: number | null;
  actualTier?: GradeKey | null;
  inTok?: number;
  outTok?: number;
  won?: number;
};

export const LAB_KEEP = 300;

/** 맞춰 본 결과 모음: 맞은 수·비교한 수·금액 차이 합 */
export function labScore(g: SheetGrade, runs: readonly LabRun[]) {
  let tried = 0;
  let hit = 0;
  let wonGap = 0;
  for (const r of runs) {
    if (r.src !== "ro" || !r.result || r.actualTier == null) continue;
    tried++;
    if (sameTier(g, r.result.tier, r.actualTier)) hit++;
    if (r.result.won != null && r.actualWon != null) wonGap += Math.abs(r.result.won - r.actualWon);
  }
  return { tried, hit, wonGap, pct: tried ? Math.round((hit / tried) * 100) : null };
}

/** 이번 달(서울, YYYY-MM)에 판독한 횟수 */
export const monthRuns = (runs: readonly LabRun[], ym: string) => runs.filter((r) => r.at.slice(0, 7) === ym && !r.error).length;
