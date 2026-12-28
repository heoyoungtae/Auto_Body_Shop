// 수리 건(RO)·입고 점검(F-02-01) — 사내 표준서 STD-02 4절.
// 수리 건은 상담 일지에서만 만든다: 고객·차량·보험·손상은 상담에서 그대로 불러오고 다시 묻지 않는다.
// 점검 내용은 몇 번이고 나눠 저장할 수 있고, 고객 서명으로 마치면 잠긴다('다시 점검'으로만 풀림).
import { visitNo } from "./parts-out-rules";
import { loadWorkBasis } from "./work-basis-store";
import { renumberDamages } from "./estimate-basis-store";
import { notifyLinkIssues } from "./item-link-store";
import { rolesFor } from "@/modules/auth/permissions";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { loadBasis } from "./estimate-basis-store";
import { appUser, consultation, customer, repairOrder, repairStatement, roDamage, roPhoto, vehicle, vehicleColor } from "@/db/schema";
import { colorJoin, vehicleCols } from "@/modules/customer/colors";
import type { Role } from "@/modules/auth/roles";
import { notifyRole } from "@/modules/platform/notify";
import { changeConsent, consentState, saveVehicle } from "@/modules/customer/service";
import { writeAudit } from "@/modules/platform/audit";
import { isVehicleOption } from "@/modules/customer/generations";
import { branchDocNo, nextDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { loadPolicy } from "@/modules/platform/policy";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { seoulDate } from "@/modules/platform/time";
import {
  BODY_PARTS,
  cleanMarks,
  DAMAGE_KINDS,
  diagnosisIssues,
  intakeHardIssues,
  intakeIssues,
  isMethod,
  isPaintLayer,
  isPhotoSlot,
  methodName,
  MULTI_SLOTS,
  needsCalibration,
  partLabel,
  suggestMethod,
  TECHBAY_METHOD_REASON,
  type BodyMark,
  type Method,
  type PaintLayer,
  type PhotoSlot,
} from "./rules";
import { bodyOf, cleanCells, isView, shapeOf, sideCell, viewsOf } from "./body-map";
import { loadSubParts, subPartsOf } from "./sub-parts";
import { loadAliases, standardSubName } from "./sub-names";
import { checkedLines, checkedRework, needsTechbayCheck, settleTechbayLine, techbayGaps } from "@/modules/partner/techbay-check";
import { sheetDamage, type LineItem, type OurMethod } from "@/modules/partner/techbay-items";
import { noteAppPhoto } from "./photo-meta";
import { methodOfWorks, tidyWorks, worksFromMethod } from "./works";
import { smallPartOf } from "./estimate-rules";
import { josa } from "@/modules/platform/josa";

export class RepairError extends UserError {}
/** 입고 전에 테크베이 작업 내용 확인 화면으로 보낸다 */
export class TechbayCheckNeeded extends RepairError {
  constructor(readonly consultationId: string) {
    super("테크베이 작업 내용을 줄마다 확인한 뒤 입고합니다");
  }
}

const clean = (s: string | null | undefined) => (s ?? "").trim() || null;

/** 상담에서 수리 건을 연다. 이미 열렸으면 그 수리 건을 돌려준다(한 상담에 한 건) */
export async function startRepair(db: Db, actorId: string, consultationId: string, now = new Date()) {
  const [c] = await db.select().from(consultation).where(eq(consultation.id, consultationId));
  if (!c) throw new RepairError("없는 상담입니다");
  const [had] = await db.select({ id: repairOrder.id }).from(repairOrder).where(eq(repairOrder.consultationId, consultationId));
  if (had) return { id: had.id, created: false };
  if (!c.vehicleId) throw new RepairError("상담에 차량이 없습니다. 상담의 '고치기'에서 차량번호를 넣고 다시 눌러 주세요");
  if (c.result === "declined") throw new RepairError("거절·보류된 상담입니다. 다시 온 것이면 '이 값으로 새 상담'으로 상담을 새로 쓰고 입고하세요");
  // 테크베이 주문: 작업 항목을 줄마다 확인해야 입고한다(대표 결정 2026-11-22)
  if (await needsTechbayCheck(db, consultationId)) throw new TechbayCheckNeeded(consultationId);
  const made = await db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx, "RO", now, c.branchId);
    const [ro] = await tx
      .insert(repairOrder)
      // 상담에서 차 그림에 찍은 부위는 입고 도면의 수리 대상(O)으로 미리 찍어 둔다(다시 찍지 않게)
      .values({ docNo, branchId: c.branchId, consultationId, customerId: c.customerId, vehicleId: c.vehicleId!, insurance: c.insurance, insurer: c.insurer, claimNo: c.claimNo, inAt: now, keyTag: docNo,
        // 입고 점검 처음 값(대표 2026-12-01): 체크할 것이 남지 않게 남긴 물품 없음·보호 커버 씌움·점검 내용 확인·차량 이동 동의를 체크하고 받은 열쇠 1개. 다르면 직원이 고친다
        valuablesNone: true, coversOn: true, keyCount: 1, agreeChecked: true, agreeMove: true, advisorId: actorId, marks: consultMarks(c.damageZones) })
      .returning({ id: repairOrder.id });
    await tx.update(consultation).set({ result: "converted", updatedAt: now }).where(eq(consultation.id, consultationId));
    await writeAudit(tx, { actorId, action: "repair.create", entityType: "repair_order", entityId: docNo, after: { consult: c.docNo } });
    return { id: ro.id, created: true };
  });
  // 입고 전 확인에서 '보증 재작업'을 골랐으면 수리 건에 넘긴다(대표 2026-12-07). 실패해도 입고는 그대로
  const rw = await checkedRework(db, consultationId);
  if (rw) {
    const { setRework } = await import("./rework-store");
    const { rolesOf } = await import("@/modules/approval/line");
    await setRework(db, { id: actorId, roles: await rolesOf(db, actorId) }, made.id, rw, now).catch((e) => {
      if (!(e instanceof UserError)) throw e;
    });
  }
  // 업체 재접수 불량(메모 '불량N')이면 부적합 대책 보고서를 만든다(대표 2026-12-15). 보증 재작업이면 setRework 에서 이미 만듦
  const { ensureReworkNc } = await import("@/modules/quality/nc-rework");
  await ensureReworkNc(db, made.id, { actorId, now }).catch((e) => {
    if (!(e instanceof UserError)) throw e;
  });
  return made;
}

