// 업체 재접수 불량 → 부적합 대책 보고서(F-Q-10) 자동 발행·근거 모으기(대표 2026-12-15 "부적합 대책 보고서 자동 생성과 내용채우기", "기존 건도 소급").
// 짐작하지 않는다: 보고서 내용에는 실제 기록(주문 메모 불량N·사유N 원문, 수리 건, 관제 작업 기록·작업 칸, 최종 검사, 사진)만 넣고,
// 원인·시정 조치·재발 방지·효과 확인은 사람이 적는다(빈칸은 '비어 있음'으로 보인다).
// 만드는 때: 보증 재작업으로 정했을 때, 또는 주문 메모에 '불량N'이 있을 때(설정 › 테크베이 › 재접수·보증). 한 수리 건에 한 장.
import { and, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { complaint, nonconformance, portalOrder, repairOrder, roDamage, roPhoto, userRole, vehicle, vehicleColor } from "@/db/schema";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { reworkMemo, type ReworkMemo } from "@/modules/partner/rework-memo";
import { partsIn } from "@/modules/repair/damage-text";
import { REWORK_MODES, REWORK_VIA, type Rework } from "@/modules/repair/rework-rules";
import { insertNc } from "./nc";
import { josa } from "@/modules/platform/josa";

export const REWORK_NC_SOURCE = "rework";

const memoOf = (payload: unknown) => {
  const m = (payload as { memo?: unknown } | null)?.memo;
  return typeof m === "string" ? m : "";
};

/** 이 수리 건의 업체 주문(처음 주문 + 재입고 2차 주문) 가운데 메모에 불량N 이 있는 것, 없으면 처음 주문 */
async function ordersOf(db: Db, ro: { id: string; consultationId: string }) {
  const os = await db
    .select({ id: portalOrder.id, platform: portalOrder.platform, extNo: portalOrder.extNo, requestedAt: portalOrder.requestedAt, payload: portalOrder.payload, createdAt: portalOrder.createdAt })
    .from(portalOrder)
    .where(or(eq(portalOrder.consultationId, ro.consultationId), eq(portalOrder.repairOrderId, ro.id)))
    .orderBy(desc(portalOrder.createdAt));
  const withBad = os.find((o) => reworkMemo(memoOf(o.payload)).bad.length);
  return { order: withBad ?? os.at(-1) ?? null, all: os };
}

/** 보고서 '내용' 글(실제 값만) */
export function reworkNcContent(x: { plate: string; model: string | null; platform: string | null; memo: ReworkMemo; reason: string | null; priorDocNo: string | null; docNo: string; mode: string | null }) {
  const lines = [`${x.platform === "techbay" ? "테크베이" : "업체"} 재접수(불량) — ${x.plate}${x.model ? ` ${x.model}` : ""}`];
  for (const b of x.memo.bad) lines.push(`불량${b.no}: ${b.text}`);
  for (const w of x.memo.why) lines.push(`사유${w.no}: ${w.text}`);
  // 메모에 사유가 없고 직원이 들은 까닭을 적었으면 그 글
  if (!x.memo.why.length && x.reason) lines.push(`재접수 까닭(들은 내용): ${x.reason}`);
  lines.push(x.priorDocNo ? `지난 수리 건: ${x.priorDocNo}` : "지난 수리 건: 아직 안 고름");
  lines.push(`다시 고치는 수리 건: ${x.docNo}${x.mode ? `(보증 재작업 ${x.mode})` : ""}`);
  return lines.join("\n").slice(0, 2000);
}

async function systemActorId(db: Db) {
  for (const role of ["quality", "plant_manager", "owner"] as const) {
    const [u] = await db.select({ id: userRole.userId }).from(userRole).where(eq(userRole.role, role)).limit(1);
    if (u) return u.id;
  }
  return null;
}

/**
 * 이 수리 건에 부적합 대책 보고서가 없으면 만든다(있으면 그대로 돌려줌, 종결한 것도 포함). 설정이 꺼져 있거나 재접수 불량이 아니면 null.
 * quiet = 지난 건 소급(알림 없음)
 */
export async function ensureReworkNc(db: Db, roId: string, opts: { actorId?: string | null; quiet?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const { loadReworkConfig } = await import("@/modules/repair/rework-store");
  const cfg = await loadReworkConfig(db);
  if (!cfg.nc) return null;
  const [r] = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, consultationId: repairOrder.consultationId, inAt: repairOrder.inAt, rework: repairOrder.rework, plate: vehicle.plateNo, model: vehicle.model })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId))
    .where(eq(repairOrder.id, roId));
  if (!r || r.status === "cancelled") return null;
  const [have] = await db
    .select({ id: nonconformance.id, docNo: nonconformance.docNo })
    .from(nonconformance)
    .where(and(eq(nonconformance.source, REWORK_NC_SOURCE), eq(nonconformance.refType, "repair_order"), eq(nonconformance.refId, roId)));
  if (have) return { ...have, existed: true };
  const w = r.rework as Rework | null;
  const { order } = await ordersOf(db, r);
  const memo = reworkMemo(memoOf(order?.payload));
  if (!w && !(cfg.ncMemo && memo.bad.length)) return null;
  const actorId = opts.actorId ?? (await systemActorId(db));
  if (!actorId) return null;
  const content = reworkNcContent({ plate: r.plate, model: r.model, platform: order?.platform ?? null, memo, reason: w?.reason ?? null, priorDocNo: w?.priorDocNo ?? null, docNo: r.docNo, mode: w ? REWORK_MODES[w.mode] : null });
  const made = await insertNc(
    db,
    actorId,
    {
      source: REWORK_NC_SOURCE,
      refType: "repair_order",
      refId: r.id,
      refLabel: `${r.plate} ${r.docNo}`,
      content,
      // 즉시 조치: 실제로 한 것만(보증 재작업 수리 건으로 다시 고침)
      immediate: w ? `보증 재작업 수리 건 ${r.docNo}${josa(r.docNo, "으로")} 다시 고침(${REWORK_MODES[w.mode]})` : undefined,
      occurredAt: order?.createdAt ?? r.inAt,
      dueDays: cfg.ncDueDays,
      quiet: opts.quiet,
    },
    now,
  );
  // 같은 재접수로 자동 접수한 불만 처리부와 잇는다(불만 판정 때 부적합을 또 만들지 않게)
  if (w?.complaintId) await db.update(complaint).set({ ncId: made.id, updatedAt: now }).where(and(eq(complaint.id, w.complaintId), isNull(complaint.ncId)));
  return { ...made, existed: false };
}

