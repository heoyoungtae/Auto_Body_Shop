// 작업·검사 기준 저장·불러오기(app_config 'work.basis'). 바꿀 때마다 이력을 남기고, 이력 한 줄을 되돌릴 수 있다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { WORKPLACE_KIND_LABEL } from "@/modules/platform/workplace-kinds";
import { UserError } from "@/modules/platform/errors";
import { DEFAULT_WORK_BASIS, makeGroups, normLines, normWorkBasis, normWpKinds, PROCESS_KEYS, type InspectCfg, type WorkBasis } from "./work-basis";
import { groupLabel, groupOf, groupOrderIssue, isProcess, processLabel } from "./work-rules";

const KEY = "work.basis";
const HISTORY_MAX = 50;
type Actor = { id: string; roles: readonly Role[] };
export type WorkBasisHistory = { at: string; by: string; what: string; before: Partial<WorkBasis> };
type Stored = WorkBasis & { history: WorkBasisHistory[] };
const PARTS = ["procs", "inspect", "bodyNotes", "devices", "groups", "wpKinds"] as const;

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is WorkBasisHistory => !!h && typeof h === "object" && typeof (h as WorkBasisHistory).at === "string");
  return { ...normWorkBasis(d), history };
}

/** 지금 작업·검사 기준(저장한 것이 없으면 처음 값) */
export async function loadWorkBasis(db: Db): Promise<WorkBasis> {
  const { procs, inspect, bodyNotes, devices, groups, wpKinds } = await loadStored(db);
  return { procs, inspect, bodyNotes, devices, groups, wpKinds };
}

export async function workBasisHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

/** 처음 값과 다른지(규칙 한눈에·'처음 값으로' 단추) */
export const isDefaultWork = (b: WorkBasis, k: (typeof PARTS)[number]) => JSON.stringify(b[k]) === JSON.stringify(DEFAULT_WORK_BASIS[k]);

const mustEdit = (actor: Actor) => {
  if (!can(actor, "settings.edit")) throw new UserError("작업·검사 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

async function put(db: Db, actor: Actor, next: WorkBasis, what: string, now: Date) {
  mustEdit(actor);
  const d = await loadStored(db);
  const cur: WorkBasis = { procs: d.procs, inspect: d.inspect, bodyNotes: d.bodyNotes, devices: d.devices, groups: d.groups, wpKinds: d.wpKinds };
  const clean = normWorkBasis(next);
  // 이력에는 바뀐 칸의 이전 값만 남긴다(되돌릴 때 그 칸만)
  const before: Partial<WorkBasis> = {};
  for (const k of PARTS) if (JSON.stringify(clean[k]) !== JSON.stringify(cur[k])) (before as Record<string, unknown>)[k] = cur[k];
  if (!Object.keys(before).length) throw new UserError("바뀐 것이 없습니다");
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const data: Stored = { ...clean, history: [...d.history, { at, by: actor.id, what, before }].slice(-HISTORY_MAX) };
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "work.basis", entityType: "app_config", entityId: KEY, before, after: { what } });
  return clean;
}

/** 공정 하나: 자주 검사(한 줄에 하나)·사진 필수·기준 메모 */
export async function saveProcCfg(db: Db, actor: Actor, process: string, input: { checks: string; photo: boolean; std: string }, now = new Date()) {
  mustEdit(actor);
  if (!isProcess(process)) throw new UserError("없는 공정입니다");
  const cur = await loadWorkBasis(db);
  const checks = normLines(input.checks);
  const old = cur.procs[process];
  const what: string[] = [];
  const add = checks.filter((c) => !old.checks.includes(c));
  const del = old.checks.filter((c) => !checks.includes(c));
  if (add.length) what.push(`자주 검사 +${add.join("·")}`);
  if (del.length) what.push(`자주 검사 −${del.join("·")}`);
  if (!add.length && !del.length && checks.join() !== old.checks.join()) what.push("자주 검사 차례");
  if (input.photo !== old.photo) what.push(input.photo ? "사진 필수" : "사진 선택");
  if (input.std.trim() !== old.std) what.push("기준 메모");
  return put(db, actor, { ...cur, procs: { ...cur.procs, [process]: { checks, photo: input.photo, std: input.std } } }, `${processLabel(process)}: ${what.join(", ") || "바꿈"}`, now);
}

