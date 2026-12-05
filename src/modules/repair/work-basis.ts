// 작업·검사 기준(대표 2026-12-04 "모든 규칙은 설정에서", 2묶음): 공정별 자주 검사·사진·기준 메모, 최종 검사 항목, 입고 점검 목록.
// 처음 값은 지금까지 앱에 있던 값(work-rules PROCESSES, inspect-rules INSPECT_ITEMS, rules BODY_NOTES·DEVICES) 그대로.
// 공정 이름·순서는 작업 지시서를 만드는 방식과 묶여 있어 보기만 한다. 세 묶음(어느 공정이 어느 묶음·묶음 이름)은 고친다(대표 2026-12-05).
import { INSPECT_ITEMS } from "./inspect-rules";
import { BODY_NOTES, DEVICES } from "./rules";
import { DEFAULT_GROUPS, groupOrderIssue, PROCESSES, STEP_GROUPS, type GroupCfg, type GroupKey, type Process } from "./work-rules";

export type ProcCfg = { checks: string[]; photo: boolean; std: string };
export type InspectCfg = {
  key: string;
  group: string;
  label: string;
  method: string;
  pass: string;
  /** 이 공정이 있었을 때만 묻는다(비면 늘) */
  need: string[];
  on: boolean;
  /** 앱에 처음부터 있던 항목(지우지 못하고 끄기만). 측정값(간극·도막·사진 장수)은 이 항목에 묶여 있다 */
  builtin: boolean;
  measure?: string;
  safety?: boolean;
};
export type WorkBasis = { procs: Record<Process, ProcCfg>; inspect: InspectCfg[]; bodyNotes: string[]; devices: string[]; groups: GroupCfg[] };

export const PROCESS_KEYS = Object.keys(PROCESSES) as Process[];
const BUILTIN_INSPECT: InspectCfg[] = INSPECT_ITEMS.map((i) => ({
  key: i.key,
  group: i.group,
  label: i.label,
  method: i.method,
  pass: i.pass,
  need: "need" in i ? [...i.need] : [],
  on: true,
  builtin: true,
  ...("measure" in i ? { measure: i.measure } : {}),
  ...("safety" in i ? { safety: true } : {}),
}));

export const DEFAULT_WORK_BASIS: WorkBasis = {
  procs: Object.fromEntries(PROCESS_KEYS.map((p) => [p, { checks: [...PROCESSES[p].checks], photo: PROCESSES[p].photo, std: PROCESSES[p].std }])) as Record<Process, ProcCfg>,
  inspect: BUILTIN_INSPECT,
  bodyNotes: [...BODY_NOTES],
  devices: [...DEVICES],
  groups: DEFAULT_GROUPS,
};

export const LIST_MAX = 30;
const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** 한 줄에 하나(또는 배열). 빈 줄·겹친 줄은 뺀다 */
export function normLines(raw: unknown, max = 80): string[] {
  const list = typeof raw === "string" ? raw.split(/\r?\n/) : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const x of list) {
    const s = txt(x, max).replace(/\s+/g, " ");
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, LIST_MAX);
}

function normProcs(raw: unknown): Record<Process, ProcCfg> {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  return Object.fromEntries(
    PROCESS_KEYS.map((p) => {
      const x = d[p];
      const def = DEFAULT_WORK_BASIS.procs[p];
      if (!x || typeof x !== "object") return [p, def];
      return [p, { checks: Array.isArray(x.checks) ? normLines(x.checks) : def.checks, photo: typeof x.photo === "boolean" ? x.photo : def.photo, std: typeof x.std === "string" ? txt(x.std, 300) : def.std }];
    }),
  ) as Record<Process, ProcCfg>;
}

function normInspect(raw: unknown): InspectCfg[] {
  if (!Array.isArray(raw)) return BUILTIN_INSPECT;
  const out: InspectCfg[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const key = txt(x.key, 40);
    if (!key || out.some((o) => o.key === key)) continue;
    const base = BUILTIN_INSPECT.find((b) => b.key === key);
    const label = txt(x.label, 120) || base?.label;
    if (!label) continue;
    out.push({
      key,
      group: txt(x.group, 30) || base?.group || "기타",
      label,
      method: txt(x.method, 120),
      pass: txt(x.pass, 120),
      need: Array.isArray(x.need) ? x.need.filter((p): p is string => typeof p === "string" && p in PROCESSES) : (base?.need ?? []),
      on: x.on !== false,
      builtin: !!base,
      ...(base?.measure ? { measure: base.measure } : {}),
      ...(base?.safety ? { safety: true } : {}),
    });
  }
  // 앱에 처음부터 있던 항목은 빠지지 않는다(꺼짐으로만)
  for (const b of BUILTIN_INSPECT) if (!out.some((o) => o.key === b.key)) out.push(b);
  return out;
}

/**
 * 공정 묶음: 묶음 이름과 공정 → 묶음. 재작업은 늘 재작업 묶음. 공정 차례를 거스르면 처음 값으로.
 * map 이 없는 공정은 처음 값 묶음
 */
export function makeGroups(labels: Partial<Record<string, unknown>>, map: Partial<Record<string, unknown>>): GroupCfg[] {
  const keys = STEP_GROUPS.map((g) => g.key);
  const procOf = (p: Process): GroupKey => {
    if (p === "rework") return "rework";
    const v = map[p];
    return typeof v === "string" && keys.includes(v as GroupKey) && v !== "rework" ? (v as GroupKey) : DEFAULT_GROUPS.find((g) => g.processes.includes(p))!.key;
  };
  return DEFAULT_GROUPS.map((g) => ({ key: g.key, label: txt(labels[g.key], 20) || g.label, processes: PROCESS_KEYS.filter((p) => procOf(p) === g.key) }));
}

function normGroups(raw: unknown): GroupCfg[] {
  if (!Array.isArray(raw)) return DEFAULT_GROUPS;
  const labels: Record<string, unknown> = {};
  const map: Record<string, unknown> = {};
  for (const g of raw) {
    if (!g || typeof g !== "object") continue;
    const x = g as Record<string, unknown>;
    if (typeof x.key !== "string") continue;
    labels[x.key] = x.label;
    if (Array.isArray(x.processes)) for (const p of x.processes) if (typeof p === "string") map[p] = x.key;
  }
  const out = makeGroups(labels, map);
  return groupOrderIssue(out) ? DEFAULT_GROUPS : out;
}

export function normWorkBasis(raw: unknown): WorkBasis {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    procs: normProcs(d.procs),
    inspect: normInspect(d.inspect),
    bodyNotes: Array.isArray(d.bodyNotes) ? normLines(d.bodyNotes, 40) : DEFAULT_WORK_BASIS.bodyNotes,
    devices: Array.isArray(d.devices) ? normLines(d.devices, 40) : DEFAULT_WORK_BASIS.devices,
    groups: normGroups(d.groups),
  };
}

/** 켜진 검사 항목(검사 화면·판정에 씀) */
export const activeInspect = (b: Pick<WorkBasis, "inspect">) => b.inspect.filter((i) => i.on);
