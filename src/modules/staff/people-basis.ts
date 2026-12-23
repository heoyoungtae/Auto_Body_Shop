// 인사·작업 배정 기준(대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로", 4묶음):
// 공정별 필요 역량·자동 배정 대상과 차례, 신입 온보딩 항목(이름·기한·누가), 인사 평가 항목(이름·근거), 퇴직 점검 항목 이름.
// 처음 값은 지금까지 앱에 있던 값(staff/rules PROCESS_SKILL, onboarding ONBOARD_ITEMS, review REVIEW_ITEMS, exit EXIT_ITEMS) 그대로.
// 항목 키는 앱의 자동 확인(서류·교육·역량을 보고 저절로 체크)과 묶여 있어 더하거나 지우지 않고 이름·기한만 고친다.
// 숫자 기준(지도자·검사자 단계, 교육 기한 등)은 정책값에 둔다.
import { EXIT_ITEMS, type ExitKey } from "./exit";
import { ONBOARD_ITEMS, type OnboardKey } from "./onboarding";
import { REVIEW_ITEMS, type ReviewItem } from "./review";
import { LEVELS, PROCESS_SKILL, SKILLS, isSkill as isSkillKey, type Skill } from "./rules";

export const ASSIGN_POOLS = { tech: "기술자만", tech_pm: "기술자와 공장장" } as const;
export type AssignPool = keyof typeof ASSIGN_POOLS;
export const ASSIGN_ORDERS = { steps: "남은 공정이 적은 사람 먼저", minutes: "남은 표준 시간이 적은 사람 먼저" } as const;
export type AssignOrder = keyof typeof ASSIGN_ORDERS;

/** 역량 표의 직무 한 줄(배열 차례 = 표의 열 차례). 끈 직무는 표·고르기에서 빠지고 지난 평가는 이력에 남는다 */
export type SkillDef = { key: Skill; label: string; on: boolean };
export type LevelKey = "1" | "2" | "3" | "4";
export const BOARD_FILTERS = { solo: "혼자 맡는 단계 이상인 작업만", all: "역량은 보지 않고 잡을 수 있는 작업 모두" } as const;
export type BoardFilter = keyof typeof BOARD_FILTERS;

/** 처음 직무 목록(대표 2026-12-06 "제안대로 진행": 작업 보드 작업과 하나씩 맞춤) */
const DEFAULT_SKILLS: SkillDef[] = [
  { key: "consult", label: SKILLS.consult, on: true },
  { key: "detach", label: SKILLS.detach, on: true },
  { key: "sheet", label: SKILLS.sheet, on: true },
  { key: "putty", label: SKILLS.putty, on: true },
  { key: "paint", label: SKILLS.paint, on: true },
  { key: "equip", label: SKILLS.equip, on: true },
  { key: "inspect", label: SKILLS.inspect, on: true },
  { key: "weld", label: SKILLS.weld, on: false },
  { key: "color", label: SKILLS.color, on: false },
  { key: "polish", label: SKILLS.polish, on: false },
];

export type PeopleBasis = {
  /** 역량 표 직무 목록(이름·차례·켜기) */
  skills: SkillDef[];
  /** 단계 이름·할 수 있는 일 */
  levels: Record<LevelKey, { label: string; can: string }>;
  /** 작업 보드 '내가 할 수 있는 작업만'이 역량을 볼지 */
  boardFilter: BoardFilter;
  /** 관제 기록으로 이 건수 이상 해냈는데 역량표가 단독 기준 미만이면 공장장 알림(0 = 끔) */
  rscAlertMin: number;
  /** 공정 → 필요한 역량(빈 글자 = 역량 확인 안 함) */
  processSkill: Record<string, Skill | "">;
  assignPool: AssignPool;
  assignOrder: AssignOrder;
  onboard: Record<OnboardKey, { label: string; day: number; who: string }>;
  review: Record<ReviewItem, { label: string; std: string }>;
  exit: Record<ExitKey, { label: string }>;
  /** 부서 목록(대표 2026-12-20 작업시간 분석 '부서별' 거르기). 키는 직원 부서와 묶여 있어 이름만 고친다 */
  depts: DeptDef[];
  /** 직원 → 부서 키. 없으면 근로자 명부 '종사 업무'에 부서 이름이 들어 있는 부서 */
  staffDept: Record<string, string>;
  /** 연장수당 없는 직원(임원, 대표 2026-12-21 "허준수와 정민섭은 임원으로 연장근무수당이 없으며 기본급에 포함"). 사람 id */
  noOtPay: string[];
  /**
   * 사업주(대표 2026-12-23 "1~6번까지 제안대로"). 개인사업자 대표는 근로자가 아니라 근로계약서·급여대장·원천세·이체에서 빠진다.
   * pay = 작업시간 분석(28)에 넣을 분석용 월 인건비(급여 아님) 이력. from = 적용 시작 달(YYYY-MM)
   */
  owner: OwnerSetting | null;
};