export type InspectInput = { key?: string; group: string; label: string; method: string; pass: string; need: string[] };

/** 최종 검사 항목 더하기(key 없음)·고치기 */
export async function saveInspectItem(db: Db, actor: Actor, input: InspectInput, now = new Date()) {
  mustEdit(actor);
  const label = input.label.trim();
  if (!label) throw new UserError("검사 항목 이름을 적어 주세요");
  const cur = await loadWorkBasis(db);
  const need = input.need.filter(isProcess);
  const fields = { group: input.group.trim() || "기타", label, method: input.method.trim(), pass: input.pass.trim(), need };
  let inspect: InspectCfg[];
  if (input.key) {
    if (!cur.inspect.some((i) => i.key === input.key)) throw new UserError("없는 검사 항목입니다(다른 사람이 지웠을 수 있음)");
    inspect = cur.inspect.map((i) => (i.key === input.key ? { ...i, ...fields } : i));
  } else {
    if (cur.inspect.length >= 40) throw new UserError("검사 항목은 40개까지 둡니다");
    inspect = [...cur.inspect, { key: `c${now.getTime().toString(36)}`, ...fields, on: true, builtin: false }];
  }
  return put(db, actor, { ...cur, inspect }, `최종 검사 ${input.key ? "고침" : "더함"}: ${label}`, now);
}

export async function toggleInspectItem(db: Db, actor: Actor, key: string, now = new Date()) {
  const cur = await loadWorkBasis(db);
  const it = cur.inspect.find((i) => i.key === key);
  if (!it) throw new UserError("없는 검사 항목입니다");
  return put(db, actor, { ...cur, inspect: cur.inspect.map((i) => (i.key === key ? { ...i, on: !i.on } : i)) }, `최종 검사 ${it.on ? "끔" : "켬"}: ${it.label}`, now);
}

export async function removeInspectItem(db: Db, actor: Actor, key: string, now = new Date()) {
  const cur = await loadWorkBasis(db);
  const it = cur.inspect.find((i) => i.key === key);
  if (!it) throw new UserError("없는 검사 항목입니다");
  if (it.builtin) throw new UserError("처음부터 있던 항목은 지우지 않고 끕니다(측정값·판정에 묶여 있음)");
  return put(db, actor, { ...cur, inspect: cur.inspect.filter((i) => i.key !== key) }, `최종 검사 지움: ${it.label}`, now);
}

/** 한 칸 위·아래로(검사 화면에 나오는 차례) */
export async function moveInspectItem(db: Db, actor: Actor, key: string, dir: "up" | "down", now = new Date()) {
  const cur = await loadWorkBasis(db);
  const i = cur.inspect.findIndex((x) => x.key === key);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= cur.inspect.length) throw new UserError("더 옮길 수 없습니다");
  const inspect = [...cur.inspect];
  [inspect[i], inspect[j]] = [inspect[j], inspect[i]];
  return put(db, actor, { ...cur, inspect }, `최종 검사 차례: ${cur.inspect[i].label} ${dir === "up" ? "위로" : "아래로"}`, now);
}

/** 입고 점검 목록(차체 특이 사항·장착 단말기), 한 줄에 하나 */
export async function saveIntakeLists(db: Db, actor: Actor, input: { bodyNotes: string; devices: string }, now = new Date()) {
  const cur = await loadWorkBasis(db);
  return put(db, actor, { ...cur, bodyNotes: normLines(input.bodyNotes, 40), devices: normLines(input.devices, 40) }, "입고 점검 목록", now);
}

