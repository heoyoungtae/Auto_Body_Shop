// 공장 배치도 저장·읽기·알림(대표 2026-12-05). 계산은 floor-plan.ts.
// app_config 세 줄로 나눠 둔다(같이 쓰다가 서로 덮지 않게):
//   floor-plan  배치·구역 설정·알림 기준(설정 › 작업장 › 배치도, 공장장·대표)
//   floor-place 우리 차를 손으로 옮긴 자리(수리 건 id → 구역·때)
//   floor-state 머문 시작 때·빈 시작 때·마지막으로 살펴본 때(현황을 볼 때마다·알림 살펴볼 때마다 고침)
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, repairOrder, vehicle } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { isBusinessDay } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { createWorkplace, isWorkplaceKind, listWorkplaces } from "@/modules/platform/branch";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { applyEmpty, applyStay, cleanPlan, DEFAULT_PLAN, upgradePlan, oursSeen, placeCars, planWpRows, stayWord, type AppSpot, type FloorPlan, type FloorView, type Manual } from "./floor-plan";
import type { SheetRow } from "./shop-sheet";
import type { RscDetail } from "@/modules/partner/rsc";
import { learnRooms, zoneLearn, LEARN_MIN, LEARN_SHARE, TASK_KIND, type FloorLearn, type LearnOpts } from "./floor-learn";
import { loadPolicy } from "@/modules/platform/policy";
import { WORKPLACE_KINDS, type WorkplaceKind } from "@/db/schema/branch";
import { josa } from "@/modules/platform/josa";

const PLAN = "floor-plan";
const PLACE = "floor-place";
const STATE = "floor-state";
type Actor = { id: string; roles: Role[] };
type State = { seen?: Record<string, string>; empty?: Record<string, string>; lastTick?: string; rscLocs?: string[] };

async function load<T>(db: Db, key: string): Promise<T | null> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, key));
  return (c?.data ?? null) as T | null;
}
async function save(db: Db, key: string, data: unknown, by: string | null) {
  await db
    .insert(appConfig)
    .values({ key, data: data as Record<string, unknown>, updatedBy: by })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: data as Record<string, unknown>, updatedBy: by, updatedAt: new Date() } });
}

/** 저장한 배치(없으면 관제 '위치 현황'을 본뜬 처음 배치) */
export async function loadPlan(db: Db): Promise<{ plan: FloorPlan; saved: boolean }> {
  const raw = await load<FloorPlan>(db, PLAN);
  if (!raw) return { plan: DEFAULT_PLAN, saved: false };
  let plan: FloorPlan;
  try {
    plan = cleanPlan(raw);
  } catch {
    return { plan: DEFAULT_PLAN, saved: false };
  }
  // 예전 판 배치(출고 대기·자리 안 정해짐·원진/모빌리티를 우리 구역으로 둔 판)는 한 번 고쳐 저장한다(대표 2026-12-06)
  const up = upgradePlan(plan);
  if (up.changed) {
    await save(db, PLAN, up.plan, null).catch(() => {});
    await writeAudit(db, { actorId: null, action: "floor.plan", entityType: "app_config", entityId: PLAN, before: { zones: plan.zones.map((q) => q.name) }, after: { zones: up.plan.zones.map((q) => q.name), why: "관제에 없는 구역 빼기·다른 회사 구역(대표 2026-12-06)" } }).catch(() => {});
  }
  return { plan: up.plan, saved: true };
}

const mustEdit = (a: Actor) => {
  if (!can(a, "workplace.edit")) throw new UserError("배치도는 공장장·대표가 고칩니다");
};

export async function savePlan(db: Db, actor: Actor, raw: unknown) {
  mustEdit(actor);
  let plan: FloorPlan;
  try {
    plan = cleanPlan(raw);
  } catch (e) {
    throw new UserError(e instanceof Error ? e.message : "배치도 값을 읽지 못했습니다");
  }
  const wps = new Set((await listWorkplaces(db)).map((w) => w.id));
  for (const q of plan.zones) if (q.workplaceId && !wps.has(q.workplaceId)) q.workplaceId = null;
  const before = await load<FloorPlan>(db, PLAN);
  await save(db, PLAN, plan, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "floor.plan", entityType: "app_config", entityId: PLAN, before: before ?? undefined, after: plan });
  return plan;
}

/**
 * 배치도 구역으로 작업장 한 번에 등록(설정 › 작업장, 공장장·대표).
 * 고른 구역마다: 같은 이름 작업장이 있으면 새로 만들지 않고, 없으면 만든다. 차 놓는 구역이면 배치도 구역에 그 작업장을 잇는다.
 * 이미 작업장을 이은 구역은 건드리지 않는다.
 */