/** 상담 부위 → 입고 도면 O 표시(같은 부위·면·칸은 한 번) */
function consultMarks(zones: unknown): BodyMark[] {
  const seen = new Set<string>();
  return cleanMarks(zones)
    .map((m) => ({ part: m.part, view: m.view, cell: m.cell, kind: "O" as const }))
    .filter((m) => !seen.has(`${m.part}${m.view}${m.cell}`) && !!seen.add(`${m.part}${m.view}${m.cell}`));
}

async function roRow(db: Db, id: string) {
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, id));
  if (!r) throw new RepairError("없는 수리 건입니다");
  return r;
}

function mustBeOpen(r: { status: string; docNo: string }) {
  if (r.status !== "intake") throw new RepairError(`${r.docNo}${josa(r.docNo, "은")} 서명을 받아 입고 점검이 끝났습니다. 고치려면 '다시 점검'을 누르세요`);
}

export type IntakeInput = {
  mileage: number | null;
  vin?: string;
  colorCode?: string;
  /** 입고 때 수리 사양 확인(차마다 한 번). undefined면 묻지 않은 것 */
  vehOptions?: string[];
  bodyNotes: string[];
  warningLights: string;
  marks: unknown;
  valuables: string;
  valuablesNone: boolean;
  devices: string[];
  keyCount: number | null;
  keyTag: string;
  coversOn: boolean;
  parkSpot: string;
  delivered: boolean;
  driverName: string;
  intakeNote: string;
  agreeChecked: boolean;
  agreeMove: boolean;
  signerName: string;
};

/** 점검 내용 저장(서명 전 중간 저장). 주행거리·차대번호·색상 코드는 차량 기록에도 넣어 다음에 다시 묻지 않는다 */
export async function saveIntake(db: Db, actorId: string, id: string, input: IntakeInput, now = new Date()) {
  const r = await roRow(db, id);
  mustBeOpen(r);
  const [v] = await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId));
  // 차량의 주행거리가 이 수리 건에서 넣은 값이면, 이번 입력은 고치는 것이라 지난 기록과 비교하지 않는다
  const ownMileage = r.mileage != null && v.mileage === r.mileage;
  const hard = intakeHardIssues({ mileage: input.mileage, lastMileage: ownMileage ? null : v.mileage, keyCount: input.keyCount });
  if (hard.length) throw new RepairError(hard[0].msg);
  const vin = clean(input.vin);
  const color = clean(input.colorCode);
  const mileageChanged = input.mileage != null && input.mileage !== v.mileage;
  if ((mileageChanged && !ownMileage) || (vin && vin !== v.vin) || (color && color.toUpperCase() !== v.colorCode)) {
    await saveVehicle(db, actorId, v.customerId, { id: v.id, plateNo: v.plateNo, vin: vin ?? undefined, colorCode: color ?? undefined, mileage: ownMileage ? null : input.mileage }, seoulDate(now));
  }
  if (mileageChanged && ownMileage) await db.update(vehicle).set({ mileage: input.mileage, mileageOn: seoulDate(now), updatedAt: now }).where(eq(vehicle.id, v.id));
  if (input.vehOptions) {
    const options = input.vehOptions.filter(isVehicleOption);
    await db.update(vehicle).set({ options, optionsCheckedAt: now, updatedAt: now }).where(eq(vehicle.id, v.id));
    await writeAudit(db, { actorId, action: "vehicle.options_check", entityType: "vehicle", entityId: v.plateNo, before: { options: v.options }, after: { options, roId: id } });
  }
  const wb = await loadWorkBasis(db);
  const values = {
    mileage: input.mileage,
    // 목록은 설정 › 작업·검사 기준. 목록에서 뺀 값도 이미 저장된 것은 그대로 둔다
    bodyNotes: input.bodyNotes.filter((b) => wb.bodyNotes.includes(b) || (r.bodyNotes ?? []).includes(b)),
    warningLights: clean(input.warningLights),
    marks: cleanMarks(input.marks),
    // '남긴 물품 없음'은 처음부터 체크돼 있으므로(대표 2026-12-01), 물품을 적었으면 적은 쪽을 따른다
    valuables: clean(input.valuables),
    valuablesNone: input.valuablesNone && !clean(input.valuables),
    devices: input.devices.filter((d) => wb.devices.includes(d) || (r.devices ?? []).includes(d)),
    keyCount: input.keyCount,
    keyTag: clean(input.keyTag) ?? r.docNo,
    coversOn: input.coversOn,
    parkSpot: clean(input.parkSpot),
    delivered: input.delivered,
    driverName: input.delivered ? clean(input.driverName) : null,
    intakeNote: clean(input.intakeNote),
    agreeChecked: input.agreeChecked,
    agreeMove: input.agreeMove,
    signerName: clean(input.signerName),
    updatedAt: now,
  };
  await db.update(repairOrder).set(values).where(eq(repairOrder.id, id));
  await writeAudit(db, { actorId, action: "repair.intake_save", entityType: "repair_order", entityId: r.docNo, after: { mileage: values.mileage, marks: values.marks.length } });
}