export type OwnerPay = { from: string; amount: number };
export type OwnerSetting = { userId: string; pay: OwnerPay[] };
/** 그 달에 쓰는 사업주 분석용 월 인건비(그 달 전 가장 늦게 시작한 줄). 없으면 null */
export function ownerPayOf(o: OwnerSetting | null | undefined, ym: string): number | null {
  const row = (o?.pay ?? []).filter((x) => x.from <= ym).sort((a, b) => b.from.localeCompare(a.from))[0];
  return row ? row.amount : null;
}

export type DeptDef = { key: string; label: string };
/** 처음 부서(근로자 명부 종사 업무 '기술자(판금)'·'기술자(도장)'에서 저절로 맞춤) */
const DEFAULT_DEPTS: DeptDef[] = [
  { key: "d1", label: "판금" },
  { key: "d2", label: "도장" },
];
/** 그 직원의 부서 키(설정에서 고른 것 → 종사 업무 글에 든 부서 이름 → 없음) */
export function deptOf(b: Pick<PeopleBasis, "depts" | "staffDept">, userId: string, job: string | null | undefined): string | null {
  const k = b.staffDept[userId];
  if (k === "") return null;
  if (k && b.depts.some((d) => d.key === k)) return k;
  return b.depts.find((d) => job && job.includes(d.label))?.key ?? null;
}

/** 처음 값(다른 인사 모듈과 서로 불러 쓰므로 부를 때 만든다) */
export function defaultPeopleBasis(): PeopleBasis {
  return {
    skills: DEFAULT_SKILLS.map((x) => ({ ...x })),
    levels: Object.fromEntries(Object.entries(LEVELS).map(([n, l]) => [n, { label: l.label, can: l.can }])) as PeopleBasis["levels"],
    boardFilter: "solo",
    rscAlertMin: 5,
    processSkill: Object.fromEntries(Object.entries(PROCESS_SKILL).map(([p, s]) => [p, s ?? ""])),
    assignPool: "tech",
    assignOrder: "steps",
    onboard: Object.fromEntries(Object.entries(ONBOARD_ITEMS).map(([k, v]) => [k, { label: v.label, day: v.day, who: v.who }])) as PeopleBasis["onboard"],
    review: Object.fromEntries(Object.entries(REVIEW_ITEMS).map(([k, v]) => [k, { label: v.label, std: v.std }])) as PeopleBasis["review"],
    exit: Object.fromEntries(Object.entries(EXIT_ITEMS).map(([k, v]) => [k, { label: v.label }])) as PeopleBasis["exit"],
    depts: DEFAULT_DEPTS.map((x) => ({ ...x })),
    staffDept: {},
    noOtPay: [],
    owner: null,
  };
}

const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
/** 저장된 직무 목록 다듬기: 키 겹침·잘못된 키는 버리고, 처음부터 있는 직무가 빠졌으면 끈 채로 뒤에 붙인다 */
function normSkills(v: unknown): SkillDef[] | null {
  if (!Array.isArray(v)) return null;
  const out: SkillDef[] = [];
  for (const x of v as Record<string, unknown>[]) {
    if (!x || !isSkillKey(x.key) || out.some((o) => o.key === x.key)) continue;
    const label = txt(x.label, 20) || SKILLS[x.key as keyof typeof SKILLS] || "";
    if (!label) continue;
    out.push({ key: x.key, label, on: x.on !== false });
  }
  for (const d of DEFAULT_SKILLS) if (!out.some((o) => o.key === d.key)) out.push({ ...d, on: false });
  return out.slice(0, 30);
}