export async function createWorkplacesFromPlan(db: Db, actor: Actor, picks: { zoneId: string; kind: string; bays: number }[]) {
  mustEdit(actor);
  if (!picks.length) throw new UserError("등록할 구역을 하나 이상 체크해 주세요");
  const { plan } = await loadPlan(db);
  const wps = await listWorkplaces(db);
  const rows = planWpRows(plan, wps, zoneLearn(plan, await loadLearn(db), await learnOpts(db)));
  let order = Math.max(0, ...wps.map((w) => w.sortOrder));
  const made: string[] = [];
  const linked: string[] = [];
  const zones = plan.zones.map((q) => ({ ...q }));
  for (const p of picks) {
    const r = rows.find((x) => x.zoneId === p.zoneId);
    if (!r || r.linkedName) continue;
    if (!isWorkplaceKind(p.kind)) throw new UserError(`'${r.name}' 작업장 종류를 골라 주세요`);
    let id = r.existingId;
    if (!id) {
      order += 10;
      id = await createWorkplace(db, actor, { name: r.name, kind: p.kind, bays: Number.isFinite(p.bays) ? p.bays : r.bays, managerId: null, sortOrder: order, note: "공장 배치도에서 등록" });
      made.push(r.name);
    }
    const z = zones.find((q) => q.id === r.zoneId);
    if (z && r.linkable && !z.workplaceId) {
      z.workplaceId = id;
      linked.push(r.name);
    }
  }
  if (linked.length) await savePlan(db, actor, { ...plan, zones });
  return { made, linked };
}

/** 처음 배치(관제 모양)로 되돌림 */
export async function resetPlan(db: Db, actor: Actor) {
  mustEdit(actor);
  await save(db, PLAN, DEFAULT_PLAN, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "floor.reset", entityType: "app_config", entityId: PLAN, after: { reset: true } });
}

/** 우리 차를 손으로 옮김(테크베이 차는 관제가 원본이라 여기서 막지 않고 화면에서 단추를 안 보임) */
export async function moveCar(db: Db, actor: Actor, roId: string, zoneId: string, now = new Date()) {
  mustEdit(actor);
  if (!/^[0-9a-f-]{36}$/i.test(roId)) throw new UserError("수리 건을 찾지 못했습니다");
  const { plan } = await loadPlan(db);
  const zone = zoneId === "-" ? ({ id: "-", name: "자리 없음", role: "unplaced", ours: true } as const) : plan.zones.find((q) => q.id === zoneId);
  if (!zone) throw new UserError("없는 구역입니다. 화면을 새로 보세요");
  if (!zone.ours) throw new UserError(`'${zone.name}'에는 우리 차를 놓지 않게 되어 있습니다(설정 › 작업장 › 배치도에서 '우리 차 놓음'을 켭니다)`);
  const [ro] = await db.select({ id: repairOrder.id, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, roId));
  if (!ro) throw new UserError("수리 건을 찾지 못했습니다");
  const cur = (await load<Manual>(db, PLACE)) ?? {};
  const next: Manual = { ...cur };
  if (zone.role === "unplaced") delete next[roId];
  else next[roId] = { zone: zone.id, at: now.toISOString() };
  await save(db, PLACE, next, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "floor.move", entityType: "repair_order", entityId: roId, before: cur[roId] ?? undefined, after: { zone: zone.name } });
  return zone.role === "unplaced" ? `${ro.plate}의 자리를 뺐습니다` : `${ro.plate}${josa(ro.plate, "을")} '${zone.name}'에 놓았습니다`;
}

/** 현황 화면에 실을 배치도(머문 때·빈 때를 고쳐 저장). rows 는 입고 차량 현황의 줄 */
export async function floorView(db: Db, rows: SheetRow[], spots: AppSpot, now = new Date()): Promise<FloorView> {
  const [{ plan }, manual, state, wps] = await Promise.all([loadPlan(db), load<Manual>(db, PLACE), load<State>(db, STATE), listWorkplaces(db)]);
  const caps = Object.fromEntries(wps.map((w) => [w.id, w.bays]));
  const view = placeCars(rows, plan, manual ?? {}, spots, caps);
  await autoOurs(db, plan, view, now).catch(() => {});
  const seen = applyStay(view, state?.seen ?? {}, spots, now);
  const empty = applyEmpty(view, state?.empty ?? {}, now);
  // 나간 차의 손 자리는 지운다
  const live = new Set(rows.map((r) => r.ro).filter(Boolean));
  const keep = manual ? Object.fromEntries(Object.entries(manual).filter(([id]) => live.has(id))) : null;
  const rscLocs = view.rscLocs.length ? view.rscLocs : (state?.rscLocs ?? []);
  await save(db, STATE, { ...(state ?? {}), seen, empty, rscLocs }, null).catch(() => {});
  if (manual && keep && Object.keys(keep).length !== Object.keys(manual).length) await save(db, PLACE, keep, null).catch(() => {});
  return { ...view, rscLocs };
}

