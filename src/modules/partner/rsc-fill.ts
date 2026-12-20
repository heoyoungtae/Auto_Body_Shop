// 입고완료 뒤 관제시스템에서 부족한 차량 정보 채우기(대표 2026-12-04 "제안대로 모두 만들기").
// - 채움(빈 칸만): 색상 코드·색상 이름·코트·광·색 종류·국산/수입·연식, 3코트·무광이면 수리 사양 '3코트(펄)·무광 도장'.
//   견적 도장 등급 기본값은 이 차량 정보로 정해진다(paint-info gradeOf).
// - 알림만: 이미 적힌 값과 관제 값이 다를 때, 관제에 추가 요청 항목(누락 등)이 있는데 우리 주문에 없을 때, 관제 반납일이 희망 납기와 다를 때(빈 칸이면 채움).
// - 관제는 읽기만 한다. 언제: 입고완료 뒤 정한 간격마다 정한 시간까지(설정), 그리고 입고 차량 현황표를 뽑을 때.
// 무엇을 채우고 알릴지는 설정 › 테크베이 › 관제시스템에서 항목마다 켜고 끈다(처음엔 모두 켬).
import { and, desc, eq, gte, inArray, notInArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  consultation,
  customer,
  portalOrder,
  repairOrder,
  vehicle,
  vehicleColor,
} from "@/db/schema";
import { colorJoin, familyText, putVehicleColor, vehicleCols, type VehicleWithColor } from "@/modules/customer/colors";
import { COATS, COLOR_KINDS, GLOSS } from "@/modules/customer/paint-info";
import { normalizePlate } from "@/modules/customer/rules";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { ORIGINS } from "@/modules/repair/partner-rate-rules";
import type { RscCar, RscInfo } from "./rsc";
import { dueFromMemo } from "./techbay-needs";

/** 항목별 켜고 끄기(처음 값은 모두 켬)와 자동으로 읽는 간격·기간 */
export type FillOpts = {
  on: boolean;
  color: boolean;
  paint: boolean;
  origin: boolean;
  year: boolean;
  /** 차종 글이 비었을 때 관제 차종 이름으로 채우기(대표 2026-12-20, 80너0301 처럼 상품화 주문에 차종이 빠진 차) */
  model: boolean;
  extras: boolean;
  due: boolean;
  /** 입고완료 뒤 몇 분마다 읽나 */
  every: number;
  /** 입고완료 뒤 몇 시간까지 읽나(그 뒤로는 현황표를 뽑을 때만) */
  hours: number;
};
export const FILL_DEFAULTS: FillOpts = {
  on: true,
  color: true,
  paint: true,
  origin: true,
  year: true,
  model: true,
  extras: true,
  due: true,
  every: 10,
  hours: 3,
};
export const FILL_ITEMS: {
  k: keyof FillOpts &
    ("color" | "paint" | "origin" | "year" | "model" | "extras" | "due");
  label: string;
}[] = [
  { k: "color", label: "색상 코드·색상 이름·색 계열 채우기" },
  { k: "paint", label: "코트·광·색 종류 채우기(3코트·무광이면 수리 사양도)" },
  { k: "origin", label: "국산·수입 채우기" },
  { k: "year", label: "연식 채우기" },
  { k: "model", label: "차종 채우기(차종 글이 비었을 때만)" },
  { k: "extras", label: "추가 요청 항목 알림" },
  { k: "due", label: "반납일 → 희망 납기(빈 칸이면 채우고 다르면 알림)" },
];

type VehRow = {
  colorCode: string | null;
  colorName: string | null;
  coat: number | null;
  gloss: string | null;
  colorKind: string | null;
  colorFamily?: string | null;
  origin: string | null;
  year: number | null;
  model?: string | null;
  options: string[];
};

const LABEL = {
  colorCode: (x: unknown) => String(x),
  colorName: (x: unknown) => String(x),
  coat: (x: unknown) => COATS[String(x) as keyof typeof COATS] ?? String(x),
  gloss: (x: unknown) => GLOSS[x as keyof typeof GLOSS] ?? String(x),
  colorKind: (x: unknown) =>
    COLOR_KINDS[x as keyof typeof COLOR_KINDS] ?? String(x),
  colorFamily: (x: unknown) => familyText(String(x)) ?? String(x),
  origin: (x: unknown) => ORIGINS[x as keyof typeof ORIGINS] ?? String(x),
  year: (x: unknown) => `${x}년식`,
} as const;
const NAME = {
  colorCode: "색상 코드",
  colorName: "색상 이름",
  coat: "코트",
  gloss: "광",
  colorKind: "색 종류",
  colorFamily: "색 계열",
  origin: "국산·수입",
  year: "연식",
} as const;
type Key = keyof typeof NAME;

