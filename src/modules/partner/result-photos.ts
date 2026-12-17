// 테크베이 상품화 앱 결과보고서 사진을 우리 작업 사진으로(대표 2026-12-07 "1번만 제안대로 진행").
// - 일찍: 상품화 완료를 기다리지 않고 작업 중에도 정한 간격(설정, 처음 30분)마다 결과보고서를 읽어 새로 올라온 사진만 받는다.
// - 전부: 예전 12장 제한을 없앴다(영상·15MB 넘는 파일만 상품화 앱에서 본다).
// - 작게: 받은 원본은 정한 기간(설정, 처음 출고 뒤 3개월) 그대로 두었다가 긴 쪽을 정한 크기(설정, 처음 2400칸)로 줄인다. 기간 0이면 받을 때 바로 줄인다.
// - 제자리: 결과보고서 요청 줄(상품화 항목 번호) → 우리 요청 번호(요N) → 진단 부위 → 견적 작업항목 → 그 항목이 든 공정 칸 중 마지막 칸에 붙인다.
//   짝을 못 찾는 사진·결과보고서 전체 사진은 예전처럼 마지막 공정에 둔다. 예전에 마지막 공정에 몰아 둔 사진도 한 번 제자리로 옮긴다.
// 동기화 공통 기준(두 스레드 같은 기준, 대표 2026-12-11)은 sync-timing-rules.ts 머리글: 이 파일은 2(파일 번호)·3(따로 간격 없음)·5(지우기)를 따른다.
// 테크베이는 읽기만 한다.
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, photoMeta, portalOrder, repairOrder, repairStatement, roDamage, workOrder, workReport, workStep } from "@/db/schema";
import { headOf, photoTakenAt } from "@/modules/platform/photo-time";
import { notePhotoTime } from "@/modules/repair/photo-meta";
import { writeAudit } from "@/modules/platform/audit";
import { IMAGE_TYPES, readStored, removeStored, resolveStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { addSpMedia, dropSpMedia, itemKeyOf, loadWorkReport, ourSpIds, type SpMediaIn } from "@/modules/repair/work-report";
import { isVideoBytes, MAX_VIDEO_BYTES } from "@/modules/repair/work-report-rules";
import { writeFile } from "node:fs/promises";
import type { CheckedLine } from "./techbay-items";
import type { ResultItem, ResultMedia } from "./techbay";
import type { PortalLive } from "./service";
import { followOpts, type FollowOpts } from "./rsc-follow-state";

/** 받은 사진 기록(portal_order.payload 안) */
export type MediaPayload = {
  /** 입고 뒤 새 요청 줄 사진을 결과보고서에 넣어 봄(한 번, 대표 2026-12-16) */
  lateMediaAt?: string;
  /** 상품화 완료 뒤 사진을 모두 받음(더 읽지 않음) */
  mediaSaved?: string;
  /** 놓을 공정 칸이 없어 받기를 멈춘 때(점검 ⑤) */
  mediaNoPlace?: string;
  /** 마지막으로 읽어 본 때 */
  mediaTry?: string;
  /** 받지 못한 횟수(상품화 완료 뒤 5번이면 그만) */
  mediaMiss?: number;
  /** 결과보고서 사진 자리(item:photo, item -1 = 전체 사진) → 우리 보관 경로 */
  mediaFiles?: Record<string, string>;
  /** 받은 사진을 요청 줄별 공정에 놓음(예전에 마지막 공정에 몰아 둔 것 옮기기 끝) */
  mediaPlaced?: string;
  /** 원본을 정한 크기로 줄임 */
  mediaShrunk?: string;
};

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

export type PlaceStep = { id: string; seq: number; process: string; lineRoots: string[] };
export type PlaceInput = {
  items: readonly Pick<ResultItem, "hashId" | "content">[];
  reqs: readonly Pick<CheckedLine, "no" | "text" | "ext">[];
  damages: readonly { id: string; reqNos: number[] }[];
  /** 견적 작업항목(모든 차수): 처음 줄 번호(root)·부위·승인 */
  lines: readonly { root: string; damageId: string | null; approved: boolean | null }[];
  steps: readonly PlaceStep[];
};

/**
 * 결과보고서 사진 자리 → 공정 칸. key 는 'item:photo'(item -1 = 결과보고서 전체 사진).
 * 요청 줄은 상품화 항목 번호로, 없으면 글이 같은 요청으로 찾는다. 그 요청 부위의 작업항목이 든 칸 중 차례가 가장 뒤인 칸(보통 도장·장착).
 * 못 찾으면 마지막 공정. 공정이 없으면 null
 */
export function placeOf(x: PlaceInput, key: string): string | null {
  const steps = x.steps.filter((s) => s.process !== "rework").sort((a, b) => a.seq - b.seq);
  const last = steps.at(-1)?.id ?? null;
  const ii = Number(key.split(":")[0]);
  const it = ii >= 0 ? x.items[ii] : undefined;
  if (!it) return last;
  const req = (it.hashId ? x.reqs.find((r) => r.ext && r.ext === it.hashId) : undefined) ?? (it.content ? x.reqs.find((r) => norm(r.text) === norm(it.content)) : undefined);
  if (!req) return last;
  const ds = new Set(x.damages.filter((d) => d.reqNos.includes(req.no)).map((d) => d.id));
  const roots = new Set(x.lines.filter((l) => l.damageId && ds.has(l.damageId) && l.approved !== false).map((l) => l.root));
  const cs = steps.filter((s) => s.lineRoots.some((r) => roots.has(r)));
  return cs.at(-1)?.id ?? last;
}

/** 놓을 곳을 계산하는 데 필요한 것을 DB 에서 모은다 */
async function placeInput(db: Db, roId: string, woId: string, checked: CheckedLine[], items: PlaceInput["items"]): Promise<PlaceInput> {
  const damages = (await db.select({ id: roDamage.id, reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId))).map((d) => ({ id: d.id, reqNos: d.reqNos ?? [] }));
  const rows = await db
    .select({ id: estimateLine.id, fromLineId: estimateLine.fromLineId, damageId: estimateLine.damageId, approved: estimateLine.approved })
    .from(estimateLine)
    .innerJoin(estimate, eq(estimate.id, estimateLine.estimateId))
    .where(and(eq(estimate.repairOrderId, roId), ne(estimate.status, "void")));
  const root = new Map(rows.map((r) => [r.id, r.fromLineId ?? r.id]));
  const lines = rows.map((r) => ({ root: root.get(r.id)!, damageId: r.damageId, approved: r.approved }));
  const steps = (await db.select().from(workStep).where(eq(workStep.workOrderId, woId))).map((s) => ({ id: s.id, seq: s.seq, process: s.process, lineRoots: s.lineIds.map((i) => root.get(i) ?? i) }));
  return { items, reqs: checked, damages, lines, steps };
}

/** 긴 쪽을 edge 칸 이하로 줄인 JPG. 이미 작으면 null(그대로 둠) */
export async function shrinkPhoto(bytes: Uint8Array, edge: number): Promise<Uint8Array | null> {
  const { default: sharp } = await import("sharp");
  const img = sharp(bytes, { failOn: "none" }).rotate(); // 휴대폰 돌림 방향을 화소에 반영(줄이면 숨은 정보가 빠지므로)
  const meta = await img.metadata();
  const w = meta.autoOrient?.width ?? meta.width ?? 0;
  const h = meta.autoOrient?.height ?? meta.height ?? 0;
  if (!w || !h || Math.max(w, h) <= edge) return null;
  const out = await img.resize({ width: w >= h ? edge : undefined, height: h > w ? edge : undefined, withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  return new Uint8Array(out);
}

type Row = { poId: string; extId: string; payload: unknown; checked: unknown; woId: string; woStatus: string; completedAt: Date | null; roId: string; docNo: string };

/** 사진을 받을 테크베이 차: 작업 중인 차와 작업이 끝난 지 14일 안인 차(아직 다 받지 않은 것) */
async function candidates(db: Db, now: Date, any = false): Promise<Row[]> {
  // any = 창을 열 때 맞추기: 오래전에 끝난 차도
  const since = new Date(now.getTime() - (any ? 3650 : 14) * 86400_000);
  const rows = await db
    .select({ poId: portalOrder.id, extId: portalOrder.extId, payload: portalOrder.payload, checked: portalOrder.checked, woId: workOrder.id, woStatus: workOrder.status, completedAt: workOrder.completedAt, roId: repairOrder.id, docNo: workOrder.docNo })
    .from(portalOrder)
    .innerJoin(repairOrder, eq(repairOrder.consultationId, portalOrder.consultationId))
    .innerJoin(workOrder, eq(workOrder.repairOrderId, repairOrder.id))
    .where(and(eq(portalOrder.platform, "techbay"), ne(repairOrder.status, "cancelled"), or(ne(workOrder.status, "done"), gte(workOrder.completedAt, since))))
    .orderBy(desc(workOrder.createdAt));
  // 수리 건에 작업 지시서가 여럿이면(재입고 등) 가장 최근 지시서에
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.poId) ? false : (seen.add(r.poId), true)));
}

