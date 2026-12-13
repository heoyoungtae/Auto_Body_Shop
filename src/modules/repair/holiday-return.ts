// 테크베이 휴일 반납 위치 서버 쪽(대표 2026-12-14). 규칙은 holiday-return-rules.ts, 기준은 설정 › 작업장 태블릿 '휴일 반납'.
// 우리 앱에만 적는다(상품화 앱에 반납 위치 기능이 없음). 상품화 완료 뒤에도 적을 수 있다(완료를 먼저 누르고 주차하는 날을 위해). 출고·취소 차는 못 고친다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { consultation, repairOrder, workReport } from "@/db/schema";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { closedReason } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { UserError } from "@/modules/platform/errors";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { seoulDate } from "@/modules/platform/time";
import { techbayOrderOfRo } from "./item-link-store";
import { loadTablet } from "./tablet";
import { normSpot, returnAsked, returnGaps, returnKind, type ReturnCfg, type ReturnSpot } from "./holiday-return-rules";
import { mayReport } from "./work-report";

type Actor = { id: string; roles: Role[] };

/** 결과보고서 창 '반납 위치' 줄 재료. asked=false 면 줄을 안 보임 */
export type ReturnView = { asked: boolean; closedToday: string | null; kind: "holiday" | "business"; ret: ReturnSpot; cfg: ReturnCfg; gaps: string[] };

export async function loadReturn(db: Db, roId: string, now = new Date()): Promise<ReturnView> {
  const cfg = (await loadTablet(db)).ret;
  const [o, [row], [ro], cal] = await Promise.all([
    techbayOrderOfRo(db, roId),
    db.select({ ret: workReport.ret }).from(workReport).where(eq(workReport.repairOrderId, roId)),
    db.select({ needs: consultation.needs }).from(repairOrder).innerJoin(consultation, eq(consultation.id, repairOrder.consultationId)).where(eq(repairOrder.id, roId)),
    loadShopCalendar(db),
  ]);
  const memo = String((o?.payload as { memo?: unknown } | null)?.memo ?? "");
  const asked = !!o && returnAsked(cfg, `${memo}\n${ro?.needs ?? ""}`);
  const closedToday = closedReason(cal, seoulDate(now));
  const ret = row?.ret ?? {};
  return { asked, closedToday, kind: returnKind(ret, closedToday), ret, cfg, gaps: asked ? returnGaps(cfg, ret, closedToday) : [] };
}

async function assertEditable(db: Db, actor: Actor, roId: string) {
  if (!mayReport(actor)) throw new UserError("반납 위치는 작업자·공장장이 적습니다");
  const [ro] = await db.select({ status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!ro) throw new UserError("수리 건을 찾지 못했습니다");
  if (ro.status === "delivered" || ro.status === "cancelled") throw new UserError("출고·취소된 수리 건이라 반납 위치를 고칠 수 없습니다");
  if (!(await techbayOrderOfRo(db, roId))) throw new UserError("테크베이 상품화 주문이 이어진 차가 아닙니다");
}

/** 결과보고서 줄이 아직 없으면 만든다(반납 위치만 먼저 적을 때) */
async function rowOf(db: Db, roId: string) {
  const [row] = await db.select({ ret: workReport.ret }).from(workReport).where(eq(workReport.repairOrderId, roId));
  if (row) return row;
  await db.insert(workReport).values({ repairOrderId: roId, items: [], version: 0 }).onConflictDoNothing();
  return { ret: null };
}

/** 반납 종류·구역·상세 위치 저장(사진은 따로). 결과보고서 판 번호(version)는 건드리지 않는다(상품화 앱 보내기와 상관없음) */
export async function saveReturn(db: Db, actor: Actor, by: string, roId: string, input: { kind: "holiday" | "business"; zone: string; spot: string }, now = new Date()) {
  await assertEditable(db, actor, roId);
  const row = await rowOf(db, roId);
  const before = row.ret ?? {};
  const next: ReturnSpot = { ...before, kind: input.kind === "holiday" ? "holiday" : "business", zone: input.zone.trim().slice(0, 20), spot: normSpot(input.spot), by, at: now.toISOString() };
  await db.update(workReport).set({ ret: next }).where(eq(workReport.repairOrderId, roId));
  await writeAudit(db, { actorId: actor.id, action: "work.return_spot", entityType: "repair_order", entityId: roId, before: { kind: before.kind, zone: before.zone, spot: before.spot }, after: { kind: next.kind, zone: next.zone, spot: next.spot, by } });
  return next;
}

/** 차량 사진 더하기. 찍으면 '휴일 반납'으로 본다(사진은 휴일 반납 때만 받음) */
export async function addReturnPhoto(db: Db, actor: Actor, by: string, roId: string, bytes: Uint8Array, now = new Date()) {
  await assertEditable(db, actor, roId);
  const img = sniffImage(bytes);
  if (!img) throw new UserError("사진(JPG·PNG·WEBP)만 올립니다");
  if (bytes.length > MAX_IMAGE_BYTES) throw new UserError("사진이 너무 큽니다(6MB까지)");
  await rowOf(db, roId);
  const path = await storeFile(`report/${roId}`, bytes, IMAGE_TYPES[img]);
  // 다른 사람이 동시에 더해도 안 겹치게 마지막 값에 덧붙인다
  const [row] = await db.select({ ret: workReport.ret }).from(workReport).where(eq(workReport.repairOrderId, roId));
  const cur = row?.ret ?? {};
  await db
    .update(workReport)
    .set({ ret: { ...cur, kind: "holiday", photos: [...(cur.photos ?? []), { path, at: now.toISOString(), by }] } })
    .where(eq(workReport.repairOrderId, roId));
  await writeAudit(db, { actorId: actor.id, action: "work.return_photo", entityType: "repair_order", entityId: roId, after: { path, by } });
  return { path };
}

/** 차량 사진 빼기(화면에서 확인 창을 거침) */
export async function removeReturnPhoto(db: Db, actor: Actor, by: string, roId: string, path: string) {
  await assertEditable(db, actor, roId);
  const [row] = await db.select({ ret: workReport.ret }).from(workReport).where(eq(workReport.repairOrderId, roId));
  const cur = row?.ret ?? {};
  if (!(cur.photos ?? []).some((p) => p.path === path)) throw new UserError("사진을 찾지 못했습니다");
  await db
    .update(workReport)
    .set({ ret: { ...cur, photos: (cur.photos ?? []).filter((p) => p.path !== path) } })
    .where(eq(workReport.repairOrderId, roId));
  await removeStored(path);
  await writeAudit(db, { actorId: actor.id, action: "work.return_photo_remove", entityType: "repair_order", entityId: roId, before: { path }, after: { by } });
}
