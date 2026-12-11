// 작업장 결과보고서 → 상품화 앱 결과보고서 보내기(대표 2026-12-10 "상품화앱 - 결과보고서 저장").
// 설정 › 작업장 태블릿 '상품화 앱으로 결과보고서 보내기'(처음 끔)가 켜져 있을 때, 저장하면 보낼 차례(queued)가 되고
// 서버가 1분마다 보낸다(우리 서버의 상품화 앱 로그인으로, 작업자 로그인 없음).
// 보내는 것: 항목마다 부품대기·작업불가·작업완료, 특이사항, 아직 안 보낸 사진·동영상, 보낸 뒤 우리 앱에서 뺀 사진(그쪽에서도 뺌, 그쪽 직원이 올린 사진은 그대로). 우리 값이 비었으면 그쪽 값을 그대로 둔다.
// 한 번 실패하면 다음 차례에 한 번 더, 두 번째도 실패하면 멈추고 대표·공장장에게 알린다.
import { and, eq, like } from "drizzle-orm";
import type { Db } from "@/db/client";
import { workReport, type WorkReportItem } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { readStored } from "@/modules/platform/storage";
import { techbayClient } from "@/modules/partner/service";
import { resultPatchBody, TechbayError, type SpItemEdit } from "@/modules/partner/techbay";
import { techbayOrderOfRo } from "./item-link-store";
import { loadTablet } from "./tablet";

type ReqLine = { no: number; text: string; skip?: boolean; ext?: string };
const FAIL1 = "1번 실패";

const typeOf = (path: string, kind: "photo" | "video") => {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (kind === "video") return { ct: ext === "mov" ? "video/quicktime" : "video/mp4", name: `result.${ext || "mp4"}` };
  return { ct: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg", name: `result.${ext === "jpeg" ? "jpg" : ext || "jpg"}` };
};

/** 우리 항목 열쇠 → 상품화 앱 항목 hash_id: 확인한 요청 줄의 짝(ext) 먼저, 없으면 같은 글 */
export function spItemOf(key: string, lines: ReqLine[], spItems: { hashId: string; content: string }[]): string | null {
  if (key.startsWith("sp:")) return spItems.some((x) => x.hashId === key.slice(3)) ? key.slice(3) : null;
  if (!key.startsWith("req:")) return null;
  const l = lines.find((x) => `req:${x.no}` === key);
  if (!l) return null;
  if (l.ext && spItems.some((x) => x.hashId === l.ext)) return l.ext;
  return spItems.find((x) => x.content.trim() === l.text.trim())?.hashId ?? null;
}

const spItemsOf = (det: Record<string, unknown>) =>
  (Array.isArray(det.groups) ? det.groups : []).flatMap((g) => (Array.isArray((g as Record<string, unknown>)?.items) ? ((g as Record<string, unknown>).items as Record<string, unknown>[]) : [])).filter((it) => it?.hash_id).map((it) => ({ hashId: String(it.hash_id), content: String(it.content ?? "") }));

/** 수리 건 하나 보내기. 보냈으면 'sent', 보낼 것 아님 null, 실패는 던지지 않고 기록 */
export async function sendWorkReport(db: Db, roId: string, f?: typeof fetch, now = new Date(), wait?: (ms: number) => Promise<void>) {
  const [row] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  if (!row || row.spState !== "queued") return null;
  try {
    const o = await techbayOrderOfRo(db, roId);
    if (!o) throw new TechbayError("이 수리 건의 상품화 주문을 찾지 못했습니다");
    const tb = await techbayClient(db, null, f);
    const det = await tb.orderRaw(o.extId);
    if (!det) throw new TechbayError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 다시 로그인)");
    if (det.revision === undefined || det.revision === null) throw new TechbayError("상품화 주문의 판(revision)을 읽지 못했습니다");
    const lines = ((o.checked as { lines?: ReqLine[] } | null)?.lines ?? []).filter((l) => !l.skip);
    const spItems = spItemsOf(det);
    const edits = new Map<string, SpItemEdit>();
    let missed = 0;
    let sentMedia = 0;
    for (const it of row.items) {
      const h = spItemOf(it.key, lines, spItems);
      if (!h) {
        missed++;
        continue;
      }
      const addIds: (string | number)[] = [];
      for (const m of it.media) {
        if (m.spId !== undefined) continue;
        const t = typeOf(m.path, m.kind);
        const id = await tb.uploadResultMedia(o.extId, t.name, m.kind, new Uint8Array(await readStored(m.path)), t.ct, wait);
        if (id === null) throw new TechbayError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 다시 로그인)");
        addIds.push(id);
        sentMedia++;
        await markMedia(db, roId, it.key, m.path, id);
      }
      // 앞서 올렸지만 저장까지 못 간 사진도 함께(올린 번호는 남아 있음)
      // 상품화 앱에서 받은 사진(src sp)은 이미 그쪽에 붙어 있으니 다시 붙이지 않는다. 번호는 글자로 견준다(숫자·글자 섞임)
      for (const m of it.media) if (m.spId !== undefined && m.src !== "sp" && !addIds.some((x) => String(x) === String(m.spId))) addIds.push(m.spId);
      // 우리가 고치지 않은 칸(지난번 맞춘 상품화 값 그대로)은 비워 보내 그쪽 값을 덮지 않는다(대표 2026-12-11 바뀐 것만)
      const seen = it.spSeen;
      edits.set(h, { result: seen && it.result === seen.result ? "" : it.result, memo: seen && it.memo === seen.memo ? "" : it.memo, addIds, dropIds: it.spDrop ?? [] });
    }
    const ok = await tb.saveResult(o.extId, resultPatchBody(det, edits));
    if (!ok) throw new TechbayError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 다시 로그인)");
    // 그쪽에서도 뺀 사진 번호는 지운다(그사이 새로 뺀 것은 남김)
    await clearDrops(db, roId, new Map(row.items.filter((i) => spItemOf(i.key, lines, spItems)).map((i) => [i.key, i.spDrop ?? []])));
    const dropped = row.items.reduce((n, i) => n + (spItemOf(i.key, lines, spItems) ? (i.spDrop ?? []).length : 0), 0);
    const note = `항목 ${edits.size}개${sentMedia ? ` · 사진·동영상 ${sentMedia}개` : ""}${dropped ? ` · 뺀 사진 ${dropped}개` : ""}${missed ? ` · 짝 못 찾은 항목 ${missed}개(안 보냄)` : ""}`;
    await db.update(workReport).set({ spState: "sent", spNote: note, spAt: now }).where(and(eq(workReport.repairOrderId, roId), eq(workReport.version, row.version)));
    await writeAudit(db, { actorId: null, action: "work.report_sp", entityType: "repair_order", entityId: roId, after: { order: o.extId, items: edits.size, media: sentMedia, missed } });
    return "sent" as const;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const second = (row.spNote ?? "").startsWith(FAIL1);
    await db
      .update(workReport)
      .set({ spState: second ? "failed" : "queued", spNote: second ? msg : `${FAIL1}: ${msg}`, spAt: now })
      .where(eq(workReport.repairOrderId, roId));
    if (second) {
      const text = `결과보고서를 상품화 앱에 보내지 못했습니다(두 번 실패, 멈춤): ${msg}. 상품화 앱에서 직접 확인해 주세요`;
      await notifyRole(db, "owner", text, `sp-report-${roId}-${now.toISOString().slice(0, 10)}`, `/repairs/${roId}`);
      await notifyRole(db, "plant_manager", text, `sp-report-${roId}-${now.toISOString().slice(0, 10)}`, `/repairs/${roId}`);
    }
    return null;
  }
}