/** 서명 받고 점검 마치기. 서버에서 다시 모두 확인한다 */
export async function signIntake(db: Db, actorId: string, id: string, input: IntakeInput & { signaturePng: Uint8Array | null; consentNow: boolean }, now = new Date()) {
  await saveIntake(db, actorId, id, input, now);
  const r = await roRow(db, id);
  const [v] = await db.select({ mileage: vehicle.mileage }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
  const photos = await db.select({ slot: roPhoto.slot }).from(roPhoto).where(and(eq(roPhoto.repairOrderId, id), isNull(roPhoto.damageId)));
  let consent = await consentState(db, r.customerId);
  const policy = await loadPolicy(db, seoulDate(now));
  // 설정에서 고객 서명 생략(정책값 intake.sign_skip=1, 기본)이면 서명 없이 마친다. 서명 그림이 오면 그래도 남긴다
  const signSkip = policy["intake.sign_skip"] === 1;
  const issues = intakeIssues(
    {
      mileage: r.mileage,
      photoSlots: photos.map((p) => p.slot),
      valuables: r.valuables ?? "",
      valuablesNone: r.valuablesNone,
      keyCount: r.keyCount,
      coversOn: r.coversOn,
      agreeChecked: r.agreeChecked,
      agreeMove: r.agreeMove,
      consentOk: consent.required || input.consentNow,
      signerName: r.signerName ?? "",
      signature: !!input.signaturePng?.length,
      delivered: r.delivered,
      driverName: r.driverName ?? "",
      lastMileage: null, // 저장하면서 이미 확인함(차량 기록이 지금 값으로 바뀜)
      signSkip,
    },
    policy["intake.min_photos"],
  );
  if (issues.length) throw new RepairError(`점검 내용은 저장했지만 아직 점검을 마칠 수 없습니다: ${issues.map((i) => i.msg).join(" / ")}`);
  const png = input.signaturePng?.length ? input.signaturePng : null;
  if (png && (sniffImage(png) !== "image/png" || png.length > 400_000)) throw new RepairError("서명 그림을 읽지 못했습니다. 서명란을 지우고 다시 받아 주세요");
  if (!consent.required && input.consentNow) {
    await changeConsent(db, actorId, r.customerId, { required: true, photo: consent.photo, marketing: consent.marketing, method: "visit", note: png ? `입고 점검 ${r.docNo}에서 서명` : `입고 점검 ${r.docNo}에서 확인(고객 서명 생략)` });
    consent = await consentState(db, r.customerId);
  }
  const path = png ? await storeFile(`ro/${r.docNo}`, png, "png") : null;
  await db.update(repairOrder).set({ status: "checked", signaturePath: path, signedAt: now, updatedAt: now }).where(eq(repairOrder.id, id));
  // 다시 점검으로 도면을 고쳤으면 있던 진단 줄을 새 도면에 맞추고, 처음이면 도면에서 줄을 만든다
  await syncDiagnosis(db, actorId, id, now);
  await seedDiagnosis(db, actorId, id);
  await notifyRole(db, "technician", `손상 진단 대기: ${r.docNo}`, `diag-${r.docNo}`, `/repairs/${id}#diagnosis`, { actorId });
  await writeAudit(db, { actorId, action: "repair.intake_signed", entityType: "repair_order", entityId: r.docNo, after: { signer: png ? r.signerName : null, signSkipped: !png, mileage: r.mileage, photos: photos.length, mileageNow: v?.mileage } });
}

/**
 * 서명 뒤에 고칠 것이 생겼을 때: 서명을 지우고 점검 중으로 되돌린다.
 * 고객이 견적을 승인하기 전(진단·견적 단계)까지 된다(대표 요청 2026-12-01). 다시 마치면 진단 줄이 새 도면에 맞춰지고,
 * 공장장이 진단을 다시 확인하면 견적도 진단에 맞춰진다. 작업을 시작한 뒤에는 입고 때 기록이라 고치지 않는다.
 */
export async function reopenIntake(db: Db, actorId: string, id: string, reason: string, now = new Date()) {
  const r = await roRow(db, id);
  if (r.status !== "checked" && r.status !== "estimating") throw new RepairError("입고 점검을 마친 뒤, 고객이 견적을 승인하기 전까지만 다시 점검할 수 있습니다");
  if (!reason.trim()) throw new RepairError("다시 점검하는 이유를 적어 주세요");
  await db.update(repairOrder).set({ status: "intake", signaturePath: null, signedAt: null, diagConfirmedBy: null, diagConfirmedAt: null, updatedAt: now }).where(eq(repairOrder.id, id));
  await writeAudit(db, { actorId, action: "repair.intake_reopen", entityType: "repair_order", entityId: r.docNo, before: { signedAt: r.signedAt, signaturePath: r.signaturePath }, after: { reason: reason.trim() } });
}

/** 사진 올리기. 방향 사진은 한 자리에 한 장(다시 올리면 바뀜), 근접·기타는 여러 장 */
export async function addPhoto(db: Db, actorId: string, id: string, slot: string, bytes: Uint8Array, meta: { width?: number; height?: number; note?: string } = {}) {
  const r = await roRow(db, id);
  // 부품대기 재입고(대표 2026-12-07): 작업 중이어도 다시 들어온 방문의 입고 사진은 따로(몇 번째 입고) 올린다
  const visit = visitNo(r.partsOut);
  if (!(visit > 1 && r.status === "working")) mustBeOpen(r);
  if (!isPhotoSlot(slot)) throw new RepairError("사진 자리를 다시 골라 주세요");
  if (!bytes.length) throw new RepairError("사진이 비어 있습니다");
  if (bytes.length > MAX_IMAGE_BYTES) throw new RepairError("사진이 너무 큽니다(6MB까지). 화면에서 다시 올리면 줄여서 보냅니다");
  const type = sniffImage(bytes);
  if (!type) throw new RepairError("사진 파일만 올릴 수 있습니다(JPG·PNG·WEBP)");
  const path = await storeFile(`ro/${r.docNo}`, bytes, IMAGE_TYPES[type]);
  await noteAppPhoto(db, path, bytes);
  const old = MULTI_SLOTS.includes(slot) ? [] : await db.select().from(roPhoto).where(and(eq(roPhoto.repairOrderId, id), eq(roPhoto.slot, slot), eq(roPhoto.visit, visit)));
  await db.insert(roPhoto).values({ repairOrderId: id, slot, path, width: meta.width ?? null, height: meta.height ?? null, bytes: bytes.length, note: clean(meta.note), takenBy: actorId, visit });
  for (const o of old) {
    await db.delete(roPhoto).where(eq(roPhoto.id, o.id));
    await removeStored(o.path);
  }
  await db.update(repairOrder).set({ updatedAt: new Date() }).where(eq(repairOrder.id, id));
  await writeAudit(db, { actorId, action: "repair.photo_add", entityType: "repair_order", entityId: r.docNo, after: { slot, bytes: bytes.length, replaced: old.length } });
}

export async function removePhoto(db: Db, actorId: string, photoId: string) {
  const [p] = await db.select().from(roPhoto).where(eq(roPhoto.id, photoId));
  if (!p) return;
  const r = await roRow(db, p.repairOrderId);
  const visit = visitNo(r.partsOut);
  if (!(visit > 1 && r.status === "working" && p.visit === visit)) mustBeOpen(r);
  await db.delete(roPhoto).where(eq(roPhoto.id, p.id));
  await removeStored(p.path);
  await writeAudit(db, { actorId, action: "repair.photo_remove", entityType: "repair_order", entityId: r.docNo, after: { slot: p.slot } });
}

/** 손상 부위(진단 줄)에 근접 사진 붙이기. 진단부터 출고 전까지, 줄마다 정책값(처음 6장)까지 */
const DAMAGE_PHOTO_STATUSES = ["checked", "estimating", "working", "inspecting"];
export async function addDamagePhoto(db: Db, actor: { id: string; roles: Role[] }, roId: string, damageId: string, bytes: Uint8Array, meta: { width?: number; height?: number } = {}) {
  if (!actor.roles.some((x) => DIAG_ROLES.includes(x) || x === "advisor")) throw new RepairError("손상 부위 사진은 기술자·공장장·상담원·대표가 붙입니다");
  const r = await roRow(db, roId);
  if (!DAMAGE_PHOTO_STATUSES.includes(r.status)) throw new RepairError(r.status === "intake" ? "입고 점검 중에는 '입고 사진'의 손상 부위 근접 자리에 올립니다" : `${r.docNo}${josa(r.docNo, "은")} 출고 단계라 사진을 더 붙이지 않습니다`);
  const [d] = await db.select().from(roDamage).where(and(eq(roDamage.id, damageId), eq(roDamage.repairOrderId, roId)));
  if (!d) throw new RepairError("없는 진단 줄입니다");
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(roPhoto).where(eq(roPhoto.damageId, damageId));
  const photoMax = (await loadPolicy(db))["diagnosis.damage_photo_max"];
  if (n >= photoMax) throw new RepairError(`손상 부위 사진은 ${photoMax}장까지입니다. 필요 없는 사진을 지우고 올리세요`);
  if (!bytes.length) throw new RepairError("사진이 비어 있습니다");
  if (bytes.length > MAX_IMAGE_BYTES) throw new RepairError("사진이 너무 큽니다(6MB까지). 화면에서 다시 올리면 줄여서 보냅니다");
  const type = sniffImage(bytes);
  if (!type) throw new RepairError("사진 파일만 올릴 수 있습니다(JPG·PNG·WEBP)");
  const path = await storeFile(`ro/${r.docNo}`, bytes, IMAGE_TYPES[type]);
  await noteAppPhoto(db, path, bytes);
  await db.insert(roPhoto).values({ repairOrderId: roId, slot: "close", damageId, path, width: meta.width ?? null, height: meta.height ?? null, bytes: bytes.length, takenBy: actor.id });
  await writeAudit(db, { actorId: actor.id, action: "repair.damage_photo_add", entityType: "repair_order", entityId: r.docNo, after: { part: d.part, bytes: bytes.length } });
}

export async function removeDamagePhoto(db: Db, actor: { id: string; roles: Role[] }, roId: string, path: string) {
  if (!actor.roles.some((x) => DIAG_ROLES.includes(x) || x === "advisor")) throw new RepairError("손상 부위 사진은 기술자·공장장·상담원·대표가 지웁니다");
  const [p] = await db.select().from(roPhoto).where(and(eq(roPhoto.repairOrderId, roId), eq(roPhoto.path, path)));
  if (!p?.damageId) return;
  const r = await roRow(db, p.repairOrderId);
  if (!DAMAGE_PHOTO_STATUSES.includes(r.status)) throw new RepairError(`${r.docNo}${josa(r.docNo, "은")} 출고 단계라 사진을 지우지 않습니다`);
  await db.delete(roPhoto).where(eq(roPhoto.id, p.id));
  await removeStored(p.path);
  await writeAudit(db, { actorId: actor.id, action: "repair.damage_photo_remove", entityType: "repair_order", entityId: r.docNo });
}

/** 손상 줄 사진(견적 그림에서 부위를 누르면 보여 준다) */
export async function listDamagePhotos(db: Db, roId: string) {
  const rows = await db.select({ damageId: roPhoto.damageId, path: roPhoto.path }).from(roPhoto).where(eq(roPhoto.repairOrderId, roId)).orderBy(asc(roPhoto.createdAt));
  return rows.filter((p): p is { damageId: string; path: string } => !!p.damageId);
}

/** 수리 건 한 건: 상담(불러온 값)·고객·차량·사진·담당 */
export async function getRepair(db: Db, id: string) {
  const r = await roRow(db, id);
  const [[c], [cu], [v], photos, [adv]] = await Promise.all([
    db.select().from(consultation).where(eq(consultation.id, r.consultationId)),
    db.select().from(customer).where(eq(customer.id, r.customerId)),
    db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId)),
    db.select().from(roPhoto).where(eq(roPhoto.repairOrderId, id)).orderBy(asc(roPhoto.createdAt)),
    r.advisorId ? db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, r.advisorId)) : Promise.resolve([]),
  ]);
  return {
    ...r,
    marks: cleanMarks(r.marks),
    consult: c,
    customer: { id: cu.id, name: cu.name, phone: cu.phoneMasked },
    vehicle: v,
    photos: photos.filter((p) => !p.damageId).map((p) => ({ ...p, slot: p.slot as PhotoSlot })),
    damagePhotos: photos.filter((p) => p.damageId).map((p) => ({ damageId: p.damageId!, path: p.path })),
    advisor: adv?.name ?? null,
    consent: await consentState(db, r.customerId),
    damages: await listDamage(db, id),
  };
}

