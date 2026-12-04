// 인사·작업 배정 기준(대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로", 4묶음):
// 공정별 필요 역량·자동 배정 대상과 차례, 신입 온보딩 항목(이름·기한·누가), 인사 평가 항목(이름·근거), 퇴직 점검 항목 이름.
// 처음 값은 지금까지 앱에 있던 값(staff/rules PROCESS_SKILL, onboarding ONBOARD_ITEMS, review REVIEW_ITEMS, exit EXIT_ITEMS) 그대로.
// 항목 키는 앱의 자동 확인(서류·교육·역량을 보고 저절로 체크)과 묶여 있어 더하거나 지우지 않고 이름·기한만 고친다.
// 숫자 기준(지도자·검사자 단계, 교육 기한 등)은 정책값에 둔다.
import { EXIT_ITEMS, type ExitKey } from "./exit";
import { ONBOARD_ITEMS, type OnboardKey } from "./onboarding";
import { REVIEW_ITEMS, type ReviewItem } from "./review";
import { PROCESS_SKILL, SKILLS, type Skill } from "./rules";

export const ASSIGN_POOLS = { tech: "기술자만", tech_pm: "기술자와 공장장" } as const;
export type AssignPool = keyof typeof ASSIGN_POOLS;
export const ASSIGN_ORDERS = { steps: "남은 공정이 적은 사람 먼저", minutes: "남은 표준 시간이 적은 사람 먼저" } as const;
export type AssignOrder = keyof typeof ASSIGN_ORDERS;

export type PeopleBasis = {
  /** 공정 → 필요한 역량(빈 글자 = 역량 확인 안 함) */
  processSkill: Record<string, Skill | "">;
  assignPool: AssignPool;
  assignOrder: AssignOrder;
  onboard: Record<OnboardKey, { label: string; day: number; who: string }>;
  review: Record<ReviewItem, { label: string; std: string }>;
  exit: Record<ExitKey, { label: string }>;
};

/** 처음 값(다른 인사 모듈과 서로 불러 쓰므로 부를 때 만든다) */
export function defaultPeopleBasis(): PeopleBasis {
  return {
    processSkill: Object.fromEntries(Object.entries(PROCESS_SKILL).map(([p, s]) => [p, s ?? ""])),
    assignPool: "tech",
    assignOrder: "steps",
    onboard: Object.fromEntries(Object.entries(ONBOARD_ITEMS).map(([k, v]) => [k, { label: v.label, day: v.day, who: v.who }])) as PeopleBasis["onboard"],
    review: Object.fromEntries(Object.entries(REVIEW_ITEMS).map(([k, v]) => [k, { label: v.label, std: v.std }])) as PeopleBasis["review"],
    exit: Object.fromEntries(Object.entries(EXIT_ITEMS).map(([k, v]) => [k, { label: v.label }])) as PeopleBasis["exit"],
  };
}

const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const isSkill = (s: unknown): s is Skill => typeof s === "string" && s in SKILLS;

/** 저장된 값이 어긋나도 쓸 수 있게 다듬는다(모르는 키는 버리고, 빠진 것은 처음 값) */
export function normPeopleBasis(d: Record<string, unknown>): PeopleBasis {
  const def = defaultPeopleBasis();
  const ps = (d.processSkill ?? {}) as Record<string, unknown>;
  const processSkill = Object.fromEntries(Object.keys(def.processSkill).map((p) => [p, ps[p] === "" ? "" : isSkill(ps[p]) ? (ps[p] as Skill) : def.processSkill[p]]));
  const assignPool = typeof d.assignPool === "string" && d.assignPool in ASSIGN_POOLS ? (d.assignPool as AssignPool) : def.assignPool;
  const assignOrder = typeof d.assignOrder === "string" && d.assignOrder in ASSIGN_ORDERS ? (d.assignOrder as AssignOrder) : def.assignOrder;
  const ob = (d.onboard ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const onboard = Object.fromEntries(
    Object.entries(def.onboard).map(([k, v]) => {
      const x = ob[k] ?? {};
      const day = Number(x.day);
      return [k, { label: txt(x.label, 80) || v.label, day: Number.isInteger(day) && day >= 0 && day <= 365 ? day : v.day, who: txt(x.who, 40) || v.who }];
    }),
  ) as PeopleBasis["onboard"];
  const rv = (d.review ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const review = Object.fromEntries(Object.entries(def.review).map(([k, v]) => [k, { label: txt(rv[k]?.label, 30) || v.label, std: typeof rv[k]?.std === "string" ? txt(rv[k]?.std, 60) : v.std }])) as PeopleBasis["review"];
  const ex = (d.exit ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const exit = Object.fromEntries(Object.entries(def.exit).map(([k, v]) => [k, { label: txt(ex[k]?.label, 60) || v.label }])) as PeopleBasis["exit"];
  return { processSkill, assignPool, assignOrder, onboard, review, exit };
}

/** 공정 → 필요한 역량(없으면 null) */
export const skillOf = (b: Pick<PeopleBasis, "processSkill">, process: string): Skill | null => (b.processSkill[process] || null) as Skill | null;
