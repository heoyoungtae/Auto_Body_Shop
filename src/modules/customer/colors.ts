// 차량 색상 코드 표(대표 2026-12-18 "차량에 저장되는 컬러코드를 따로 테이블을 만들고 차량에는 그 코드를 불러와 저장").
// - 한 줄 = 제조사 + 색상 코드. 색 이름·색 값·코트·광·색 종류·색 계열은 이 줄에 한 번만 둔다. 차량은 color_id 로 이 줄을 불러온다.
// - 같은 코드를 여러 차종이 함께 쓴다(대표 같은 날): 차를 이 색에 이으면 그 차종이 vehicle_color_model 에 저절로 더해진다.
// - 관제에서 받은 도장 정보도 함께 둔다(대표 같은 날): 원래 값은 rsc_raw, 받은 때는 rsc_at.
// - 코드를 모르는 차의 색 정보(이름·색 값 등)는 코드 없는 그 차 전용 줄에 둔다. 나중에 코드가 생기면 같은 코드 줄로 옮긴다.
import { and, asc, eq, getTableColumns, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { vehicle, vehicleColor, vehicleColorModel } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { josa } from "@/modules/platform/josa";
import { coatOf, familyText, isColorKind, isGloss } from "./paint-info";
export { COLOR_FAMILIES, familyText } from "./paint-info";

export class ColorError extends UserError {}

/** 차량 줄을 읽을 때 함께 붙이는 색 칸(예전 차량 칸 이름 그대로) */
export const colorCols = {
  colorCode: vehicleColor.code,
  colorName: vehicleColor.name,
  colorHex: vehicleColor.hex,
  coat: vehicleColor.coat,
  gloss: vehicleColor.gloss,
  colorKind: vehicleColor.kind,
  colorFamily: vehicleColor.family,
};
/** 차량 전체 칸 + 색 칸. `.from(vehicle).leftJoin(vehicleColor, colorJoin)` 와 함께 쓴다 */
export const vehicleCols = { ...getTableColumns(vehicle), ...colorCols };
export const colorJoin = eq(vehicleColor.id, vehicle.colorId);
export type ColorFields = {
  colorCode: string | null;
  colorName: string | null;
  colorHex: string[] | null;
  coat: number | null;
  gloss: string | null;
  colorKind: string | null;
  colorFamily: string | null;
};
export type VehicleWithColor = typeof vehicle.$inferSelect & ColorFields;

/** 차량 한 대(색 칸 포함) */
export async function vehicleById(db: Db, id: string): Promise<VehicleWithColor | undefined> {
  const [v] = await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, id));
  return v;
}