/** 수리 건 목록. open=아직 출고 안 함 */
export async function listRepairs(db: Db, filter: "open" | "intake" | "checked" | "qc" | "all" = "open", limit = 100) {
  const where = filter === "intake" || filter === "checked" ? eq(repairOrder.status, filter) : filter === "qc" ? inArray(repairOrder.status, ["inspecting", "ready"]) : filter === "open" ? and(ne(repairOrder.status, "delivered"), ne(repairOrder.status, "cancelled")) : undefined;
  const rows = await db
    .select({
      id: repairOrder.id,
      branchId: repairOrder.branchId,
      docNo: repairOrder.docNo,
      status: repairOrder.status,
      inAt: repairOrder.inAt,
      signedAt: repairOrder.signedAt,
      insurance: repairOrder.insurance,
      customerName: customer.name,
      plateNo: vehicle.plateNo,
      model: vehicle.model,
      consultId: repairOrder.consultationId,
      partsOut: repairOrder.partsOut,
      noRepair: repairOrder.noRepair,
      /** 담당 상담원 이름(목록 '담당' 칸) */
      advisor: sql<string | null>`(select ${appUser.name} from ${appUser} where ${appUser.id} = ${repairOrder.advisorId})`,
      photos: sql<number>`(select count(*)::int from ${roPhoto} where ${roPhoto.repairOrderId} = ${repairOrder.id} and ${roPhoto.damageId} is null)`,
      damages: sql<number>`(select count(*)::int from ${roDamage} where ${roDamage.repairOrderId} = ${repairOrder.id})`,
      outAt: sql<Date | null>`(select max(${repairStatement.deliveredAt}) from ${repairStatement} where ${repairStatement.repairOrderId} = ${repairOrder.id})`.mapWith(repairStatement.deliveredAt),
    })
    .from(repairOrder)
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(where)
    .orderBy(desc(repairOrder.inAt))
    .limit(limit);
  return rows;
}

