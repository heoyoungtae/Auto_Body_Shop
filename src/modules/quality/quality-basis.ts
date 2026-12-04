// 품질·안전·설비 기준(대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로", 5묶음):
// 3정5S 구역 이름, 5S 일일 점검 항목, 고객 만족도 설문 문항, 화학물질 분류별 기본 보호구.
// 처음 값은 지금까지 앱에 있던 값(quality/rules FIVE_S_ZONES·DAILY_ITEMS, cs/rules SURVEY_QUESTIONS, safety/rules PPE_BY_CATEGORY) 그대로.
// 구역 기호(A~H)·설문 문항 수·불만 분류는 기록과 묶여 있어 그대로 두고 이름·글만 고친다. 숫자 기준은 정책값에 둔다.
import { SURVEY_QUESTIONS } from "@/modules/cs/rules";
import { CHEM_CATEGORIES, PPE, PPE_BY_CATEGORY } from "@/modules/safety/rules";
import { DAILY_ITEMS, FIVE_S_ZONES, type ZoneCode } from "./rules";

export const DAILY_MAX = 15;

export type QualityBasis = {
  /** 구역 기호 → 이름 */
  zones: Record<ZoneCode, string>;
  /** 5S 일일 점검 항목(차례대로) */
  daily: string[];
  /** 만족도 설문 문항 글(문항 수·불만 분류는 그대로) */
  survey: string[];
  /** 화학물질 분류 → 기본 보호구 */
  ppe: Record<string, string[]>;
};

export const DEFAULT_QUALITY_BASIS: QualityBasis = {
  zones: { ...FIVE_S_ZONES },
  daily: [...DAILY_ITEMS],
  survey: SURVEY_QUESTIONS.map((q) => q.q),
  ppe: Object.fromEntries(CHEM_CATEGORIES.map((c) => [c, [...(PPE_BY_CATEGORY[c] ?? [])]])),
};

const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const PPE_SET = new Set<string>(PPE);

/** 저장된 값이 어긋나도 쓸 수 있게 다듬는다(모르는 키는 버리고, 빠지거나 빈 것은 처음 값) */
export function normQualityBasis(d: Record<string, unknown>): QualityBasis {
  const def = DEFAULT_QUALITY_BASIS;
  const z = (d.zones ?? {}) as Record<string, unknown>;
  const zones = Object.fromEntries(Object.entries(def.zones).map(([k, v]) => [k, txt(z[k], 20) || v])) as QualityBasis["zones"];
  const dl = Array.isArray(d.daily) ? [...new Set(d.daily.map((x) => txt(x, 60)).filter(Boolean))].slice(0, DAILY_MAX) : [];
  const daily = dl.length ? dl : [...def.daily];
  const sv = Array.isArray(d.survey) ? d.survey : [];
  const survey = def.survey.map((q, i) => txt(sv[i], 80) || q);
  const pp = (d.ppe ?? {}) as Record<string, unknown>;
  const ppe = Object.fromEntries(Object.entries(def.ppe).map(([c, v]) => [c, Array.isArray(pp[c]) ? PPE.filter((p) => (pp[c] as unknown[]).includes(p) && PPE_SET.has(p)) : [...v]]));
  return { zones, daily, survey, ppe };
}

/** 구역 표시 이름("A 판금") */
export const zoneLabel = (b: Pick<QualityBasis, "zones">, code: string | null | undefined) => (code ? (code in b.zones ? `${code} ${b.zones[code as ZoneCode]}` : code) : "");

/** 구역 고르기 목록("A 판금" 꼴, 개선 제안 구역 칸 등) */
export const zoneChoices = (b: Pick<QualityBasis, "zones">) => Object.entries(b.zones).map(([c, n]) => `${c} ${n}`);
