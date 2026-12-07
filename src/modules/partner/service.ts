// 업체 쪽 주문 앱(테크베이 등) — 대표 설명(2026-11-17): "업체 고객의 앱에 접속해 주문 확인, 진행 상태 등록 등을 한다".
// - 테크베이: 이 앱이 인증번호로 로그인해 '입고완료' 주문을 읽어 오고, 고른 주문을 업체 고객 앞 상담(CS)으로 만든다(차량·요청 항목을 불러옴).
//   대표 지시(2026-12-02): 원래 흐름은 '상품화 접수'를 읽어 상담으로 만들고, 입고 시작을 누르면 그쪽 앱의 그 건도 입고완료로 바꾼다.
//   확인될 때까지 '입고완료 주문 읽어 오기'(현행)도 함께 둔다. 어느 쪽에서 불러왔는지는 payload.source 에 남긴다.
// - 그 밖의 앱: 그쪽 주문번호를 상담·수리 건에 손으로 이어 둔다.
// - 진행 상태(입고·작업 시작·수리 완료·출고): 수리 건이 그 단계에 오면 '그쪽 앱에 등록할 일'이 생기고, 사람이 그쪽 앱에 등록한 뒤 '등록함'을 누른다.
import { contentTypeOf, readStored } from "@/modules/platform/storage";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { notifyRole } from "@/modules/platform/notify";
import { colorCodeOf, dueFromMemo } from "./techbay-needs";
import { loadPolicy } from "@/modules/platform/policy";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, consultation, customer, portalOrder, repairOrder, vehicle } from "@/db/schema";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { createConsultation, moveVehicle } from "@/modules/customer/service";
import { normalizePlate } from "@/modules/customer/rules";
import { isPortalStep, PORTAL_STEPS, PORTALS, reachedSteps, type PortalStep, type PortalSync } from "@/modules/money/credit-rules";
import { writeAudit } from "@/modules/platform/audit";
import { actorBranch } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import type { PortalPosted } from "@/db/schema/customer";
import { syncReqIds } from "@/modules/repair/item-link";
import type { CheckedLine } from "./techbay-items";
import { createTechbay, fmtPhone, phoneDigits, requestedOf, TECHBAY_DEFAULT_URL, TechbayError, type ResultItem, type TechbayListStatus, type TechbayOrder, type TechbayPending, type TechbaySession } from "./techbay";

export class PortalError extends UserError {}
type Actor = { id: string; roles: Role[] };
const KEY = "techbay";

/** 상품화 접수 감시(대표 2026-12-03): 켜기·받을 사람·감시 시간·간격과 마지막 읽은 결과 */
export type TechbayWatch = {
  on?: boolean;
  roles?: Role[];
  from?: string;
  to?: string;
  every?: number;
  seen?: string[];
  /** late: 놓친 건(상품화 앱에서 먼저 입고완료) */
  fresh?: { id: string; plate: string; late?: boolean }[];
  error?: "login" | "read" | null;
  fails?: number;
  lastTry?: string;
  lastOk?: string;
};
/** 놓친 건 기준(대표 2026-12-03): 이 날짜 이후 요청만 놓친 건으로 센다. skip 은 '불러오지 않음'으로 빼 둔 주문 */
export type TechbayMissed = { since?: string; skip?: string[] };
type Conf = { url?: string; phone?: string; sessionEnc?: string | null; pending?: TechbayPending | null; watch?: TechbayWatch; missed?: TechbayMissed };

async function loadConf(db: Db): Promise<Conf> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as Conf;
}
async function saveConf(db: Db, patch: Partial<Conf>, by: string | null) {
  const data = { ...(await loadConf(db)), ...patch };
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: by, updatedAt: new Date() } });
}

const must = (a: Actor) => {
  if (!can(a, "portal.order")) throw new PortalError("업체 주문 앱은 대표·공장장·상담원이 씁니다");
};

/** 테크베이 연결 부품. 세션 쿠키는 암호화해 둔다 */
export async function techbayClient(db: Db, actorId: string | null, f?: typeof fetch) {
  const conf = await loadConf(db);
  return createTechbay({
    fetch: f,
    url: conf.url || TECHBAY_DEFAULT_URL,
    getSession: async () => {
      const c = await loadConf(db);
      if (!c.sessionEnc) return null;
      try {
        return JSON.parse(decrypt(c.sessionEnc)) as TechbaySession;
      } catch {
        return null;
      }
    },
    putSession: async (s) => saveConf(db, { sessionEnc: s ? encrypt(JSON.stringify(s)) : null }, actorId),
    getPending: async () => (await loadConf(db)).pending ?? null,
    putPending: async (p) => saveConf(db, { pending: p }, actorId),
  });
}

const wrap = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof TechbayError) throw new PortalError(e.message);
    throw e;
  }
};

export async function techbayStatus(db: Db) {
  const conf = await loadConf(db);
  const st = await (await techbayClient(db, null)).status();
  return { ...st, savedPhone: conf.phone ?? "" };
}

export async function techbaySettings(db: Db, actor: Actor, input: { url: string; phone: string }) {
  must(actor);
  const u = input.url.trim() || TECHBAY_DEFAULT_URL;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw new PortalError(`웹 주소를 정확히 적어 주세요(예: ${TECHBAY_DEFAULT_URL})`);
  }
  if (url.protocol !== "https:") throw new PortalError("웹 주소는 https:// 로 시작해야 합니다");
  const p = phoneDigits(input.phone);
  if (p && !/^01\d{8,9}$/.test(p)) throw new PortalError("휴대폰 번호를 정확히 적어 주세요");
  await saveConf(db, { url: url.origin, phone: p ? fmtPhone(p) : "" }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "techbay.settings", entityType: "app_config", entityId: KEY, after: { url: url.origin } });
}

export async function techbayRequestCode(db: Db, actor: Actor, phone: string, f?: typeof fetch) {
  must(actor);
  await wrap(async () => (await techbayClient(db, actor.id, f)).requestCode(phone));
  const p = phoneDigits(phone);
  if (!(await loadConf(db)).phone) await saveConf(db, { phone: fmtPhone(p) }, actor.id);
}

export async function techbayLogin(db: Db, actor: Actor, code: string, f?: typeof fetch, now = new Date()) {
  must(actor);
  await wrap(async () => (await techbayClient(db, actor.id, f)).login(code, now.toISOString()));
  await writeAudit(db, { actorId: actor.id, action: "techbay.login", entityType: "app_config", entityId: KEY });
}

export async function techbayLogout(db: Db, actor: Actor) {
  must(actor);
  await (await techbayClient(db, actor.id)).logout();
  await writeAudit(db, { actorId: actor.id, action: "techbay.logout", entityType: "app_config", entityId: KEY });
}

