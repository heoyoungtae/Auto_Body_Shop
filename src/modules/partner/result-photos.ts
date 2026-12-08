// 테크베이 상품화 앱 결과보고서 사진을 우리 작업 사진으로(대표 2026-12-07 "1번만 제안대로 진행").
// - 일찍: 상품화 완료를 기다리지 않고 작업 중에도 정한 간격(설정, 처음 30분)마다 결과보고서를 읽어 새로 올라온 사진만 받는다.
// - 전부: 예전 12장 제한을 없앴다(영상·15MB 넘는 파일만 상품화 앱에서 본다).
// - 작게: 받은 원본은 정한 기간(설정, 처음 출고 뒤 3개월) 그대로 두었다가 긴 쪽을 정한 크기(설정, 처음 2400칸)로 줄인다. 기간 0이면 받을 때 바로 줄인다.
// - 제자리: 결과보고서 요청 줄(상품화 항목 번호) → 우리 요청 번호(요N) → 진단 부위 → 견적 작업항목 → 그 항목이 든 공정 칸 중 마지막 칸에 붙인다.
//   짝을 못 찾는 사진·결과보고서 전체 사진은 예전처럼 마지막 공정에 둔다. 예전에 마지막 공정에 몰아 둔 사진도 한 번 제자리로 옮긴다.
// 테크베이는 읽기만 한다.
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, photoMeta, portalOrder, repairOrder, repairStatement, roDamage, workOrder, workStep } from "@/db/schema";
import { headOf, photoTakenAt } from "@/modules/platform/photo-time";
import { notePhotoTime } from "@/modules/repair/photo-meta";
import { writeAudit } from "@/modules/platform/audit";
import { IMAGE_TYPES, readStored, resolveStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { writeFile } from "node:fs/promises";
import type { CheckedLine } from "./techbay-items";
import type { ResultItem } from "./techbay";
import { followOpts, type FollowOpts } from "./rsc-follow-state";

/** 받은 사진 기록(portal_order.payload 안) */
export type MediaPayload = {
  /** 상품화 완료 뒤 사진을 모두 받음(더 읽지 않음) */
  mediaSaved?: string;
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
 * 요청 줄은 상품화 항목 번호로, 없으면 글이 같은 요청으로 찾는다. 그 요청 부위의 작업항목이 든 칸 중 차례가 가장 뒤인 칸(보통 도장·부착).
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
async function candidates(db: Db, now: Date): Promise<Row[]> {
  const since = new Date(now.getTime() - 14 * 86400_000);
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

/**
 * 결과보고서 사진 받기(미니 PC 1분 보고마다 부름). 한 번에 3대까지, 차마다 설정한 간격이 지나야 다시 읽는다.
 * 돌려주는 값: 새로 받은 사진 수
 */
export async function importResultPhotos(db: Db, now = new Date(), f?: typeof fetch, opts?: FollowOpts): Promise<number> {
  const o = opts ?? (await followOpts(db));
  if (!o.photos) return 0;
  const every = o.photoEvery * 60_000 - 5_000;
  const todo = (await candidates(db, now))
    .filter((r) => {
      const p = (r.payload ?? {}) as MediaPayload;
      return !p.mediaSaved && (!p.mediaTry || now.getTime() - Date.parse(p.mediaTry) >= every);
    })
    .sort((a, b) => (Date.parse(((a.payload ?? {}) as MediaPayload).mediaTry ?? "") || 0) - (Date.parse(((b.payload ?? {}) as MediaPayload).mediaTry ?? "") || 0));
  if (!todo.length) return 0;
  const { techbayClient } = await import("./service");
  const tb = await techbayClient(db, null, f);
  let saved = 0;
  for (const r of todo.slice(0, 3)) {
    const p = (r.payload ?? {}) as MediaPayload;
    const d = await tb.orderReport(r.extId).catch(() => null);
    if (!d) {
      await patchPayload(db, r.poId, { mediaTry: now.toISOString() });
      continue;
    }
    const done = d.state.status === "completed";
    const urls = [...(d.report.images ?? []).map((url, i) => ({ url, key: `-1:${i}` })), ...d.report.items.flatMap((it, ii) => (it.urls ?? []).map((url, i) => ({ url, key: `${ii}:${i}` })))];
    const files: Record<string, string> = { ...(p.mediaFiles ?? {}) };
    const fresh = urls.filter((u) => !(u.key in files));
    const input = await placeInput(db, r.roId, r.woId, ((r.checked as { lines?: CheckedLine[] } | null)?.lines ?? []) as CheckedLine[], d.report.items);
    const byStep = new Map<string, string[]>();
    let missed = 0;
    for (const { url, key } of fresh) {
      const stepId = placeOf(input, key);
      if (!stepId) break; // 공정 칸이 아직 없음: 다음에
      try {
        const res = await tb.media(url);
        if (!res.ok) {
          missed++;
          continue;
        }
        let bytes: Uint8Array = new Uint8Array(await res.arrayBuffer());
        const type = bytes.length <= 15 * 1024 * 1024 ? sniffImage(bytes) : null;
        if (!type) {
          files[key] = ""; // 영상·큰 파일은 상품화 앱에서 본다(다시 받지 않음)
          continue;
        }
        let ext = IMAGE_TYPES[type];
        // 찍은 시각은 정리(EXIF 지움)·줄이기 전에 읽어 둔다(대표 2026-12-09 공정별 분류)
        const takenAt = photoTakenAt(bytes);
        if (o.photoKeepMonths === 0) {
          const small = await shrinkPhoto(bytes, o.photoEdge).catch(() => null);
          if (small) [bytes, ext] = [small, "jpg"];
        }
        const path = await storeFile(`wo/${r.docNo}`, bytes, ext);
        files[key] = path;
        await notePhotoTime(db, path, takenAt, now);
        byStep.set(stepId, [...(byStep.get(stepId) ?? []), path]);
        saved++;
      } catch {
        missed++;
      }
    }
    for (const [stepId, paths] of byStep) await addToStep(db, stepId, paths);
    const got = [...byStep.values()].flat().length;
    if (got) await writeAudit(db, { actorId: null, action: "work.rsc_photos", entityType: "work_order", entityId: r.docNo, after: { photos: got, steps: byStep.size, done } });
    const miss = missed ? (p.mediaMiss ?? 0) + 1 : 0;
    const finished = done && input.steps.length > 0 && (!missed || miss >= 5);
    await patchPayload(db, r.poId, { mediaFiles: files, mediaTry: now.toISOString(), mediaMiss: miss, mediaPlaced: p.mediaPlaced ?? now.toISOString(), ...(finished ? { mediaSaved: now.toISOString() } : {}) });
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
  const all = rows.map((r) => ({ ...r, files: Object.entries(((r.payload ?? {}) as MediaPayload).mediaFiles ?? {}).filter(([, p]) => p) }));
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