/** 차량 칸에 넣을 값과 다른 값(알림) */
export function fillPlan(v: VehRow, info: RscInfo, o: FillOpts) {
  const keys: Key[] = [
    ...(o.color ? (["colorCode", "colorName", "colorFamily"] as const) : []),
    ...(o.paint ? (["coat", "gloss", "colorKind"] as const) : []),
    ...(o.origin ? (["origin"] as const) : []),
    ...(o.year ? (["year"] as const) : []),
  ];
  const set: Partial<VehRow> = {};
  const filled: string[] = [];
  const differ: string[] = [];
  const norm = (k: Key, x: unknown) =>
    k === "colorCode"
      ? String(x).toUpperCase()
      : k === "colorName"
        ? String(x).replace(/\s/g, "")
        : String(x);
  for (const k of keys) {
    const theirs = info[k];
    if (theirs === null || theirs === undefined || theirs === "") continue;
    const ours = v[k];
    if (ours === null || ours === undefined || ours === "") {
      (set as Record<string, unknown>)[k] = theirs;
      filled.push(`${NAME[k]} ${LABEL[k](theirs)}`);
    } else if (norm(k, ours) !== norm(k, theirs))
      differ.push(
        `${NAME[k]}: 관제 ${LABEL[k](theirs)}, 이 앱 ${LABEL[k](ours)}`,
      );
  }
  if (
    o.paint &&
    (info.coat === 3 || info.gloss === "matte") &&
    !v.options.includes("paint3")
  ) {
    set.options = [...v.options, "paint3"];
    filled.push("수리 사양 3코트(펄)·무광 도장");
  }
  // 차종 글: 비었을 때만 채운다(이름 꼴이 서로 달라 '다름' 알림은 하지 않음. 차종 표 짝짓기가 맞춘다)
  if (o.model && info.model && !(v.model ?? "").trim()) {
    set.model = info.model;
    filled.push(`차종 ${info.model}`);
  }
  return { set, filled, differ };
}

const squash = (s: string) => s.replace(/[\s·,()\-–]/g, "");
/** 관제 추가 요청 항목 중 우리 주문 작업 항목에 없는 것 */
export function newExtras(extras: RscCar["extras"], ours: string[]) {
  const have = ours.map(squash);
  return extras.filter(
    (x) =>
      !have.some(
        (h) => h.includes(squash(x.content)) || squash(x.content).includes(h),
      ),
  );
}

/** 관제 반납일(관리자 메모) → 희망 납기: 비었으면 채우고, 다르면 알림 */
export function duePlan(memo: string, base: string, want: string | null) {
  const d = dueFromMemo(memo, base);
  if (!d) return {};
  if (!want) return { fill: d };
  return d !== want
    ? { differ: `반납일: 관제 ${d}, 이 앱 희망 납기 ${want}` }
    : {};
}

/** 차 한 대의 빈 칸을 관제 값으로 채운다. 도장 정보는 원래 값까지 색상 코드 표 줄에 둔다(대표 2026-12-18 "관제에서 받은 도장배합관련 정보도 함께 저장") */
export async function fillVehicle(db: Db, v: VehicleWithColor, info: RscInfo, o: FillOpts, now: Date, why?: string) {
  const plan = fillPlan(v, info, o);
  const { colorCode, colorName, colorFamily, coat, gloss, colorKind, ...vehSet } = plan.set;
  const paintSet = { colorCode, colorName, colorFamily, coat, gloss, colorKind };
  const raw = o.color && Object.keys(info.paintRaw ?? {}).length ? { rscRaw: info.paintRaw, rscAt: now } : {};
  if (Object.values(paintSet).some((x) => x !== undefined) || (raw.rscRaw && v.colorId)) await putVehicleColor(db, v, { ...paintSet, ...raw }, "fill");
  if (Object.keys(plan.set).length) {
    if (Object.keys(vehSet).length)
      await db
        .update(vehicle)
        .set({ ...vehSet, updatedAt: now })
        .where(eq(vehicle.id, v.id));
    await writeAudit(db, {
      actorId: null,
      action: "rsc.fill",
      entityType: "vehicle",
      entityId: v.plateNo,
      before: Object.fromEntries(
        Object.keys(plan.set).map((k) => [
          k,
          (v as Record<string, unknown>)[k] ?? null,
        ]),
      ),
      after: why ? { ...plan.set, why } : plan.set,
    });
  }
  return plan;
}