/** 공정 묶음(간소화 '공정 3묶음'): 묶음 이름과 공정마다 들어갈 묶음. 공정 차례를 거스르면 저장하지 않는다 */
export async function saveGroups(db: Db, actor: Actor, input: { labels: Record<string, string>; map: Record<string, string> }, now = new Date()) {
  mustEdit(actor);
  const cur = await loadWorkBasis(db);
  const groups = makeGroups(input.labels, input.map);
  const issue = groupOrderIssue(groups);
  if (issue) throw new UserError(issue);
  const what: string[] = [];
  for (const g of groups) {
    const old = cur.groups.find((x) => x.key === g.key)!;
    if (old.label !== g.label) what.push(`이름 ${old.label}→${g.label}`);
  }
  for (const p of PROCESS_KEYS) if (groupOf(p, cur.groups) !== groupOf(p, groups)) what.push(`${processLabel(p)} ${groupLabel(groupOf(p, cur.groups), cur.groups)}→${groupLabel(groupOf(p, groups), groups)}`);
  return put(db, actor, { ...cur, groups }, `공정 묶음: ${what.join(", ") || "바꿈"}`, now);
}

/** 공정별 작업장 종류(작업장 자동 배정). 공정마다 앞이 먼저 */
export async function saveWpKinds(db: Db, actor: Actor, input: Record<string, unknown[]>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadWorkBasis(db);
  const wpKinds = normWpKinds(Object.fromEntries(PROCESS_KEYS.map((p) => [p, input[p] ?? cur.wpKinds[p]])));
  const lab = (ks: readonly string[]) => (ks.length ? ks.map((k) => WORKPLACE_KIND_LABEL[k as keyof typeof WORKPLACE_KIND_LABEL] ?? k).join("→") : "없음");
  const what = PROCESS_KEYS.filter((p) => cur.wpKinds[p].join() !== wpKinds[p].join()).map((p) => `${processLabel(p)} ${lab(cur.wpKinds[p])}→${lab(wpKinds[p])}`);
  return put(db, actor, { ...cur, wpKinds }, `공정별 작업장: ${what.join(", ") || "바꿈"}`, now);
}

const RESET = { procs: "공정 자주 검사를 처음 값으로", inspect: "최종 검사 항목을 처음 값으로", intake: "입고 점검 목록을 처음 값으로", groups: "공정 묶음을 처음 값으로", wpKinds: "공정별 작업장을 처음 값으로" } as const;
export type WorkReset = keyof typeof RESET;
export const isWorkReset = (s: string): s is WorkReset => s in RESET;

export async function resetWorkBasis(db: Db, actor: Actor, which: WorkReset, now = new Date()) {
  const cur = await loadWorkBasis(db);
  const d = DEFAULT_WORK_BASIS;
  const next: WorkBasis =
    which === "procs" ? { ...cur, procs: d.procs } : which === "inspect" ? { ...cur, inspect: d.inspect } : which === "groups" ? { ...cur, groups: d.groups } : which === "wpKinds" ? { ...cur, wpKinds: d.wpKinds } : { ...cur, bodyNotes: d.bodyNotes, devices: d.devices };
  return put(db, actor, next, RESET[which], now);
}

/** 이력 한 줄 되돌리기: 그 바꿈이 바꾼 칸만 바로 전 값으로 */
export async function revertWorkBasis(db: Db, actor: Actor, at: string, now = new Date()) {
  const d = await loadStored(db);
  const h = d.history.find((x) => x.at === at);
  if (!h) throw new UserError("되돌릴 이력을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
  const cur = await loadWorkBasis(db);
  return put(db, actor, { ...cur, ...h.before }, `되돌림: ${h.what}`, now);
}

export { PROCESS_KEYS };

/** 지금 공정 묶음(작업 지시서·자동 배정·최종 검사가 쓴다) */
export async function loadGroups(db: Db) {
  return (await loadWorkBasis(db)).groups;
}