export const codeOf = (s: string | null | undefined) => {
  const c = (s ?? "").trim().toUpperCase().replace(/\s+/g, "");
  return c || null;
};
const txt = (s: string | null | undefined) => (s ?? "").trim() || null;
const hexOf = (x: unknown) => {
  const a = Array.isArray(x) ? x.map((h) => String(h ?? "").trim().toUpperCase()).filter((h) => /^#[0-9A-F]{6}$/.test(h)) : [];
  return a.length ? a : null;
};

/** 색 줄에 넣을 값. undefined = 건드리지 않음, null = 지움 */
export type ColorPatch = {
  colorCode?: string | null;
  colorName?: string | null;
  colorHex?: string[] | null;
  coat?: number | string | null;
  gloss?: string | null;
  colorKind?: string | null;
  colorFamily?: string | null;
  rscRaw?: Record<string, unknown>;
  rscAt?: Date;
};
type Attr = "name" | "hex" | "coat" | "gloss" | "kind" | "family";
const ATTR: Record<Attr, keyof ColorPatch> = { name: "colorName", hex: "colorHex", coat: "coat", gloss: "gloss", kind: "colorKind", family: "colorFamily" };
function attrVal(k: Attr, x: unknown) {
  if (x === null || x === undefined || x === "") return null;
  if (k === "name") return txt(String(x));
  if (k === "hex") return hexOf(x);
  if (k === "coat") return coatOf(x);
  if (k === "gloss") return isGloss(x) ? x : null;
  if (k === "kind") return isColorKind(x) ? x : null;
  return txt(String(x))?.toLowerCase() ?? null;
}
const empty = (x: unknown) => x === null || x === undefined || x === "" || (Array.isArray(x) && !x.length);

type ColorRow = typeof vehicleColor.$inferSelect;
async function findCode(db: Db, maker: string | null, code: string) {
  const [c] = await db
    .select()
    .from(vehicleColor)
    .where(and(eq(vehicleColor.code, code), sql`coalesce(${vehicleColor.maker}, '') = ${maker ?? ""}`));
  return c as ColorRow | undefined;
}
const usedBy = async (db: Db, colorId: string, but?: string) =>
  (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(vehicle)
      .where(and(eq(vehicle.colorId, colorId), but ? ne(vehicle.id, but) : undefined))
  )[0]?.n ?? 0;

/** 차종을 이 색 코드에 더한다(이미 있으면 그대로) */
export async function addColorModel(db: Db, colorId: string, model: string | null | undefined) {
  const m = txt(model);
  if (!m) return;
  await db.insert(vehicleColorModel).values({ colorId, model: m }).onConflictDoNothing();
}

/**
 * 차 한 대의 색을 정한다.
 * mode 'fill': 빈 값만 채운다(테크베이·관제에서 받은 값). 이미 코드가 있는 차의 코드는 바꾸지 않는다.
 * mode 'set': 사람이 차량 칸에서 고친 값. 코드를 바꾸면 그 코드 줄을 불러오고(그 줄의 값은 빈 칸만 채움), 코드가 같으면 준 값으로 고친다.
 * 바꾼 것이 있으면 { before, after }(차량 칸 이름)를 돌려준다(감사 기록용).
 */
export async function putVehicleColor(
  db: Db,
  v: { id: string; maker: string | null; model: string | null; colorId: string | null },
  patch: ColorPatch,
  mode: "fill" | "set",
) {
  const cur = v.colorId ? ((await db.select().from(vehicleColor).where(eq(vehicleColor.id, v.colorId)))[0] as ColorRow | undefined) : undefined;
  const maker = txt(v.maker);
  const want = patch.colorCode === undefined ? undefined : codeOf(patch.colorCode);
  let code = cur?.code ?? null;
  if (want !== undefined && want !== null && want !== code && (mode === "set" || !code)) code = want;
  let target: ColorRow | undefined = cur;
  let moved = false;
  if (code && code !== cur?.code) {
    const found = await findCode(db, maker, code);
    if (found) target = found;
    else if (cur && !cur.code && (await usedBy(db, cur.id, v.id)) === 0) {
      // 코드 모르던 전용 줄에 코드가 생김 → 그 줄이 그대로 이 코드 줄이 된다
      [target] = await db.update(vehicleColor).set({ code, maker: cur.maker ?? maker, updatedAt: new Date() }).where(eq(vehicleColor.id, cur.id)).returning();
    } else [target] = await db.insert(vehicleColor).values({ maker, code }).returning();
    moved = target!.id !== cur?.id;
  }
  // 값 고치기: 새 코드 줄로 옮겼으면 그 줄의 빈 칸만(다른 차와 함께 쓰는 값), 같은 줄이면 mode 대로
  const sets: Partial<Record<Attr, unknown>> = {};
  for (const k of Object.keys(ATTR) as Attr[]) {
    const raw = patch[ATTR[k]];
    if (raw === undefined) continue;
    const val = attrVal(k, raw);
    const has = target ? target[k] : null;
    if (mode === "fill" || moved) {
      if (val !== null && empty(has)) sets[k] = val;
    } else if (JSON.stringify(val) !== JSON.stringify(has ?? null)) sets[k] = val;
  }
  if (!target) {
    if (!Object.values(sets).some((x) => !empty(x))) return null;
    [target] = await db.insert(vehicleColor).values({ maker, code: null }).returning();
    moved = true;
  }
  // 관제 원래 값은 바뀌었을 때만 적는다(10분마다 읽어도 같은 값이면 쓰지 않음)
  const rawNew = !!patch.rscRaw && JSON.stringify(patch.rscRaw) !== JSON.stringify(target!.rscRaw ?? null);
  const extra = rawNew ? { rscRaw: patch.rscRaw, rscAt: patch.rscAt ?? new Date() } : {};
  if (Object.keys(sets).length || rawNew) await db.update(vehicleColor).set({ ...sets, ...extra, updatedAt: new Date() } as never).where(eq(vehicleColor.id, target!.id));
  if (moved) {
    await db.update(vehicle).set({ colorId: target!.id, updatedAt: new Date() }).where(eq(vehicle.id, v.id));
    // 코드 없이 이 차만 쓰던 줄은 지운다
    if (cur && !cur.code && (await usedBy(db, cur.id)) === 0) await db.delete(vehicleColor).where(eq(vehicleColor.id, cur.id));
  }
  if (target!.code) await addColorModel(db, target!.id, v.model);
  if (!moved && !Object.keys(sets).length) return null;
  const name = (k: Attr) => ATTR[k] as string;
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  if (moved) {
    before.colorCode = cur?.code ?? null;
    after.colorCode = target!.code;
  }
  for (const [k, x] of Object.entries(sets) as [Attr, unknown][]) {
    before[name(k)] = target![k] ?? null;
    after[name(k)] = x;
  }
  return { before, after, colorId: target!.id };
}

// ── 설정 › 차량 색상 코드 화면 ──

export type ColorListRow = ColorRow & { models: string[]; cars: number };

export async function listColors(db: Db): Promise<ColorListRow[]> {
  const rows = await db.select().from(vehicleColor).where(isNotNull(vehicleColor.code)).orderBy(asc(vehicleColor.maker), asc(vehicleColor.code));
  const ids = rows.map((r) => r.id);
  const [models, cars] = ids.length
    ? await Promise.all([
        db.select().from(vehicleColorModel).where(inArray(vehicleColorModel.colorId, ids)).orderBy(asc(vehicleColorModel.model)),
        db
          .select({ id: vehicle.colorId, n: sql<number>`count(*)::int` })
          .from(vehicle)
          .where(inArray(vehicle.colorId, ids))
          .groupBy(vehicle.colorId),
      ])
    : [[], []];
  return rows.map((r) => ({
    ...r,
    models: models.filter((m) => m.colorId === r.id).map((m) => m.model),
    cars: cars.find((c) => c.id === r.id)?.n ?? 0,
  }));
}

/** 차량 칸 추천: 제조사 → 코드 목록(이 차종에서 쓴 코드 먼저 보이게 차종도 함께) */
export async function colorChoices(db: Db) {
  const list = await listColors(db);
  return list.map((c) => ({
    id: c.id,
    maker: c.maker,
    code: c.code!,
    name: c.name,
    hex: c.hex,
    coat: c.coat,
    gloss: c.gloss,
    kind: c.kind,
    family: c.family,
    models: c.models,
  }));
}
export type ColorChoice = Awaited<ReturnType<typeof colorChoices>>[number];

export type ColorInput = {
  id?: string;
  maker: string;
  code: string;
  name: string;
  coat: string;
  gloss: string;
  kind: string;
  family: string;
  hex: string;
  models: string[];
  note: string;
};

/** 색상 코드 줄 더하기·고치기. 차종 목록은 통째로 바꾼다 */
export async function saveColor(db: Db, actorId: string, i: ColorInput) {
  const code = codeOf(i.code);
  if (!code) throw new ColorError("색상 코드를 적어 주세요(예: SWP)");
  const maker = txt(i.maker);
  const dup = await findCode(db, maker, code);
  if (dup && dup.id !== i.id) throw new ColorError(`${maker ?? "제조사 모름"} ${code}${josa(code, "은")} 이미 있습니다`);
  const hexText = (i.hex ?? "").split(/[\s,]+/).filter(Boolean).map((h) => (h.startsWith("#") ? h : `#${h}`));
  const hex = hexOf(hexText);
  if (hexText.length && !hex) throw new ColorError("색 값은 #BCBAB9 처럼 # 뒤 6자리로 적어 주세요");
  const values = {
    maker,
    code,
    name: txt(i.name),
    coat: coatOf(i.coat),
    gloss: isGloss(i.gloss) ? i.gloss : null,
    kind: isColorKind(i.kind) ? i.kind : null,
    family: txt(i.family)?.toLowerCase() ?? null,
    hex,
    note: txt(i.note),
    updatedAt: new Date(),
  };
  let id = i.id;
  if (id) {
    const [old] = await db.select().from(vehicleColor).where(eq(vehicleColor.id, id));
    if (!old) throw new ColorError("없는 색상 코드입니다");
    await db.update(vehicleColor).set(values).where(eq(vehicleColor.id, id));
    await writeAudit(db, { actorId, action: "color.update", entityType: "vehicle_color", entityId: code, before: { ...old, rscRaw: undefined }, after: { ...values, models: i.models } });
  } else {
    [{ id }] = await db.insert(vehicleColor).values(values).returning({ id: vehicleColor.id });
    await writeAudit(db, { actorId, action: "color.create", entityType: "vehicle_color", entityId: code, after: { ...values, models: i.models } });
  }
  const models = [...new Set(i.models.map((m) => m.trim()).filter(Boolean))];
  await db.delete(vehicleColorModel).where(eq(vehicleColorModel.colorId, id!));
  if (models.length) await db.insert(vehicleColorModel).values(models.map((model) => ({ colorId: id!, model }))).onConflictDoNothing();
  return id!;
}

/** 쓰는 차가 없는 색상 코드만 지운다 */
export async function deleteColor(db: Db, actorId: string, id: string) {
  const [c] = await db.select().from(vehicleColor).where(eq(vehicleColor.id, id));
  if (!c) throw new ColorError("없는 색상 코드입니다");
  const n = await usedBy(db, id);
  if (n) throw new ColorError(`이 색상 코드를 쓰는 차가 ${n}대 있어 지울 수 없습니다`);
  await db.delete(vehicleColor).where(eq(vehicleColor.id, id));
  await writeAudit(db, { actorId, action: "color.delete", entityType: "vehicle_color", entityId: c.code ?? id, before: { ...c, rscRaw: undefined } });
}