/** 관제에서 읽은 차들을 테크베이 차량에 반영한다. 반영한 차 id 를 돌려준다 */
export async function applyRscFill(
  db: Db,
  cars: RscCar[],
  o: FillOpts,
  now = new Date(),
) {
  const done: string[] = [];
  if (!o.on) return done;
  const live = cars.filter((c) => c.group === "in_progress" && c.plate);
  if (!live.length) return done;
  const plates = [...new Set(live.map((c) => normalizePlate(c.plate)))];
  const vs = await db
    .select({ v: vehicleCols })
    .from(vehicle)
    .leftJoin(vehicleColor, colorJoin)
    .innerJoin(customer, eq(customer.id, vehicle.customerId))
    .where(
      and(inArray(vehicle.plateNo, plates), eq(customer.portal, "techbay")),
    );
  for (const { v } of vs) {
    const c = live.find((x) => normalizePlate(x.plate) === v.plateNo);
    if (!c) continue;
    const plan = await fillVehicle(db, v, c.info, o, now);
    // 이 차의 가장 최근 테크베이 주문(상담)과 열린 수리 건
    const [po] = await db
      .select({
        cs: consultation.id,
        want: consultation.wantDate,
        payload: portalOrder.payload,
        req: portalOrder.requestedAt,
      })
      .from(portalOrder)
      .innerJoin(consultation, eq(consultation.id, portalOrder.consultationId))
      .where(
        and(
          eq(portalOrder.platform, "techbay"),
          eq(consultation.vehicleId, v.id),
        ),
      )
      .orderBy(desc(portalOrder.createdAt))
      .limit(1);
    const [ro] = po
      ? await db
          .select({ id: repairOrder.id })
          .from(repairOrder)
          .where(
            and(
              eq(repairOrder.consultationId, po.cs),
              notInArray(repairOrder.status, ["delivered", "cancelled"]),
            ),
          )
          .limit(1)
      : [];
    const link = ro
      ? `/repairs/${ro.id}`
      : po
        ? `/consults/${po.cs}`
        : undefined;
    const notes = [...plan.differ];
    if (o.extras && po) {
      const ours = (
        (po.payload?.items as { content?: string }[] | undefined) ?? []
      ).map((i) => String(i.content ?? ""));
      for (const x of newExtras(c.extras, ours))
        notes.push(
          `추가 요청 항목: ${x.content}${x.reason ? ` (${x.reason})` : ""}`,
        );
    }
    if (o.due && po && c.memo) {
      const d = duePlan(
        c.memo,
        po.req?.slice(0, 10) || seoulDate(now),
        po.want,
      );
      if (d.fill) {
        await db
          .update(consultation)
          .set({ wantDate: d.fill })
          .where(eq(consultation.id, po.cs));
        plan.filled.push(`희망 납기 ${d.fill}`);
      }
      if (d.differ) notes.push(d.differ);
    }
    for (const n of notes) {
      const title = `관제 확인 ${v.plateNo}: ${n}`;
      const key = `rsc:${v.id}:${squash(n).slice(0, 80)}`;
      await notifyRole(db, "plant_manager", title, key, link);
      await notifyRole(db, "advisor", title, key, link);
    }
    if (plan.filled.length)
      await writeAudit(db, {
        actorId: null,
        action: "rsc.check",
        entityType: "vehicle",
        entityId: v.plateNo,
        after: { filled: plan.filled, notes },
      });
    done.push(v.id);
  }
  return done;
}

/** 입고완료 뒤 아직 관제에서 채우지 않은 테크베이 차(번호판). t 는 입고완료(또는 불러온·입고 시작) 때 */
export async function fillCandidates(
  db: Db,
  o: FillOpts,
  filled: Record<string, string>,
  now = new Date(),
) {
  const since = new Date(now.getTime() - o.hours * 3600_000);
  const rows = await db
    .select({
      vid: vehicle.id,
      plate: vehicle.plateNo,
      made: portalOrder.createdAt,
      posted: portalOrder.posted,
      inAt: repairOrder.inAt,
    })
    .from(portalOrder)
    .innerJoin(consultation, eq(consultation.id, portalOrder.consultationId))
    .innerJoin(vehicle, eq(vehicle.id, consultation.vehicleId))
    .leftJoin(repairOrder, eq(repairOrder.consultationId, consultation.id))
    .where(
      and(
        eq(portalOrder.platform, "techbay"),
        gte(portalOrder.createdAt, new Date(now.getTime() - 14 * 86400_000)),
      ),
    );
  const out = new Map<string, string>();
  for (const r of rows) {
    if (filled[r.vid]) continue;
    const intake = (r.posted ?? [])
      .filter((p) => p.step === "intake")
      .map((p) => Date.parse(p.at))
      .filter(Number.isFinite);
    const t = Math.max(r.made.getTime(), r.inAt?.getTime() ?? 0, ...intake);
    if (t >= since.getTime()) out.set(r.vid, r.plate);
  }
  return out;
}
