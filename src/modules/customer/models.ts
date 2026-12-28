// 차종 표(대표 2026-12-20 "진행", "모두 확인하여 처음부터 제대로"): 제조사 → 차종(세대) → 부분변경(동력별) 세 단계.
// - 차량은 차종(model_id)과 부분변경(fl_id)을 가리킨다. 관제·상품화가 보낸 원래 이름은 차량 칸(model·src_name)에 그대로 둔다.
// - 짝짓기: 한 줄로 딱 정해질 때만 잇는다(model-rules.ts matchCar). 못 정한 차는 '짝 확인'에서 사람이 고른다.
// - 사람이 고른 짝(model_pick)은 앱이 다시 바꾸지 않는다. 앱이 지은 짝은 10분마다 최신 값(나중에 채워진 연식·연료·상품화 이름)과 표로 다시 맞추고, 바뀐 차만 고친다.
//   차의 제조사·차종·연식·세대·연료 글을 사람이 고치면 사람이 고른 짝도 풀고 다시 짝짓는다(customer/service.ts saveVehicle).
// - 2단계(대표 2026-12-21 '진행'): 차량 입력 칸 목록·부분변경 고르기, 차형·국산수입(차량 칸이 비면 model_body·model_origin), 부품 맞는 차종(stock_item_fit.fl_id)이 이 표를 쓴다.
import { and, asc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, repairOrder, stockItemFit, vehicle, vehicleMaker, vehicleModel, vehicleModelFl } from "@/db/schema";
import { bodyByYear, bodyName, isBodyType, isModelBody, modelBodyFor, sharedKeyOf } from "@/modules/repair/body-map";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { isOrigin } from "@/modules/repair/partner-rate-rules";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { josa } from "@/modules/platform/josa";
import { isPower, matchCar, norm, stripLead, type CarMatch, type Table, type Why } from "./model-rules";

export class ModelError extends UserError {}

const txt = (s: string | null | undefined) => (s ?? "").trim() || null;
const yearOf = (s: string | number | null | undefined) => {
  const t = String(s ?? "").trim();
  const n = Number(t);
  return t && Number.isInteger(n) ? n : null;
};
const uniq = (xs: string[]) => [...new Map(xs.map((a) => a.trim()).filter(Boolean).map((a) => [norm(a), a])).values()];
function years(from: string, to: string) {
  const yearFrom = yearOf(from);
  const yearTo = yearOf(to);
  for (const y of [yearFrom, yearTo]) if (y != null && (y < 1950 || y > new Date().getFullYear() + 2)) throw new ModelError("연도는 네 자리로 적어 주세요(예: 2020)");
  if (yearFrom != null && yearTo != null && yearTo < yearFrom) throw new ModelError("끝 해가 시작 해보다 앞입니다");
  return { yearFrom, yearTo };
}

/** 짝짓기에 쓰는 표 전체 */
export async function loadTable(db: Db): Promise<Table> {
  const [makers, models, fls] = await Promise.all([
    db.select({ id: vehicleMaker.id, name: vehicleMaker.name, aliases: vehicleMaker.aliases }).from(vehicleMaker),
    db.select({ id: vehicleModel.id, makerId: vehicleModel.makerId, name: vehicleModel.name, gen: vehicleModel.gen, yearFrom: vehicleModel.yearFrom, yearTo: vehicleModel.yearTo, aliases: vehicleModel.aliases, inactive: vehicleModel.inactive }).from(vehicleModel),
    db.select({ id: vehicleModelFl.id, modelId: vehicleModelFl.modelId, name: vehicleModelFl.name, yearFrom: vehicleModelFl.yearFrom, yearTo: vehicleModelFl.yearTo, aliases: vehicleModelFl.aliases, power: vehicleModelFl.power }).from(vehicleModelFl),
  ]);
  return { makers: makers.map((m) => ({ ...m, aliases: m.aliases ?? [] })), models: models.map((m) => ({ ...m, aliases: m.aliases ?? [] })), fls: fls.map((f) => ({ ...f, aliases: f.aliases ?? [] })) };
}

