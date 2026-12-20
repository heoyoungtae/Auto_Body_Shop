// 상품화 앱 차량 정보 → 우리 차량 정보(대표 2026-12-15 "상품화 앱 차량정보를 받을 수 있게 만들고 다시 읽어 빈 값을 채울 수 있나?" → 진행).
// 받는 것: 차대번호·연식·최초 등록일(법정 등록년월일)·연료·색 이름·색 값(색 원)·주행거리.
// 우리 앱 기준(대표 2026-12-15): 이미 값이 있는 칸은 바꾸지 않고 빈 칸만 채운다. 주행거리만 더 큰 새 값이면 바꾼다(차는 달릴수록 늘어남).
// 색상 코드는 따로(intake.techbay_color, fillColor). 켜고 끄기는 정책값 intake.techbay_carinfo(설정 › 테크베이 › 연결).
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, consultation, portalOrder, vehicle } from "@/db/schema";
import { putVehicleColor, vehicleById, type VehicleWithColor } from "@/modules/customer/colors";
import { writeAudit } from "@/modules/platform/audit";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import type { TechbayOrder } from "./techbay";
import { colorCodeOf } from "./techbay-needs";
import { fuelText } from "@/modules/customer/model-rules";

type Car = Partial<
  Pick<
    TechbayOrder,
    "vin" | "year" | "regDate" | "fuel" | "color" | "colorHex" | "mileage"
  >
>;
type Row = VehicleWithColor;
/** 주행거리: up = 더 큰 새 값이면 바꿈(입고 때), empty = 빈 칸일 때만(지난 차), false = 안 건드림 */
type Km = "up" | "empty" | false;

/** 외장 글의 색 이름(괄호 안 코드 빼고): "사이버 그레이(C5G)" → "사이버 그레이".
 *  괄호 안 색상 코드가 함께 있을 때만 제조사 색 이름으로 본다("흰색"처럼 코드 없는 글은 대략 색이라 관제 값을 기다림) */
export function colorNameOf(color: string | undefined | null): string | null {
  const m = String(color ?? "").match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  return m && colorCodeOf(String(color)) ? m[1].trim() || null : null;
}

const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 이 차에 채울 칸(빈 칸만, 주행거리는 더 크면). 아무것도 없으면 빈 객체 */
export function carPatch(
  v: Pick<
    Row,
    | "vin"
    | "year"
    | "registeredOn"
    | "fuel"
    | "colorName"
    | "colorHex"
    | "mileage"
  >,
  o: Car,
  opt: { mileage: Km; today: string },
) {
  const p: Partial<Row> = {};
  const vin = String(o.vin ?? "").toUpperCase();
  if (!v.vin && VIN.test(vin)) p.vin = vin;
  const y = Number(o.year);
  if (
    v.year == null &&
    Number.isInteger(y) &&
    y >= 1980 &&
    y <= Number(opt.today.slice(0, 4)) + 1
  )
    p.year = y;
  const reg = String(o.regDate ?? "").slice(0, 10);
  if (!v.registeredOn && DAY.test(reg) && reg <= opt.today)
    p.registeredOn = reg;
  if (!v.fuel && o.fuel) p.fuel = fuelText(o.fuel);
  const name = colorNameOf(o.color);
  if (!v.colorName && name) p.colorName = name;
  if (!v.colorHex?.length && o.colorHex?.length) p.colorHex = o.colorHex;
  const km = Number(o.mileage);
  if (
    Number.isInteger(km) &&
    km > 0 &&
    (v.mileage == null
      ? opt.mileage !== false
      : opt.mileage === "up" && km > v.mileage)
  ) {
    p.mileage = km;
    p.mileageOn = opt.today;
  }
  return p;
}