async function importedIds(db: Db) {
  return new Set((await db.select({ id: portalOrder.extId }).from(portalOrder).where(eq(portalOrder.platform, "techbay"))).map((r) => r.id));
}

export const listStatusOf = (v: unknown): TechbayListStatus => (v === "requested" ? "requested" : "reception_completed");

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** 놓친 건 기준일: 정해 둔 날, 없으면 이 앱에서 테크베이 주문을 처음 불러온 날. 하나도 안 불러왔으면 null(놓친 건 없음) */
async function missedSince(db: Db, conf: Conf) {
  if (conf.missed?.since && YMD.test(conf.missed.since)) return conf.missed.since;
  const [r] = await db.select({ at: portalOrder.createdAt }).from(portalOrder).where(eq(portalOrder.platform, "techbay")).orderBy(portalOrder.createdAt).limit(1);
  return r ? seoulDate(r.at) : null;
}
/** 놓친 건 고르기: 상품화 앱 입고완료 목록 가운데 아직 안 불러왔고, 빼 두지 않았고, 기준일 이후 요청한 것(요청일을 모르면 넣음) */
function missedFilter(done: Set<string>, since: string | null, skip: Set<string>) {
  return (id: string, at: string) => !!since && !done.has(id) && !skip.has(id) && (!at || at.slice(0, 10) >= since);
}
async function missedRule(db: Db) {
  const conf = await loadConf(db);
  const since = await missedSince(db, conf);
  return { since, isMissed: missedFilter(await importedIds(db), since, new Set(conf.missed?.skip ?? [])) };
}

/** 설정 › 테크베이에 보일 놓친 건 기준 */
export async function techbayMissedInfo(db: Db) {
  const conf = await loadConf(db);
  return { since: await missedSince(db, conf), fixed: !!(conf.missed?.since && YMD.test(conf.missed.since)), skipped: (conf.missed?.skip ?? []).length };
}

/** 기준일 바꾸기(빈 값이면 '처음 불러온 날'로), 빼 둔 건 되살리기 */
export async function techbayMissedSettings(db: Db, actor: Actor, input: { since: string; unskip?: boolean }) {
  must(actor);
  const since = input.since.trim();
  if (since && !YMD.test(since)) throw new PortalError("기준일은 '2026-12-01'처럼 적어 주세요");
  const before = (await loadConf(db)).missed ?? {};
  const missed: TechbayMissed = { ...(since ? { since } : {}), skip: input.unskip ? [] : (before.skip ?? []) };
  await saveConf(db, { missed }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "techbay.missed", entityType: "app_config", entityId: KEY, after: { since: since || null, unskip: !!input.unskip } });
}

/** 놓친 건 가운데 불러오지 않을 것을 목록에서 빼 둔다(예: 이 앱을 쓰기 전 차) */
export async function techbaySkipMissed(db: Db, actor: Actor, ids: string[]) {
  must(actor);
  const want = [...new Set(ids.filter(Boolean))];
  if (!want.length) throw new PortalError("뺄 주문을 하나 이상 골라 주세요");
  const before = (await loadConf(db)).missed ?? {};
  const skip = [...new Set([...(before.skip ?? []), ...want])].slice(-500);
  await saveConf(db, { missed: { ...before, skip } }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "techbay.missed", entityType: "app_config", entityId: KEY, after: { skip: want } });
  return want.length;
}

/** 상품화 접수 읽어 오기(대표 2026-12-03 '단추 하나로 함께'): 상품화접수(입고 전)와 놓친 건(상품화 앱에서 먼저 입고완료)을 한 번에 */
export async function techbayIntakeOrders(db: Db, actor: Actor, f?: typeof fetch) {
  must(actor);
  const done = await importedIds(db);
  const { since, isMissed } = await missedRule(db);
  return wrap(async () => {
    const c = await techbayClient(db, actor.id, f);
    const requested = await c.orders((h) => done.has(h), "requested");
    if (!requested.connected) return { connected: false, requested: [] as TechbayOrder[], missed: [] as TechbayOrder[], since };
    const missed = since ? await c.orders((h, row) => !isMissed(h, requestedOf(row)), "reception_completed") : { connected: true, rows: [] as TechbayOrder[] };
    return { connected: missed.connected, requested: requested.rows, missed: missed.rows, since };
  });
}

/** 테크베이 '입고완료'(또는 '상품화접수') 주문 가운데 아직 안 불러온 것 */
export async function techbayOrders(db: Db, actor: Actor, f?: typeof fetch, listStatus: TechbayListStatus = "reception_completed") {
  must(actor);
  const done = await importedIds(db);
  return wrap(async () => (await techbayClient(db, actor.id, f)).orders((h) => done.has(h), listStatus));
}

const itemsText = (o: TechbayOrder) => o.items.map((i) => (i.type ? `[${i.type}] ${i.content}` : i.content)).join("\n");
/** 상담 '기타 요구' 글: 주문 머리, 작업 항목 줄마다, 메모, 외장 */
const needsOf = (o: TechbayOrder) => [`테크베이 주문 ${o.requestedAt ? `(요청 ${o.requestedAt.slice(0, 10)})` : ""}`.trim(), itemsText(o), o.memo && `메모: ${o.memo}`, o.color && `외장: ${o.color}`].filter(Boolean).join("\n");

/** 외장 색상 코드 넣은 결과: 넣음 · 이미 같음 · 다른 코드가 적혀 있어 그대로 둠(알림) */
export type ColorFill = { kind: "filled" | "same" | "differs"; code: string; was?: string };

/** 차량 색상 코드가 비어 있으면 테크베이 코드로 채운다. 이미 적힌 코드는 바꾸지 않는다 */
async function fillColor(db: Db, actorId: string, v: { id: string; plateNo: string; colorCode: string | null }, code: string): Promise<ColorFill> {
  const was = (v.colorCode ?? "").trim().toUpperCase();
  if (was === code) return { kind: "same", code };
  if (was) return { kind: "differs", code, was };
  await db.update(vehicle).set({ colorCode: code, updatedAt: new Date() }).where(eq(vehicle.id, v.id));
  await writeAudit(db, { actorId, action: "vehicle.update", entityType: "vehicle", entityId: v.plateNo, before: { colorCode: null }, after: { colorCode: code, from: "techbay" } });
  return { kind: "filled", code };
}

/** 불러오기 안내에 붙일 색상 코드 한 마디 */
export function colorFillText(made: { plateNo: string; color?: ColorFill }[]) {
  const filled = made.filter((m) => m.color?.kind === "filled").length;
  const diff = made.filter((m) => m.color?.kind === "differs");
  return [
    filled ? ` · 외장 색상 코드 ${filled}대 차량 정보에 넣음` : "",
    diff.length ? ` · 색상 코드가 테크베이와 다른 차 ${diff.map((m) => `${m.plateNo}(기록 ${m.color!.was}, 테크베이 ${m.color!.code})`).join(", ")}: 차량 정보에서 확인하세요` : "",
  ].join("");
}

