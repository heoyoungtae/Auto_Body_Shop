// 다른 차 사진 찾기(대표 2026-12-13 "279소2460 결과보고서에 셀토스 사진 9장"): 결과보고서 사진의 번호판을 읽어 공장 안 다른 차 번호면 알린다.
// 작업에 지장이 없게: 사진 올리기·저장·상품화 앱 보내기는 지금 그대로이고, 판독은 올린 뒤 따로(한 장씩) 한다.
// 의심이 나오면 ① 올린 화면에 바로 확인 창 ② 창을 닫고 갔으면 상품화 완료 단추 때 확인(막음) ③ 정한 분이 지나도 확인 안 되면 공장장 알림.
// 확인 창: [그 차로 옮기기]·[빼기]·[이 차가 맞음]. 기준은 설정 › 작업장 태블릿 '다른 차 사진 찾기'.
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { photoMeta, repairOrder, repairStatement, vehicle, workReport, type WorkReportItem, type WorkReportMedia } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { photoHash, readPlate } from "@/modules/platform/plate-read";
import { readStored } from "@/modules/platform/storage";
import { loadTablet } from "./tablet";
import { mayDropMedia } from "./tablet-rules";
import { hashGap, judgePlate, plateDigits, SAME_PHOTO_GAP, suspectsOf, trustedDigits, type Car, type PlateCfg, type ShotIn } from "./plate-rules";

type Actor = { id: string; roles: string[] };
const isImage = (p: string) => /\.(webp|jpe?g|png)$/i.test(p);

/** 올린 사진 정보 남기기(누가·언제 찍음·어떻게·어느 기기·지문). 사진 저장과 따로라 실패해도 올리기는 그대로 */
export async function notePhotoInfo(db: Db, x: { path: string; roId: string; by: string; takenAt: Date | null; how: "camera" | "gallery" | null; device: string | null; bytes: Uint8Array }, now = new Date()) {
  try {
    const dhash = await photoHash(x.bytes);
    const v = { roId: x.roId, upBy: x.by, how: x.how, device: x.device, dhash };
    await db
      .insert(photoMeta)
      .values({ path: x.path, takenAt: x.takenAt, gotAt: now, src: "app", ...v })
      .onConflictDoUpdate({ target: photoMeta.path, set: v });
  } catch {
    // 기록 못 해도 사진은 이미 저장됨
  }
}

/** 결과보고서 사진인데 정보 줄이 없거나 수리 건이 비어 있으면 채운다(예전 사진·상품화 앱에서 받은 사진) */
async function fillRows(db: Db, roIds: string[], now: Date) {
  if (!roIds.length) return;
  const reps = await db.select({ ro: workReport.repairOrderId, items: workReport.items }).from(workReport).where(inArray(workReport.repairOrderId, roIds));
  const media = reps.flatMap((r) => r.items.flatMap((i) => i.media.filter((m) => m.kind === "photo" && isImage(m.path)).map((m) => ({ ro: r.ro, m }))));
  if (!media.length) return;
  const have = new Map<string, { roId: string | null }>();
  const paths = media.map((x) => x.m.path);
  for (let i = 0; i < paths.length; i += 500) for (const r of await db.select({ path: photoMeta.path, roId: photoMeta.roId }).from(photoMeta).where(inArray(photoMeta.path, paths.slice(i, i + 500)))) have.set(r.path, r);
  for (const { ro, m } of media) {
    const h = have.get(m.path);
    const upBy = m.src === "sp" ? "sp" : m.by || null;
    const takenAt = m.takenAt ? new Date(m.takenAt) : null;
    if (!h) await db.insert(photoMeta).values({ path: m.path, takenAt, gotAt: new Date(m.at || now), src: m.src === "sp" ? "techbay" : "app", roId: ro, upBy }).onConflictDoNothing();
    else if (h.roId !== ro) await db.update(photoMeta).set({ roId: ro, upBy: sql`coalesce(${photoMeta.upBy}, ${upBy})` }).where(eq(photoMeta.path, m.path));
  }
}