/** 차량 입력 칸이 쓰는 차종 표(쓰지 않음 줄 뺌): 제조사·차종(세대)·부분변경과 차형·국산수입 */
export type ChoiceTable = {
  makers: (Table["makers"][number] & { origin: string | null })[];
  models: (Table["models"][number] & { genName: string | null; bodyType: string | null; origin: string | null })[];
  fls: Table["fls"];
};
export async function modelChoices(db: Db): Promise<ChoiceTable> {
  const [makers, models, fls] = await Promise.all([
    db.select({ id: vehicleMaker.id, name: vehicleMaker.name, aliases: vehicleMaker.aliases, origin: vehicleMaker.origin }).from(vehicleMaker).where(eq(vehicleMaker.inactive, false)).orderBy(asc(vehicleMaker.name)),
    db
      .select({ id: vehicleModel.id, makerId: vehicleModel.makerId, name: vehicleModel.name, gen: vehicleModel.gen, genName: vehicleModel.genName, yearFrom: vehicleModel.yearFrom, yearTo: vehicleModel.yearTo, bodyType: vehicleModel.bodyType, origin: vehicleModel.origin, aliases: vehicleModel.aliases })
      .from(vehicleModel)
      .where(eq(vehicleModel.inactive, false))
      .orderBy(asc(vehicleModel.name), sql`${vehicleModel.yearFrom} nulls first`),
    db.select({ id: vehicleModelFl.id, modelId: vehicleModelFl.modelId, name: vehicleModelFl.name, yearFrom: vehicleModelFl.yearFrom, yearTo: vehicleModelFl.yearTo, aliases: vehicleModelFl.aliases, power: vehicleModelFl.power }).from(vehicleModelFl).orderBy(sql`${vehicleModelFl.yearFrom} nulls first`, asc(vehicleModelFl.name)),
  ]);
  return { makers: makers.map((m) => ({ ...m, aliases: m.aliases ?? [] })), models: models.map((m) => ({ ...m, aliases: m.aliases ?? [] })), fls: fls.map((f) => ({ ...f, aliases: f.aliases ?? [] })) };
}

export type FlNode = typeof vehicleModelFl.$inferSelect & { cars: number };
export type ModelNode = typeof vehicleModel.$inferSelect & { cars: number; fls: FlNode[] };
export type MakerNode = typeof vehicleMaker.$inferSelect & { cars: number; models: ModelNode[] };

/** 설정 화면: 제조사 → 차종(생산 시작 차례) → 부분변경(판매 시작 차례)과 이어진 차 대수 */
export async function listTree(db: Db): Promise<MakerNode[]> {
  const [makers, models, fls, byModel, byFl] = await Promise.all([
    db.select().from(vehicleMaker).orderBy(asc(vehicleMaker.name)),
    db.select().from(vehicleModel).orderBy(asc(vehicleModel.name), sql`${vehicleModel.yearFrom} nulls first`),
    db.select().from(vehicleModelFl).orderBy(sql`${vehicleModelFl.yearFrom} nulls first`, asc(vehicleModelFl.power), asc(vehicleModelFl.name)),
    db.select({ id: vehicle.modelId, n: sql<number>`count(*)::int` }).from(vehicle).where(isNotNull(vehicle.modelId)).groupBy(vehicle.modelId),
    db.select({ id: vehicle.flId, n: sql<number>`count(*)::int` }).from(vehicle).where(isNotNull(vehicle.flId)).groupBy(vehicle.flId),
  ]);
  const nm = new Map(byModel.map((c) => [c.id, c.n]));
  const nf = new Map(byFl.map((c) => [c.id, c.n]));
  const flOf = new Map<string, FlNode[]>();
  for (const f of fls) flOf.set(f.modelId, [...(flOf.get(f.modelId) ?? []), { ...f, cars: nf.get(f.id) ?? 0 }]);
  const modelOf = new Map<string, ModelNode[]>();
  for (const m of models) modelOf.set(m.makerId, [...(modelOf.get(m.makerId) ?? []), { ...m, cars: nm.get(m.id) ?? 0, fls: flOf.get(m.id) ?? [] }]);
  return makers.map((k) => {
    const ms = modelOf.get(k.id) ?? [];
    return { ...k, models: ms, cars: ms.reduce((s, m) => s + m.cars, 0) };
  });
}

/** 상품화 앱이 보낸 차 이름(판매 기간 포함)을 아직 없는 차에 채운다(가장 최근 주문) */
export async function fillSrcNames(db: Db) {
  await db.execute(sql`
    UPDATE vehicle v SET src_name = p.name FROM (
      SELECT DISTINCT ON (plate_no) plate_no, nullif(btrim(payload->>'carName'), '') AS name
      FROM portal_order WHERE nullif(btrim(payload->>'carName'), '') IS NOT NULL
      ORDER BY plate_no, created_at DESC
    ) p
    WHERE p.plate_no = v.plate_no AND v.src_name IS NULL`);
}

