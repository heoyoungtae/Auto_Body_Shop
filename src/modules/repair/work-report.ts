// 작업장 결과보고서 서버 쪽(대표 2026-12-10). 수리 건마다 한 장. 테크베이 차는 상품화 요청 줄, 일반 고객 차는 진단 부위가 항목.
// 처음 열 때 상품화 앱에서 읽어 둔 결과·특이사항을 미리 채운다. 사진·동영상은 찍는 대로 하나씩 더한다(동시에 올려도 안 겹침).
// 상품화 앱으로 보내기는 설정 › 작업장 태블릿 '상품화 앱으로 결과보고서 보내기'(처음 끔)가 켜져 있을 때 저장하면 보낼 차례(queued)로 표시한다.
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { repairOrder, roDamage, vehicle, workReport, type WorkReportItem } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { partLabel } from "./body-map";
import { techbayOrderOfRo } from "./item-link-store";
import { loadTablet } from "./tablet";
import { isVideoBytes, MAX_VIDEO_BYTES, mergeEdits, mergeSource, type ReportEdit } from "./work-report-rules";

type Actor = { id: string; roles: Role[] };
type LiveItem = { hashId?: string; type?: string; content: string; result?: string; memo?: string };
type ReqLine = { no: number; text: string; skip?: boolean; ext?: string };

const toResult = (r: string | undefined) => (!r ? "" : /부품|pending/i.test(r) ? "pending" : /불가|impossib|unable|fail/i.test(r) ? "fail" : /완료|complet|done|finish/i.test(r) ? "done" : "");

export const mayReport = (a: Actor) => can(a, "work.do") || can(a, "work.assign");

/** 항목 원본: 테크베이 = 확인한 요청 줄(상품화 앱 결과 미리 채움), 일반 = 진단 부위 */
async function sourceItems(db: Db, roId: string): Promise<{ techbay: boolean; items: WorkReportItem[] }> {
  const o = await techbayOrderOfRo(db, roId);
  if (o) {
    const lines = ((o.checked as { lines?: ReqLine[] } | null)?.lines ?? []).filter((l) => !l.skip);
    const live = ((o.payload as { live?: { report?: { items?: LiveItem[] } } } | null)?.live?.report?.items ?? []) as LiveItem[];
    const fromLines = lines.map((l) => {
      const m = live.find((x) => (l.ext && x.hashId === l.ext) || x.content.trim() === l.text.trim());
      return { key: `req:${l.no}`, no: l.no, type: m?.type ?? "", content: l.text, result: toResult(m?.result), memo: m?.memo ?? "", media: [] };
    });
    // 확인한 줄이 없으면 상품화 앱 항목 그대로
    const items = fromLines.length ? fromLines : live.map((x, i) => ({ key: `sp:${x.hashId ?? i}`, no: i + 1, type: x.type ?? "", content: x.content, result: toResult(x.result), memo: x.memo ?? "", media: [] }));
    return { techbay: true, items };
  }
  const ds = await db.select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part, subPart: roDamage.subPart }).from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  return { techbay: false, items: ds.map((d) => ({ key: `dmg:${d.id}`, no: d.seq, type: "", content: [partLabel(d.part), d.subPart].filter(Boolean).join(" "), result: "", memo: "", media: [] })) };
}

export type WorkReportView = { roId: string; plate: string; techbay: boolean; version: number; items: WorkReportItem[]; spState: string | null; spOn: boolean; updatedAt: string | null };