/**
 * 관제에서 우리 입고 차가 한 번이라도 머문 구역은 '우리 차 놓음'을 저절로 켠다(대표 2026-12-05 "원진 판금 구역에 입고 차량이 한번이라도 머물면 그때 체크").
 * 켠 뒤에는 이 구역을 우리 자리로 보고, 설정 › 작업장 '배치도에서 한 번에 등록'에서도 처음부터 체크된다. 공장장·대표에게 한 번 알린다.
 */
async function autoOurs(db: Db, plan: FloorPlan, view: FloorView, now: Date) {
  const hits = oursSeen(view);
  if (!hits.length) return;
  const zones = plan.zones.map((q) => (hits.some((h) => h.zoneId === q.id) ? { ...q, ours: true } : q));
  const next = { ...plan, zones };
  await save(db, PLAN, next, null);
  for (const h of hits) {
    await writeAudit(db, { actorId: null, action: "floor.auto_ours", entityType: "app_config", entityId: PLAN, before: { zone: h.name, ours: false }, after: { zone: h.name, ours: true, plate: h.plate, at: now.toISOString() } });
    const title = `관제에서 우리 차 ${h.plate}${josa(h.plate, "이")} '${h.name}'에 있어 이 구역을 우리 자리로 체크했습니다(설정 › 작업장 › 배치도)`;
    for (const r of ["owner", "plant_manager"] as const) await notifyRole(db, r, title, `floor-ours:${h.zoneId}`, "/settings/floor-plan");
  }
  // 이번 화면에도 바로 반영
  for (const q of view.zones) if (hits.some((h) => h.zoneId === q.id)) q.ours = true;
}

/** 관제에서 마지막으로 읽은 위치 이름(설정 화면 짝짓기) */
export async function lastRscLocs(db: Db) {
  return (await load<State>(db, STATE))?.rscLocs ?? [];
}

/** 동기화 시간 탭: 배치도 알림 켬 여부·마지막으로 살펴본 때 */
export async function floorSyncState(db: Db) {
  const { plan } = await loadPlan(db);
  const st = await load<State>(db, STATE);
  return { on: plan.alert.on && plan.zones.some((q) => q.alertEmpty || q.stayMin > 0), last: st?.lastTick ?? null };
}

/** 알림 살펴볼 때인가: 켜짐·영업일·시작~끝 시각·간격 */
export async function floorDue(db: Db, plan: FloorPlan, now: Date) {
  const a = plan.alert;
  if (!a.on || !plan.zones.some((q) => q.alertEmpty || q.stayMin > 0)) return false;
  const hm = seoulDateTime(now).slice(11, 16);
  if (hm < a.from || hm >= a.to) return false;
  if (!isBusinessDay(await loadShopCalendar(db), seoulDate(now))) return false;
  const st = await load<State>(db, STATE);
  // 간격은 설정 › 테크베이 › 동기화 시간 '배치도 머묾·빈 방 살펴보기'(점검 ⑧, 공통 기준 3)
  const { loadSync, workNow } = await import("@/modules/partner/sync-timing");
  const { isDue } = await import("@/modules/partner/sync-timing-rules");
  const t = await loadSync(db);
  return isDue(t, "floor", await workNow(db, t, now), st?.lastTick, 0, now);
}

/** 오래 머묾·빈 방 알림 문장(같은 일은 한 번만: 머문 시작·빈 시작 때를 키에 넣음) */
export function floorNotices(view: FloorView, empty: Record<string, string>, emptyMin: number, now: Date) {
  const out: { title: string; key: string }[] = [];
  for (const q of view.zones) {
    for (const t of q.tiles)
      if (t.over && t.since) out.push({ title: `${q.name}: ${t.plate} ${stayWord(t.over)}째 머묾(기준 ${stayWord(q.stayMin)})`, key: `floor-stay:${t.key}:${t.since}` });
    const since = empty[q.id];
    if (q.alertEmpty && since && q.tiles.length === 0) {
      const min = Math.floor((now.getTime() - Date.parse(since)) / 60_000);
      if (min >= emptyMin) out.push({ title: `${q.name}: ${stayWord(min)}째 비어 있음`, key: `floor-empty:${q.id}:${since}` });
    }
  }
  return out;
}