async function patchPayload(db: Db, poId: string, p: MediaPayload) {
  const [cur] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, poId));
  await db.update(portalOrder).set({ payload: { ...((cur?.payload ?? {}) as object), ...p } }).where(eq(portalOrder.id, poId));
}

/** 공정 칸에 사진 경로를 더한다(이미 있으면 그대로) */
async function addToStep(db: Db, stepId: string, paths: string[]) {
  const [cur] = await db.select({ photos: workStep.photos }).from(workStep).where(eq(workStep.id, stepId));
  const have = cur?.photos ?? [];
  const add = paths.filter((p) => !have.includes(p));
  if (add.length) await db.update(workStep).set({ photos: [...have, ...add] }).where(eq(workStep.id, stepId));
}

/** 받을 파일 하나: key = 기록 열쇠(m:번호·w:번호, 번호 없는 옛 모양은 차례 'i:j'), pos = 놓을 곳 계산용 차례 열쇠 */
export type SyncFile = { key: string; pos: string; url: string; kind: "photo" | "video"; id: string | null; item: number };
export type SyncPlan = {
  /** 새로 받을 것 */
  fresh: SyncFile[];
  /** 우리가 올린 번호(되받지 않고 '' 로 적어 둠) */
  ours: string[];
  /** 상품화 앱에서 빠진 열쇠(우리 쪽에서도 뺌) */
  gone: string[];
  /** 옛 차례 열쇠 → 번호 열쇠(같은 파일) */
  rename: [string, SyncFile][];
};
type ReportLike = { items: readonly Pick<ResultItem, "hashId" | "content" | "urls" | "media">[]; images?: readonly string[]; wholeMedia?: readonly ResultMedia[] };