export async function loadWorkReport(db: Db, roId: string): Promise<WorkReportView> {
  const [ro] = await db.select({ id: repairOrder.id, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, roId));
  if (!ro) throw new UserError("수리 건을 찾지 못했습니다");
  const [[row], src, cfg] = await Promise.all([db.select().from(workReport).where(eq(workReport.repairOrderId, roId)), sourceItems(db, roId), loadTablet(db)]);
  return {
    roId,
    plate: ro.plate,
    techbay: src.techbay,
    version: row?.version ?? 0,
    items: mergeSource(row?.items ?? [], src.items),
    spState: row?.spState ?? null,
    spOn: cfg.spSend && src.techbay,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

/** 줄을 만들거나 가져온다(사진 더하기·저장 전) */
async function ensureRow(db: Db, roId: string) {
  const [row] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  if (row) return row;
  const v = await loadWorkReport(db, roId);
  const [made] = await db.insert(workReport).values({ repairOrderId: roId, items: v.items, version: 1 }).onConflictDoNothing().returning();
  if (made) return made;
  const [again] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  return again;
}

/** 저장: 바꾼 칸만 합친다. 그사이 다른 사람이 같은 칸을 바꿨으면 그 항목은 남기지 않고 알린다 */
export async function saveWorkReport(db: Db, actor: Actor, by: string, roId: string, edits: ReportEdit[], now = new Date()) {
  if (!mayReport(actor)) throw new UserError("결과보고서는 작업자·공장장이 적습니다");
  await ensureRow(db, roId);
  const cur = await loadWorkReport(db, roId);
  const r = mergeEdits(cur.items, edits, by, now.toISOString());
  const cfg = await loadTablet(db);
  const sp = cfg.spSend && cur.techbay && r.changed > 0 ? "queued" : undefined;
  await db
    .update(workReport)
    .set({ items: r.items, version: cur.version + 1, updatedBy: by, updatedAt: now, ...(sp ? { spState: sp, spNote: null } : {}) })
    .where(eq(workReport.repairOrderId, roId));
  await writeAudit(db, { actorId: actor.id, action: "work.report_save", entityType: "repair_order", entityId: roId, after: { by, changed: r.changed, clash: r.clash } });
  return r;
}

/** 사진·동영상 하나 더하기(찍는 대로). 사진은 숨은 정보를 지우고 저장, 동영상은 28MB까지 */
export async function addReportMedia(db: Db, actor: Actor, by: string, roId: string, key: string, bytes: Uint8Array, takenAt: Date | null, now = new Date()) {
  if (!mayReport(actor)) throw new UserError("결과보고서는 작업자·공장장이 적습니다");
  const row = await ensureRow(db, roId);
  const items = mergeSource(row.items, (await loadWorkReport(db, roId)).items);
  const it = items.find((i) => i.key === key);
  if (!it) throw new UserError("항목을 찾지 못했습니다(창을 닫고 다시 여세요)");
  let path: string;
  let kind: "photo" | "video";
  const img = sniffImage(bytes);
  if (img) {
    if (bytes.length > MAX_IMAGE_BYTES) throw new UserError("사진이 너무 큽니다(6MB까지)");
    path = await storeFile(`report/${roId}`, bytes, IMAGE_TYPES[img]);
    kind = "photo";
  } else if (isVideoBytes(bytes)) {
    if (bytes.length > MAX_VIDEO_BYTES) throw new UserError("동영상이 너무 깁니다(28MB까지, 30초 안쪽으로 찍어 주세요)");
    path = await storeFile(`report/${roId}`, bytes, "mp4");
    kind = "video";
  } else throw new UserError("사진(JPG·PNG·WEBP) 또는 동영상(MP4·MOV)만 올립니다");
  // 다른 사람이 동시에 올려도 안 겹치게, 마지막 값을 다시 읽어 더한다
  const [fresh] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  const list = mergeSource(fresh.items, items).map((i) => (i.key === key ? { ...i, media: [...i.media, { path, kind, at: now.toISOString(), by, takenAt: takenAt?.toISOString() ?? null }] } : i));
  await db.update(workReport).set({ items: list, updatedBy: by, updatedAt: now }).where(eq(workReport.repairOrderId, roId));
  return { path, kind };
}

/** 사진 빼기: 올린 사람 또는 공장장·대표 */
export async function removeReportMedia(db: Db, actor: Actor, by: string, roId: string, key: string, path: string, now = new Date()) {
  const [row] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  const it = row?.items.find((i) => i.key === key);
  const m = it?.media.find((x) => x.path === path);
  if (!row || !it || !m) throw new UserError("사진을 찾지 못했습니다");
  if (m.by !== by && !can(actor, "work.assign")) throw new UserError("올린 사람(또는 공장장)만 뺍니다");
  await db
    .update(workReport)
    .set({ items: row.items.map((i) => (i.key === key ? { ...i, media: i.media.filter((x) => x.path !== path) } : i)), updatedBy: by, updatedAt: now })
    .where(eq(workReport.repairOrderId, roId));
  await removeStored(path);
  await writeAudit(db, { actorId: actor.id, action: "work.report_media_remove", entityType: "repair_order", entityId: roId, before: { key, path, by: m.by }, after: { by } });
}