type CarForMatch = { id: string; maker: string | null; model: string | null; year: number | null; generation: string | null; srcName: string | null; fuel: string | null; modelId: string | null; flId: string | null };
const carCols = { id: vehicle.id, maker: vehicle.maker, model: vehicle.model, year: vehicle.year, generation: vehicle.generation, srcName: vehicle.srcName, fuel: vehicle.fuel, modelId: vehicle.modelId, flId: vehicle.flId };

/**
 * 앱이 지은 짝을 다시 맞춘다(ids 를 주면 그 차만). 사람이 고른 짝은 건드리지 않는다.
 * 이은 차종 줄의 차형·국산수입도 차량에 옮겨 둔다(사람이 고른 짝 포함, 차종 표를 고치면 다음 차례에 따라감).
 * 바뀐 차만 고친다(화면 실시간 반영이 몰리지 않게). 고친 대수를 돌려준다
 */
export async function linkVehicleModels(db: Db, ids?: string[]): Promise<number> {
  if (ids && !ids.length) return 0;
  const cars = await db
    .select({ ...carCols, modelPick: vehicle.modelPick, modelBody: vehicle.modelBody, modelOrigin: vehicle.modelOrigin })
    .from(vehicle)
    .where(ids ? inArray(vehicle.id, ids) : undefined);
  if (!cars.length) return 0;
  const t = await loadTable(db);
  const rows = await db.select({ id: vehicleModel.id, body: vehicleModel.bodyType, origin: sql<string | null>`coalesce(${vehicleModel.origin}, ${vehicleMaker.origin})` }).from(vehicleModel).innerJoin(vehicleMaker, eq(vehicleMaker.id, vehicleModel.makerId));
  const rowOf = new Map(rows.map((r) => [r.id, r]));
  // 공용(차급)·차형 칸 빈 줄은 설정의 공용 그림으로(대표 2026-12-25), 이름 짐작은 설정 낱말로
  const { bodyWords, sharedBody } = await loadBasis(db);
  let n = 0;
  for (const c of cars) {
    let modelId = c.modelId;
    let flId = c.flId;
    if (!c.modelPick) {
      const r = matchCar(c, t);
      modelId = r.modelId;
      flId = r.modelId === null ? null : r.flId;
    }
    const row = modelId ? rowOf.get(modelId) : undefined;
    const modelBody = bodyByYear(modelBodyFor(row?.body, bodyName(c), bodyWords, sharedBody), c.year);
    const modelOrigin = isOrigin(row?.origin) ? row.origin : null;
    if (modelId === c.modelId && flId === c.flId && modelBody === c.modelBody && modelOrigin === c.modelOrigin) continue;
    await db
      .update(vehicle)
      .set(c.modelPick ? { modelBody, modelOrigin } : { modelId, flId, modelBody, modelOrigin })
      .where(and(eq(vehicle.id, c.id), eq(vehicle.modelPick, c.modelPick)));
    n++;
  }
  return n;
}

/**
 * 부품 맞는 차종 줄의 차종·부분변경 짝(대표 2026-12-21 '진행'). 짝이 없는 줄만.
 * 그 부품을 실제로 쓴 차(견적 줄 → 수리 건 → 차량, 글·연식이 같은 차)가 이어져 있으면 그 차의 짝을 쓴다(동력까지 맞음. 예: K8 부품은 K8 하이브리드 차에서 씀).
 * 쓴 차가 부분변경이 서로 다르면 줄을 나눠 하나씩 둔다. 쓴 차가 없으면 글로 짝짓는다(동력을 모르면 부분변경은 비움).
 * 쓴 차가 아직 짝지어지지 않았으면 다음 차례에 다시 본다
 */