/** 상담 → 수리 건(상담 화면의 링크용) */
export async function repairsOfConsults(db: Db, consultIds: string[]) {
  if (!consultIds.length) return new Map<string, { id: string; docNo: string; status: string }>();
  const rows = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, consultId: repairOrder.consultationId }).from(repairOrder).where(inArray(repairOrder.consultationId, consultIds));
  return new Map(rows.map((r) => [r.consultId, r]));
}

// ── 손상 진단(STD-02 5절) ──
const DIAG_ROLES: Role[] = rolesFor("diag.write");
const CONFIRM_ROLES: Role[] = rolesFor("diag.confirm");

export type DamageInput = {
  id?: string;
  part: string;
  /** 고른 면과 그 면의 3×3 칸(body-map.ts). 비우면 부위 전체 */
  view?: string;
  cells?: number[];
  /** 세부 부위(SUB_PARTS 중 하나 또는 직접 적음) */
  subPart?: string;
  kind: string;
  sizeCm: number | null;
  depthMm: number | null;
  paintLayer: string;
  crease: boolean;
  broken: boolean;
  structural: boolean;
  /** 비우면 기준표 제안을 쓴다 */
  method?: string;
  /** 할 작업 체크(works.ts). 주면 수리 방법·도장 범위·함께 탈부착을 여기서 정한다(대표 2026-12-12). 결정(외주·수리 안 함)이면 무시 */
  works?: string[];
  methodReason?: string;
  /** 안 주면 차량 수리 사양으로 판단 */
  calibrate?: boolean;
  /** 도장 범위 full(한판)·part(부분 도장), 안쪽(내판) 도장, 탈부착 함께 */
  paintScope?: string;
  innerPanel?: boolean;
  withDetach?: boolean;
  note?: string;
  /** 이 줄이 맡은 테크베이 요청 번호(요N). 안 주면 그대로 둔다 */
  reqNos?: number[];
};

function mustDiagnose(r: { status: string; docNo: string }) {
  if (r.status !== "checked") throw new RepairError(r.status === "intake" ? "입고 점검(고객 서명)을 마친 뒤에 진단합니다" : `${r.docNo}${josa(r.docNo, "은")} 진단을 확인해 견적으로 넘겼습니다. 고치려면 공장장이 '진단 다시 열기'를 누릅니다`);
}

/** 입고 도면 O 표시를 부위별로 묶는다: 부위 → 처음 찍은 면과 그 면의 칸들 */
function markedParts(marks: unknown) {
  const o = cleanMarks(marks).filter((m) => m.kind === "O");
  const out = new Map<string, { view: string; cells: number[] }>();
  for (const part of new Set(o.map((m) => m.part))) {
    const view = o.find((m) => m.part === part)!.view;
    out.set(part, { view, cells: cleanCells(o.filter((m) => m.part === part && m.view === view).map((m) => m.cell)) });
  }
  return out;
}