/** 테크베이 주문 하나로 차 한 대의 빈 칸을 채운다. 바꾼 칸 이름 목록(없으면 빈 배열) */
export async function fillCarFromTechbay(
  db: Db,
  actorId: string | null,
  vehicleId: string,
  o: Car,
  opt: { mileage: Km; now?: Date; why: string },
) {
  const v = await vehicleById(db, vehicleId);
  if (!v) return [];
  const p = carPatch(v, o, {
    mileage: opt.mileage,
    today: seoulDate(opt.now ?? new Date()),
  });
  // 같은 차대번호가 다른 차에 있으면 차대번호는 넣지 않는다(번호판이 바뀐 차일 수 있어 사람이 본다)
  if (p.vin) {
    const [dup] = await db
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(eq(vehicle.vin, p.vin));
    if (dup && dup.id !== v.id) delete p.vin;
  }
  const keys = Object.keys(p) as (keyof Row)[];
  if (!keys.length) return [];
  // 색 이름·색 값은 색상 코드 표 줄에(대표 2026-12-18), 나머지는 차량에
  const { colorName, colorHex, ...rest } = p;
  if (colorName !== undefined || colorHex !== undefined) await putVehicleColor(db, v, { colorName, colorHex }, "fill");
  if (Object.keys(rest).length)
    await db
      .update(vehicle)
      .set({ ...(rest as Partial<typeof vehicle.$inferInsert>), updatedAt: new Date() })
      .where(eq(vehicle.id, v.id));
  const before = Object.fromEntries(keys.map((k) => [k, v[k] ?? null]));
  await writeAudit(db, {
    actorId,
    action: "vehicle.update",
    entityType: "vehicle",
    entityId: v.plateNo,
    before,
    after: { ...p, from: "techbay", why: opt.why },
  });
  return keys.filter((k) => k !== "mileageOn");
}

export const carInfoOn = async (db: Db, now = new Date()) =>
  (await loadPolicy(db, seoulDate(now)))["intake.techbay_carinfo"] === 1;

// ── 지난 차 빈 칸 채우기: 테크베이 주문이 있는 차 가운데 아직 안 채운 차. 색 값은 예전 주문 기록에 없어서 상품화 앱을 다시 읽는다 ──
const KEY = "techbay-carfill";
/** 한 번에 다시 읽는 주문 수(상대 서버 부담을 줄이려 조금씩, 대표 2026-12-12 "상호 부담이 없어야") */
const PER_TICK = 4;

type FillState = {
  lastTry?: string;
  done?: number;
  left?: number;
  fails?: number;
};
async function state(db: Db): Promise<FillState> {
  const [c] = await db
    .select({ data: appConfig.data })
    .from(appConfig)
    .where(eq(appConfig.key, KEY));
  return (c?.data as FillState | undefined) ?? {};
}
async function saveState(db: Db, s: FillState, now: Date) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data: s, updatedAt: now })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { data: s, updatedAt: now },
    });
}

/**
 * 다시 읽을 지난 테크베이 주문(새것 먼저).
 * car: 차마다 가장 최근 주문이고 아직 차량 정보를 안 채움(켜져 있을 때만). photo: 요청 사진을 아직 다 받지 않음(대표 2026-12-16)
 */
export async function carFillTargets(db: Db, carOn = true) {
  const rows = await db
    .select({
      id: portalOrder.id,
      extId: portalOrder.extId,
      payload: portalOrder.payload,
      at: portalOrder.createdAt,
      vehicleId: consultation.vehicleId,
    })
    .from(portalOrder)
    .innerJoin(consultation, eq(consultation.id, portalOrder.consultationId))
    .where(
      and(
        eq(portalOrder.platform, "techbay"),
        isNotNull(consultation.vehicleId),
      ),
    );
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const k = r.vehicleId!;
    const was = latest.get(k);
    if (!was || was.at < r.at) latest.set(k, r);
  }
  const latestIds = new Set([...latest.values()].map((r) => r.id));
  return rows
    .map((r) => {
      const p = (r.payload ?? {}) as { carFill?: string; reqMediaAt?: string; carName?: string; carNameAt?: string };
      return {
        ...r,
        car: carOn && latestIds.has(r.id) && !p.carFill,
        photo: !p.reqMediaAt,
        // 차종 표(대표 2026-12-20): 12-01~02 에 불러온 주문은 상품화 차 이름(판매 기간 포함)을 받아 두지 않았다 → 한 번 다시 읽어 채운다
        name: !String(p.carName ?? "").trim() && !p.carNameAt,
      };
    })
    .filter((r) => r.car || r.photo || r.name)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** 남은 주문 수(설정 카드에 보임) */
