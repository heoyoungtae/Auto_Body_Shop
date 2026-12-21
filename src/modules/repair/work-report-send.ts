// 작업장 결과보고서 → 상품화 앱 결과보고서 보내기(대표 2026-12-10 "상품화앱 - 결과보고서 저장").
// 설정 › 작업장 태블릿 '상품화 앱으로 결과보고서 보내기'(처음 끔)가 켜져 있을 때, 저장하면 보낼 차례(queued)가 되고
// 서버가 1분마다 보낸다(우리 서버의 상품화 앱 로그인으로, 작업자 로그인 없음).
// 보내는 것: 항목마다 부품대기·작업불가·작업완료, 특이사항, 아직 안 보낸 사진·동영상, 보낸 뒤 우리 앱에서 뺀 사진(그쪽에서도 뺌, 그쪽 직원이 올린 사진은 그대로). 우리 값이 비었으면 그쪽 값을 그대로 둔다.
// 한 번 실패하면 다음 차례에 한 번 더, 두 번째도 실패하면 멈추고 대표·공장장에게 알린다.
import { and, eq, like } from "drizzle-orm";
import type { Db } from "@/db/client";
import { portalOrder, repairOrder, vehicle, workReport, type WorkReportItem } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { readStored } from "@/modules/platform/storage";
import { mergePayload, techbayClient } from "@/modules/partner/service";
import { resultPatchBody, TechbayError, type SpItemEdit } from "@/modules/partner/techbay";
import { accFromSp, accOurs, accSame, type AccMark } from "./accident-repairs";
import { techbayOrderOfRo } from "./item-link-store";
import { loadTablet } from "./tablet";
import { markLate } from "./work-report-rules";
import { patchReport, reportLines } from "./work-report";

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
    // 상품화 앱에서 먼저 상품화 완료됨(대표 2026-12-11): 보내지 않고, 못 간 것은 지우지 않고 '미전송'으로 남긴다
    if (String(det.status ?? "") === "completed") return await keepLate(db, row, o, det, reportLines(o), now);
    if (det.revision === undefined || det.revision === null) throw new TechbayError("상품화 주문의 판(revision)을 읽지 못했습니다");
    const lines = reportLines(o);
    const spItems = spItemsOf(det);
    const edits = new Map<string, SpItemEdit>();
    let missed = 0;
    let sentMedia = 0;
    let kept = 0;
    // 상품화 앱 지금 값(보내기 직전에 읽은 것): 지난번 맞춘 뒤 그쪽에서 바뀐 칸은 덮지 않는다(점검 ② 남은 틈)
    const spNow = spValues(det);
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
      const now0 = spNow.get(h);
      // 그쪽이 바꿈 = 지금 그쪽 값이 지난번 맞춘 값과도, 우리 값과도 다름(우리가 보낸 값이 들어가 있는 것은 그쪽이 바꾼 것이 아님)
      const theirs = {
        result: !!seen && !!now0 && now0.result !== seen.result && now0.result !== it.result,
        memo: !!seen && !!now0 && now0.memo.trim() !== seen.memo.trim() && now0.memo.trim() !== it.memo.trim(),
      };
      const mine = { result: !seen || it.result !== seen.result, memo: !seen || it.memo !== seen.memo };
      if ((theirs.result && mine.result) || (theirs.memo && mine.memo)) kept++;
      const sendResult = mine.result && !theirs.result;
      const sendMemo = mine.memo && !theirs.memo;
      edits.set(h, {
        result: sendResult ? it.result : "",
        memo: sendMemo ? it.memo : "",
        // 우리가 일부러 비운 칸(전에 값이 있었음)은 그쪽에서도 비운다(점검 ③)
        clearResult: sendResult && !it.result && !!seen?.result,
        clearMemo: sendMemo && !it.memo.trim() && !!seen?.memo.trim(),
        addIds,
        dropIds: it.spDrop ?? [],
      });
    }
    // 교환/판금(대표 2026-12-14): 우리 앱에서 저장한 값이 있고 그쪽 값과 다를 때만 보낸다.
    // 지난번 맞춘 뒤 그쪽에서 먼저 바꿨으면 덮지 않고 그쪽 값을 우리 앱에도 받는다
    const acc = accPlan(row.acc ?? null, row.accSeen ?? null, det);
    if (acc.kept) kept++;
    const ok = await tb.saveResult(o.extId, resultPatchBody(det, edits, acc.send));
    if (!ok) throw new TechbayError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 다시 로그인)");
    // 그쪽에서도 뺀 사진 번호는 지운다(그사이 새로 뺀 것은 남김)
    await clearDrops(db, roId, new Map(row.items.filter((i) => spItemOf(i.key, lines, spItems)).map((i) => [i.key, i.spDrop ?? []])));
    const dropped = row.items.reduce((n, i) => n + (spItemOf(i.key, lines, spItems) ? (i.spDrop ?? []).length : 0), 0);
    const note = `항목 ${edits.size}개${acc.send ? ` · 교환/판금 ${acc.send.length}곳` : ""}${sentMedia ? ` · 사진·동영상 ${sentMedia}개` : ""}${dropped ? ` · 뺀 사진 ${dropped}개` : ""}${missed ? ` · 짝 못 찾은 항목 ${missed}개(안 보냄)` : ""}${kept ? ` · 상품화 앱에서 먼저 바뀐 칸 ${kept}개는 그쪽 값 유지` : ""}`;
    // 보내는 동안 더하거나 고친 것이 있으면 '보냄'으로 묻지 않고 다음 차례에 또 보낸다(대표 2026-12-11 점검 ⑪)
    const sentVals = new Map(row.items.filter((i) => spItemOf(i.key, lines, spItems)).map((i) => [i.key, { result: i.result, memo: i.memo }]));
    let more = false;
    await patchReport(db, roId, (cur) => {
      // 보내는 동안 교환/판금을 또 고쳤으면 다음 차례에(읽은 값과 지금 값이 다름)
      const accMoved = !!cur.acc && !(row.acc && accSame(cur.acc, row.acc));
      more = moreToSend(cur.items, sentVals, (k) => !!spItemOf(k, lines, spItems)) || accMoved;
      const accSet = acc.seen ? { accSeen: acc.seen, ...(acc.kept && !accMoved ? { acc: acc.seen } : {}) } : {};
      return { items: cur.items, set: { spState: more ? "queued" : "sent", spNote: more ? `${note} · 보내는 동안 더한 것은 다음 차례에` : note, spAt: now, ...accSet } };
    });
    await writeAudit(db, { actorId: null, action: "work.report_sp", entityType: "repair_order", entityId: roId, after: { order: o.extId, items: edits.size, media: sentMedia, missed } });
    return more ? ("more" as const) : ("sent" as const);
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