/** 도면에서 새 진단 줄 만들기(상담에서 찍은 손상 종류·차량 사양으로 첫 값을 채운다) */
async function insertMarkedLines(db: Db, actorId: string, r: { id: string; consultationId: string; vehicleId: string }, parts: [string, { view: string; cells: number[] }][], startSeq: number) {
  if (!parts.length) return 0;
  const [c] = await db.select({ damageTypes: consultation.damageTypes, zones: consultation.damageZones }).from(consultation).where(eq(consultation.id, r.consultationId));
  const [v] = await db.select({ options: vehicle.options }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
  const kind = c?.damageTypes.includes("찌그러짐") || !c?.damageTypes.includes("긁힘") ? "D" : "S";
  let seq = startSeq;
  for (const [part, { view, cells }] of parts) {
    // 상담에서 그 부위에 찍은 손상 종류가 있으면 그것(휠 긁힘은 긁힘), 없으면 상담 손상 유형으로
    const z = cleanMarks(c?.zones ?? []).find((m) => m.part === part);
    const k = z ? (z.kind === "W" ? "S" : z.kind) : kind;
    const s = suggestMethod({ kind: k, paintLayer: "none", crease: false, broken: false, structural: false, sizeCm: null });
    await db.insert(roDamage).values({ repairOrderId: r.id, seq: ++seq, part, view, cells, kind: k, method: s.method, suggested: s.method, calibrate: !!needsCalibration(part, v?.options ?? []), note: "입고 도면에서 불러옴", fromIntake: true, createdBy: actorId });
  }
  return parts.length;
}

type CarRow = { options: string[] | null; bodyType: string | null; model: string | null } | undefined;
/** 테크베이 요청 한 줄 → 진단 줄(부위마다). 요청 방법(판금+도장·도장만·교환)을 그대로 쓰고 기준표 제안과 다르면 사유를 남긴다 */
const worksOrNull = (ws: string[]) => (ws.length ? ws : null);

async function insertTechbayLine(db: Db, actorId: string, roId: string, l: { no: number; text: string; items: LineItem[]; method: OurMethod | null }, v: CarRow, marked: Map<string, { view: string; cells: number[] }>, seq: number) {
  for (const it of l.items) {
    const k = it.kind === "W" ? "S" : it.kind;
    const s = suggestMethod({ kind: k, paintLayer: "none", crease: false, broken: false, structural: false, sizeCm: null });
    // 판금만(도장 없이)은 수리 방법 판금·도장에 작업 칸을 판금(+탈부착)만 둔다(대표 2026-12-24)
    const sd = sheetDamage(l.method);
    const method = sd.method ?? s.method;
    // 입고 도면에서 그 부위를 옮겨 찍었으면 그 자리, 아니면 대표 면 가운데
    // '조수석 앞 범퍼'처럼 좌우 없는 부위에 쪽이 붙으면 그쪽 칸(대표 2026-12-10)
    const basis = await loadBasis(db);
    const home = viewsOf(it.part, bodyOf(v, basis.bodyWords))[0] ?? null;
    const at = marked.get(it.part) ?? { view: home, cells: [home ? sideCell(home, it.side) : 4] };
    // 세부 부위는 '다른 말 → 표준 말' 표로 그 부위의 표준 이름으로(테크베이 '가니시'·'상부 커버' 등, 대표 2026-12-17)
    const sub = it.sub ? standardSubName(it.part, it.sub, await loadAliases(db), subPartsOf(await loadSubParts(db), it.part)) : null;
    await db.insert(roDamage).values({
      repairOrderId: roId,
      seq: ++seq,
      part: it.part,
      view: at.view,
      cells: at.view ? at.cells : [],
      // 작은 부품(가니시·트림 등)·부분 도장·내판·재조립은 요청 글에서 읽은 대로(대표 2026-12-01)
      subPart: sub || null,
      paintScope: it.scope === "part" ? "part" : "full",
      innerPanel: !!it.inner,
      withDetach: !!it.detach,
      // 할 작업(대표 2026-12-12): 요청 방법에서. 작은 부품(가니시·스키드플레이트 등) 교환은 도장 없이 탈부착·교환. 견적이 생기면 견적 줄대로 다시 맞춘다
      works: worksOrNull(worksFromMethod({ method, paintScope: it.scope === "part" ? "part" : "full", withDetach: !!it.detach }, !!smallPartOf(it.sub, basis.calc)).filter((w) => !sd.noPaint || (w !== "paint" && w !== "spot"))),
      kind: k,
      method,
      suggested: s.method,
      methodReason: method !== s.method ? TECHBAY_METHOD_REASON : null,
      calibrate: !!needsCalibration(it.part, v?.options ?? []),
      // 요청 방법을 못 읽은 채 확인된 예전 주문: 기준표 제안을 넣되 확인하라고 적는다(지금은 입고 전 확인에서 직원이 고른다)
      // 대표 2026-12-06: '실제 손상을 보고 크기·도장 손상을 고치세요' 문구 삭제
      note: `테크베이 요청 ${l.no}번: ${l.text}${l.method ? "" : " — 요청 방법을 읽지 못해 기준표 제안을 넣었습니다. 수리 방법을 확인하세요"}`,
      // 요청 번호(요N)를 칸에 남긴다: 번호를 부위 차례로 다시 매겨도 어느 요청에서 왔는지 잃지 않게(대표 2026-12-06)
      reqNos: [l.no],
      createdBy: actorId,
    });
  }
  return seq;
}

/** 진단에 들어가지 않은 테크베이 판금·도장·교환 요청 줄(기타 요구로 두었거나 부위를 못 알아본 줄) */
export async function techbayGapsOf(db: Db, roId: string) {
  const r = await roRow(db, roId);
  const [v] = await db.select({ options: vehicle.options, bodyType: vehicle.bodyType, modelBody: vehicle.modelBody, model: vehicle.model, maker: vehicle.maker }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
  return techbayGaps(db, r.consultationId, bodyOf(v, (await loadBasis(db)).bodyWords), await coveredReqs(db, roId));
}

/** 진단 줄이 맡은 요청 번호들. 요청 번호가 붙은 줄이 하나도 없으면(번호 사슬 전 기록) null = 예전처럼 '진단 줄로 넣음' 기록으로 본다 */
export async function coveredReqs(db: Db, roId: string): Promise<Set<number> | undefined> {
  const rows = await db.select({ reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId));
  const all = rows.flatMap((r) => r.reqNos ?? []);
  return all.length ? new Set(all) : undefined;
}

/**
 * 빠진 요청 줄 정리(진단 단계): add = 다시 풀어 진단 줄로 넣기, keep = 기타 요구 맞음(또는 직접 넣음)으로 닫기.
 * 이미 입고된 건도 이것으로 고친다(대표 질문 2026-12-01, RO-2612-0005)
 */
export async function settleTechbayGap(db: Db, actor: { id: string; roles: Role[] }, roId: string, no: number, mode: "add" | "keep" | "link", damageId?: string) {
  if (!actor.roles.some((x) => DIAG_ROLES.includes(x))) throw new RepairError("손상 진단은 기술자·공장장·대표가 합니다");
  const r = await roRow(db, roId);
  mustDiagnose(r);
  const [v] = await db.select({ options: vehicle.options, bodyType: vehicle.bodyType, modelBody: vehicle.modelBody, model: vehicle.model, maker: vehicle.maker }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
  const g = (await techbayGaps(db, r.consultationId, bodyOf(v, (await loadBasis(db)).bodyWords), await coveredReqs(db, roId))).find((x) => x.no === no);
  if (!g) throw new RepairError(`테크베이 요청 ${no}번 줄은 이미 정리했습니다`);
  // 이미 있는 진단 줄에 맡기기(대표 2026-12-28 51루1411 요7): 그 줄의 '맡은 요청'에 이 요청 번호를 더한다.
  // 그 진단 번호에 넣은 견적 줄·공정 칸이 진행표·결과보고서에서 이 요청으로 이어진다
  if (mode === "link") {
    const [d] = damageId ? await db.select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part, subPart: roDamage.subPart, reqNos: roDamage.reqNos }).from(roDamage).where(and(eq(roDamage.id, damageId), eq(roDamage.repairOrderId, roId))) : [];
    if (!d) throw new RepairError("이 요청을 맡길 진단 번호를 고르세요");
    const reqNos = [...new Set([...(d.reqNos ?? []), no])].sort((a, b) => a - b);
    await db.update(roDamage).set({ reqNos, updatedAt: new Date() }).where(eq(roDamage.id, d.id));
    await writeAudit(db, { actorId: actor.id, action: "repair.techbay_link", entityType: "repair_order", entityId: r.docNo, after: { no, text: g.text, damage: d.seq, reqNos } });
    return d.seq;
  }
  if (mode === "keep") {
    await settleTechbayLine(db, r.consultationId, no, { kept: true }, bodyOf(v, (await loadBasis(db)).bodyWords));
    await writeAudit(db, { actorId: actor.id, action: "repair.techbay_keep", entityType: "repair_order", entityId: r.docNo, after: { no, text: g.text } });
    return 0;
  }
  if (!g.items.length || g.why) throw new RepairError(`테크베이 요청 ${no}번 줄은 부위를 다 알아보지 못했습니다(${g.why}). 아래 '+ 손상 부위 넣기'로 직접 넣은 뒤 '직접 넣음·기타 요구 맞음'을 누르세요`);
  const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${roDamage.seq}), 0)::int` }).from(roDamage).where(eq(roDamage.repairOrderId, roId));
  const seq = await insertTechbayLine(db, actor.id, roId, g, v, markedParts(r.marks), n);
  await settleTechbayLine(db, r.consultationId, no, { items: g.items, method: g.method }, bodyOf(v, (await loadBasis(db)).bodyWords));
  await writeAudit(db, { actorId: actor.id, action: "repair.techbay_add", entityType: "repair_order", entityId: r.docNo, after: { no, parts: g.items.map((i) => i.part), method: g.method } });
  return seq - n;
}

/** 입고 도면의 수리 대상(O) 표시를 진단 줄로 옮긴다(다시 적지 않게). 이미 줄이 있으면 하지 않는다 */
export async function seedDiagnosis(db: Db, actorId: string, id: string) {
  const r = await roRow(db, id);
  const [has] = await db.select({ id: roDamage.id }).from(roDamage).where(eq(roDamage.repairOrderId, id)).limit(1);
  if (has) return 0;
  // 테크베이 주문을 입고 전에 확인했으면 요청 한 줄마다 진단 줄을 따로 만든다(같은 부위에 요청이 둘이면 줄도 둘).
  // 업체 요청이라 '다시 점검'으로 도면을 고쳐도 지우지 않는다(fromIntake 아님)
  const marked = markedParts(r.marks);
  const tb = await checkedLines(db, r.consultationId);
  let seq = 0;
  const done = new Set<string>();
  if (tb?.length) {
    const [v] = await db.select({ options: vehicle.options, bodyType: vehicle.bodyType, modelBody: vehicle.modelBody, model: vehicle.model, maker: vehicle.maker }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
    for (const l of tb) {
      if (l.skip) continue;
      l.items.forEach((it) => done.add(it.part));
      seq = await insertTechbayLine(db, actorId, id, l, v, marked, seq);
    }
  }
  // 같은 부위에 찍은 O 표시들은 한 줄로 묶고, 처음 찍은 면의 칸들을 위치로 옮긴다
  const n = seq + (await insertMarkedLines(db, actorId, r, [...marked].filter(([p]) => !done.has(p)), seq));
  // 번호는 요청 글·도면 순서가 아니라 설정 › 견적 기준의 부위 차례로(대표 2026-12-04)
  if (n > 1) await renumberDamages(db, id);
  return n;
}

/**
 * '다시 점검'으로 도면을 고친 뒤 다시 서명할 때, 이미 있는 진단 줄을 새 도면에 맞춘다.
 * 도면에서 불러온 줄: 도면에서 뺀 부위는 지우고(붙인 사진도), 남은 부위는 새로 찍은 면·칸으로 바꾼다(잰 값은 둔다).
 * 새로 찍은 부위는 줄을 더한다. 기술자가 진단에서 직접 더한 줄은 그대로 둔다.
 */
export async function syncDiagnosis(db: Db, actorId: string, id: string, now = new Date()) {
  const r = await roRow(db, id);
  const lines = await listDamage(db, id);
  if (!lines.length) return { removed: [] as string[], moved: [] as string[], added: 0 };
  const marked = markedParts(r.marks);
  const removed: string[] = [];
  const moved: string[] = [];
  for (const d of lines.filter((l) => l.fromIntake)) {
    const m = marked.get(d.part);
    if (!m) {
      for (const p of await db.select().from(roPhoto).where(eq(roPhoto.damageId, d.id))) {
        await db.delete(roPhoto).where(eq(roPhoto.id, p.id));
        await removeStored(p.path);
      }
      await db.delete(roDamage).where(eq(roDamage.id, d.id));
      removed.push(d.part);
    } else if (m.view !== d.view || m.cells.join() !== d.cells.join()) {
      await db.update(roDamage).set({ view: m.view, cells: m.cells, updatedAt: now }).where(eq(roDamage.id, d.id));
      moved.push(d.part);
    }
  }
  const have = new Set(lines.filter((l) => !removed.includes(l.part) || !l.fromIntake).map((l) => l.part));
  const fresh = [...marked].filter(([part]) => !have.has(part));
  const kept = lines.filter((l) => !(l.fromIntake && removed.includes(l.part)));
  // 남은 줄 번호를 1부터 다시 매기고 새 줄을 뒤에 붙인다
  for (const [i, l] of kept.entries()) if (l.seq !== i + 1) await db.update(roDamage).set({ seq: i + 1 }).where(eq(roDamage.id, l.id));
  const added = await insertMarkedLines(db, actorId, r, fresh, kept.length);
  if (removed.length || moved.length || added) await writeAudit(db, { actorId, action: "repair.diagnosis_sync", entityType: "repair_order", entityId: r.docNo, after: { removed, moved, added: fresh.map(([p]) => p) } });
  return { removed, moved, added };
}

export async function saveDamage(db: Db, actor: { id: string; roles: Role[] }, roId: string, input: DamageInput, now = new Date()) {
  if (!actor.roles.some((x) => DIAG_ROLES.includes(x))) throw new RepairError("손상 진단은 기술자·공장장·대표가 합니다");
  const r = await roRow(db, roId);
  mustDiagnose(r);
  if (!BODY_PARTS.some((b) => b.id === input.part)) throw new RepairError("부위를 골라 주세요 — 차 그림에서 손상된 곳을 누릅니다");
  // 면·칸은 그 부위가 실제로 그 면에 있을 때만 남긴다(없으면 부위 전체)
  const view = input.view && isView(input.view) && shapeOf(input.view, input.part) ? input.view : null;
  const cells = view ? cleanCells(input.cells ?? []) : [];
  if (!(input.kind in DAMAGE_KINDS)) throw new RepairError("손상 종류를 골라 주세요");
  if (!isPaintLayer(input.paintLayer)) throw new RepairError("도장 손상 범위를 골라 주세요");
  if (input.sizeCm != null && (input.sizeCm < 0 || input.sizeCm > 500)) throw new RepairError("크기는 0~500cm로 적어 주세요");
  const s = suggestMethod({ kind: input.kind, paintLayer: input.paintLayer as PaintLayer, crease: input.crease, broken: input.broken, structural: input.structural, sizeCm: input.sizeCm });
  // 작업 체크가 있으면 작업에서 방법을 정하고(결정이 아닐 때), 없으면 고른 방법이나 기준표 제안
  const decided = input.method === "outsource" || input.method === "none";
  const ws = !decided && input.works ? tidyWorks(input.works) : [];
  const fromWorks = ws.length ? methodOfWorks(ws) : null;
  const method: Method = fromWorks ? fromWorks.method : input.method && isMethod(input.method) ? input.method : s.method;
  const reason = clean(input.methodReason);
  if (method !== s.method && !reason) throw new RepairError(`기준표 제안(${methodName(s.method)})과 다른 방법을 골랐습니다. 사유를 적어 주세요`);
  const [v] = await db.select({ options: vehicle.options }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
  const values = {
    part: input.part,
    view,
    cells: cells.length >= 9 ? [] : cells,
    subPart: clean(input.subPart)?.slice(0, 40) ?? null,
    kind: input.kind,
    sizeCm: input.sizeCm,
    depthMm: input.depthMm,
    paintLayer: input.paintLayer,
    crease: input.crease,
    broken: input.broken,
    structural: input.structural,
    method,
    suggested: s.method,
    methodReason: method === s.method ? null : reason,
    calibrate: input.calibrate ?? !!needsCalibration(input.part, v?.options ?? []),
    paintScope: fromWorks ? fromWorks.paintScope : input.paintScope === "part" ? "part" : "full",
    innerPanel: !!input.innerPanel,
    withDetach: fromWorks ? fromWorks.withDetach : !!input.withDetach,
    // 작업 칸: 체크했으면 그대로, 결정이면 비움, 체크 칸이 없던 양식(예전·자동)은 그대로 둔다
    ...(fromWorks ? { works: ws } : decided || input.works ? { works: null } : {}),
    note: clean(input.note),
    ...(input.reqNos ? { reqNos: [...new Set(input.reqNos)].sort((a, b) => a - b).slice(0, 30) } : {}),
    // 사람이 저장했으니 이제 진단한 값이다('진단 전' 딱지가 빠지고 종류·도장 손상·정도가 보인다)
    checkedAt: now,
    updatedAt: now,
  };
  if (input.id) {
    const [old] = await db.select().from(roDamage).where(and(eq(roDamage.id, input.id), eq(roDamage.repairOrderId, roId)));
    if (!old) throw new RepairError("없는 진단 줄입니다");
    await db.update(roDamage).set(values).where(eq(roDamage.id, input.id));
  } else {
    const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${roDamage.seq}), 0)::int` }).from(roDamage).where(eq(roDamage.repairOrderId, roId));
    await db.insert(roDamage).values({ ...values, repairOrderId: roId, seq: n + 1, createdBy: actor.id });
  }
  await db.update(repairOrder).set({ diagnosedBy: actor.id, diagnosedAt: now, updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: "repair.damage_save", entityType: "repair_order", entityId: r.docNo, after: { part: input.part, method, suggested: s.method, ...(fromWorks ? { works: ws } : {}) } });
}