/**
 * 바뀐 것만 가리기(대표 2026-12-11 "다른 부분만 동기화"): 결과보고서의 파일 번호를 지금까지 받은 기록(files)과 견준다.
 * 번호가 있으면 번호로, 없는 옛 모양이면 예전처럼 차례로. 우리가 보낸 번호(ours)는 받지 않는다.
 * 빠진 것은 결과보고서에 파일이 하나라도 있을 때만 가린다(모양이 바뀌어 통째로 비어 보이는 때 모두 지우지 않게)
 */
export function planMediaSync(rep: ReportLike, files: Record<string, string>, ours: ReadonlySet<string>): SyncPlan {
  const out: SyncPlan = { fresh: [], ours: [], gone: [], rename: [] };
  const all: SyncFile[] = [];
  const whole = rep.wholeMedia?.length ? rep.wholeMedia.map((m, i) => ({ key: `w:${m.id}`, pos: `-1:${i}`, url: m.url, kind: m.kind, id: m.id, item: -1 })) : (rep.images ?? []).map((url, i) => ({ key: `-1:${i}`, pos: `-1:${i}`, url, kind: "photo" as const, id: null, item: -1 }));
  all.push(...whole);
  rep.items.forEach((it, ii) => {
    if (it.media?.length) all.push(...it.media.map((m, j) => ({ key: `m:${m.id}`, pos: `${ii}:${j}`, url: m.url, kind: m.kind, id: m.id, item: ii })));
    else all.push(...(it.urls ?? []).map((url, j) => ({ key: `${ii}:${j}`, pos: `${ii}:${j}`, url, kind: "photo" as const, id: null, item: ii })));
  });
  const keys = new Set(all.map((x) => x.key));
  for (const x of all) {
    if (x.key in files) continue;
    // 옛 차례 열쇠로 받아 둔 같은 자리 파일은 번호 열쇠로 옮긴다(다시 받지 않음)
    if (x.id && x.pos in files && !keys.has(x.pos)) {
      out.rename.push([x.pos, x]);
      continue;
    }
    if (x.id && ours.has(x.id)) {
      out.ours.push(x.key);
      continue;
    }
    out.fresh.push(x);
  }
  if (all.length) {
    // 번호 열쇠만 빠짐을 판단한다(차례 열쇠는 차례가 바뀌었을 뿐일 수 있어 그대로 둔다)
    for (const k of Object.keys(files)) if (/^[mw]:/.test(k) && !keys.has(k)) out.gone.push(k);
  }
  return out;
}