/** 고른 테크베이 주문을 업체 고객 앞 상담(CS)으로 만든다. 차량·요청 항목·메모를 불러오고 그쪽 주문과 잇는다 */
export async function importTechbayOrders(db: Db, actor: Actor, customerId: string, hashIds: string[], f?: typeof fetch, now = new Date(), listStatus: TechbayListStatus = "reception_completed") {
  must(actor);
  if (!can(actor, "consult.write")) throw new PortalError("상담을 쓸 수 있는 사람만 주문을 불러옵니다");
  const [c] = await db.select().from(customer).where(eq(customer.id, customerId));
  if (!c || c.kind !== "business") throw new PortalError("주문을 받을 업체 고객을 골라 주세요(고객·차량에서 '업체'로 등록한 고객)");
  const want = new Set(hashIds.filter(Boolean));
  if (!want.size) throw new PortalError("불러올 주문을 하나 이상 골라 주세요");
  const done = await importedIds(db);
  const r = await wrap(async () => (await techbayClient(db, actor.id, f)).orders((h) => done.has(h) || !want.has(h), listStatus));
  if (!r.connected) throw new PortalError("테크베이 연결이 끝났습니다. 인증번호로 다시 로그인해 주세요");
  const made: { consultId: string; docNo: string; plateNo: string; moved: boolean; color?: ColorFill }[] = [];
  const colorOn = (await loadPolicy(db, seoulDate(now)))["intake.techbay_color"] === 1;
  for (const o of r.rows) {
    if (!o.plateNo) continue;
    const plate = normalizePlate(o.plateNo);
    // 이미 다른 고객의 차로 있으면(예: 전 차주) 이 업체로 옮긴다. 지난 상담·수리 기록은 전 고객에게 남는다
    const [same] = await db.select().from(vehicle).where(eq(vehicle.plateNo, plate));
    let moved = false;
    if (same && same.customerId !== customerId) {
      await moveVehicle(db, actor.id, same.id, customerId);
      moved = true;
    }
    // 외장 색 → 차량 색상 코드(대표 결정 2026-12-04, 설정 › 테크베이에서 끔). 빈 칸만 채운다
    const code = colorOn ? colorCodeOf(o.color) : null;
    const color: ColorFill | undefined = !code ? undefined : same ? await fillColor(db, actor.id, same, code) : { kind: "filled", code };
    const row = await createConsultation(
      db,
      actor.id,
      {
        branchId: actorBranch(actor),
        customerId,
        vehicleId: same?.id,
        newVehicle: same ? undefined : { plateNo: plate, vin: o.vin || undefined, maker: o.make || undefined, model: o.model || undefined, year: o.year, mileage: o.mileage || null, colorCode: code ?? undefined },
        mileage: null,
        channel: "partner",
        damageTypes: [],
        // 부위·예비 판단은 비워 둔다(대표 2026-12-01): 작업 항목은 '기타 요구'에 줄마다, 손상 부위는 입고 전 확인에서 채운다
        damageParts: undefined,
        methods: [],
        insurance: "self",
        needs: needsOf(o),
        // 희망 납기 = 메모의 반납일("12/02 (수) 까지 필히 반납")
        wantDate: dueFromMemo(o.memo, o.requestedAt || seoulDate(now)) ?? undefined,
        result: "open",
      },
      now,
    );
    await db.insert(portalOrder).values({
      customerId,
      platform: "techbay",
      extId: o.hashId,
      extNo: o.hashId.slice(0, 10),
      requestedAt: o.requestedAt || null,
      plateNo: plate,
      payload: { ...o, source: listStatus } as unknown as Record<string, unknown>,
      consultationId: row.id,
      createdBy: actor.id,
    });
    await writeAudit(db, { actorId: actor.id, action: "portal.import", entityType: "consultation", entityId: row.docNo, after: { platform: "techbay", ext: o.hashId, plate, source: listStatus } });
    // 재접수(보증 재작업)일 수 있으면 공장장에게 알린다(대표 2026-12-07, 막지 않음)
    await (await import("@/modules/repair/rework-store")).notifyReworkHint(db, row.id, row.docNo, plate, now);
    // 같은 차가 부품대기로 나가 있으면 재입고(같은 수리 건 이어 받기)로 알린다(대표 2026-12-07)
    const back = await (await import("@/modules/repair/parts-out")).resumeHintOf(db, row.id, now);
    if (back) await notifyRole(db, "plant_manager", `부품대기 재입고 같음: ${plate} 상담 ${row.docNo} → ${back.docNo}(${back.note}). 작업 내용 확인 화면에서 '이어 받기'`, `parts-resume-${row.id}`, `/consults/${row.id}/techbay-check`);
    made.push({ consultId: row.id, docNo: row.docNo, plateNo: plate, moved, color });
  }
  return made;
}

/** 화면에 들어올 때: 상품화접수 건수와 그 가운데 아직 안 불러온 건수, 놓친 건 수(대표 요청 2026-12-03). 읽지 못하면 null */
export async function techbayWaitingCount(db: Db, actor: Actor, f?: typeof fetch) {
  must(actor);
  try {
    const c = await techbayClient(db, actor.id, f);
    const ids = await c.listIds("requested");
    if (!ids) return null;
    const done = await importedIds(db);
    // 이미 불러왔지만 아직 입고 시작(수리 건) 전인 것: 따로 센다
    const mine = ids.filter((h) => done.has(h));
    let notStarted = 0;
    if (mine.length) {
      const rows = await db.select({ c: portalOrder.consultationId }).from(portalOrder).where(and(eq(portalOrder.platform, "techbay"), inArray(portalOrder.extId, mine)));
      const cids = rows.map((r) => r.c).filter((c): c is string => !!c);
      const started = cids.length ? new Set((await db.select({ c: repairOrder.consultationId }).from(repairOrder).where(inArray(repairOrder.consultationId, cids))).map((r) => r.c)) : new Set();
      notStarted = cids.filter((c) => !started.has(c)).length;
    }
    const { since, isMissed } = await missedRule(db);
    const late = since ? await c.listBrief("reception_completed") : [];
    if (!late) return null;
    return { total: ids.length, fresh: ids.length - mine.length, notStarted, missed: late.filter((x) => isMissed(x.id, x.at)).length };
  } catch {
    return null;
  }
}

/** 불러온 주문 목록의 상품화 앱 지금 상태(대표 2026-12-04 "메뉴 들어갔을 때 상품화 앱 읽어 갱신, 갱신 버튼 누르면 다시").
 *  상품화접수·입고완료 탭 번호만 읽어 맞춘다. 입고완료 건(결과보고서를 적는 중)과 두 탭에 없는 건은 상세를 하나씩 읽어
 *  결과보고서 결과 수(부품대기·작업불가·작업완료)도 남긴다. 상품화완료는 끝이라 결과까지 읽은 뒤엔 다시 읽지 않는다.
 *  한 번에 상세는 최대 40건. 읽은 상태는 주문 payload.live 에 남긴다. 로그인 안 됐거나 읽지 못하면 null(화면은 예전 상태 그대로) */