export async function removeDamage(db: Db, actor: { id: string; roles: Role[] }, roId: string, damageId: string) {
  if (!actor.roles.some((x) => DIAG_ROLES.includes(x))) throw new RepairError("손상 진단은 기술자·공장장·대표가 합니다");
  const r = await roRow(db, roId);
  mustDiagnose(r);
  const [d] = await db.select().from(roDamage).where(and(eq(roDamage.id, damageId), eq(roDamage.repairOrderId, roId)));
  if (!d) return;
  // 줄에 붙인 사진도 함께 지운다
  for (const p of await db.select().from(roPhoto).where(eq(roPhoto.damageId, damageId))) {
    await db.delete(roPhoto).where(eq(roPhoto.id, p.id));
    await removeStored(p.path);
  }
  await db.delete(roDamage).where(eq(roDamage.id, damageId));
  await writeAudit(db, { actorId: actor.id, action: "repair.damage_remove", entityType: "repair_order", entityId: r.docNo, after: { part: d.part } });
}

export const listDamage = (db: Db, roId: string) => db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));

/** 공장장 확인 → 견적 대기. 빠진 것이 있으면 막는다 */
export async function confirmDiagnosis(db: Db, actor: { id: string; roles: Role[] }, roId: string, note: string, now = new Date(), auto?: "techbay") {
  // auto: 간소화 '테크베이 주문 한 번에 견적'(대표 2026-12-03). 업체 주문은 작업 항목이 정해져 있어 확인을 앱이 대신하고, 누가 눌렀는지·자동이었음을 남긴다
  if (!auto && !actor.roles.some((x) => CONFIRM_ROLES.includes(x))) throw new RepairError("진단 확인은 공장장(또는 대표)이 합니다");
  const r = await roRow(db, roId);
  mustDiagnose(r);
  const lines = await listDamage(db, roId);
  const issues = diagnosisIssues(lines);
  // 테크베이 판금·도장 요청 줄이 진단에 빠져 있으면 확인하지 않는다(빠뜨리지 않게, 대표 2026-12-01)
  for (const g of await techbayGapsOf(db, roId)) issues.push({ field: "lines", msg: `테크베이 요청 ${g.no}번(${g.text})이 진단에 없습니다. 진단 위 '확인 필요' 칸에서 넣거나 기타 요구로 닫으세요` });
  if (issues.length) throw new RepairError(issues.map((i) => i.msg).join(" / "));
  await db.update(repairOrder).set({ status: "estimating", diagConfirmedBy: actor.id, diagConfirmedAt: now, diagNote: clean(note), updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: auto ? "repair.diagnosis_auto" : "repair.diagnosis_confirm", entityType: "repair_order", entityId: r.docNo, after: { lines: lines.map((l) => `${partLabel(l.part)}:${l.method}`), ...(auto ? { auto } : {}) } });
  await notifyRole(db, "advisor", `견적 작성: ${r.docNo} 진단 확인됨`, `est-${r.docNo}`, `/repairs/${roId}`, { actorId: actor.id });
  // 요청 항목 번호 사슬 점검(알림만, 대표 2026-12-06)
  await notifyLinkIssues(db, roId, r.docNo, "diag", now);
}

/**
 * 진단을 다시 연다(견적 단계, 또는 고객 승인 뒤 작업 단계에서도: 대표 요청 2026-12-01).
 * 고쳐서 다시 확인하면 견적이 진단에 맞춰지고(작업 단계였으면 변경 견적 새 차수), 고객에게 다시 승인받는다.
 * 그동안 이미 승인한 공정은 계속할 수 있다. 검사를 시작한 뒤에는 열지 않는다.
 */
export async function reopenDiagnosis(db: Db, actor: { id: string; roles: Role[] }, roId: string, now = new Date()) {
  if (!actor.roles.some((x) => CONFIRM_ROLES.includes(x))) throw new RepairError("진단 다시 열기는 공장장(또는 대표)이 합니다");
  const r = await roRow(db, roId);
  if (r.status !== "estimating" && r.status !== "working") throw new RepairError("견적·작업 단계에서만 진단을 다시 열 수 있습니다(검사를 시작한 뒤에는 검사에서 재작업으로)");
  await db.update(repairOrder).set({ status: "checked", diagConfirmedBy: null, diagConfirmedAt: null, updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: "repair.diagnosis_reopen", entityType: "repair_order", entityId: r.docNo, before: { status: r.status } });
}