/** 미니 PC 1분 보고마다: 알림 켜짐·시간 안·간격이 지났으면 현황을 읽어 오래 머문 차·빈 방을 알린다 */
export async function floorTick(db: Db, now = new Date()) {
  const { plan } = await loadPlan(db);
  if (!(await floorDue(db, plan, now))) return { ran: false as const };
  const st = (await load<State>(db, STATE)) ?? {};
  await save(db, STATE, { ...st, lastTick: now.toISOString() }, null);
  const { shopSheet } = await import("./shop-sheet");
  const s = await shopSheet(db, now);
  if (!s.floor) return { ran: true as const, sent: 0 };
  const empty = (await load<State>(db, STATE))?.empty ?? {};
  const list = floorNotices(s.floor, empty, plan.alert.emptyMin, now);
  for (const n of list) for (const r of plan.alert.roles) await notifyRole(db, r, n.title, n.key, "/repairs/sheet?v=plan");
  return { ran: true as const, sent: list.length };
}

// ── 관제 지난 기록으로 공정 ↔ 방 짝(대표 2026-12-05 '추천안으로 만들기'). 관제는 읽기만 ──
const LEARN = "floor-learn";
/** 한 번에 읽는 최근 차 수 처음 값(정책값 floor.learn_cars, 관제 상세를 차마다 한 번씩 읽음) */
export const LEARN_CARS = 150;

export async function loadLearn(db: Db) {
  return load<FloorLearn>(db, LEARN);
}

/** 관제 차 목록(모든 상태) 가운데 최근 차부터 상세를 읽어 작업별 방 수를 센다 */
export async function learnFromRsc(db: Db, actor: Actor, now = new Date(), f?: typeof fetch) {
  mustEdit(actor);
  const { rscClient } = await import("@/modules/partner/rsc-service");
  const c = await rscClient(db, f);
  let list: { id: number }[];
  try {
    list = (await c.allCars()).sort((a, b) => b.id - a.id).slice(0, (await loadPolicy(db))["floor.learn_cars"] ?? LEARN_CARS);
  } catch (e) {
    throw new UserError(`관제를 읽지 못했습니다(설정 › 테크베이 › 관제시스템 연결을 확인하세요): ${e instanceof Error ? e.message : ""}`);
  }
  const details: RscDetail[] = [];
  for (let i = 0; i < list.length; i += 4) {
    const got = await Promise.all(list.slice(i, i + 4).map((x) => c.detail(x.id).catch(() => null)));
    for (const d of got) if (d) details.push(d);
  }
  const l = learnRooms(details, now);
  await save(db, LEARN, l, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "floor.learn", entityType: "app_config", entityId: LEARN, after: { cars: l.cars, tasks: l.tasks } });
  return l;
}

// ── 방 종류 배우기 기준(대표 2026-12-09 "박힌 기준을 설정으로") ─────────────
const LEARN_KINDS = "floor.learn_kinds";
/** 관제 작업 → 방 종류(설정 › 배치도) + 최소 횟수·비율(정책값) */
export async function learnOpts(db: Db): Promise<LearnOpts> {
  const [saved, p] = await Promise.all([load<Record<string, string>>(db, LEARN_KINDS), loadPolicy(db)]);
  return { kinds: cleanLearnKinds(saved), min: p["floor.learn_min"] ?? LEARN_MIN, share: (p["floor.learn_share_pct"] ?? LEARN_SHARE * 100) / 100 };
}
export function cleanLearnKinds(raw: unknown): Record<string, WorkplaceKind> {
  if (!raw || typeof raw !== "object") return { ...TASK_KIND };
  const out: Record<string, WorkplaceKind> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (k.trim() && (WORKPLACE_KINDS as readonly string[]).includes(String(v))) out[k.trim().slice(0, 20)] = v as WorkplaceKind;
  return out;
}
/** 관제 작업마다 방 종류(빈 값 = 그 작업은 방 종류를 정하는 데 쓰지 않음) */
export async function saveLearnKinds(db: Db, actor: Actor, input: Record<string, string>) {
  mustEdit(actor);
  const before = cleanLearnKinds(await load(db, LEARN_KINDS));
  const next = cleanLearnKinds(input);
  await save(db, LEARN_KINDS, next, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "floor.learn_kinds", entityType: "app_config", entityId: LEARN_KINDS, before, after: next });
}