/** 아직 안 읽은 사진을 한 장씩 읽는다(시간 한도 안에서). paths 를 주면 그것만. 돌려주는 값: 읽은 수 */
export async function readPending(db: Db, budgetMs: number, cfg: PlateCfg, paths?: string[]): Promise<number> {
  const t0 = Date.now();
  const rows = await db
    .select({ path: photoMeta.path })
    .from(photoMeta)
    .where(and(isNull(photoMeta.readAt), isNotNull(photoMeta.roId), paths ? inArray(photoMeta.path, paths.length ? paths : ["-"]) : undefined))
    .orderBy(desc(photoMeta.gotAt))
    .limit(paths ? 100 : 40);
  let n = 0;
  for (const r of rows) {
    if (Date.now() - t0 > budgetMs) break;
    if (!isImage(r.path)) {
      await db.update(photoMeta).set({ readAt: new Date(), plate: "" }).where(eq(photoMeta.path, r.path));
      continue;
    }
    const s = Date.now();
    try {
      const bytes = await readStored(r.path);
      const p = await readPlate(new Uint8Array(bytes), Math.min(cfg.det, 40) / 100);
      const dh = await photoHash(new Uint8Array(bytes));
      await db
        .update(photoMeta)
        .set({ readAt: new Date(), readMs: Date.now() - s, readErr: null, plate: p?.digits ?? "", plateRaw: p?.raw ?? null, plateDet: p?.det ?? null, plateOcr: p?.ocr ?? null, plateW: p?.width ?? null, dhash: sql`coalesce(${photoMeta.dhash}, ${dh})` })
        .where(eq(photoMeta.path, r.path));
      n++;
    } catch (e) {
      await db
        .update(photoMeta)
        .set({ readAt: new Date(), readMs: Date.now() - s, readErr: String((e as Error)?.message ?? e).slice(0, 200) })
        .where(eq(photoMeta.path, r.path));
    }
  }
  return n;
}

type CarSpan = Car & { from: number; to: number; plate: string; model: string | null };

/** 수리 건마다 공장에 있던 때(입고 ~ 출고, 아직이면 지금). 취소 건 뺌 */
async function shopCars(db: Db, from: Date, to: Date, now: Date): Promise<CarSpan[]> {
  const ros = await db
    .select({ id: repairOrder.id, inAt: repairOrder.inAt, status: repairOrder.status, plate: vehicle.plateNo, model: vehicle.model })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(ne(repairOrder.status, "cancelled"), lte(repairOrder.inAt, to)));
  const outs = await db
    .select({ ro: repairStatement.repairOrderId, at: sql<Date>`max(${repairStatement.deliveredAt})` })
    .from(repairStatement)
    .where(isNotNull(repairStatement.deliveredAt))
    .groupBy(repairStatement.repairOrderId);
  const outAt = new Map(outs.map((o) => [o.ro, new Date(o.at).getTime()]));
  return ros
    .map((r) => ({ roId: r.id, digits: plateDigits(r.plate), plate: r.plate, model: r.model, from: r.inAt.getTime(), to: outAt.get(r.id) ?? (r.status === "delivered" ? r.inAt.getTime() : now.getTime()) }))
    .filter((c) => c.to >= from.getTime());
}