/** 결과보고서 사진·동영상 받기 대상 하나 처리. 돌려주는 값: 새로 받은 수 */
type TbClient = Awaited<ReturnType<typeof import("./service").techbayClient>>;
type Report = NonNullable<Awaited<ReturnType<TbClient["orderReport"]>>>;
/** pre = 방금 읽은 상세(결과보고서 창을 열 때 바로 맞추기): 있으면 저장본 견주기·다시 읽기를 건너뛴다 */
async function syncOne(db: Db, r: Row, o: FollowOpts, now: Date, tb: TbClient | null, getTb: () => Promise<TbClient>, pre?: Report) {
  const p = (r.payload ?? {}) as MediaPayload & { live?: PortalLive };
  const files: Record<string, string> = { ...(p.mediaFiles ?? {}) };
  const [wr] = await db.select({ items: workReport.items }).from(workReport).where(eq(workReport.repairOrderId, r.roId));
  const ours = ourSpIds(wr?.items ?? []);
  const live = p.live;
  // 1) 상태 읽기가 저장해 둔 결과보고서(번호 있음)로 먼저 견준다: 바뀐 게 없으면 상품화 앱을 읽지 않는다
  const liveHasIds = !!live?.report?.whole && (live.report.items ?? []).some((i) => i.media?.length) || !!live?.report?.wholeMedia?.length;
  if (!pre && live?.report && liveHasIds) {
    const plan = planMediaSync({ items: live.report.items ?? [], images: live.report.images, wholeMedia: live.report.wholeMedia }, files, ours);
    if (!plan.fresh.length && !plan.gone.length && !plan.rename.length) {
      const done = live.status === "completed";
      const hasSteps = (await db.select({ id: workStep.id }).from(workStep).where(eq(workStep.workOrderId, r.woId)).limit(1)).length > 0;
      for (const k of plan.ours) files[k] = "";
      await patchPayload(db, r.poId, { mediaFiles: files, mediaTry: now.toISOString(), ...(done && hasSteps ? { mediaSaved: now.toISOString() } : {}) });
      return 0;
    }
  }
  // 2) 바뀐 게 있거나(사진 주소는 기한이 있어 새로 읽는다) 저장본에 번호가 없으면 상세를 한 번 읽는다
  const c = tb ?? (await getTb());
  const d = pre ?? (await c.orderReport(r.extId).catch(() => null));
  if (!d) {
    // 로그인 없음·못 읽음: 상태 읽기가 다시 읽은 뒤에
    await patchPayload(db, r.poId, { mediaTry: now.toISOString() });
    return 0;
  }
  const done = d.state.status === "completed";
  const plan = planMediaSync({ items: d.report.items, images: d.report.images, wholeMedia: d.report.wholeMedia }, files, ours);
  for (const [a, x] of plan.rename) {
    files[x.key] = files[a];
    delete files[a];
  }
  for (const k of plan.ours) files[k] = "";
  const input = await placeInput(db, r.roId, r.woId, ((r.checked as { lines?: CheckedLine[] } | null)?.lines ?? []) as CheckedLine[], d.report.items);
  const byStep = new Map<string, string[]>();
  const toReport: SpMediaIn[] = [];
  const view = await loadWorkReport(db, r.roId).catch(() => null);
  let missed = 0;
  let saved = 0;
  let noPlace = false;
  for (const x of plan.fresh) {
    const stepId = placeOf(input, x.pos);
    if (!stepId) {
      // 공정 칸이 아직 없음: 받기 시각을 적지 않고 기다렸다가 다시(점검 ⑤)
      noPlace = true;
      break;
    }
    try {
      const res = await c.media(x.url, x.kind === "video" ? 90_000 : 15_000);
      if (!res.ok) {
        missed++;
        continue;
      }
      let bytes: Uint8Array = new Uint8Array(await res.arrayBuffer());
      const img = bytes.length <= 15 * 1024 * 1024 ? sniffImage(bytes) : null;
      const vid = !img && isVideoBytes(bytes) && bytes.length <= MAX_VIDEO_BYTES;
      if (!img && !vid) {
        files[x.key] = ""; // 큰 파일·모르는 형식은 상품화 앱에서 본다(다시 받지 않음)
        continue;
      }
      let ext = img ? IMAGE_TYPES[img] : "mp4";
      // 찍은 시각은 정리(EXIF 지움)·줄이기 전에 읽어 둔다(대표 2026-12-09 공정별 분류)
      const takenAt = img ? photoTakenAt(bytes) : null;
      if (img && o.photoKeepMonths === 0) {
        const small = await shrinkPhoto(bytes, o.photoEdge).catch(() => null);
        if (small) [bytes, ext] = [small, "jpg"];
      }
      const path = await storeFile(`wo/${r.docNo}`, bytes, ext);
      files[x.key] = path;
      if (img) {
        await notePhotoTime(db, path, takenAt, now);
        byStep.set(stepId, [...(byStep.get(stepId) ?? []), path]);
      }
      // 결과보고서 항목 한곳에도(태블릿 결과보고서·사진 기록이 함께 본다). 전체 사진(item -1)은 항목이 없어 공정 칸에만
      const it = x.item >= 0 ? d.report.items[x.item] : undefined;
      const key = it && view ? itemKeyOf({ checked: r.checked, payload: r.payload }, it, view.items) : null;
      if (key && x.id) toReport.push({ key, path, kind: img ? "photo" : "video", spId: x.id, takenAt });
      saved++;
    } catch {
      missed++;
    }
  }
  for (const [stepId, paths] of byStep) await addToStep(db, stepId, paths);
  // 예전에 받아 둔 파일(차례 열쇠에서 번호 열쇠로 옮긴 것)도 결과보고서 항목에 한 번 넣는다(같은 번호는 addSpMedia 가 건너뜀)
  for (const [, x] of plan.rename) {
    const path = files[x.key];
    const it = x.item >= 0 ? d.report.items[x.item] : undefined;
    const key = path && it && view ? itemKeyOf({ checked: r.checked, payload: r.payload }, it, view.items) : null;
    if (key && x.id) toReport.push({ key, path, kind: /\.(mp4|mov)$/i.test(path) ? "video" : "photo", spId: x.id, takenAt: null });
  }
  await addSpMedia(db, r.roId, toReport, now);
  // 상품화 앱에서 빠진 것: 결과보고서·공정 칸·보관 파일에서도 뺀다
  let dropped = 0;
  if (plan.gone.length) {
    const ids = new Set(plan.gone.map((k) => k.slice(2)));
    const fromReport = await dropSpMedia(db, r.roId, ids);
    const paths = new Set([...plan.gone.map((k) => files[k]).filter(Boolean), ...fromReport]);
    for (const s of await db.select({ id: workStep.id, photos: workStep.photos }).from(workStep).where(eq(workStep.workOrderId, r.woId))) {
      const keep = s.photos.filter((x) => !paths.has(x));
      if (keep.length !== s.photos.length) await db.update(workStep).set({ photos: keep }).where(eq(workStep.id, s.id));
    }
    for (const path of paths) {
      await db.delete(photoMeta).where(eq(photoMeta.path, path));
      await removeStored(path).catch(() => undefined);
    }
    for (const k of plan.gone) delete files[k];
    dropped = paths.size;
  }
  if (saved || dropped) await writeAudit(db, { actorId: null, action: "work.rsc_photos", entityType: "work_order", entityId: r.docNo, after: { got: saved, toReport: toReport.length, dropped, steps: byStep.size, done } });
  const miss = missed ? (p.mediaMiss ?? 0) + 1 : 0;
  const finished = done && input.steps.length > 0 && (!missed || miss >= 5);
  // 못 받은 파일이 있으면 받기 시각을 그대로 두어 다음 차례(1분 뒤)에 다시(5번까지)
  const retry = (missed > 0 && miss < 5) || noPlace;
  await patchPayload(db, r.poId, { mediaFiles: files, ...(retry ? {} : { mediaTry: now.toISOString() }), mediaMiss: miss, mediaPlaced: p.mediaPlaced ?? now.toISOString(), mediaNoPlace: noPlace ? now.toISOString() : undefined, ...(finished && !noPlace ? { mediaSaved: now.toISOString() } : {}) });
  return saved;
}