/** 지난 건 소급: 보증 재작업 수리 건 + 주문 메모에 불량N 이 있는 수리 건. 만든 장 수 */
export async function reworkNcSweep(db: Db, now = new Date()) {
  const { loadReworkConfig } = await import("@/modules/repair/rework-store");
  const cfg = await loadReworkConfig(db);
  if (!cfg.nc) return { made: 0, docNos: [] as string[] };
  const ros = new Set((await db.select({ id: repairOrder.id }).from(repairOrder).where(and(isNotNull(repairOrder.rework), ne(repairOrder.status, "cancelled")))).map((x) => x.id));
  if (cfg.ncMemo) {
    const os = await db.select({ c: portalOrder.consultationId, ro: portalOrder.repairOrderId, payload: portalOrder.payload }).from(portalOrder);
    const bad = os.filter((o) => reworkMemo(memoOf(o.payload)).bad.length);
    const cids = bad.map((o) => o.c).filter((x): x is string => !!x);
    for (const o of bad) if (o.ro) ros.add(o.ro);
    if (cids.length) for (const x of await db.select({ id: repairOrder.id }).from(repairOrder).where(and(inArray(repairOrder.consultationId, cids), ne(repairOrder.status, "cancelled")))) ros.add(x.id);
  }
  const docNos: string[] = [];
  for (const id of ros) {
    const r = await ensureReworkNc(db, id, { quiet: true, now });
    if (r && !r.existed) docNos.push(r.docNo);
  }
  if (docNos.length) {
    await notifyRole(db, "quality", `업체 재접수 불량 부적합 보고서 ${docNos.length}장을 지난 건에서 만들었습니다: 원인·시정 조치를 정하세요`, `nc-rework-sweep-${seoulDate(now)}-${docNos.length}`, "/nc?src=rework");
    await notifyRole(db, "plant_manager", `업체 재접수 불량 부적합 보고서 ${docNos.length}장을 지난 건에서 만들었습니다`, `nc-rework-sweep-${seoulDate(now)}-${docNos.length}`, "/nc?src=rework");
  }
  return { made: docNos.length, docNos };
}

export type ReworkNcFacts = Awaited<ReturnType<typeof reworkNcFacts>>;