export async function carFillLeft(db: Db) {
  return {
    left: (await carFillTargets(db, await carInfoOn(db))).length,
    ...(await state(db)),
  };
}

/**
 * 1분 보고마다 불림. 상품화 주문 상태 읽기 간격(설정 › 테크베이 › 동기화 시간)이 됐고, 남은 주문이 있을 때만
 * 주문 몇 개를 다시 읽어 차량 정보 빈 칸(켜져 있을 때)을 채우고 요청 사진을 받는다. 다 끝나면 아무것도 읽지 않는다
 */
export async function carFillTick(db: Db, now = new Date(), f?: typeof fetch) {
  const carOn = await carInfoOn(db, now);
  const s = await state(db);
  const { loadSync, workNow } = await import("./sync-timing");
  const { isDue } = await import("./sync-timing-rules");
  const t = await loadSync(db);
  if (
    !isDue(
      t,
      "spState",
      await workNow(db, t, now),
      s.lastTry,
      s.fails ?? 0,
      now,
    )
  )
    return;
  const want = await carFillTargets(db, carOn);
  if (!want.length) {
    if (s.left !== 0) await saveState(db, { ...s, left: 0 }, now);
    return;
  }
  const { techbayClient } = await import("./service");
  const { saveReqPhotos } = await import("./techbay-req-photos");
  let done = 0;
  let fail = false;
  try {
    const c = await techbayClient(db, null, f);
    for (const r of want.slice(0, PER_TICK)) {
      const fresh = await c.order(r.extId);
      if (!fresh) throw new Error("상품화 로그인 끊김");
      if (r.car) {
        // 지난 주문의 주행거리는 그때 값이라 빈 칸일 때만 넣는다
        await fillCarFromTechbay(db, null, r.vehicleId!, fresh, {
          mileage: "empty",
          now,
          why: "지난 차 빈 칸 채우기",
        });
        const [po] = await db
          .select({ payload: portalOrder.payload })
          .from(portalOrder)
          .where(eq(portalOrder.id, r.id));
        await db
          .update(portalOrder)
          .set({
            payload: {
              ...((po?.payload ?? {}) as Record<string, unknown>),
              colorHex: fresh.colorHex ?? [],
              regDate: fresh.regDate,
              fuel: fresh.fuel,
              carFill: now.toISOString(),
            },
          })
          .where(eq(portalOrder.id, r.id));
      }
      if (r.name) {
        const [po] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, r.id));
        const name = String(fresh.carName ?? "").trim();
        await db
          .update(portalOrder)
          .set({ payload: { ...((po?.payload ?? {}) as Record<string, unknown>), ...(name ? { carName: name } : {}), carNameAt: now.toISOString() } })
          .where(eq(portalOrder.id, r.id));
        if (name && r.vehicleId) await db.update(vehicle).set({ srcName: name }).where(and(eq(vehicle.id, r.vehicleId), isNull(vehicle.srcName)));
      }
      if (r.photo) await saveReqPhotos(db, r.id, fresh, c.media, now);
      done++;
    }
  } catch {
    fail = true;
  }
  await saveState(
    db,
    {
      lastTry: now.toISOString(),
      done: (s.done ?? 0) + done,
      left: want.length - done,
      fails: fail ? Math.min(10, (s.fails ?? 0) + 1) : 0,
    },
    now,
  );
}