/**
 * 결과보고서 사진·동영상 받기(미니 PC 1분 보고마다 부름). 한 번에 3대까지.
 * 상품화 앱은 상태 읽기가 저장한 결과보고서로 바뀐 게 있을 때만 다시 읽는다(대표 2026-12-11 "다른 부분만 동기화").
 * 돌려주는 값: 새로 받은 사진·동영상 수
 */
const NO_PLACE_AGAIN_MS = 30 * 60_000;
/** 같은 주문을 동시에 맞추지 않게(1분 보고와 창 열기가 겹칠 때) */
const busyPo = new Set<string>();
/** 창을 여러 번 열어도 이 안에는 다시 읽지 않는다(상대 서버를 두드리지 않게) */
const NOW_AGAIN_MS = 30_000;
const lastNow = new Map<string, number>();

/**
 * 결과보고서를 열 때 그 차 한 대만 상품화 앱과 바로 맞춘다(대표 2026-12-11 "결과보고서를 열 때는 즉시 상품화앱과 동기화").
 * 상세를 한 번 읽어 저장된 결과보고서(live.report)를 새것으로 두고, 파일 번호로 바뀐 사진·동영상만 받고 빠진 것은 뺀다(공통 기준 1·2·5).
 * 주문 상태(status)·읽은 때(readAt)는 건드리지 않는다(상태가 바뀐 알림은 상태 읽기가 맡음). 돌려주는 값: 바뀐 것이 있었나
 */
