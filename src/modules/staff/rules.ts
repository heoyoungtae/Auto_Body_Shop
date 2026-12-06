// 역량 표(F-11-02, STD-11 6절) 규칙. 화면과 서버가 같이 쓴다(DB 없음).

/**
 * 직무(표준서 STD-11 6절의 열)의 처음 이름. 실제 목록·이름·차례·켜기는 설정 › 인사 기준 › 역량 직무·단계(people.basis skills)에서 정한다.
 * 대표 2026-12-06 "제안대로 진행": 평가 항목을 작업 보드 작업과 맞춤 — 탈착·부착 새로, 조색/도장 한 칸(조색 끔), 연마·용접 끔(기록은 남김).
 */
export const SKILLS = {
  consult: "상담·견적",
  detach: "탈착·부착",
  sheet: "판금",
  weld: "용접",
  putty: "샌딩(퍼티)",
  color: "조색",
  paint: "조색/도장",
  polish: "도장 마무리(연마)",
  inspect: "검사",
  equip: "보정·설비",
} as const;
export type BuiltinSkill = keyof typeof SKILLS;
/** 직무 키(처음부터 있는 것 + 설정에서 더한 것 x1, x2 …) */
export type Skill = string;
export const SKILL_KEY = /^[a-z][a-z0-9]{0,15}$/;
export const isSkill = (s: unknown): s is Skill => typeof s === "string" && SKILL_KEY.test(s);

/** 4단계(STD-11 6절)의 처음 이름·뜻. 설정 › 인사 기준 › 역량 직무·단계에서 고친다 */
export const LEVELS = {
  1: { label: "교육 중", can: "선임자 감독 아래 작업 보조" },
  2: { label: "독립 작업", can: "혼자 기준에 맞게 작업 — 작업 배정 가능" },
  3: { label: "숙련", can: "난이도 높은 작업·문제 해결 — 최종 검사자·지도자 지정 가능" },
  4: { label: "지도", can: "신입 OJT 지도, 작업 표준 개정 제안" },
} as const;
export type Level = 1 | 2 | 3 | 4;
export const isLevel = (n: number): n is Level => n === 1 || n === 2 || n === 3 || n === 4;

/** 지도자·최종 검사자가 되는 최소 단계(정책값 competency.mentor_level·inspector_level 의 처음 값) */
export const MENTOR_LEVEL = 3;
export const INSPECTOR_LEVEL = 3;

/** 작업 공정 → 필요한 직무의 처음 값(설정 › 인사 기준에서 바꿈). null 이면 역량 확인 없음(외주·재작업은 원래 공정 담당이 판단) */
export const PROCESS_SKILL: Record<string, Skill | null> = {
  detach: "detach",
  outsource: null,
  sheet: "sheet",
  putty: "putty",
  color: "paint",
  mask: "putty",
  paint: "paint",
  dry: "paint",
  polish: null,
  calibrate: "equip",
  assemble: "detach",
  rework: null,
};

export type Levels = Partial<Record<string, number>>;

/** 배정 점검: 담당 단계가 단독 기준 미만이면 지도자(3단계 이상)가 있어야 한다 */
export function assignmentIssue(process: string, assignee: Levels, mentor: Levels | null, minSolo: number, mentorLevel: number = MENTOR_LEVEL, skill: Skill | null = PROCESS_SKILL[process] ?? null, skillName?: string): string | null {
  if (!skill) return null;
  const lv = assignee[skill] ?? 0;
  if (lv >= minSolo) return null;
  const name = skillName ?? SKILLS[skill as BuiltinSkill] ?? skill;
  if (!mentor) return `담당의 '${name}' 역량이 ${lv ? `${lv}단계` : "없음"}입니다. ${minSolo}단계 미만은 혼자 맡을 수 없으니 지도자(${mentorLevel}단계 이상)를 함께 정해 주세요(STD-11 6절)`;
  if ((mentor[skill] ?? 0) < mentorLevel) return `지도자의 '${name}' 역량이 ${mentorLevel}단계 미만입니다. ${mentorLevel}단계 이상인 사람을 지도자로 정해 주세요`;
  return null;
}

export const GENDER = { m: "남", f: "여" } as const;
export const CONTRACT_KIND = { regular: "기간의 정함 없음(정규)", fixed: "기간제", part: "단시간(파트타임)" } as const;

/** 근속 기간(입사일 ~ 기준일, 만) */
export function tenure(hiredOn: string, on: string): { years: number; months: number } {
  const [y1, m1, d1] = hiredOn.split("-").map(Number);
  const [y2, m2, d2] = on.split("-").map(Number);
  let months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  if (months < 0) months = 0;
  return { years: Math.floor(months / 12), months: months % 12 };
}
export function tenureText(hiredOn: string, on: string) {
  const t = tenure(hiredOn, on);
  return t.years ? `${t.years}년 ${t.months}개월` : `${t.months}개월`;
}