export async function linkFitModels(db: Db): Promise<number> {
  const fits = await db.select().from(stockItemFit).where(isNull(stockItemFit.modelId));
  if (!fits.length) return 0;
  const t = await loadTable(db);
  const used = await db
    .selectDistinct({ itemId: estimateLine.stockItemId, maker: vehicle.maker, model: vehicle.model, generation: vehicle.generation, year: vehicle.year, modelId: vehicle.modelId, flId: vehicle.flId })
    .from(estimateLine)
    .innerJoin(estimate, eq(estimate.id, estimateLine.estimateId))
    .innerJoin(repairOrder, eq(repairOrder.id, estimate.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(inArray(estimateLine.stockItemId, [...new Set(fits.map((f) => f.itemId))]));
  let n = 0;
  for (const f of fits) {
    const same = used.filter((u) => u.itemId === f.itemId && (u.model ?? null) === f.model && (!f.yearFrom || !u.year || (u.year >= f.yearFrom && u.year <= (f.yearTo ?? u.year))));
    let pairs: { modelId: string; flId: string | null }[];
    if (same.length) {
      if (same.some((u) => !u.modelId)) continue; // 쓴 차가 아직 안 이어짐
      pairs = [...new Map(same.map((u) => [`${u.modelId}|${u.flId ?? ""}`, { modelId: u.modelId!, flId: u.flId }])).values()];
    } else {
      const r = matchCar({ maker: f.maker, model: f.model, generation: f.generation, year: f.yearFrom }, t);
      if (r.modelId === null) continue;
      pairs = [{ modelId: r.modelId, flId: r.flId }];
    }
    await db.update(stockItemFit).set(pairs[0]).where(eq(stockItemFit.id, f.id));
    for (const p of pairs.slice(1)) await db.insert(stockItemFit).values({ itemId: f.itemId, maker: f.maker, model: f.model, generation: f.generation, yearFrom: f.yearFrom, yearTo: f.yearTo, position: f.position, ...p });
    n++;
  }
  return n;
}

/**
 * 차종 글 → 제조사 이름(차종 표에서 그 이름·다른 이름·부분변경 이름으로 시작하는 줄의 제조사가 하나일 때만). 세대를 못 정해도 제조사는 채운다.
 * 예전에는 코드에 박힌 차종 목록(vehicles.ts makerOf)으로 채웠다
 */
export async function makerOfModel(db: Db, model: string | null | undefined): Promise<string | null> {
  const text = stripLead(norm(model));
  if (!text) return null;
  const t = await loadTable(db);
  const hit = (names: string[]) => names.some((n) => { const x = stripLead(norm(n)); return !!x && text.startsWith(x); });
  const makerIds = new Set([
    ...t.models.filter((m) => !m.inactive && hit([m.name, ...m.aliases])).map((m) => m.makerId),
    ...t.fls.filter((f) => hit([f.name, ...f.aliases])).map((f) => t.models.find((m) => m.id === f.modelId)?.makerId).filter((x): x is string => !!x),
  ]);
  return makerIds.size === 1 ? (t.makers.find((k) => k.id === [...makerIds][0])?.name ?? null) : null;
}

/** 차량 칸에서 고른 부분변경 줄(없으면 null) */
export async function flPick(db: Db, flId: string) {
  const [f] = await db.select({ id: vehicleModelFl.id, modelId: vehicleModelFl.modelId }).from(vehicleModelFl).where(eq(vehicleModelFl.id, flId));
  return f ?? null;
}

/**
 * 이은 차종 줄로 차량의 빈 제조사·세대 글을 채운다(사람이 적은 값은 그대로).
 * 예전에는 코드에 박힌 차종·세대 목록(vehicles.ts·generations.ts)으로 채웠다 → 차종 표(설정 › 차종)로 바꿈(대표 2026-12-04 '모든 기준은 설정에서')
 */
export async function fillFromModel(db: Db, carId: string) {
  const [r] = await db
    .select({ maker: vehicle.maker, generation: vehicle.generation, makerName: vehicleMaker.name, gen: vehicleModel.gen })
    .from(vehicle)
    .innerJoin(vehicleModel, eq(vehicleModel.id, vehicle.modelId))
    .innerJoin(vehicleMaker, eq(vehicleMaker.id, vehicleModel.makerId))
    .where(eq(vehicle.id, carId));
  if (!r) return;
  const set = { ...(!txt(r.maker) ? { maker: r.makerName } : {}), ...(!txt(r.generation) && r.gen ? { generation: r.gen } : {}) };
  if (Object.keys(set).length) await db.update(vehicle).set(set).where(eq(vehicle.id, carId));
}

let lastTick = 0;
/** 1분 보고에서 부른다: 10분마다 상품화 차 이름을 채우고 짝 없는 차를 짝짓는다(새로 들어온 차·차종 표를 고친 뒤) */
export async function modelLinkTick(db: Db, now = new Date()) {
  if (now.getTime() - lastTick < 10 * 60_000) return;
  lastTick = now.getTime();
  await fillSrcNames(db);
  await linkVehicleModels(db);
  await linkFitModels(db);
}

export type Unmatched = { maker: string | null; model: string | null; year: number | null; generation: string | null; srcName: string | null; fuel: string | null; why: Why | "fl"; modelLabel: string | null; cars: { id: string; plateNo: string }[] };

/**
 * 짝 확인: 차종을 못 정한 차, 그리고 앱 짝인데 부분변경을 못 정한 차(그 차종에 부분변경 줄이 있을 때만). 차 이름·연식·연료 묶음과 까닭
 */
export async function unmatchedCars(db: Db): Promise<Unmatched[]> {
  const cars = await db
    .select({ ...carCols, plateNo: vehicle.plateNo })
    .from(vehicle)
    .where(or(isNull(vehicle.modelId), and(isNull(vehicle.flId), eq(vehicle.modelPick, false))))
    .orderBy(asc(vehicle.maker), asc(vehicle.model), asc(vehicle.year));
  if (!cars.length) return [];
  const t = await loadTable(db);
  const hasFl = new Set(t.fls.map((f) => f.modelId));
  const out = new Map<string, Unmatched>();
  for (const c of cars) {
    let why: Unmatched["why"];
    let modelLabel: string | null = null;
    if (c.modelId === null) {
      const r: CarMatch = matchCar(c, t);
      if (r.modelId !== null) continue; // 다음 차례에 저절로 이어짐
      why = r.why;
    } else {
      if (!hasFl.has(c.modelId)) continue;
      why = "fl";
      const m = t.models.find((x) => x.id === c.modelId);
      modelLabel = m ? [m.name, m.gen].filter(Boolean).join(" ") : null;
    }
    const k = [c.maker, c.model, c.year, c.generation, c.srcName, c.fuel, c.modelId].join("|");
    const u = out.get(k) ?? { maker: c.maker, model: c.model, year: c.year, generation: c.generation, srcName: c.srcName, fuel: c.fuel, why, modelLabel, cars: [] };
    u.cars.push({ id: c.id, plateNo: c.plateNo });
    out.set(k, u);
  }
  return [...out.values()];
}

export type Mismatch = { id: string; plateNo: string; maker: string | null; model: string | null; modelId: string; what: ("origin" | "body")[]; carOrigin: string | null; rowOrigin: string | null; carBody: string | null; rowBody: string | null };

/** 값이 다른 차: 차량 칸에 적힌 국산·수입·차형이 이은 차종 줄과 다른 차(2단계에서 차종 값으로 바뀔 때 금액·그림이 달라지는 차) */
export async function mismatchedCars(db: Db): Promise<Mismatch[]> {
  const rows = await db
    .select({ id: vehicle.id, plateNo: vehicle.plateNo, maker: vehicle.maker, model: vehicle.model, modelId: vehicle.modelId, carOrigin: vehicle.origin, carBody: vehicle.bodyType, rowOrigin: sql<string | null>`coalesce(${vehicleModel.origin}, ${vehicleMaker.origin})`, rowBody: vehicleModel.bodyType })
    .from(vehicle)
    .innerJoin(vehicleModel, eq(vehicleModel.id, vehicle.modelId))
    .innerJoin(vehicleMaker, eq(vehicleMaker.id, vehicleModel.makerId))
    .orderBy(asc(vehicle.plateNo));
  // 차종 줄이 공용(차급)이면 지금 공용 그림과 견준다
  const { sharedBody } = await loadBasis(db);
  const rowBodyOf = (b: string | null) => (isBodyType(b) ? b : sharedKeyOf(b) ? sharedBody[sharedKeyOf(b)!] : null);
  return rows.flatMap((r) => {
    const what: Mismatch["what"] = [];
    if (r.carOrigin && r.rowOrigin && r.carOrigin !== r.rowOrigin) what.push("origin");
    if (r.carBody && rowBodyOf(r.rowBody) && r.carBody !== rowBodyOf(r.rowBody)) what.push("body");
    return what.length ? [{ ...r, modelId: r.modelId!, what }] : [];
  });
}

// ── 고치기 ──────────────────────────────────────────────

export type MakerInput = { id?: string; name: string; aliases: string[]; origin: string; wmi: string[]; inactive: boolean; note: string };
export type ModelInput = { id?: string; makerId: string; name: string; gen: string; genName: string; yearFrom: string; yearTo: string; bodyType: string; origin: string; aliases: string[]; inactive: boolean; note: string };
export type FlInput = { id?: string; modelId: string; name: string; yearFrom: string; yearTo: string; power: string; aliases: string[]; note: string };

const modelLabel = (k: { name: string } | undefined, m: { name: string; gen: string | null }) => [k?.name, m.name, m.gen].filter(Boolean).join(" ");

/** 제조사 더하기·고치기 */
export async function saveMaker(db: Db, actorId: string, i: MakerInput) {
  const name = txt(i.name);
  if (!name) throw new ModelError("제조사 이름을 적어 주세요(예: 기아)");
  const dup = (await db.select({ id: vehicleMaker.id }).from(vehicleMaker).where(eq(vehicleMaker.name, name)))[0];
  if (dup && dup.id !== i.id) throw new ModelError(`${name}${josa(name, "은")} 이미 있습니다`);
  const wmi = [...new Set(i.wmi.map((w) => w.trim().toUpperCase()).filter(Boolean))];
  const bad = wmi.find((w) => !/^[A-HJ-NPR-Z0-9]{2,3}$/.test(w));
  if (bad) throw new ModelError(`차대번호 앞자리 '${bad}'는 영문·숫자 2~3자로 적어 주세요(I·O·Q는 쓰지 않음)`);
  const values = { name, aliases: uniq(i.aliases), origin: isOrigin(i.origin) ? i.origin : null, wmi, inactive: !!i.inactive, note: txt(i.note), updatedAt: new Date() };
  let id = i.id;
  if (id) {
    const [old] = await db.select().from(vehicleMaker).where(eq(vehicleMaker.id, id));
    if (!old) throw new ModelError("없는 제조사입니다");
    await db.update(vehicleMaker).set(values).where(eq(vehicleMaker.id, id));
    await writeAudit(db, { actorId, action: "model.update", entityType: "vehicle_model", entityId: `제조사 ${name}`, before: old, after: values });
  } else {
    [{ id }] = await db.insert(vehicleMaker).values(values).returning({ id: vehicleMaker.id });
    await writeAudit(db, { actorId, action: "model.create", entityType: "vehicle_model", entityId: `제조사 ${name}`, after: values });
  }
  await linkVehicleModels(db);
  return id!;
}

/** 차종(세대) 더하기·고치기 */
export async function saveModel(db: Db, actorId: string, i: ModelInput) {
  const [maker] = await db.select().from(vehicleMaker).where(eq(vehicleMaker.id, i.makerId));
  if (!maker) throw new ModelError("제조사를 골라 주세요");
  const name = txt(i.name);
  if (!name) throw new ModelError("차종 이름을 적어 주세요(예: 쏘렌토)");
  const gen = txt(i.gen)?.toUpperCase() ?? null;
  const { yearFrom, yearTo } = years(i.yearFrom, i.yearTo);
  const dup = (await db.select({ id: vehicleModel.id }).from(vehicleModel).where(and(eq(vehicleModel.makerId, maker.id), eq(vehicleModel.name, name), sql`coalesce(${vehicleModel.gen}, '') = ${gen ?? ""}`)))[0];
  if (dup && dup.id !== i.id) throw new ModelError(`${maker.name} ${name}${gen ? ` ${gen}` : ""}${josa(gen ?? name, "은")} 이미 있습니다`);
  const values = {
    makerId: maker.id,
    name,
    gen,
    genName: txt(i.genName),
    yearFrom,
    yearTo,
    bodyType: isModelBody(i.bodyType) ? i.bodyType : null,
    origin: isOrigin(i.origin) ? i.origin : null,
    aliases: uniq(i.aliases),
    inactive: !!i.inactive,
    note: txt(i.note),
    updatedAt: new Date(),
  };
  const label = modelLabel(maker, values);
  let id = i.id;
  if (id) {
    const [old] = await db.select().from(vehicleModel).where(eq(vehicleModel.id, id));
    if (!old) throw new ModelError("없는 차종입니다");
    await db.update(vehicleModel).set(values).where(eq(vehicleModel.id, id));
    await writeAudit(db, { actorId, action: "model.update", entityType: "vehicle_model", entityId: label, before: old, after: values });
  } else {
    [{ id }] = await db.insert(vehicleModel).values(values).returning({ id: vehicleModel.id });
    await writeAudit(db, { actorId, action: "model.create", entityType: "vehicle_model", entityId: label, after: values });
  }
  await linkVehicleModels(db);
  return id!;
}

/** 부분변경 더하기·고치기. 동력(하이브리드·전기)이 다르면 줄을 따로 둔다 */
export async function saveFl(db: Db, actorId: string, i: FlInput) {
  const [m] = await db.select().from(vehicleModel).where(eq(vehicleModel.id, i.modelId));
  if (!m) throw new ModelError("차종을 골라 주세요");
  const name = txt(i.name);
  if (!name) throw new ModelError("판매 이름을 적어 주세요(예: 더 뉴 쏘렌토)");
  const { yearFrom, yearTo } = years(i.yearFrom, i.yearTo);
  if ((m.yearFrom && yearFrom && yearFrom < m.yearFrom - 1) || (m.yearTo && yearTo && yearTo > m.yearTo + 1)) throw new ModelError(`판매 기간이 차종 생산 연도(${m.yearFrom ?? ""}~${m.yearTo ?? ""}) 밖입니다`);
  const dup = (await db.select({ id: vehicleModelFl.id }).from(vehicleModelFl).where(and(eq(vehicleModelFl.modelId, m.id), eq(vehicleModelFl.name, name))))[0];
  if (dup && dup.id !== i.id) throw new ModelError(`이 차종에 ${name}${josa(name, "이")} 이미 있습니다`);
  const values = { modelId: m.id, name, yearFrom, yearTo, power: isPower(i.power) ? i.power : null, aliases: uniq(i.aliases), note: txt(i.note), updatedAt: new Date() };
  const [maker] = await db.select({ name: vehicleMaker.name }).from(vehicleMaker).where(eq(vehicleMaker.id, m.makerId));
  const label = `${modelLabel(maker, m)} › ${name}`;
  let id = i.id;
  if (id) {
    const [old] = await db.select().from(vehicleModelFl).where(eq(vehicleModelFl.id, id));
    if (!old) throw new ModelError("없는 부분변경입니다");
    await db.update(vehicleModelFl).set(values).where(eq(vehicleModelFl.id, id));
    await writeAudit(db, { actorId, action: "model.update", entityType: "vehicle_model", entityId: label, before: old, after: values });
  } else {
    [{ id }] = await db.insert(vehicleModelFl).values(values).returning({ id: vehicleModelFl.id });
    await writeAudit(db, { actorId, action: "model.create", entityType: "vehicle_model", entityId: label, after: values });
  }
  await linkVehicleModels(db);
  return id!;
}

const countCars = async (db: Db, where: ReturnType<typeof eq>) => (await db.select({ n: sql<number>`count(*)::int` }).from(vehicle).where(where))[0].n;

/** 지우기: 이어진 차가 없을 때만. 제조사는 차종이 없을 때만, 차종은 그 아래 부분변경도 함께 지운다 */
export async function deleteRow(db: Db, actorId: string, kind: "maker" | "model" | "fl", id: string) {
  if (kind === "maker") {
    const [k] = await db.select().from(vehicleMaker).where(eq(vehicleMaker.id, id));
    if (!k) throw new ModelError("없는 제조사입니다");
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(vehicleModel).where(eq(vehicleModel.makerId, id));
    if (n) throw new ModelError(`이 제조사에 차종이 ${n}줄 있어 지울 수 없습니다. 쓰지 않으려면 '쓰지 않음'을 켜 주세요`);
    await db.delete(vehicleMaker).where(eq(vehicleMaker.id, id));
    await writeAudit(db, { actorId, action: "model.delete", entityType: "vehicle_model", entityId: `제조사 ${k.name}`, before: k });
    return;
  }
  if (kind === "model") {
    const [m] = await db.select().from(vehicleModel).where(eq(vehicleModel.id, id));
    if (!m) throw new ModelError("없는 차종입니다");
    const n = await countCars(db, eq(vehicle.modelId, id));
    if (n) throw new ModelError(`이 차종에 이어진 차가 ${n}대 있어 지울 수 없습니다. 쓰지 않으려면 '쓰지 않음'을 켜 주세요`);
    const fls = await db.select().from(vehicleModelFl).where(eq(vehicleModelFl.modelId, id));
    await assertNoFits(db, or(eq(stockItemFit.modelId, id), fls.length ? inArray(stockItemFit.flId, fls.map((f) => f.id)) : undefined)!);
    await db.delete(vehicleModelFl).where(eq(vehicleModelFl.modelId, id));
    await db.delete(vehicleModel).where(eq(vehicleModel.id, id));
    const [maker] = await db.select({ name: vehicleMaker.name }).from(vehicleMaker).where(eq(vehicleMaker.id, m.makerId));
    await writeAudit(db, { actorId, action: "model.delete", entityType: "vehicle_model", entityId: modelLabel(maker, m), before: { ...m, fls } });
    return;
  }
  const [f] = await db.select().from(vehicleModelFl).where(eq(vehicleModelFl.id, id));
  if (!f) throw new ModelError("없는 부분변경입니다");
  const n = await countCars(db, eq(vehicle.flId, id));
  if (n) throw new ModelError(`이 부분변경에 이어진 차가 ${n}대 있어 지울 수 없습니다`);
  await assertNoFits(db, eq(stockItemFit.flId, id));
  await db.delete(vehicleModelFl).where(eq(vehicleModelFl.id, id));
  await writeAudit(db, { actorId, action: "model.delete", entityType: "vehicle_model", entityId: f.name, before: f });
}

/** 부품 맞는 차종 줄이 가리키는 차종·부분변경은 지우지 않는다(부품 짝이 끊김) */
async function assertNoFits(db: Db, where: SQL) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(stockItemFit).where(where);
  if (n) throw new ModelError(`이 줄을 맞는 차종으로 쓰는 부품이 ${n}개 있어 지울 수 없습니다(재고 품목 화면의 '맞는 차종'에서 먼저 빼 주세요)`);
}

/**
 * 짝 확인에서 사람이 고른 줄로 잇는다(그 차 이름·연식 묶음의 차 모두). target = "model:<id>" 또는 "fl:<id>".
 * addAlias: 차종 글을 고른 줄의 다른 이름으로 더해 다음부터 저절로 짝짓는다.
 */
export async function pickModel(db: Db, actorId: string, carIds: string[], target: string, addAlias: boolean) {
  if (!carIds.length) throw new ModelError("이을 차가 없습니다");
  const [kind, tid] = target.split(":");
  let modelId: string;
  let fl: typeof vehicleModelFl.$inferSelect | undefined;
  if (kind === "fl") {
    [fl] = await db.select().from(vehicleModelFl).where(eq(vehicleModelFl.id, tid ?? ""));
    if (!fl) throw new ModelError("부분변경을 골라 주세요");
    modelId = fl.modelId;
  } else modelId = tid ?? "";
  const [m] = kind === "fl" || kind === "model" ? await db.select().from(vehicleModel).where(eq(vehicleModel.id, modelId)) : [];
  if (!m) throw new ModelError("차종을 골라 주세요");
  const cars = await db.select({ id: vehicle.id, plateNo: vehicle.plateNo, model: vehicle.model }).from(vehicle).where(inArray(vehicle.id, carIds));
  if (!cars.length) throw new ModelError("없는 차량입니다");
  await db
    .update(vehicle)
    .set({ modelId: m.id, flId: fl?.id ?? null, modelPick: true })
    .where(inArray(vehicle.id, cars.map((c) => c.id)));
  const [maker] = await db.select({ name: vehicleMaker.name, aliases: vehicleMaker.aliases }).from(vehicleMaker).where(eq(vehicleMaker.id, m.makerId));
  const label = `${modelLabel(maker, m)}${fl ? ` › ${fl.name}` : ""}`;
  const makerWords = maker ? [maker.name, ...(maker.aliases ?? [])].map(norm) : [];
  const names = [...new Set(cars.map((c) => txt(c.model)).filter((x): x is string => !!x))];
  const row = fl ?? m;
  const have = [row.name, ...(row.aliases ?? [])].map((a) => stripLead(norm(a), makerWords));
  const add = addAlias ? names.filter((x) => !have.includes(stripLead(norm(x), makerWords))) : [];
  if (add.length) {
    const aliases = [...(row.aliases ?? []), ...add];
    if (fl) await db.update(vehicleModelFl).set({ aliases, updatedAt: new Date() }).where(eq(vehicleModelFl.id, fl.id));
    else await db.update(vehicleModel).set({ aliases, updatedAt: new Date() }).where(eq(vehicleModel.id, m.id));
  }
  await writeAudit(db, { actorId, action: "model.pick", entityType: "vehicle_model", entityId: label, after: { cars: cars.map((c) => c.plateNo), aliases: add } });
  await linkVehicleModels(db, add.length ? undefined : cars.map((c) => c.id));
  return cars.length;
}