/** 한 수리 건의 사진을 다시 판정해 의심 표시를 고친다. 돌려주는 값: 지금 의심 사진 수 */
export async function judgeRo(db: Db, roId: string, cfg: PlateCfg, now = new Date()): Promise<number> {
  const rows = await db.select().from(photoMeta).where(and(eq(photoMeta.roId, roId), isNotNull(photoMeta.readAt)));
  if (!rows.length) return 0;
  const [me] = await db.select({ plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, roId));
  const mine = plateDigits(me?.plate);
  const atOf = (r: (typeof rows)[number]) => (r.takenAt ?? r.gotAt).getTime();
  const lo = Math.min(...rows.map(atOf));
  const hi = Math.max(...rows.map(atOf));
  const cars = (await shopCars(db, new Date(lo - 86400_000), new Date(hi + 86400_000), now)).filter((c) => c.roId !== roId && c.digits !== mine);
  const shots: ShotIn[] = rows.map((r) => {
    const at = atOf(r);
    const read = trustedDigits({ plate: r.plate, det: r.plateDet, ocr: r.plateOcr, w: r.plateW }, cfg);
    return { path: r.path, who: r.upBy ?? "?", at, verdict: judgePlate(read, mine, cars.filter((c) => c.from <= at && c.to >= at)), ok: !!r.okAt };
  });
  const want = new Map(suspectsOf(shots, cfg.gap).map((s) => [s.path, { roId: s.roId, why: s.why as string }]));
  // 같은 사진(지문)이 먼저 다른 차에 올라가 있으면
  const mineHashes = rows.filter((r) => r.dhash && !r.okAt && !want.has(r.path));
  if (mineHashes.length) {
    const near = await db
      .select({ path: photoMeta.path, roId: photoMeta.roId, dhash: photoMeta.dhash, gotAt: photoMeta.gotAt })
      .from(photoMeta)
      .where(and(isNotNull(photoMeta.dhash), isNotNull(photoMeta.roId), ne(photoMeta.roId, roId), gte(photoMeta.gotAt, new Date(lo - 30 * 86400_000))));
    for (const r of mineHashes)
      for (const o of near)
        if (o.dhash && o.roId && o.gotAt < r.gotAt && hashGap(o.dhash, r.dhash!) <= SAME_PHOTO_GAP) {
          want.set(r.path, { roId: o.roId, why: "dup" });
          break;
        }
  }
  for (const r of rows) {
    const w = want.get(r.path);
    if (w && (r.suspectRo !== w.roId || r.suspectWhy !== w.why)) await db.update(photoMeta).set({ suspectRo: w.roId, suspectWhy: w.why, suspectAt: r.suspectAt ?? now }).where(eq(photoMeta.path, r.path));
    else if (!w && r.suspectRo) await db.update(photoMeta).set({ suspectRo: null, suspectWhy: null, suspectAt: null }).where(eq(photoMeta.path, r.path));
  }
  return want.size;
}

export type PlateGroup = { roId: string; plate: string; model: string | null; why: string; paths: string[]; sp: boolean; targetItems: { key: string; label: string }[] };

/** 지금 결과보고서에 남아 있는 확인 안 된 의심 사진(그 차별 묶음) */
export async function plateSuspects(db: Db, roId: string): Promise<PlateGroup[]> {
  const rows = await db
    .select({ path: photoMeta.path, suspectRo: photoMeta.suspectRo, why: photoMeta.suspectWhy, upBy: photoMeta.upBy })
    .from(photoMeta)
    .where(and(eq(photoMeta.roId, roId), isNotNull(photoMeta.suspectRo), isNull(photoMeta.okAt)));
  if (!rows.length) return [];
  const [rep] = await db.select({ items: workReport.items }).from(workReport).where(eq(workReport.repairOrderId, roId));
  const inReport = new Set((rep?.items ?? []).flatMap((i) => i.media.map((m) => m.path)));
  const live = rows.filter((r) => inReport.has(r.path));
  const ids = [...new Set(live.map((r) => r.suspectRo!))];
  if (!ids.length) return [];
  const cars = await db.select({ id: repairOrder.id, plate: vehicle.plateNo, model: vehicle.model }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(repairOrder.id, ids));
  const { loadWorkReport } = await import("./work-report");
  const out: PlateGroup[] = [];
  for (const c of cars) {
    const mine = live.filter((r) => r.suspectRo === c.id);
    const tv = await loadWorkReport(db, c.id).catch(() => null);
    out.push({
      roId: c.id,
      plate: c.plate,
      model: c.model,
      why: mine.some((r) => r.why === "dup") ? "dup" : "plate",
      paths: mine.map((r) => r.path),
      sp: mine.every((r) => r.upBy === "sp"),
      targetItems: tv && !tv.locked ? tv.items.map((i) => ({ key: i.key, label: `${i.no != null ? `요${i.no} ` : ""}${i.content}` })) : [],
    });
  }
  return out;
}

