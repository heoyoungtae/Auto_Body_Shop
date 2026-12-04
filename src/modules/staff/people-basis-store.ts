// 인사·작업 배정 기준 저장·불러오기(app_config 'people.basis'). 바꿀 때마다 이력을 남기고, 이력 한 줄을 되돌릴 수 있다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { ASSIGN_ORDERS, ASSIGN_POOLS, defaultPeopleBasis, normPeopleBasis, type PeopleBasis } from "./people-basis";

const KEY = "people.basis";
const HISTORY_MAX = 50;
type Actor = { id: string; roles: readonly Role[] };
export type PeopleBasisHistory = { at: string; by: string; what: string; before: Partial<PeopleBasis> };
type Stored = PeopleBasis & { history: PeopleBasisHistory[] };
const PARTS = ["processSkill", "assignPool", "assignOrder", "onboard", "review", "exit"] as const;
export type PeoplePart = (typeof PARTS)[number];

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is PeopleBasisHistory => !!h && typeof h === "object" && typeof (h as PeopleBasisHistory).at === "string");
  return { ...normPeopleBasis(d), history };
}

const pick = (d: PeopleBasis): PeopleBasis => ({ processSkill: d.processSkill, assignPool: d.assignPool, assignOrder: d.assignOrder, onboard: d.onboard, review: d.review, exit: d.exit });

/** 지금 인사·작업 배정 기준(저장한 것이 없으면 처음 값) */
export async function loadPeopleBasis(db: Db): Promise<PeopleBasis> {
  return pick(await loadStored(db));
}

export async function peopleBasisHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

export const isDefaultPeople = (b: PeopleBasis, k: PeoplePart) => JSON.stringify(b[k]) === JSON.stringify(defaultPeopleBasis()[k]);

const mustEdit = (actor: Actor) => {
  if (!can(actor, "settings.edit")) throw new UserError("인사 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

async function put(db: Db, actor: Actor, next: PeopleBasis, what: string, now: Date) {
  mustEdit(actor);
  const d = await loadStored(db);
  const cur = pick(d);
  const clean = normPeopleBasis(next as unknown as Record<string, unknown>);
  const before: Partial<PeopleBasis> = {};
  for (const k of PARTS) if (JSON.stringify(clean[k]) !== JSON.stringify(cur[k])) (before as Record<string, unknown>)[k] = cur[k];
  if (!Object.keys(before).length) throw new UserError("바뀐 것이 없습니다");
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const data: Stored = { ...clean, history: [...d.history, { at, by: actor.id, what, before }].slice(-HISTORY_MAX) };
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "people.basis", entityType: "app_config", entityId: KEY, before, after: { what } });
  return clean;
}

/** 작업 배정: 공정별 필요 역량, 자동 배정 대상·차례 */
export async function saveAssignBasis(db: Db, actor: Actor, input: { processSkill: Record<string, string>; assignPool: string; assignOrder: string }, now = new Date()) {
  mustEdit(actor);
  if (!(input.assignPool in ASSIGN_POOLS)) throw new UserError("자동 배정 대상을 골라 주세요");
  if (!(input.assignOrder in ASSIGN_ORDERS)) throw new UserError("배정 차례를 골라 주세요");
  const cur = await loadPeopleBasis(db);
  const next = normPeopleBasis({ ...cur, processSkill: { ...cur.processSkill, ...input.processSkill }, assignPool: input.assignPool, assignOrder: input.assignOrder });
  const changed = Object.keys(next.processSkill).filter((p) => next.processSkill[p] !== cur.processSkill[p]);
  const what = [changed.length ? `공정 역량 ${changed.length}곳` : "", next.assignPool !== cur.assignPool ? `대상 ${ASSIGN_POOLS[next.assignPool]}` : "", next.assignOrder !== cur.assignOrder ? `차례 ${ASSIGN_ORDERS[next.assignOrder]}` : ""].filter(Boolean).join(", ");
  return put(db, actor, next, `작업 배정: ${what || "바꿈"}`, now);
}

/** 신입 온보딩·인사 평가·퇴직 점검 항목 이름(과 기한·누가) */
export async function saveItemTexts(db: Db, actor: Actor, which: "onboard" | "review" | "exit", input: Record<string, Record<string, string>>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPeopleBasis(db);
  const merged = Object.fromEntries(Object.entries(cur[which]).map(([k, v]) => [k, { ...v, ...(input[k] ?? {}) }]));
  const next = normPeopleBasis({ ...cur, [which]: merged });
  const name = { onboard: "신입 온보딩 항목", review: "인사 평가 항목", exit: "퇴직 점검 항목" }[which];
  return put(db, actor, next, name, now);
}

const RESET: Record<PeoplePart | "assign", string> = {
  assign: "작업 배정을 처음 값으로",
  processSkill: "공정 역량을 처음 값으로",
  assignPool: "자동 배정 대상을 처음 값으로",
  assignOrder: "배정 차례를 처음 값으로",
  onboard: "신입 온보딩 항목을 처음 값으로",
  review: "인사 평가 항목을 처음 값으로",
  exit: "퇴직 점검 항목을 처음 값으로",
};
export type PeopleReset = keyof typeof RESET;
export const isPeopleReset = (s: string): s is PeopleReset => s in RESET;

export async function resetPeopleBasis(db: Db, actor: Actor, which: PeopleReset, now = new Date()) {
  const cur = await loadPeopleBasis(db);
  const def = defaultPeopleBasis();
  const next = which === "assign" ? { ...cur, processSkill: def.processSkill, assignPool: def.assignPool, assignOrder: def.assignOrder } : { ...cur, [which]: def[which] };
  return put(db, actor, next, RESET[which], now);
}

/** 이력 한 줄 되돌리기: 그 바꿈이 바꾼 칸만 바로 전 값으로 */
export async function revertPeopleBasis(db: Db, actor: Actor, at: string, now = new Date()) {
  const d = await loadStored(db);
  const h = d.history.find((x) => x.at === at);
  if (!h) throw new UserError("되돌릴 이력을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
  return put(db, actor, { ...pick(d), ...h.before }, `되돌림: ${h.what}`, now);
}