/** 올린 사진에 그쪽 번호를 바로 적어 둔다(다음에 다시 올리지 않게). 그사이 더한 사진은 그대로 */
async function markMedia(db: Db, roId: string, key: string, path: string, spId: string | number) {
  const [r] = await db.select({ items: workReport.items }).from(workReport).where(eq(workReport.repairOrderId, roId));
  if (!r) return;
  const items: WorkReportItem[] = r.items.map((i) => (i.key === key ? { ...i, media: i.media.map((m) => (m.path === path ? { ...m, spId } : m)) } : i));
  await db.update(workReport).set({ items }).where(eq(workReport.repairOrderId, roId));
}

async function clearDrops(db: Db, roId: string, done: Map<string, (string | number)[]>) {
  if (![...done.values()].some((x) => x.length)) return;
  const [r] = await db.select({ items: workReport.items }).from(workReport).where(eq(workReport.repairOrderId, roId));
  if (!r) return;
  const items: WorkReportItem[] = r.items.map((i) => {
    const d = done.get(i.key) ?? [];
    if (!d.length || !i.spDrop) return i;
    const left = i.spDrop.filter((x) => !d.includes(x));
    return { ...i, spDrop: left.length ? left : undefined };
  });
  await db.update(workReport).set({ items }).where(eq(workReport.repairOrderId, roId));
}

let busy = false;
/** 1분마다(서버 보고 때): 설정이 켜져 있으면 보낼 차례인 것을 몇 건씩 */
/** 상품화 앱이 같은 사진 번호를 두 번 붙였을 때 주는 거절 글의 한 토막(2026-12-11 운영 알림에서 확인) */
const DUP_REJECT = "여러 번 연결할 수 없";

/** 멈춘(또는 실패한) 결과보고서를 다시 보낼 차례로(결과보고서 아래 '다시 보내기', 대표 2026-12-11 "멈춤은 어디서 해제") */
export async function retryWorkReport(db: Db, actorId: string, roId: string) {
  const [row] = await db.select({ spState: workReport.spState, spNote: workReport.spNote }).from(workReport).where(eq(workReport.repairOrderId, roId));
  if (!row || row.spState !== "failed") return false;
  await db.update(workReport).set({ spState: "queued", spNote: null }).where(eq(workReport.repairOrderId, roId));
  await writeAudit(db, { actorId, action: "work.report_sp_retry", entityType: "repair_order", entityId: roId, before: { note: row.spNote } });
  return true;
}

export async function workReportSendTick(db: Db, now = new Date(), f?: typeof fetch) {
  if (busy) return;
  busy = true;
  try {
    if (!(await loadTablet(db)).spSend) return;
    // 소급(대표 2026-12-11 "소급해서 동기화"): 같은 사진 번호를 두 번 붙여 거절당해 멈춘 결과보고서는 고친 뒤 저절로 다시 보낸다
    await db
      .update(workReport)
      .set({ spState: "queued", spNote: null })
      .where(and(eq(workReport.spState, "failed"), like(workReport.spNote, `%${DUP_REJECT}%`)));
    const rows = await db.select({ roId: workReport.repairOrderId }).from(workReport).where(eq(workReport.spState, "queued")).limit(3);
    for (const r of rows) await sendWorkReport(db, r.roId, f, now);
  } finally {
    busy = false;
  }
}