export async function techbayRefreshStates(db: Db, actor: Actor, f?: typeof fetch, now = new Date()): Promise<{ at: string; changed: number } | null> {
  must(actor);
  try {
    const c = await techbayClient(db, actor.id, f);
    const [req, rec] = [await c.listIds("requested"), await c.listIds("reception_completed")];
    if (!req || !rec) return null;
    const at = now.toISOString();
    const reqSet = new Set(req);
    const recSet = new Set(rec);
    const rows = await db.select({ id: portalOrder.id, extId: portalOrder.extId, payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.platform, "techbay")).orderBy(desc(portalOrder.createdAt)).limit(100);
    let changed = 0;
    let detailReads = 0;
    const unknown = new Set<string>();
    const shapes = new Set<string>();
    for (const r of rows) {
      const old = (r.payload as { live?: PortalLive } | null)?.live;
      let live: PortalLive | null = null;
      if (reqSet.has(r.extId)) live = { status: "requested", label: "상품화접수", at };
      else if (old?.status === "completed" && old.report?.whole) live = { ...old, at };
      else if (detailReads < 40) {
        detailReads++;
        const d = await c.orderReport(r.extId).catch(() => null);
        if (d) {
          d.report.unknown.forEach((u) => unknown.add(u));
          d.report.mediaShapes?.forEach((m) => shapes.add(m));
          live = { status: d.state.status, label: d.state.label, at, report: { pending: d.report.pending, fail: d.report.fail, done: d.report.done, items: d.report.items, memo: d.report.memo, images: d.report.images, whole: true } };
        } else if (recSet.has(r.extId)) live = { status: "reception_completed", label: "입고완료", at, ...(old?.report ? { report: old.report } : {}) };
      } else if (recSet.has(r.extId)) live = { status: "reception_completed", label: "입고완료", at, ...(old?.report ? { report: old.report } : {}) };
      if (!live) continue;
      if (old?.status !== live.status || JSON.stringify(old?.report ?? null) !== JSON.stringify(live.report ?? null)) changed++;
      // 번호 사슬(대표 2026-12-06): 요청 항목에 상품화 항목 번호를 채우고, 입고 뒤 새로 생긴 요청은 알린다
      const ids = live.report?.items?.length ? await syncRequestIds(db, r, live.report.items, now) : null;
      await db.update(portalOrder).set({ payload: { ...(ids ?? r.payload ?? {}), live } }).where(eq(portalOrder.id, r.id));
    }
    // 결과 값 이름을 아직 다 모른다: 처음 보는 값은 감사 로그에 남겨 다음에 이름을 맞춘다
    if (unknown.size || shapes.size) await writeAudit(db, { actorId: actor.id, action: "portal.read", entityType: "app_config", entityId: KEY, after: { scan: "result_values", unknown: [...unknown], mediaShapes: [...shapes] } });
    return { at, changed };
  } catch {
    return null;
  }
}
/** 결과보고서 사진 한 장(대표 2026-12-05 "앱 링크로 보면 안 되는데"): 갱신 때 남긴 주소만 받아 우리 앱에서 보여 준다(주소를 밖에서 받지 않음) */
export async function techbayResultMedia(db: Db, actor: Actor, orderId: string, item: number, photo: number, f?: typeof fetch) {
  must(actor);
  const [po] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(and(eq(portalOrder.id, orderId), eq(portalOrder.platform, "techbay")));
  const live = liveOf({ payload: po?.payload });
  // item -1 = 결과보고서 전체 사진(result.images)
  const pick = (r: { items?: ResultItem[]; images?: string[] } | undefined) => (item < 0 ? r?.images?.[photo] : r?.items?.[item]?.urls?.[photo]);
  // 우리 서버에 저장해 둔 사본이 있으면 그것을 보여 준다(대표 2026-12-05 "이미 우리 서버에 있는 것은 읽어오지 않아도"). 없을 때만 상품화 앱에서
  const saved = ((po?.payload ?? {}) as { mediaFiles?: Record<string, string> }).mediaFiles?.[`${item}:${photo}`];
  if (saved) {
    try {
      const bytes = new Uint8Array(await readStored(saved));
      return { bytes, type: contentTypeOf(saved) };
    } catch {
      // 사본을 못 읽으면 상품화 앱에서
    }
  }
  const url = pick(live?.report);
  if (!po || !live || !url) throw new PortalError("없는 사진입니다");
  const c = await techbayClient(db, actor.id, f);
  const ok = (r: Response) => r.ok && /^(image|video)\//i.test(r.headers.get("content-type") ?? "");
  let res = await c.media(url);
  // 사진 주소(S3)가 기한이 지났을 수 있다: 그 주문만 다시 읽어 새 주소로 한 번 더(상품화완료 건은 평소 다시 읽지 않으므로)
  if (!ok(res)) {
    const [row] = await db.select({ extId: portalOrder.extId }).from(portalOrder).where(eq(portalOrder.id, orderId));
    const d = row ? await c.orderReport(row.extId).catch(() => null) : null;
    const fresh = pick(d?.report);
    if (d && fresh) {
      const report = { pending: d.report.pending, fail: d.report.fail, done: d.report.done, items: d.report.items, memo: d.report.memo, images: d.report.images, whole: true };
      await db.update(portalOrder).set({ payload: { ...(po.payload ?? {}), live: { ...live, status: d.state.status, label: d.state.label, report } } }).where(eq(portalOrder.id, orderId));
      res = await c.media(fresh);
    }
  }
  const type = res.headers.get("content-type") ?? "";
  if (!ok(res)) throw new PortalError("사진을 받아 오지 못했습니다. ↻ 로 다시 갱신해 보세요");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > 25 * 1024 * 1024) throw new PortalError("사진이 너무 큽니다");
  return { bytes, type };
}
/** 상품화 앱에서 다시 읽은 요청 항목으로 우리 주문의 항목 번호를 채우고 입고 뒤 새 요청을 남긴다. 바뀐 payload(없으면 null) */
async function syncRequestIds(db: Db, r: { id: string; payload: unknown }, fresh: ResultItem[], now: Date): Promise<Record<string, unknown> | null> {
  const [po] = await db.select({ checked: portalOrder.checked, consultationId: portalOrder.consultationId }).from(portalOrder).where(eq(portalOrder.id, r.id));
  const payload = (r.payload ?? {}) as Record<string, unknown> & { items?: TechbayOrder["items"]; added?: { content: string; hashId?: string; at: string }[] };
  const ck = po?.checked as { at: string; by: string; lines: CheckedLine[] } | null;
  const s = syncReqIds(payload.items ?? [], ck?.lines ?? null, fresh, payload.added ?? []);
  if (!s.changed && !s.added.length) return null;
  // 입고 뒤 새 요청은 뒤 번호(요N)로 요청 줄에 더한다: 기타 요구로 두고 진단의 '테크베이 요청 확인 필요'에 나오게(넣거나 닫기)
  const items = [...s.items];
  let lines = s.lines;
  if (ck && lines && s.added.length) {
    for (const a of s.added) {
      const f = fresh.find((x) => (a.hashId ? x.hashId === a.hashId : x.content === a.content));
      items.push({ type: f?.type ?? "", content: a.content, ...(a.hashId ? { hashId: a.hashId } : {}) });
      lines = [...lines, { no: Math.max(items.length, ...lines.map((l) => l.no + 1)), type: f?.type ?? "", text: a.content, read: a.content, skip: true, method: null, items: [], ...(a.hashId ? { ext: a.hashId } : {}) }];
    }
  }
  if (ck && lines && JSON.stringify(lines) !== JSON.stringify(ck.lines)) await db.update(portalOrder).set({ checked: { ...ck, lines } }).where(eq(portalOrder.id, r.id));
  const at = now.toISOString();
  if (s.added.length && po?.consultationId) {
    const [ro] = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.consultationId, po.consultationId)).limit(1);
    if (ro) await notifyRole(db, "plant_manager", `${ro.docNo} 상품화 앱에 입고 뒤 새 요청 ${s.added.length}건: ${s.added.map((a) => a.content).join(", ").slice(0, 80)}`, `tb-added-${ro.docNo}-${s.added.map((a) => a.hashId ?? a.content).join(",")}`.slice(0, 180), `/repairs/${ro.id}`);
  }
  return { ...payload, items, ...(s.added.length ? { added: [...(payload.added ?? []), ...s.added.map((a) => ({ ...a, at }))] } : {}) };
}