/**
 * 교환/판금 보낼지: 우리 앱에 저장한 값이 기준(대표 2026-12-14 "우리 앱에 맞추는 게 맞다").
 * send = 보낼 우리 값(null이면 그쪽 값 그대로), seen = 보낸 뒤 그쪽에 있을 값. kept 는 늘 false(그쪽이 바꾼 값도 우리 값으로 고침)
 */
export function accPlan(ours: AccMark[] | null, _seen: AccMark[] | null, det: Record<string, unknown>): { send: AccMark[] | null; seen: AccMark[] | null; kept: boolean } {
  const res = det.result && typeof det.result === "object" ? (det.result as Record<string, unknown>) : {};
  const theirs = accFromSp(res.accident_repairs ?? det.result_accident_repairs).filter((m) => accOurs(m.part));
  if (!ours) return { send: null, seen: null, kept: false };
  if (accSame(ours, theirs)) return { send: null, seen: theirs, kept: false };
  return { send: ours, seen: ours, kept: false };
}

const FROM_SP: Record<string, string> = { parts_pending: "pending", impossible: "fail", completed: "done" };

/** 상품화 앱 항목 hash_id → 지금 결과·특이사항(우리 결과 이름으로) */
function spValues(det: Record<string, unknown>) {
  return new Map(
    (Array.isArray(det.groups) ? det.groups : [])
      .flatMap((g) => (Array.isArray((g as Record<string, unknown>)?.items) ? ((g as Record<string, unknown>).items as Record<string, unknown>[]) : []))
      .map((it) => [String(it.hash_id ?? ""), { result: FROM_SP[String(it.result ?? "")] ?? "", memo: String(it.result_memo ?? "") }]),
  );
}