export async function syncReportNow(db: Db, by: { roId?: string; poId?: string }, f?: typeof fetch, now = new Date()): Promise<{ changed: boolean; skipped?: string }> {
  const o = await followOpts(db);
  const [po] = by.poId
    ? await db.select({ id: portalOrder.id, extId: portalOrder.extId, consultationId: portalOrder.consultationId }).from(portalOrder).where(and(eq(portalOrder.id, by.poId), eq(portalOrder.platform, "techbay")))
    : await db
        .select({ id: portalOrder.id, extId: portalOrder.extId, consultationId: portalOrder.consultationId })
        .from(portalOrder)
        .innerJoin(repairOrder, eq(repairOrder.consultationId, portalOrder.consultationId))
        .where(and(eq(portalOrder.platform, "techbay"), eq(repairOrder.id, by.roId ?? "00000000-0000-0000-0000-000000000000")));
  if (!po) return { changed: false, skipped: "테크베이 차가 아닙니다" };
  if (busyPo.has(po.id) || now.getTime() - (lastNow.get(po.id) ?? 0) < NOW_AGAIN_MS) return { changed: false, skipped: "방금 맞춤" };
  busyPo.add(po.id);
  lastNow.set(po.id, now.getTime());
  try {
    const { techbayClient, mergePayload, applyLive } = await import("./service");
    const tb = await techbayClient(db, null, f);
    const d = await tb.orderReport(po.extId).catch(() => null);
    if (!d) return { changed: false, skipped: "상품화 앱을 읽지 못했습니다" };
    const [cur] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, po.id));
    const live = ((cur?.payload ?? {}) as { live?: PortalLive }).live;
    const report: NonNullable<PortalLive["report"]> = { pending: d.report.pending, fail: d.report.fail, done: d.report.done, items: d.report.items, memo: d.report.memo, images: d.report.images, ...(d.report.wholeMedia ? { wholeMedia: d.report.wholeMedia } : {}), ...(d.report.acc ? { acc: d.report.acc } : {}), ...(d.report.painting !== undefined ? { painting: d.report.painting } : {}), ...(d.report.orderMemo !== undefined ? { orderMemo: d.report.orderMemo } : {}), whole: true };
    // 바뀐 것만 쓴다(공통 기준 1)
    const changedReport = JSON.stringify(live?.report ?? null) !== JSON.stringify(report);
    // 아직 상태를 읽은 적이 없으면 읽은 상태도 함께 둔다(readAt 은 비워 상태 읽기가 곧 다시 읽게)
    // 그사이 상품화 완료됐으면 상태도 함께 적어 결과보고서를 바로 잠근다(점검 ⑬). 다른 상태 바뀜(취소·되돌림)은 알림이 있는 상태 읽기에 맡긴다
    const doneNow = d.state.status === "completed" && live?.status !== "completed";
    // 요청이 더해지거나 빠졌으면 요청 번호·견적 줄 다시 맞추기·메모 바뀜까지 함께(대표 2026-12-15 "결과보고서 열 때 먼저 반영")
    if (changedReport || doneNow)
      await applyLive(db, { id: po.id, payload: cur?.payload ?? null, consultationId: po.consultationId }, live ? { ...live, report, ...(doneNow ? { status: d.state.status, label: d.state.label, at: now.toISOString() } : {}) } : { status: d.state.status, label: d.state.label, at: now.toISOString(), report }, f, now);
    if (!o.photos) return { changed: changedReport };
    const rows = (await candidates(db, now, true)).filter((x) => x.poId === po.id);
    if (!rows.length) return { changed: changedReport };
    const before = JSON.stringify(((cur?.payload ?? {}) as MediaPayload).mediaFiles ?? {});
    await syncOne(db, rows[0], o, now, tb, async () => tb, d);
    const [after] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, po.id));
    return { changed: changedReport || before !== JSON.stringify(((after?.payload ?? {}) as MediaPayload).mediaFiles ?? {}) };
  } finally {
    busyPo.delete(po.id);
  }
}

/**
 * 입고 뒤 새 요청 줄(요N+)이 결과보고서에 보이게 된 뒤(대표 2026-12-16 180조6020 요3), 그 줄 사진을 한 번 결과보고서 항목에 넣는다.
 * 예전엔 줄이 없어 받아도 공정 칸에만 두었다. 이미 받아 둔 파일은 그대로 넣고(상품화 앱을 읽지 않음),
 * 아직 못 받은 파일이 있으면 '다 받음' 표시를 풀어 사진 받기가 다시 보게 한다. 상품화 완료·출고된 주문도 함께. 한 번에 5건
 */
export async function placeLateMedia(db: Db, now = new Date()): Promise<number> {
  const rows = await db
    .select({ poId: portalOrder.id, payload: portalOrder.payload, checked: portalOrder.checked, roId: repairOrder.id })
    .from(portalOrder)
    .innerJoin(repairOrder, eq(repairOrder.consultationId, portalOrder.consultationId))
    .where(and(eq(portalOrder.platform, "techbay"), ne(repairOrder.status, "cancelled")));
  const todo = rows.filter((r) => {
    const p = (r.payload ?? {}) as MediaPayload & { added?: unknown[] };
    return !!p.added?.length && !p.lateMediaAt;
  });
  let put = 0;
  for (const r of todo.slice(0, 5)) {
    const p = (r.payload ?? {}) as MediaPayload & { live?: PortalLive };
    const files = p.mediaFiles ?? {};
    const view = await loadWorkReport(db, r.roId).catch(() => null);
    const toReport: SpMediaIn[] = [];
    let missing = false;
    for (const it of view ? (p.live?.report?.items ?? []) : []) {
      const key = itemKeyOf({ checked: r.checked, payload: r.payload }, it, view!.items);
      const target = key ? view!.items.find((x) => x.key === key) : undefined;
      if (!key || !target?.late) continue;
      for (const m of it.media ?? []) {
        const path = files[`m:${m.id}`];
        if (path === undefined) missing = true;
        else if (path && !target.media.some((x) => String(x.spId) === String(m.id))) toReport.push({ key, path, kind: m.kind, spId: String(m.id), takenAt: null });
      }
    }
    if (toReport.length) await addSpMedia(db, r.roId, toReport, now);
    put += toReport.length;
    await patchPayload(db, r.poId, { lateMediaAt: now.toISOString(), ...(missing ? { mediaSaved: undefined, mediaTry: undefined } : {}) });
    if (toReport.length || missing) await writeAudit(db, { actorId: null, action: "work.rsc_photos", entityType: "repair_order", entityId: r.roId, after: { late: true, toReport: toReport.length, again: missing } });
  }
  return put;
}