export type PortalLive = { status: string; label: string; at: string; report?: { pending: number; fail: number; done: number; items?: ResultItem[]; memo?: string; images?: string[]; whole?: boolean } };
/** 주문에 남은 상품화 앱 상태(갱신으로 읽은 것) */
export const liveOf = (o: { payload: unknown }): PortalLive | null => ((o.payload as { live?: PortalLive } | null)?.live ?? null);

export type OrderRefresh = { changed: false } | { changed: true; what: string[] } | { error: string };

/** 입고 시작 때: 테크베이 주문을 다시 읽어 요청 항목·메모가 바뀌었으면 최종본으로 바꾼다(대표 결정 2026-12-02).
 *  아직 수리 건이 없는 상담만. 항목이 바뀌면 작업 내용 확인을 다시 하게 한다(checked 비움).
 *  읽지 못해도(로그인 끊김·연결 실패) 입고는 막지 않고 이유만 돌려준다. 테크베이 주문이 아니면 null */
export async function refreshTechbayOrder(db: Db, actor: { id: string }, consultationId: string, f?: typeof fetch, now = new Date()): Promise<OrderRefresh | null> {
  const [po] = await db.select().from(portalOrder).where(and(eq(portalOrder.consultationId, consultationId), eq(portalOrder.platform, "techbay")));
  if (!po) return null;
  const [ro] = await db.select({ id: repairOrder.id }).from(repairOrder).where(eq(repairOrder.consultationId, consultationId)).limit(1);
  if (ro) return null;
  let fresh: TechbayOrder | null;
  try {
    fresh = await (await techbayClient(db, actor.id, f)).order(po.extId);
  } catch (e) {
    return { error: e instanceof Error ? e.message.slice(0, 160) : "테크베이에서 읽지 못함" };
  }
  if (!fresh) return { error: "테크베이 연결이 끝나 요청 항목이 바뀌었는지 확인하지 못했습니다" };
  const old = (po.payload ?? {}) as Partial<TechbayOrder> & { source?: string };
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const what: string[] = [];
  // 상품화 항목 번호(hashId)만 새로 붙은 것은 바뀐 것이 아니다(대표 2026-12-06 번호 사슬)
  const bare = (xs: TechbayOrder["items"] | undefined) => (xs ?? []).map((i) => ({ type: i.type, content: i.content }));
  if (!same(bare(old.items), bare(fresh.items))) what.push("작업 항목");
  if ((old.memo ?? "") !== fresh.memo) what.push("메모");
  if ((old.color ?? "") !== fresh.color) what.push("외장");
  if (!what.length) {
    // 글은 같고 번호만 없던 예전 주문: 번호만 채운다
    if (!same(old.items, fresh.items)) await db.update(portalOrder).set({ payload: { ...old, items: fresh.items } as unknown as Record<string, unknown> }).where(eq(portalOrder.id, po.id));
    return { changed: false };
  }
  const merged = { ...old, ...fresh, requestedAt: old.requestedAt || fresh.requestedAt, source: old.source };
  const [cs] = await db.select({ needs: consultation.needs, docNo: consultation.docNo, vehicleId: consultation.vehicleId }).from(consultation).where(eq(consultation.id, consultationId));
  // 외장이 바뀌었고 차량 색상 코드가 비어 있으면 채운다(이미 적힌 코드는 그대로)
  const code = what.includes("외장") ? colorCodeOf(fresh.color) : null;
  if (code && cs?.vehicleId && (await loadPolicy(db, seoulDate(now)))["intake.techbay_color"] === 1) {
    const [v] = await db.select({ id: vehicle.id, plateNo: vehicle.plateNo, colorCode: vehicle.colorCode }).from(vehicle).where(eq(vehicle.id, cs.vehicleId));
    if (v) await fillColor(db, actor.id, v, code);
  }
  const due = dueFromMemo(merged.memo, merged.requestedAt || seoulDate(now));
  await db
    .update(consultation)
    .set({ needs: needsOf(merged as TechbayOrder), ...(due ? { wantDate: due } : {}) })
    .where(eq(consultation.id, consultationId));
  await db
    .update(portalOrder)
    .set({ payload: merged as unknown as Record<string, unknown>, ...(what.includes("작업 항목") ? { checked: null } : {}) })
    .where(eq(portalOrder.id, po.id));
  await writeAudit(db, { actorId: actor.id, action: "portal.refresh", entityType: "consultation", entityId: cs?.docNo ?? consultationId, before: { needs: cs?.needs, items: old.items, memo: old.memo }, after: { what, items: fresh.items, memo: fresh.memo } });
  return { changed: true, what };
}

/** 입고 시작 안내 글에 붙일 한 마디 */
export function refreshText(r: OrderRefresh | null) {
  if (!r) return "";
  if ("error" in r) return ` · ${r.error}`;
  return r.changed ? ` · 테크베이 주문의 ${r.what.join("·")}이(가) 바뀌어 최종본으로 고쳤습니다` : "";
}

