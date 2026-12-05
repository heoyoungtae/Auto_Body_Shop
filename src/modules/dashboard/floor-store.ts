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
import { listWorkplaces } from "@/modules/platform/branch";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { applyEmpty, applyStay, cleanPlan, DEFAULT_PLAN, placeCars, stayWord, type AppSpot, type FloorPlan, type FloorView, type Manual } from "./floor-plan";
import type { SheetRow } from "./shop-sheet";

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
  try {
    return { plan: cleanPlan(raw), saved: true };
  } catch {
    return { plan: DEFAULT_PLAN, saved: false };
  }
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
  const zone = plan.zones.find((q) => q.id === zoneId);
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
  return `${ro.plate}을(를) '${zone.name}'에 놓았습니다`;
}

/** 현황 화면에 실을 배치도(머문 때·빈 때를 고쳐 저장). rows 는 입고 차량 현황의 줄 */
export async function floorView(db: Db, rows: SheetRow[], spots: AppSpot, now = new Date()): Promise<FloorView> {
  const [{ plan }, manual, state, wps] = await Promise.all([loadPlan(db), load<Manual>(db, PLACE), load<State>(db, STATE), listWorkplaces(db)]);
  const caps = Object.fromEntries(wps.map((w) => [w.id, w.bays]));
  const view = placeCars(rows, plan, manual ?? {}, spots, caps);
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

/** 관제에서 마지막으로 읽은 위치 이름(설정 화면 짝짓기) */
export async function lastRscLocs(db: Db) {
  return (await load<State>(db, STATE))?.rscLocs ?? [];
}

/** 알림 살펴볼 때인가: 켜짐·영업일·시작~끝 시각·간격 */
export async function floorDue(db: Db, plan: FloorPlan, now: Date) {
  const a = plan.alert;
  if (!a.on || !plan.zones.some((q) => q.alertEmpty || q.stayMin > 0)) return false;
  const hm = seoulDateTime(now).slice(11, 16);
  if (hm < a.from || hm >= a.to) return false;
  if (!isBusinessDay(await loadShopCalendar(db), seoulDate(now))) return false;
  const st = await load<State>(db, STATE);
  return !(st?.lastTick && now.getTime() - Date.parse(st.lastTick) < a.every * 60_000 - 20_000);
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