/** 저장된 값이 어긋나도 쓸 수 있게 다듬는다(모르는 키는 버리고, 빠진 것은 처음 값) */
export function normPeopleBasis(d: Record<string, unknown>): PeopleBasis {
  const def = defaultPeopleBasis();
  // 직무 목록이 없던 옛 저장값(2026-12-06 전): 탈거·장착은 판금, 조색은 조색으로 보던 것을 새 직무로 옮긴다
  const stored = normSkills(d.skills);
  const skills = stored ?? def.skills;
  const ps = { ...((d.processSkill ?? {}) as Record<string, unknown>) };
  if (!stored) {
    for (const p of ["detach", "assemble"]) if (ps[p] === "sheet") ps[p] = "detach";
    if (ps.color === "color") ps.color = "paint";
    if (ps.polish === "polish") ps.polish = "";
  }
  const known = (v: unknown): v is Skill => typeof v === "string" && skills.some((x) => x.key === v);
  const processSkill = Object.fromEntries(Object.keys(def.processSkill).map((p) => [p, ps[p] === "" ? "" : known(ps[p]) ? (ps[p] as Skill) : def.processSkill[p]]));
  const lv = (d.levels ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const levels = Object.fromEntries(Object.entries(def.levels).map(([n, l]) => [n, { label: txt(lv[n]?.label, 12) || l.label, can: txt(lv[n]?.can, 60) || l.can }])) as PeopleBasis["levels"];
  const boardFilter = typeof d.boardFilter === "string" && d.boardFilter in BOARD_FILTERS ? (d.boardFilter as BoardFilter) : def.boardFilter;
  const ra = Number(d.rscAlertMin);
  const rscAlertMin = d.rscAlertMin != null && Number.isInteger(ra) && ra >= 0 && ra <= 999 ? ra : def.rscAlertMin;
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
  const depts: DeptDef[] = [];
  for (const x of Array.isArray(d.depts) ? (d.depts as Record<string, unknown>[]) : def.depts) {
    const key = typeof x?.key === "string" && /^d\d{1,3}$/.test(x.key) ? x.key : null;
    const label = txt(x?.label, 20);
    if (key && label && !depts.some((o) => o.key === key || o.label === label)) depts.push({ key, label });
  }
  const sd = (d.staffDept ?? {}) as Record<string, unknown>;
  const staffDept = Object.fromEntries(Object.entries(sd).filter(([u, k]) => /^[0-9a-f-]{36}$/.test(u) && typeof k === "string" && (k === "" || depts.some((x) => x.key === k)))) as Record<string, string>;
  const noOtPay = Array.isArray(d.noOtPay) ? [...new Set((d.noOtPay as unknown[]).filter((u): u is string => typeof u === "string" && /^[0-9a-f-]{36}$/.test(u)))].slice(0, 100) : [];
  const o = (d.owner ?? null) as Record<string, unknown> | null;
  const owner: OwnerSetting | null =
    o && typeof o.userId === "string" && /^[0-9a-f-]{36}$/.test(o.userId)
      ? {
          userId: o.userId,
          pay: (Array.isArray(o.pay) ? (o.pay as Record<string, unknown>[]) : [])
            .filter((x) => x && typeof x.from === "string" && /^\d{4}-\d{2}$/.test(x.from) && Number.isFinite(Number(x.amount)) && Number(x.amount) >= 0)
            .map((x) => ({ from: x.from as string, amount: Math.round(Number(x.amount)) }))
            .filter((x, i, a) => a.findIndex((y) => y.from === x.from) === i)
            .sort((a, b) => a.from.localeCompare(b.from))
            .slice(-60),
        }
      : null;
  return { skills, levels, boardFilter, rscAlertMin, processSkill, assignPool, assignOrder, onboard, review, exit, depts: depts.slice(0, 30), staffDept, noOtPay, owner };
}

/** 공정 → 필요한 역량(없거나 끈 직무면 null) */
export const skillOf = (b: Pick<PeopleBasis, "processSkill"> & Partial<Pick<PeopleBasis, "skills">>, process: string): Skill | null => {
  const k = b.processSkill[process] || null;
  if (!k) return null;
  if (b.skills && !b.skills.some((x) => x.key === k && x.on)) return null;
  return k;
};
/** 직무 이름(설정 이름 → 처음 이름 → 키) */
export const skillLabel = (b: Pick<PeopleBasis, "skills">, key: string) => b.skills.find((x) => x.key === key)?.label ?? SKILLS[key as keyof typeof SKILLS] ?? key;
/** 켠 직무(표의 열 차례) */
export const onSkills = (b: Pick<PeopleBasis, "skills">) => b.skills.filter((x) => x.on);
/** 단계 이름 */
export const levelLabel = (b: Pick<PeopleBasis, "levels">, n: number) => b.levels[String(n) as LevelKey]?.label ?? "";
/** 이 직무를 어디에 쓰나(공정 이름들, 검사는 최종 검사). 비면 '배정 밖' */
export function skillUses(b: Pick<PeopleBasis, "processSkill" | "skills">, label: (p: string) => string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const [p, k] of Object.entries(b.processSkill)) if (k) m.set(k, [...(m.get(k) ?? []), label(p)]);
  m.set("inspect", [...(m.get("inspect") ?? []), "최종 검사"]);
  return m;
}