/** 그 밖의 업체 앱: 상담에 그쪽 주문번호를 손으로 잇는다 */
export async function linkPortalOrder(db: Db, actor: Actor, consultationId: string, extNo: string) {
  must(actor);
  const [cs] = await db.select({ cs: consultation, c: customer }).from(consultation).innerJoin(customer, eq(customer.id, consultation.customerId)).where(eq(consultation.id, consultationId));
  if (!cs) throw new PortalError("없는 상담입니다");
  if (cs.c.kind !== "business" || !cs.c.portal) throw new PortalError("주문 앱을 쓰는 업체 고객의 상담만 잇습니다(고객 화면에서 '주문 앱'을 먼저 정해 주세요)");
  const no = extNo.trim();
  if (!no || no.length > 60) throw new PortalError("그쪽 앱의 주문번호를 적어 주세요");
  const [exist] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, consultationId));
  if (exist) {
    await db.update(portalOrder).set({ extNo: no, ...(exist.platform === "techbay" ? {} : { extId: no }) }).where(eq(portalOrder.id, exist.id));
  } else {
    const [dup] = await db.select({ id: portalOrder.id }).from(portalOrder).where(and(eq(portalOrder.platform, cs.c.portal), eq(portalOrder.extId, no)));
    if (dup) throw new PortalError("같은 주문번호가 이미 다른 상담에 이어져 있습니다");
    const [v] = cs.cs.vehicleId ? await db.select({ p: vehicle.plateNo }).from(vehicle).where(eq(vehicle.id, cs.cs.vehicleId)) : [];
    await db.insert(portalOrder).values({ customerId: cs.c.id, platform: cs.c.portal, extId: no, extNo: no, plateNo: v?.p ?? null, consultationId, createdBy: actor.id });
  }
  await writeAudit(db, { actorId: actor.id, action: "portal.link", entityType: "consultation", entityId: cs.cs.docNo, after: { ext: no } });
}

/** '등록함'을 누를 때 그쪽 앱의 지금 상태를 읽어 둔다(테크베이에 로그인돼 있을 때만). 실패해도 등록은 막지 않는다 */
async function readPortalState(db: Db, platform: string, extId: string, now: Date, f?: typeof fetch): Promise<PortalPosted["ext"] | null> {
  if (platform !== "techbay" || !extId) return null;
  const readAt = now.toISOString();
  try {
    const st = await (await techbayClient(db, null, f)).orderState(extId);
    if (!st) return null; // 로그인 안 됨: 읽지 않음
    if (st.keys.length || st.status) await writeAudit(db, { actorId: null, action: "portal.read", entityType: "portal_order", entityId: extId, after: { status: st.status, keys: st.keys } });
    return { status: st.status, label: st.label, at: st.at, readAt };
  } catch (e) {
    return { error: e instanceof Error ? e.message.slice(0, 120) : "읽지 못함", readAt };
  }
}

/** 그쪽 앱에 진행 상태를 등록했다고 남긴다 */
export async function markPortalStep(db: Db, actor: Actor, orderId: string, step: string, note: string, now = new Date(), f?: typeof fetch) {
  must(actor);
  if (!isPortalStep(step)) throw new PortalError("등록한 진행 상태를 골라 주세요");
  const v = await portalOrderView(db, { orderId });
  if (!v) throw new PortalError("없는 주문입니다");
  if (v.posted.some((p) => p.step === step)) throw new PortalError(`'${PORTAL_STEPS[step]}'은(는) 이미 등록했다고 적혀 있습니다`);
  if (!v.reached.includes(step)) throw new PortalError(`수리 건이 아직 '${PORTAL_STEPS[step]}' 단계가 아닙니다`);
  const ext = await readPortalState(db, v.o.platform, v.o.extId, now, f);
  const posted: PortalPosted[] = [...v.posted, { step, at: now.toISOString(), by: actor.id, ...(note.trim() ? { note: note.trim() } : {}), ...(ext ? { ext } : {}) }];
  await db.update(portalOrder).set({ posted }).where(eq(portalOrder.id, orderId));
  await writeAudit(db, { actorId: actor.id, action: "portal.step", entityType: "portal_order", entityId: v.o.extNo ?? v.o.extId, after: { step, ...(ext ? { ext } : {}) } });
}

/** '상품화접수'에서 불러온 주문인가(입고 시작 때 그쪽에 입고 완료를 보낼 건) */
export const isFromRequested = (o: { platform: string; payload: unknown }) => o.platform === "techbay" && (o.payload as { source?: unknown } | null)?.source === "requested";

export type ReceptionSync = { ok: true; sent: boolean; label: string } | { ok: false; message: string };

/** 입고 시작(수리 건 열기) 뒤: 상품화접수에서 불러온 주문이면 테크베이 상품화 앱에도 '입고 완료'를 보내고 '입고 등록함'을 자동으로 남긴다.
 *  입고는 막지 않는다: 실패하면 이유를 돌려주고, 업체 주문 앱의 '입고 등록함'(손으로)과 '다시 보내기'가 그대로 남는다.
 *  해당 없는 상담(현행 '입고완료'에서 불러온 것, 다른 앱)이면 null */
export async function syncTechbayReception(db: Db, actor: { id: string }, by: { consultationId?: string; orderId?: string }, f?: typeof fetch, now = new Date()): Promise<ReceptionSync | null> {
  const v = await portalOrderView(db, by);
  if (!v || !isFromRequested(v.o) || !v.ro) return null;
  if (v.posted.some((p) => p.step === "intake")) return null;
  const readAt = now.toISOString();
  try {
    const r = await (await techbayClient(db, actor.id, f)).completeReception(v.o.extId);
    if (!r) throw new TechbayError("테크베이 연결이 끝났습니다. 설정 › 테크베이에서 인증번호로 다시 로그인한 뒤 '상품화 앱에 입고완료 보내기'를 누르세요");
    const posted: PortalPosted[] = [...v.posted, { step: "intake", at: readAt, by: actor.id, auto: true, note: r.sent ? "입고 시작 때 자동으로 보냄" : "그쪽 앱에 이미 입고완료", ext: { status: r.state.status, label: r.state.label, at: r.state.at, readAt } }];
    await db.update(portalOrder).set({ posted }).where(eq(portalOrder.id, v.o.id));
    await writeAudit(db, { actorId: actor.id, action: "portal.sync", entityType: "portal_order", entityId: v.o.extNo ?? v.o.extId, after: { step: "intake", sent: r.sent, status: r.state.status, ro: v.ro.docNo } });
    return { ok: true, sent: r.sent, label: r.state.label };
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 200) : "테크베이에 보내지 못했습니다";
    await writeAudit(db, { actorId: actor.id, action: "portal.sync_fail", entityType: "portal_order", entityId: v.o.extNo ?? v.o.extId, after: { step: "intake", error: message, ro: v.ro.docNo } });
    return { ok: false, message };
  }
}