/** 상품화 완료 뒤 보낼 차례가 된 결과보고서: 못 간 특이사항·사진에 '미전송' 표시, 결과는 상품화 앱 값으로, 우리 앱도 상품화 완료로(잠금) */
async function keepLate(db: Db, row: typeof workReport.$inferSelect, o: { id: string; extId: string; payload: unknown }, det: Record<string, unknown>, lines: ReqLine[], now: Date) {
  const spItems = spItemsOf(det);
  const raw = spValues(det);
  const at = now.toISOString();
  let r = { items: row.items, memos: 0, media: 0 };
  let note = "";
  // 그사이 더한 것까지 함께 표시하도록 고치는 순간의 값으로(점검 ⑫)
  await patchReport(db, row.repairOrderId, (cur) => {
    r = markLate(cur.items, (key) => {
      const h = spItemOf(key, lines, spItems);
      return h ? (raw.get(h) ?? null) : null;
    }, at);
    const n = r.memos + r.media;
    note = n ? `상품화 완료 뒤 저장해 상품화 앱에 못 감: ${[r.memos ? `특이사항 ${r.memos}개` : "", r.media ? `사진·동영상 ${r.media}개` : ""].filter(Boolean).join(" · ")}(미전송 표시)` : "상품화 완료된 주문이라 보내지 않음(못 간 것 없음)";
    return { items: r.items, set: { spState: n ? "late" : "sent", spNote: note, spAt: now } };
  });
  const n = r.memos + r.media;
  // 우리 앱도 바로 상품화 완료로(결과보고서 잠금)
  const [cur] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, o.id));
  const live = ((cur?.payload ?? {}) as { live?: Record<string, unknown> }).live ?? {};
  if (live.status !== "completed") await mergePayload(db, o.id, { live: { ...live, status: "completed", label: String(det.status_display ?? "") || "상품화완료", at, readAt: at, doneSeen: at, ...(typeof det.completed_at === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(det.completed_at) ? { doneAt: /(Z|[+-]\d{2}:?\d{2})$/.test(det.completed_at) ? det.completed_at : `${det.completed_at.replace(" ", "T")}+09:00` } : {}) } });
  await writeAudit(db, { actorId: null, action: "work.report_sp_late", entityType: "repair_order", entityId: row.repairOrderId, after: { order: o.extId, memos: r.memos, media: r.media } });
  if (n) {
    const [car] = await db.select({ plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, row.repairOrderId));
    const text = `${car?.plate ?? "차"}: 상품화 앱에서 먼저 상품화 완료되어, 그 뒤 저장한 ${note.replace(/^상품화 완료 뒤 저장해 상품화 앱에 못 감: /, "")}`;
    await notifyRole(db, "owner", text, `sp-late-${row.repairOrderId}`, `/repairs/${row.repairOrderId}`);
    await notifyRole(db, "plant_manager", text, `sp-late-${row.repairOrderId}`, `/repairs/${row.repairOrderId}`);
  }
  return "late" as const;
}

/** 올린 사진에 그쪽 번호를 바로 적어 둔다(다음에 다시 올리지 않게). 그사이 더한 사진은 그대로 */
async function markMedia(db: Db, roId: string, key: string, path: string, spId: string | number) {
  await patchReport(db, roId, (r) => ({ items: r.items.map((i) => (i.key === key ? { ...i, media: i.media.map((m) => (m.path === path ? { ...m, spId } : m)) } : i)) }));
}

/** 보낸 뒤에도 더 보낼 것이 남았나: 짝 있는 항목에 새 항목·바뀐 결과/특이사항·번호 없는 우리 사진·뺄 번호가 있으면 true(점검 ⑪) */
export function moreToSend(items: readonly WorkReportItem[], sent: ReadonlyMap<string, { result: string; memo: string }>, matched: (key: string) => boolean) {
  return items.some((i) => {
    if (!matched(i.key)) return false;
    const v = sent.get(i.key);
    if (!v || v.result !== i.result || v.memo !== i.memo) return true;
    if (i.spDrop?.length) return true;
    return i.media.some((m) => m.spId === undefined && m.src !== "sp" && !m.late);
  });
}

async function clearDrops(db: Db, roId: string, done: Map<string, (string | number)[]>) {
  if (![...done.values()].some((x) => x.length)) return;
  await patchReport(db, roId, (r) => ({
    items: r.items.map((i): WorkReportItem => {
      const d = (done.get(i.key) ?? []).map(String);
      if (!d.length || !i.spDrop) return i;
      const left = i.spDrop.filter((x) => !d.includes(String(x)));
      return { ...i, spDrop: left.length ? left : undefined };
    }),
  }));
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
    // 주소 바뀜 자동 대처(대표 2026-12-12): 주소 문제로 멈춘 동안은 보내지 않고 모아 둔다(두 번 실패로 멈추지 않게).
    // 주소를 바꾼 직후에는 한 건만 보내 들어간 것을 확인한 뒤 나머지를 보낸다
    const gate = await (await import("@/modules/partner/endpoint-guard")).sendGate(db);
    if (gate.held) return;
    const rows = await db.select({ roId: workReport.repairOrderId }).from(workReport).where(eq(workReport.spState, "queued")).limit(gate.one ? 1 : 3);
    for (const r of rows) {
      const got = await sendWorkReport(db, r.roId, f, now);
      if (gate.one) {
        if (got === "sent" || got === "more") await (await import("@/modules/partner/endpoint-guard")).sendConfirmed(db);
        break;
      }
    }
  } finally {
    busy = false;
  }
}