/** 사진을 올린 직후 그 사진들만 바로 읽고 판정(올린 화면이 기다리지 않고 따로 부름). 돌려주는 값: 확인 안 된 의심 묶음 */
export async function plateCheckNow(db: Db, roId: string, paths: string[], now = new Date()): Promise<PlateGroup[]> {
  const cfg = (await loadTablet(db)).plate;
  if (!cfg.on) return [];
  await readPending(db, 60_000, cfg, paths);
  await judgeRo(db, roId, cfg, now);
  return plateSuspects(db, roId);
}

/** 확인 창 단추: ok = 이 차가 맞음, move = 그 차 결과보고서(toKey 항목)로 옮김, drop = 뺌 */
export async function resolvePlate(db: Db, actor: Actor, by: string, roId: string, paths: string[], action: "ok" | "move" | "drop", toRo?: string, toKey?: string, now = new Date()) {
  if (!paths.length) return;
  const { reportLock, patchReport, removeReportMedia } = await import("./work-report");
  if (action === "ok") {
    await db.update(photoMeta).set({ okBy: by, okAt: now, suspectRo: null, suspectWhy: null }).where(and(eq(photoMeta.roId, roId), inArray(photoMeta.path, paths)));
    await writeAudit(db, { actorId: actor.id, action: "work.plate_ok", entityType: "repair_order", entityId: roId, after: { by, n: paths.length } });
    return;
  }
  const [rep] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  const found = (rep?.items ?? []).flatMap((i) => i.media.filter((m) => paths.includes(m.path)).map((m) => ({ key: i.key, m })));
  if (action === "drop") {
    for (const f of found) await removeReportMedia(db, actor as never, by, roId, f.key, f.m.path, now);
    await writeAudit(db, { actorId: actor.id, action: "work.plate_drop", entityType: "repair_order", entityId: roId, after: { by, n: found.length } });
    return;
  }
  // 옮기기: 빼기와 같은 권한(사진 빼기 설정), 두 차 모두 고칠 수 있을 때
  if (!toRo || !toKey) throw new UserError("옮길 차와 항목을 고르세요");
  const why = (await reportLock(db, roId)) ?? (await reportLock(db, toRo));
  if (why) throw new UserError(why);
  const cfg = await loadTablet(db);
  for (const f of found) if (!mayDropMedia(cfg.mediaDrop, { id: by, roles: actor.roles }, f.m)) throw new UserError("이 사진은 옮길 수 없습니다(설정 › 작업장 태블릿 '사진 빼기'에 든 사람만 옮깁니다)");
  if (found.some((f) => f.m.src === "sp")) throw new UserError("상품화 앱에서 받은 사진은 옮길 수 없습니다(상품화 앱에서 고치세요)");
  const { techbayOrderOfRo } = await import("./item-link-store");
  const { ensureReport } = await import("./work-report");
  await ensureReport(db, toRo);
  const moving = new Set(found.map((f) => f.m.path));
  // 1) 이 차에서 뺀다(상품화 앱에 이미 갔으면 그쪽에서도 빠지게 번호를 남김)
  let sentAway = false;
  await patchReport(db, roId, (fresh) => ({
    items: fresh.items.map((i) => {
      const gone = i.media.filter((m) => moving.has(m.path));
      if (!gone.length) return i;
      const ids = gone.map((m) => m.spId).filter((x): x is string | number => x !== undefined);
      if (ids.length) sentAway = true;
      return { ...i, media: i.media.filter((m) => !moving.has(m.path)), ...(ids.length ? { spDrop: [...(i.spDrop ?? []), ...ids] } : {}) };
    }),
    set: { updatedBy: by, updatedAt: now, ...(sentAway && cfg.spSend ? { spState: "queued", spNote: null } : {}) },
  }));
  // 2) 그 차 항목에 더한다(파일은 그대로, 공정 칸·상품화 번호는 새 차에서 다시)
  const add: WorkReportMedia[] = found.map((f) => ({ path: f.m.path, kind: f.m.kind, at: f.m.at, by: f.m.by, takenAt: f.m.takenAt ?? null }));
  const queue = cfg.spSend && (await techbayOrderOfRo(db, toRo)) ? { spState: "queued", spNote: null } : {};
  await patchReport(db, toRo, (fresh) => {
    const items: WorkReportItem[] = fresh.items.map((i) => (i.key === toKey ? { ...i, media: [...i.media, ...add.filter((a) => !i.media.some((m) => m.path === a.path))] } : i));
    if (!items.some((i) => i.key === toKey)) throw new UserError("옮길 항목을 찾지 못했습니다(창을 닫고 다시 여세요)");
    return { items, set: { updatedBy: by, updatedAt: now, ...queue } };
  });
  await db.update(photoMeta).set({ roId: toRo, suspectRo: null, suspectWhy: null, suspectAt: null }).where(inArray(photoMeta.path, [...moving]));
  await writeAudit(db, { actorId: actor.id, action: "work.plate_move", entityType: "repair_order", entityId: roId, after: { by, to: toRo, key: toKey, n: moving.size } });
}