/** 입고 시작 안내 글 뒤에 붙일 한 마디 */
export function receptionSyncText(r: ReceptionSync | null) {
  if (!r) return "";
  if (r.ok) return r.sent ? " · 테크베이 상품화 앱에도 입고완료를 보냈습니다" : " · 테크베이 상품화 앱은 이미 입고완료였습니다";
  return ` · 테크베이 상품화 앱에 입고완료를 보내지 못했습니다(${r.message}). 테크베이 상품화 접수 화면에서 다시 보내거나 그쪽 앱에서 직접 입고 완료를 누르세요`;
}

/** 상담 또는 주문 하나의 연결 상태: 수리 건 진행으로 등록할 단계, 이미 등록한 단계 */
export async function portalOrderView(db: Db, by: { consultationId?: string; orderId?: string }) {
  const cond = by.orderId ? eq(portalOrder.id, by.orderId) : by.consultationId ? eq(portalOrder.consultationId, by.consultationId) : null;
  if (!cond) return null;
  const [r] = await db.select({ o: portalOrder, c: customer }).from(portalOrder).innerJoin(customer, eq(customer.id, portalOrder.customerId)).where(cond);
  if (!r) return null;
  // 부품대기 재입고 주문은 이어 붙인 수리 건(대표 2026-12-07), 보통 주문은 상담에서 연 수리 건
  const [ro] = r.o.repairOrderId
    ? await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, r.o.repairOrderId))
    : r.o.consultationId
      ? await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.consultationId, r.o.consultationId)).orderBy(desc(repairOrder.createdAt)).limit(1)
      : [];
  const reached = reachedSteps(ro?.status ?? null);
  const posted = r.o.posted ?? [];
  return {
    o: r.o,
    customerName: r.c.name,
    platformLabel: PORTALS[r.o.platform as keyof typeof PORTALS] ?? r.o.platform,
    url: r.c.portalUrl || (r.o.platform === "techbay" ? TECHBAY_DEFAULT_URL : null),
    note: r.c.portalNote,
    ro: ro ?? null,
    reached,
    posted,
    // 테크베이(대표 결정 2026-12-03 '단추 없애고 상태만'): 그쪽 앱 단계는 상품화접수 → 입고완료 → 상품화 완료뿐이라
    // 작업 시작·수리 완료·출고 '등록함'은 두지 않는다. 남는 일은 상품화접수에서 불러온 건의 입고완료를 보내지 못했을 때뿐
    todo: r.o.platform === "techbay" ? (isFromRequested(r.o) && reached.includes("intake") && !posted.some((p) => p.step === "intake") ? (["intake"] as PortalStep[]) : []) : reached.filter((s) => !posted.some((p) => p.step === s)),
    /** 상품화접수에서 불러와 입고완료를 이 앱이 보내는 건 */
    autoIntake: isFromRequested(r.o),
  };
}

/** 수리 건·상담 카드 머리에 보일 그쪽 앱과의 연결 상태 */
export async function portalLinkStatus(db: Db, platform: string) {
  const sync = "manual" as PortalSync;
  if (platform !== "techbay") return { orders: null as null | { connected: boolean; at: string; shop: string }, sync };
  const st = await techbayStatus(db);
  return { orders: { connected: st.connected, at: st.at, shop: st.shop }, sync };
}
export type PortalLink = Awaited<ReturnType<typeof portalLinkStatus>>;

/** 주문 앱 목록(최근): 불러온·이은 주문과 남은 등록 */
export async function portalOrders(db: Db, limit = 100) {
  const rows = await db.select({ id: portalOrder.id }).from(portalOrder).orderBy(desc(portalOrder.createdAt)).limit(limit);
  const out = [];
  for (const r of rows) {
    const v = await portalOrderView(db, { orderId: r.id });
    if (v) out.push(v);
  }
  return out;
}

/** 내 할 일: 그쪽 앱에 등록할 진행 상태 */
export async function portalTodos(db: Db, actor: Actor) {
  type T = { key: string; when: "late" | "today" | "soon"; what: string; detail?: string; href: string; action: string };
  if (!can(actor, "portal.order")) return [] as T[];
  const rows = await db.select({ id: portalOrder.id }).from(portalOrder).where(isNotNull(portalOrder.consultationId)).orderBy(desc(portalOrder.createdAt)).limit(300);
  const out: T[] = [];
  for (const r of rows) {
    const v = await portalOrderView(db, { orderId: r.id });
    if (!v?.ro || !v.todo.length) continue;
    const last: PortalStep = v.todo[v.todo.length - 1];
    out.push({
      key: `portal-${v.o.id}-${last}`,
      when: "today",
      what: `${v.platformLabel.split("(")[0]}에 진행 상태 등록: ${v.ro.docNo} ${v.o.plateNo ?? ""} '${v.todo.map((s) => PORTAL_STEPS[s]).join("·")}'`,
      detail: `${v.customerName} 주문 ${v.o.extNo ?? v.o.extId} · 그쪽 앱에서 등록하고 '등록함'을 누르세요`,
      href: `/repairs/${v.ro.id}#portal`,
      action: "등록하고 체크",
    });
  }
  return out;
}

/** 업체 고객 가운데 주문 앱을 쓰는 곳(불러오기 화면의 고객 고르기) */
export async function portalCustomers(db: Db) {
  return db.select({ id: customer.id, name: customer.name, portal: customer.portal }).from(customer).where(and(eq(customer.kind, "business"), isNotNull(customer.portal))).orderBy(customer.name);
}

export async function consultIdsWithOrders(db: Db, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db.select({ c: portalOrder.consultationId, no: portalOrder.extNo }).from(portalOrder).where(inArray(portalOrder.consultationId, ids));
  return new Map(rows.map((r) => [r.c!, r.no ?? ""]));
}

// ── 상품화 접수 감시(대표 2026-12-03) ─────────────────────────────────────────────
// 우리 서버가 상품화 앱의 '상품화접수' 목록에서 주문 번호·차량번호만 읽어, 새 주문이 들어오면 알린다.
// 대표 지시: 영업시간 밖에는 감시하지 않는다. 감시 시간(시작·끝)·간격·받을 사람은 설정에서 고른다. 처음엔 꺼 둔다.
export const WATCH_ROLES: Role[] = ["owner", "plant_manager", "advisor"];
export const WATCH_DEFAULT = { from: "08:00", to: "20:00", every: 5, roles: WATCH_ROLES };
const WATCH_LINK = "/portal-orders?src=requested";
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function watchSettingsOf(w: TechbayWatch | undefined) {
  return {
    on: !!w?.on,
    roles: (w?.roles ?? WATCH_DEFAULT.roles).filter((r) => WATCH_ROLES.includes(r)),
    from: w?.from && HM.test(w.from) ? w.from : WATCH_DEFAULT.from,
    to: w?.to && HM.test(w.to) ? w.to : WATCH_DEFAULT.to,
    every: w?.every && w.every >= 1 && w.every <= 60 ? Math.round(w.every) : WATCH_DEFAULT.every,
  };
}