export async function importResultPhotos(db: Db, now = new Date(), f?: typeof fetch, opts?: FollowOpts): Promise<number> {
  const o = opts ?? (await followOpts(db));
  if (!o.photos) return 0;
  await placeLateMedia(db, now).catch(() => 0);
  // 따로 정한 간격 없음(두 스레드 공통 기준 3, 대표 2026-12-11): 주문 상태 읽기가 그 주문을 새로 읽은 뒤에만 본다
  const todo = (await candidates(db, now))
    .filter((r) => {
      const p = (r.payload ?? {}) as MediaPayload & { live?: PortalLive };
      if (p.mediaSaved || !p.live?.report) return false;
      // 공정 칸이 없어 못 놓은 차는 30분마다 다시 본다(점검 ⑤)
      if (p.mediaNoPlace && now.getTime() - Date.parse(p.mediaNoPlace) < NO_PLACE_AGAIN_MS) return false;
      return !p.mediaTry || (Date.parse(p.live.readAt ?? "") || 0) > Date.parse(p.mediaTry);
    })
    .sort((a, b) => (Date.parse(((a.payload ?? {}) as MediaPayload).mediaTry ?? "") || 0) - (Date.parse(((b.payload ?? {}) as MediaPayload).mediaTry ?? "") || 0));
  if (!todo.length) return 0;
  const { techbayClient } = await import("./service");
  let tb: Awaited<ReturnType<typeof techbayClient>> | null = null;
  const getTb = async () => (tb ??= await techbayClient(db, null, f));
  let saved = 0;
  for (const r of todo.slice(0, 3)) {
    if (busyPo.has(r.poId)) continue;
    busyPo.add(r.poId);
    try {
      saved += await syncOne(db, r, o, now, tb, getTb);
    } finally {
      busyPo.delete(r.poId);
    }
  }
  return saved;
}

/** 예전에 마지막 공정에 몰아 둔 결과보고서 사진을 요청 줄별 공정으로 한 번 옮긴다(한 번에 5대) */
export async function placeOldPhotos(db: Db, now = new Date()): Promise<number> {
  const rows = await db
    .select({ poId: portalOrder.id, payload: portalOrder.payload, checked: portalOrder.checked, consultationId: portalOrder.consultationId })
    .from(portalOrder)
    .where(and(eq(portalOrder.platform, "techbay"), isNotNull(portalOrder.consultationId)));
  const todo = rows.filter((r) => {
    const p = (r.payload ?? {}) as MediaPayload & { live?: { report?: { items?: ResultItem[] } } };
    return !p.mediaPlaced && Object.values(p.mediaFiles ?? {}).some(Boolean);
  });
  let moved = 0;
  for (const r of todo.slice(0, 5)) {
    const p = (r.payload ?? {}) as MediaPayload & { live?: { report?: { items?: ResultItem[] } } };
    const [ro] = await db.select({ id: repairOrder.id }).from(repairOrder).where(eq(repairOrder.consultationId, r.consultationId!));
    const [wo] = ro ? await db.select({ id: workOrder.id }).from(workOrder).where(eq(workOrder.repairOrderId, ro.id)).orderBy(desc(workOrder.createdAt)).limit(1) : [];
    if (ro && wo) {
      const input = await placeInput(db, ro.id, wo.id, ((r.checked as { lines?: CheckedLine[] } | null)?.lines ?? []) as CheckedLine[], p.live?.report?.items ?? []);
      const steps = await db.select({ id: workStep.id, photos: workStep.photos }).from(workStep).where(eq(workStep.workOrderId, wo.id)).orderBy(asc(workStep.seq));
      const where = new Map(steps.flatMap((s) => s.photos.map((ph) => [ph, s.id] as const)));
      const plan = new Map<string, Set<string>>(steps.map((s) => [s.id, new Set(s.photos)]));
      for (const [key, path] of Object.entries(p.mediaFiles ?? {})) {
        const from = path ? where.get(path) : undefined;
        const to = placeOf(input, key);
        if (!from || !to || from === to) continue; // 직원이 지운 사진은 되살리지 않는다
        plan.get(from)!.delete(path);
        plan.get(to)!.add(path);
        moved++;
      }
      for (const s of steps) {
        const next = [...plan.get(s.id)!];
        if (next.length !== s.photos.length || next.some((x, i) => x !== s.photos[i])) await db.update(workStep).set({ photos: next }).where(eq(workStep.id, s.id));
      }
    }
    await patchPayload(db, r.poId, { mediaPlaced: now.toISOString() });
  }
  return moved;
}