/** 상품화 완료 때 막을 글(확인 안 된 의심 사진). 없으면 null */
export async function plateBlocker(db: Db, roId: string): Promise<string | null> {
  const g = await plateSuspects(db, roId).catch(() => []);
  if (!g.length) return null;
  const n = g.reduce((s, x) => s + x.paths.length, 0);
  return `다른 차 사진 같은 것 ${n}장(${g.map((x) => x.plate).join("·")})을 아직 확인하지 않았습니다. 사진 ⚠ 띠의 '확인'을 눌러 옮기거나 빼거나 '이 차가 맞음'을 고르세요`;
}

/**
 * 미니PC 1분 보고마다: 안 읽은 사진을 정해진 시간 안에서 읽고(새 사진 먼저, 그다음 예전 사진), 읽은 차를 다시 판정하고,
 * 정한 분이 지나도 확인 안 된 의심 사진은 공장장에게 한 번 알린다(작업자에게는 보내지 않음: 알림 폭탄 금지)
 */
export async function plateTick(db: Db, now = new Date()) {
  const cfg = (await loadTablet(db)).plate;
  if (!cfg.on) return;
  // 결과보고서가 있는 차(최근 60일) 사진 정보 줄 채우기
  const reps = await db.select({ ro: workReport.repairOrderId }).from(workReport).where(gte(workReport.updatedAt, new Date(now.getTime() - 60 * 86400_000)));
  await fillRows(db, reps.map((r) => r.ro), now);
  const before = await db.select({ ro: photoMeta.roId }).from(photoMeta).where(and(isNull(photoMeta.readAt), isNotNull(photoMeta.roId))).limit(40);
  const n = await readPending(db, 20_000, cfg);
  if (n) for (const ro of new Set(before.map((b) => b.ro!))) await judgeRo(db, ro, cfg, now).catch(() => 0);
  // 공장장 알림
  const due = await db
    .select({ path: photoMeta.path, roId: photoMeta.roId, suspectRo: photoMeta.suspectRo })
    .from(photoMeta)
    .where(and(isNotNull(photoMeta.suspectRo), isNull(photoMeta.okAt), isNull(photoMeta.toldAt), lte(photoMeta.suspectAt, new Date(now.getTime() - cfg.bossMin * 60_000))));
  if (!due.length) return;
  const { reportLock } = await import("./work-report");
  for (const ro of new Set(due.map((d) => d.roId!))) {
    // 출고·상품화 완료된 차(예전 사진 시험 판독)는 알리지 않는다(고칠 수 없음, 설정 › 작업장 태블릿 판독 결과에서만 봄)
    const g = (await reportLock(db, ro)) ? [] : await plateSuspects(db, ro);
    const [car] = await db.select({ plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, ro));
    if (g.length && car) {
      const n = g.reduce((s, x) => s + x.paths.length, 0);
      await notifyRole(db, "plant_manager", `${car.plate} 결과보고서에 다른 차(${g.map((x) => x.plate).join("·")}) 사진 같은 것 ${n}장이 있습니다. 결과보고서를 열어 확인하세요`, `plate:${ro}:${g.map((x) => x.roId).join(",")}`, "/work");
    }
    await db.update(photoMeta).set({ toldAt: now }).where(inArray(photoMeta.path, due.filter((d) => d.roId === ro).map((d) => d.path)));
  }
}