async function saveWatch(db: Db, patch: Partial<TechbayWatch>, by: string | null) {
  const c = await loadConf(db);
  await saveConf(db, { watch: { ...(c.watch ?? {}), ...patch } }, by);
}

export async function techbayWatchInfo(db: Db) {
  const w = (await loadConf(db)).watch;
  return { ...watchSettingsOf(w), error: w?.error ?? null, lastOk: w?.lastOk ?? null, lastTry: w?.lastTry ?? null, waiting: (w?.fresh ?? []).length };
}

export async function techbayWatchSettings(db: Db, actor: Actor, input: { on: boolean; roles: string[]; from: string; to: string; every: number }) {
  must(actor);
  if (!HM.test(input.from) || !HM.test(input.to)) throw new PortalError("감시 시간은 '08:00'처럼 시:분으로 적어 주세요");
  if (input.from >= input.to) throw new PortalError("감시 끝 시각은 시작 시각보다 늦어야 합니다");
  const every = Math.round(Number(input.every));
  if (!(every >= 1 && every <= 60)) throw new PortalError("감시 간격은 1분에서 60분 사이로 적어 주세요");
  const roles = WATCH_ROLES.filter((r) => input.roles.includes(r));
  if (input.on && !roles.length) throw new PortalError("알림 받을 사람을 한 명 이상 골라 주세요");
  const before = (await loadConf(db)).watch;
  // 새로 켤 때는 지난 기록을 비워, 켠 뒤 처음 읽을 때 이미 와 있던 주문도 한 번 알린다
  const reset = input.on && !before?.on ? { seen: [], fresh: [], error: null, fails: 0, lastTry: undefined } : {};
  await saveWatch(db, { on: input.on, roles, from: input.from, to: input.to, every, ...reset }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "techbay.watch", entityType: "app_config", entityId: KEY, after: { on: input.on, roles, from: input.from, to: input.to, every } });
}

/** 지금 감시 시간인지: 영업일이고 시작~끝 시각 사이 */
export async function inWatchHours(db: Db, w: TechbayWatch | undefined, now: Date) {
  const st = watchSettingsOf(w);
  const hm = seoulDateTime(now).slice(11, 16);
  if (hm < st.from || hm >= st.to) return false;
  return isBusinessDay(await loadShopCalendar(db), seoulDate(now));
}

/** 미니 PC 의 1분 보고 때마다 불린다. 켜져 있고 감시 시간이며 간격이 지났을 때만 읽는다 */
export async function techbayWatchTick(db: Db, now = new Date(), f?: typeof fetch) {
  const w = (await loadConf(db)).watch;
  const st = watchSettingsOf(w);
  if (!st.on) return { ran: false as const, why: "off" };
  if (!(await inWatchHours(db, w, now))) return { ran: false as const, why: "closed" };
  if (w?.lastTry && now.getTime() - Date.parse(w.lastTry) < st.every * 60_000 - 20_000) return { ran: false as const, why: "wait" };
  await saveWatch(db, { lastTry: now.toISOString() }, null);
  const day = seoulDate(now);
  let list: { id: string; plate: string; at: string }[] | null;
  let late: { id: string; plate: string; at: string }[] | null = [];
  const rule = await missedRule(db);
  try {
    const c = await techbayClient(db, null, f);
    list = await c.listBrief("requested");
    // 놓친 건(대표 2026-12-03): 상품화 앱에서 누가 먼저 입고완료를 누르면 상품화접수 목록에서 빠지므로 입고완료 목록도 본다
    if (list && rule.since) late = await c.listBrief("reception_completed");
  } catch {
    const fails = (w?.fails ?? 0) + 1;
    await saveWatch(db, { fails, error: "read" }, null);
    // 한두 번은 잠깐 끊긴 것일 수 있어 세 번 연달아 실패하면 대표에게(하루 한 번)
    if (fails >= 3) await notifyRole(db, "owner", "테크베이 상품화 접수 감시: 상품화 앱을 읽지 못하고 있습니다", `tb-watch-fail:${day}`, WATCH_LINK);
    return { ran: true as const, why: "read" };
  }
  if (!list || !late) {
    await saveWatch(db, { error: "login", fails: 0 }, null);
    await notifyRole(db, "owner", "테크베이 로그인이 끊겨 상품화 접수를 감시하지 못합니다. 설정 › 테크베이에서 다시 로그인해 주세요", `tb-watch-login:${day}`, WATCH_LINK);
    return { ran: true as const, why: "login" };
  }
  const done = await importedIds(db);
  const seen = new Set(w?.seen ?? []);
  const missed = late.filter((x) => rule.isMissed(x.id, x.at));
  const fresh: { id: string; plate: string; late?: boolean }[] = [...list.filter((x) => !done.has(x.id)).map((x) => ({ id: x.id, plate: x.plate })), ...missed.map((x) => ({ id: x.id, plate: x.plate, late: true }))];
  const neu = fresh.filter((x) => !seen.has(x.id));
  const say = async (rows: typeof neu, head: string) => {
    if (!rows.length) return;
    const first = rows[0].plate || "차량번호 없음";
    const title = `${head.replace("N", String(rows.length))}: ${first}${rows.length > 1 ? ` 외 ${rows.length - 1}` : ""}`;
    for (const r of st.roles) await notifyRole(db, r, title, `tb-new:${rows.map((x) => x.id).sort().join(",").slice(0, 180)}`, WATCH_LINK);
  };
  await say(neu.filter((x) => !x.late), "테크베이 상품화 접수 N건 새로 들어옴");
  await say(neu.filter((x) => x.late), "테크베이 놓친 건 N건(상품화 앱에서 먼저 입고완료)");
  await saveWatch(db, { seen: [...list, ...missed].map((x) => x.id).slice(0, 300), fresh, error: null, fails: 0, lastOk: now.toISOString() }, null);
  return { ran: true as const, why: "ok", fresh: fresh.length, neu: neu.length };
}

/** 사이드 메뉴 '테크베이 상품화 접수' 옆 숫자. 감시를 껐으면 null, 로그인이 끊겼으면 '!' */
export async function techbayWatchBadge(db: Db): Promise<number | "!" | null> {
  const w = (await loadConf(db)).watch;
  if (!w?.on) return null;
  if (w.error === "login") return "!";
  const fresh = w.fresh ?? [];
  if (!fresh.length) return null;
  const done = await importedIds(db);
  const skip = new Set((await loadConf(db)).missed?.skip ?? []);
  return fresh.filter((x) => !done.has(x.id) && !skip.has(x.id)).length || null;
}