/** 원본 보관 기간이 지난 결과보고서 사진을 정한 크기로 줄인다(같은 경로에 덮어씀, 한 번에 3대). 돌려주는 값: 줄인 장수 */
export async function shrinkOldPhotos(db: Db, now = new Date(), opts?: FollowOpts): Promise<number> {
  const o = opts ?? (await followOpts(db));
  const rows = await db
    .select({ poId: portalOrder.id, payload: portalOrder.payload, roId: repairOrder.id })
    .from(portalOrder)
    .innerJoin(repairOrder, eq(repairOrder.consultationId, portalOrder.consultationId))
    .where(eq(portalOrder.platform, "techbay"));
  const todo = rows.filter((r) => {
    const p = (r.payload ?? {}) as MediaPayload;
    return p.mediaSaved && !p.mediaShrunk && Object.values(p.mediaFiles ?? {}).some(Boolean);
  });
  if (!todo.length) return 0;
  const out = await db
    .select({ roId: repairStatement.repairOrderId, at: repairStatement.deliveredAt })
    .from(repairStatement)
    .where(and(inArray(repairStatement.repairOrderId, todo.map((r) => r.roId)), isNotNull(repairStatement.deliveredAt)));
  const deliveredAt = new Map<string, number>();
  for (const x of out) deliveredAt.set(x.roId, Math.max(deliveredAt.get(x.roId) ?? 0, x.at!.getTime()));
  const due = new Date(now);
  due.setMonth(due.getMonth() - o.photoKeepMonths);
  let shrunk = 0;
  for (const r of todo.filter((x) => (deliveredAt.get(x.roId) ?? Infinity) <= due.getTime()).slice(0, 3)) {
    for (const path of Object.values(((r.payload ?? {}) as MediaPayload).mediaFiles ?? {})) {
      if (!path) continue;
      // 경로(확장자)는 그대로 두어 공정 사진 목록을 고치지 않는다. 화면은 확장자로 형식을 알리므로 JPG 만 JPG 로 줄인다
      if (!path.endsWith(".jpg")) continue;
      try {
        const small = await shrinkPhoto(await readStored(path), o.photoEdge);
        if (!small) continue;
        await writeFile(resolveStored(path), small);
        shrunk++;
      } catch {
        // 지운 파일·깨진 파일은 건너뛴다
      }
    }
    await patchPayload(db, r.poId, { mediaShrunk: now.toISOString() });
  }
  return shrunk;
}

/**
 * 이미 받은 결과보고서 사진의 찍은 시각 되찾기(대표 2026-12-09 "진행"): 저장본은 시각이 지워졌으므로 상품화 앱 원본의 앞머리만 다시 읽는다(읽기만).
 * 한 번에 주문 n건씩(관제 따라가기 차례마다). 사진 주소는 기한이 있어 주문을 새로 읽어 받은 주소를 쓴다. 영상·못 받은 자리('')는 건너뜀
 */
export async function fillPhotoTimes(db: Db, now = new Date(), f?: typeof fetch, n = 2): Promise<number> {
  const rows = await db
    .select({ id: portalOrder.id, extId: portalOrder.extId, payload: portalOrder.payload })
    .from(portalOrder)
    .where(and(eq(portalOrder.platform, "techbay"), isNotNull(portalOrder.payload)));
  const want: { id: string; extId: string; keys: [string, string][] }[] = [];
  // 차례 열쇠(i:j)만: 번호 열쇠(m:·w:)는 받을 때 이미 시각을 읽었다
  const all = rows.map((r) => ({ ...r, files: Object.entries(((r.payload ?? {}) as MediaPayload).mediaFiles ?? {}).filter(([k, p]) => p && /^-?\d+:\d+$/.test(k)) }));
  const paths = all.flatMap((r) => r.files.map(([, p]) => p));
  if (!paths.length) return 0;
  const seen = new Set<string>();
  for (let i = 0; i < paths.length; i += 500) for (const m of await db.select({ path: photoMeta.path }).from(photoMeta).where(inArray(photoMeta.path, paths.slice(i, i + 500)))) seen.add(m.path);
  for (const r of all) {
    const keys = r.files.filter(([, p]) => !seen.has(p));
    if (keys.length) want.push({ id: r.id, extId: r.extId, keys });
    if (want.length >= n) break;
  }
  if (!want.length) return 0;
  const { techbayClient } = await import("./service");
  const tb = await techbayClient(db, null, f);
  let got = 0;
  for (const w of want) {
    const d = await tb.orderReport(w.extId).catch(() => null);
    if (!d) continue; // 로그인 없음·못 읽음: 다음 차례에
    for (const [key, path] of w.keys) {
      const [a, b] = key.split(":").map(Number);
      const url = a < 0 ? d.report.images?.[b] : d.report.items[a]?.urls?.[b];
      let takenAt: Date | null = null;
      if (url) {
        // 새로 받은 주소로도 못 받으면 시각 없음으로 남긴다(같은 사진에 계속 막히지 않게)
        const res = await tb.media(url).catch(() => null);
        if (res?.ok) takenAt = photoTakenAt(await headOf(res).catch(() => new Uint8Array()));
      }
      await notePhotoTime(db, path, takenAt, now);
      if (takenAt) got++;
    }
  }
  if (got) await writeAudit(db, { actorId: null, action: "work.photo_times", entityType: "portal_order", entityId: want.map((w) => w.extId).join(","), after: { got } });
  return got;
}