export type PlateStats = { photos: number; read: number; left: number; plates: number; trusted: number; mine: number; suspects: number; avgMs: number | null; slowMs: number | null; errors: number; recent: { path: string; roId: string; plate: string; car: string; other: string; why: string; at: string }[] };

/** 설정 화면: 판독 시험 결과(지금까지 읽은 사진으로) */
export async function plateStats(db: Db, cfg: PlateCfg): Promise<PlateStats> {
  const rows = await db
    .select({ path: photoMeta.path, roId: photoMeta.roId, readAt: photoMeta.readAt, readMs: photoMeta.readMs, readErr: photoMeta.readErr, plate: photoMeta.plate, det: photoMeta.plateDet, ocr: photoMeta.plateOcr, w: photoMeta.plateW, suspectRo: photoMeta.suspectRo, why: photoMeta.suspectWhy, okAt: photoMeta.okAt, at: photoMeta.suspectAt })
    .from(photoMeta)
    .where(isNotNull(photoMeta.roId));
  const read = rows.filter((r) => r.readAt && !r.readErr);
  const ms = read.map((r) => r.readMs ?? 0).filter((x) => x > 0).sort((a, b) => a - b);
  const trusted = read.filter((r) => trustedDigits({ plate: r.plate, det: r.det, ocr: r.ocr, w: r.w }, cfg));
  const ros = [...new Set(rows.map((r) => r.roId!))];
  const plates = new Map<string, string>();
  for (let i = 0; i < ros.length; i += 500)
    for (const c of await db.select({ id: repairOrder.id, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(repairOrder.id, ros.slice(i, i + 500)))) plates.set(c.id, c.plate);
  const sus = rows.filter((r) => r.suspectRo && !r.okAt);
  const others = [...new Set(sus.map((r) => r.suspectRo!))].filter((x) => !plates.has(x));
  if (others.length) for (const c of await db.select({ id: repairOrder.id, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(repairOrder.id, others))) plates.set(c.id, c.plate);
  const mine = trusted.filter((r) => judgeMine(r.plate!, plateDigits(plates.get(r.roId!)))).length;
  return {
    photos: rows.length,
    read: read.length,
    left: rows.filter((r) => !r.readAt).length,
    plates: read.filter((r) => r.plate).length,
    trusted: trusted.length,
    mine,
    suspects: sus.length,
    avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null,
    slowMs: ms.length ? ms[Math.floor(ms.length * 0.95)] : null,
    errors: rows.filter((r) => r.readErr).length,
    recent: sus
      .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))
      .slice(0, 30)
      .map((r) => ({ path: r.path, roId: r.roId!, plate: r.plate ?? "", car: plates.get(r.roId!) ?? "", other: plates.get(r.suspectRo!) ?? "", why: r.why ?? "", at: r.at?.toISOString() ?? "" })),
  };
}
const judgeMine = (read: string, mine: string) => !!mine && judgePlate(read, mine, [])?.kind === "mine";