/** 보고서 화면 '불량 근거' 패널: 실제 기록만 모은다(화면을 열 때 읽음, 저장하지 않음) */
export async function reworkNcFacts(db: Db, roId: string) {
  const [r] = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, consultationId: repairOrder.consultationId, rework: repairOrder.rework, plate: vehicle.plateNo, maker: vehicle.maker, model: vehicle.model, year: vehicle.year, colorCode: vehicleColor.code, colorName: vehicleColor.name, vehicleId: vehicle.id })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId))
    .where(eq(repairOrder.id, roId));
  if (!r) return null;
  const w = r.rework as Rework | null;
  const { order } = await ordersOf(db, r);
  const memo = reworkMemo(memoOf(order?.payload));
  const badParts = [...new Set(memo.bad.flatMap((b) => partsIn(b.text).parts))];
  const { priorWorkOf, vehicleRos, loadReworkConfig } = await import("@/modules/repair/rework-store");
  const cfg = await loadReworkConfig(db);
  const others = await vehicleRos(db, r.vehicleId, r.id);
  const prior = w?.priorRoId ? (others.find((p) => p.id === w.priorRoId) ?? null) : null;
  const pw = w?.priorRoId ? await priorWorkOf(db, w.priorRoId) : null;
  // 공정 줄에 불량 부위 표시: 부위 이름 읽기(견적·요청 줄과 같은 낱말 규칙)로 같은 부위일 때만
  const work = (pw?.work ?? []).map((x) => ({ ...x, hit: badParts.length > 0 && partsIn(x.what).parts.some((p) => badParts.includes(p)) }));
  // 사진: 지난 수리 건·이번 수리 건(수리 사진 기록과 같은 묶음)
  const { photoRecords } = await import("@/modules/repair/photo-records");
  const { followOpts } = await import("@/modules/partner/rsc-follow-state");
  const fo = await followOpts(db);
  const recs = await photoRecords(db, "all", { margin: fo.photoMargin, burst: fo.photoBurst, before: fo.photoBefore, after: fo.photoAfter }, 10, [r.id, ...(w?.priorRoId ? [w.priorRoId] : [])]).catch(() => []);
  const photoRows = (id: string) =>
    recs
      .filter((x) => x.roId === id && x.photos.length)
      .map((x) => ({ key: x.key, label: x.label, hit: badParts.length > 0 && partsIn(x.label).parts.some((p) => badParts.includes(p)), photos: x.photos.map((p) => ({ path: p.path, stage: p.stage, who: p.who, at: p.at?.toISOString() ?? null })) }));
  // 이번(불량 입고) 사진: 요청 항목 묶음에 안 든 입고 사진도 보인다
  const nowRows = photoRows(r.id);
  const shown = new Set(nowRows.flatMap((x) => x.photos.map((p) => p.path)));
  const intake = (await db.select({ path: roPhoto.path, at: roPhoto.createdAt }).from(roPhoto).where(and(eq(roPhoto.repairOrderId, r.id), isNull(roPhoto.damageId)))).filter((p) => !shown.has(p.path));
  if (intake.length) nowRows.unshift({ key: "intake", label: "입고 사진", hit: false, photos: intake.map((p) => ({ path: p.path, stage: "intake", who: null, at: p.at.toISOString() })) });
  // 직원이 진단 줄마다 고른 흠 종류(보증 재작업 패널)
  const dmg = w?.defects && Object.keys(w.defects).length ? await db.select({ id: roDamage.id, part: roDamage.part }).from(roDamage).where(eq(roDamage.repairOrderId, r.id)) : [];
  const { partLabel } = await import("@/modules/repair/body-map");
  const defects = dmg.filter((d) => w?.defects?.[d.id]).map((d) => ({ part: partLabel(d.part), defect: w!.defects![d.id] }));
  const [cp] = w?.complaintId ? await db.select({ id: complaint.id, docNo: complaint.docNo, status: complaint.status }).from(complaint).where(eq(complaint.id, w.complaintId)) : [];
  return {
    ro: { id: r.id, docNo: r.docNo, status: r.status },
    car: { plate: r.plate, model: [r.maker, r.model, r.year ? `${r.year}년` : ""].filter(Boolean).join(" ") || null, color: [r.colorName, r.colorCode ? `(${r.colorCode})` : ""].filter(Boolean).join("") || null },
    order: order ? { platform: order.platform, extNo: order.extNo, requestedAt: order.requestedAt } : null,
    memo,
    rework: w ? { mode: REWORK_MODES[w.mode], reason: w.reason, via: w.via ? REWORK_VIA[w.via] : null, from: w.from } : null,
    prior: prior ? { id: prior.id, docNo: prior.docNo, inOn: prior.inOn, deliveredOn: prior.deliveredOn, warrantyUntil: prior.warrantyUntil } : null,
    /** 같은 차의 다른 수리 건(지난 수리 건을 아직 안 골랐을 때 고를 수 있게 보여 주기만) */
    others: prior ? [] : others.slice(0, 5).map((o) => ({ id: o.id, docNo: o.docNo, inOn: o.inOn, deliveredOn: o.deliveredOn })),
    work,
    fromRsc: pw?.fromRsc ?? false,
    inspections: pw?.inspections ?? [],
    photosPrior: w?.priorRoId ? photoRows(w.priorRoId) : [],
    photosNow: nowRows,
    defects,
    complaint: cp ?? null,
    badParts,
    ncOn: cfg.nc,
  };
}
