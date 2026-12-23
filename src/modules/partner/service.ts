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
import { loadSync, workNow } from "./sync-timing";
import { isDue, paceNow } from "./sync-timing-rules";
import { notifyRole } from "@/modules/platform/notify";
import { liveData } from "@/modules/platform/live";
import { colorCodeOf, dueFromMemo } from "./techbay-needs";
import { carInfoOn, fillCarFromTechbay } from "./techbay-car";
import { saveReqPhotos } from "./techbay-req-photos";
import { loadPolicy } from "@/modules/platform/policy";
import { and, desc, eq, gte, inArray, isNotNull, isNull, like, lt, notExists, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, consultation, customer, portalOrder, repairOrder, repairStatement, vehicle, workReport } from "@/db/schema";
import { putVehicleColor, vehicleById } from "@/modules/customer/colors";
import { doneKindOf, type DoneInfo } from "./done-kind";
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
import { loadEp } from "./endpoint-conf";
import { createTechbay, outsideReason, fmtPhone, phoneDigits, requestedOf, TECHBAY_DEFAULT_URL, TB_KNOWN_STATUS, TechbayError, TechbayShapeError, type ResultItem, type ResultMedia, type TechbayListStatus, type TechbayOrder, type TechbayPending, type TechbaySession } from "./techbay";
import { josa } from "@/modules/platform/josa";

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
  error?: "login" | "read" | "shape" | null;
  /** 모양이 바뀌었을 때 그 내용(대표 2026-12-07 예고 없는 업데이트) */
  shapeMsg?: string | null;
  fails?: number;
  lastTry?: string;
  lastOk?: string;
  /** 입고한 주문 상태를 백그라운드로 읽는 간격(분, 0=화면 열 때만, 대표 2026-12-07 점검 7번)과 마지막으로 읽은 때 */
  stateEvery?: number;
  lastState?: string;
  /** 동기화 시간(대표 2026-12-11): 주문 상태 읽기 연달아 실패한 수·마지막 성공·간격 늘림 알린 날 */
  stateFails?: number;
  stateOk?: string;
  stateSlowDay?: string;
};
/** 놓친 건 기준(대표 2026-12-03): 이 날짜 이후 요청만 놓친 건으로 센다. skip 은 '불러오지 않음'으로 빼 둔 주문 */
export type TechbayMissed = { since?: string; skip?: string[] };
type Conf = { url?: string; phone?: string; sessionEnc?: string | null; pending?: TechbayPending | null; watch?: TechbayWatch; missed?: TechbayMissed };

async function loadConf(db: Db): Promise<Conf> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as Conf;
}
/** 바꾼 칸만 데이터베이스 안에서 합쳐 쓴다(대표 2026-12-07 점검 6번: 감시·로그인 쿠키·설정 저장이 동시에 쓰여도 서로 지우지 않게) */
async function saveConf(db: Db, patch: Partial<Conf>, by: string | null) {
  const data = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: {
        data: sql`${appConfig.data} || excluded.data`,
        updatedBy: by,
        updatedAt: new Date(),
      },
    });
}

/** 주문 기록(payload)에 바꾼 칸만 합쳐 쓴다(갱신이 오래 걸리는 동안 다른 곳이 쓴 사진 저장 표시 등을 옛 값으로 덮지 않게) */
export async function mergePayload(db: Db, id: string, patch: Record<string, unknown>) {
  const data = JSON.stringify(patch);
  await db
    .update(portalOrder)
    .set({
      payload: sql`coalesce(${portalOrder.payload}, '{}'::jsonb) || ${data}::jsonb`,
    })
    .where(eq(portalOrder.id, id));
}

const must = (a: Actor) => {
  if (!can(a, "portal.order")) throw new PortalError("업체 주문 앱은 대표·공장장·상담원이 씁니다");
};

/** 테크베이 연결 부품. 세션 쿠키는 암호화해 둔다 */
export async function techbayClient(db: Db, actorId: string | null, f?: typeof fetch, over?: { api?: string; paths?: Record<string, string>; count?: boolean }) {
  const conf = await loadConf(db);
  const ep = await loadEp(db);
  return createTechbay({
    fetch: f,
    url: conf.url || TECHBAY_DEFAULT_URL,
    api: over?.api ?? ep.tb.api,
    paths: over?.paths ?? ep.tb.paths,
    count: over?.count,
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
  // 로그인이 끊겨 멈췄던 결과보고서 보내기는 다시 보낼 차례로(점검 ⑥). 다른 까닭으로 멈춘 것은 그대로('다시 보내기')
  const again = await db
    .update(workReport)
    .set({ spState: "queued", spNote: null })
    .where(and(eq(workReport.spState, "failed"), like(workReport.spNote, "%로그인%")))
    .returning({ id: workReport.id });
  await writeAudit(db, { actorId: actor.id, action: "techbay.login", entityType: "app_config", entityId: KEY, ...(again.length ? { after: { requeued: again.length } } : {}) });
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
/**
 * 상품화 접수 화면 읽기 다시 쓰기(대표 2026-12-07 점검 4번): 화면을 열 때·갱신 뒤 화면을 다시 그릴 때·여러 사람이 볼 때 상품화 앱을 매번 다 읽지 않게
 * 짧은 시간(INTAKE_REUSE_MS) 안에 읽은 것은 다시 쓴다. 불러오기('입고')를 하면 비운다
 */
const INTAKE_REUSE_MS = 60_000;
type IntakeCache = { t: number; at: string; v: Awaited<ReturnType<typeof readIntake>> } | null;
// 백그라운드 감시(instrumentation)와 화면이 서로 다른 묶음으로 이 파일을 불러도 같은 값을 보게 프로세스 전역에 둔다
const intakeG = globalThis as unknown as { __tbIntake?: { c: IntakeCache } };
const intakeBox = (intakeG.__tbIntake ??= { c: null });
/** 주문 번호 묶음 열쇠(차례 무관): 새 주문 감시와 화면 목록이 같은 주문들을 보는지 견줄 때 */
export const intakeKey = (xs: readonly { id: string }[]) =>
  xs
    .map((x) => x.id)
    .sort()
    .join(",");
/**
 * 새 주문 감시가 본 '아직 안 불러온 주문'이 화면 목록(재사용 중)과 다르면 재사용을 버리고 열린 화면에 바로 알린다
 * (대표 2026-12-16 "알림과 동시에 업데이트 되어야"). 화면을 연 기기가 없으면 상품화 앱을 더 읽지 않는다.
 */
async function intakeChanged(db: Db, fresh: readonly { id: string }[]) {
  const v = intakeBox.c?.v;
  if (v && intakeKey([...v.requested, ...v.missed].map((o) => ({ id: o.hashId }))) === intakeKey(fresh)) return;
  intakeBox.c = null;
  await liveData(db, "techbay_intake");
}
export const clearIntakeCache = () => {
  intakeBox.c = null;
  briefCache.clear();
};
export async function techbayIntakeOrders(db: Db, actor: Actor, f?: typeof fetch) {
  must(actor);
  const intakeCache = intakeBox.c;
  if (!f && intakeCache && Date.now() - intakeCache.t < INTAKE_REUSE_MS) {
    // 그 사이 불러온 주문은 뺀다
    const done = await importedIds(db);
    const v = intakeCache.v;
    return {
      ...v,
      readAt: intakeCache.at,
      requested: v.requested.filter((o) => !done.has(o.hashId)),
      missed: v.missed.filter((o) => !done.has(o.hashId)),
    };
  }
  const v = await readIntake(db, actor.id, f);
  const readAt = new Date().toISOString();
  if (!f && v.connected) intakeBox.c = { t: Date.now(), at: readAt, v };
  if (v.connected) await syncWatchFresh(db, v).catch(() => {});
  return { ...v, readAt };
}
/** 상품화 접수 화면에서 바로 읽은 목록으로 메뉴 숫자도 맞춘다(대표 2026-12-09 "메뉴 2·목록 3"): 감시가 쉬는 동안 들어온 주문도 숫자에 든다. 알림 보낸 기록(seen)은 건드리지 않는다 */
async function syncWatchFresh(db: Db, v: { requested: TechbayOrder[]; missed: TechbayOrder[] }) {
  const w = (await loadConf(db)).watch;
  if (!w?.on || w.error === "shape") return;
  const fresh = [...v.requested.map((o) => ({ id: o.hashId, plate: o.plateNo })), ...v.missed.map((o) => ({ id: o.hashId, plate: o.plateNo, late: true }))];
  if (intakeKey(fresh) === intakeKey(w.fresh ?? [])) return;
  await saveWatch(db, { fresh }, null);
  // 다른 기기의 메뉴 숫자도 바로 맞게
  await liveData(db, "techbay_intake");
}
async function readIntake(db: Db, actorId: string | null, f?: typeof fetch) {
  const done = await importedIds(db);
  const { since, isMissed } = await missedRule(db);
  return wrap(async () => {
    const c = await techbayClient(db, actorId, f);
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
async function fillColor(db: Db, actorId: string, vehicleId: string, code: string): Promise<ColorFill> {
  const v = await vehicleById(db, vehicleId);
  if (!v) return { kind: "same", code };
  const was = (v.colorCode ?? "").trim().toUpperCase();
  if (was === code) return { kind: "same", code };
  if (was) return { kind: "differs", code, was };
  // 색상 코드 표에서 그 코드 줄을 불러와 잇는다(없으면 만든다, 대표 2026-12-18)
  await putVehicleColor(db, v, { colorCode: code }, "fill");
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
  clearIntakeCache();
  for (const o of r.rows) {
    if (!o.plateNo) continue;
    // 같은 주문을 두 사람이 동시에(또는 두 번) 누르면 하나만 만든다(점검 9번: 빈 상담이 남지 않게)
    if (importing.has(o.hashId)) continue;
    importing.add(o.hashId);
    try {
      const [already] = await db
        .select({ id: portalOrder.id })
        .from(portalOrder)
        .where(and(eq(portalOrder.platform, "techbay"), eq(portalOrder.extId, o.hashId)))
        .limit(1);
      if (already) continue;
      made.push(await importOne(db, actor, customerId, o, colorOn, listStatus, now, f));
    } finally {
      importing.delete(o.hashId);
    }
  }
  return made;
}

/** 지금 불러오는 중인 주문(같은 서버 안 동시 누름 막기) */
const importing = new Set<string>();

async function importOne(db: Db, actor: Actor, customerId: string, o: TechbayOrder, colorOn: boolean, listStatus: TechbayListStatus, now: Date, f?: typeof fetch) {
  {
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
    const color: ColorFill | undefined = !code ? undefined : same ? await fillColor(db, actor.id, same.id, code) : { kind: "filled", code };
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
    const carOn = await carInfoOn(db, now);
    const [po] = await db.insert(portalOrder).values({
      customerId,
      platform: "techbay",
      extId: o.hashId,
      extNo: o.hashId.slice(0, 10),
      requestedAt: o.requestedAt || null,
      plateNo: plate,
      // carFill: 차량 정보를 이미 채운 주문(지난 차 채우기가 다시 읽지 않게)
      payload: { ...o, source: listStatus, ...(carOn ? { carFill: now.toISOString() } : {}) } as unknown as Record<string, unknown>,
      consultationId: row.id,
      createdBy: actor.id,
    }).returning({ id: portalOrder.id });
    // 요청 항목 사진 받아 두기(대표 2026-12-16). 못 받아도 불러오기는 그대로(지난 주문 채우기가 다시)
    await saveReqPhotos(db, po.id, o, async (u, t) => (await techbayClient(db, actor.id, f)).media(u, t), now).catch(() => 0);
    // 상품화 차량 정보(최초 등록일·연료·색 이름·색 값·차대번호·연식·주행거리) 빈 칸 채우기(대표 2026-12-15, 설정 › 테크베이 › 연결에서 끔)
    if (row.vehicleId && carOn) await fillCarFromTechbay(db, actor.id, row.vehicleId, o, { mileage: "up", now, why: "상품화 주문 불러오기" });
    await writeAudit(db, { actorId: actor.id, action: "portal.import", entityType: "consultation", entityId: row.docNo, after: { platform: "techbay", ext: o.hashId, plate, source: listStatus } });
    // 재접수(보증 재작업)일 수 있으면 공장장에게 알린다(대표 2026-12-07, 막지 않음)
    await (await import("@/modules/repair/rework-store")).notifyReworkHint(db, row.id, row.docNo, plate, now);
    // 같은 차가 부품대기로 나가 있으면 재입고(같은 수리 건 이어 받기)로 알린다(대표 2026-12-07)
    const back = await (await import("@/modules/repair/parts-out")).resumeHintOf(db, row.id, now);
    // 최근 수리 없이 출고한 같은 차면 알린다(대표 2026-12-10, 막지 않음)
    const nr = await (await import("@/modules/repair/no-repair")).noRepairHintOf(db, row.id, now);
    if (nr) await notifyRole(db, "plant_manager", `최근 수리 없이 출고한 차: ${plate} 상담 ${row.docNo} — ${nr.docNo}(${nr.reason}, ${nr.days}일 전). 고칠지 업체와 맞춘 뒤 입고하세요`, `no-repair-again-${row.id}`, `/consults/${row.id}/techbay-check`);
    if (back) await notifyRole(db, "plant_manager", `부품대기 재입고 같음: ${plate} 상담 ${row.docNo} → ${back.docNo}(${back.note}). 작업 내용 확인 화면에서 '이어 받기'`, `parts-resume-${row.id}`, `/consults/${row.id}/techbay-check`);
    return {
      consultId: row.id,
      docNo: row.docNo,
      plateNo: plate,
      moved,
      color,
    };
  }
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
/** 화면에 들어올 때 저절로 하는 갱신은 이 시간 안에 한 번만(점검 4번), 입고완료 주문 상세는 이 시간 안에 다시 읽지 않는다(↻ 누르면 다시) */
const REFRESH_REUSE_MS = 3 * 60_000;
/** 같은 상품화 목록을 1분 틱 안에서 두 번 읽지 않게(상태 읽기·새 주문 감시가 같은 두 목록을 봄, 점검 ⑧). 시험(f 넘김)에선 안 씀 */
const BRIEF_REUSE_MS = 50_000;
type Brief = { id: string; plate: string; at: string; mark: string }[];
const briefCache = new Map<string, { t: number; rows: Brief }>();
async function briefs(c: { listBrief: (s: "requested" | "reception_completed") => Promise<Brief | null> }, status: "requested" | "reception_completed", f: typeof fetch | undefined, fresh = false): Promise<Brief | null> {
  const hit = briefCache.get(status);
  if (!f && !fresh && hit && Date.now() - hit.t < BRIEF_REUSE_MS) return hit.rows;
  const rows = await c.listBrief(status);
  if (rows && !f) briefCache.set(status, { t: Date.now(), rows });
  return rows;
}
/** 다시 읽기 기준(설정 › 테크베이 › 동기화 시간): detailMs=상태 그대로인 입고완료 주문을 다시 읽는 간격(null=다시 안 읽음), batch=한 번에 상세 수 */
type RefreshOpts = { detailMs: number | null; batch: number };
async function refreshOpts(db: Db, now: Date): Promise<RefreshOpts> {
  const t = await loadSync(db);
  const m = paceNow(t, "spDetail", await workNow(db, t, now));
  return { detailMs: m > 0 ? m * 60_000 : null, batch: t.batch };
}
let lastRefresh: { t: number; at: string } | null = null;
export async function techbayRefreshStates(db: Db, actor: Actor, f?: typeof fetch, now = new Date(), force = false): Promise<{ at: string; changed: number } | null> {
  must(actor);
  if (!force && !f && lastRefresh && Date.now() - lastRefresh.t < REFRESH_REUSE_MS) return { at: lastRefresh.at, changed: 0 };
  if (force) clearIntakeCache();
  const r = await refreshCore(db, actor.id, f, now, force, await refreshOpts(db, now)).catch(() => null);
  if (r && !f) lastRefresh = { t: Date.now(), at: r.at };
  return r ? { at: r.at, changed: r.changed } : null;
}

/**
 * 갱신 본체(화면·백그라운드 함께). 로그인 안 됐으면 null. 목록·상세 모양이 바뀌었으면 TechbayShapeError 를 던진다.
 * 대상: 최근 불러온 100건 + 아직 끝나지 않은 주문 전부(점검 8번: 오래 걸리는 차도 빠지지 않게)
 */
async function refreshCore(db: Db, actorId: string | null, f: typeof fetch | undefined, now: Date, force: boolean, opt: RefreshOpts): Promise<{ at: string; changed: number; read: number } | null> {
  const c = await techbayClient(db, actorId, f);
  // 화면 ↻(force)는 늘 새로 읽고, 백그라운드는 방금(같은 1분 틱) 읽은 목록을 같이 쓴다(점검 ⑧)
  const [req, rec] = [await briefs(c, "requested", f, force), await briefs(c, "reception_completed", f, force)];
  if (!req || !rec) return null;
  const at = now.toISOString();
  const reqSet = new Set(req.map((x) => x.id));
  const recSet = new Set(rec.map((x) => x.id));
  // 목록 줄의 '바뀐 표시'(판 번호·고친 시각). 그대로면 상세를 다시 읽지 않는다(대표 2026-12-11 "다른 부분만 동기화")
  const markOf = new Map(rec.map((x) => [x.id, x.mark]));
  const all = await db
    .select({
      id: portalOrder.id,
      extId: portalOrder.extId,
      payload: portalOrder.payload,
      plateNo: portalOrder.plateNo,
      consultationId: portalOrder.consultationId,
    })
    .from(portalOrder)
    .where(eq(portalOrder.platform, "techbay"))
    .orderBy(desc(portalOrder.createdAt))
    .limit(500);
  const rows = all.filter((r, i) => {
    const old = (r.payload as { live?: PortalLive } | null)?.live;
    return i < 100 || !liveClosed(old, now);
  });
  let changed = 0;
  let detailReads = 0;
  const unknown = new Set<string>();
  const shapes = new Set<string>();
  for (const r of rows) {
    const old = (r.payload as { live?: PortalLive } | null)?.live;
    let live: PortalLive | null = null;
    const readAgo = now.getTime() - Date.parse(old?.readAt ?? old?.at ?? "1970-01-01");
    const keep = (status: string, label: string): PortalLive => ({
      status,
      label,
      at,
      ...(old?.readAt ? { readAt: old.readAt } : {}),
      ...(old?.mark ? { mark: old.mark } : {}),
      ...(old?.inAt ? { inAt: old.inAt } : {}),
      ...(old?.report ? { report: old.report } : {}),
    });
    if (reqSet.has(r.extId)) live = { status: "requested", label: "상품화접수", at };
    else if (!recSet.has(r.extId) && liveClosed(old, now)) live = { ...old!, at };
    // 입고완료 그대로이고 바뀐 표시도 그대로(또는 표시가 없으면 정한 간격 안)면 상세는 다시 읽지 않는다
    else if (!force && recSet.has(r.extId) && old?.status === "reception_completed" && unchanged(old, markOf.get(r.extId) ?? "", readAgo, opt.detailMs)) live = keep("reception_completed", "입고완료");
    else if (detailReads < opt.batch) {
      detailReads++;
      const d = await c.orderReport(r.extId).catch(() => null);
      if (d && d.state.status) {
        d.report.unknown.forEach((u) => unknown.add(u));
        d.report.mediaShapes?.forEach((m) => shapes.add(m));
        live = {
          status: d.state.status,
          label: d.state.label,
          at,
          readAt: at,
          ...(d.state.status === "completed" ? { doneRead: true } : {}),
          ...(d.state.doneAt ? { doneAt: d.state.doneAt } : old?.doneAt ? { doneAt: old.doneAt } : {}),
          ...(markOf.get(r.extId) ? { mark: markOf.get(r.extId) } : {}),
          ...(d.state.at ? { inAt: d.state.at } : old?.inAt ? { inAt: old.inAt } : {}),
          report: {
            pending: d.report.pending,
            fail: d.report.fail,
            done: d.report.done,
            items: d.report.items,
            memo: d.report.memo,
            images: d.report.images,
            ...(d.report.wholeMedia ? { wholeMedia: d.report.wholeMedia } : {}),
            ...(d.report.acc ? { acc: d.report.acc } : {}),
            ...(d.report.painting !== undefined ? { painting: d.report.painting } : {}),
            ...(d.report.orderMemo !== undefined ? { orderMemo: d.report.orderMemo } : {}),
            whole: true,
          },
        };
      } else if (recSet.has(r.extId)) live = keep("reception_completed", "입고완료");
    } else if (recSet.has(r.extId)) live = keep("reception_completed", "입고완료");
    if (!live) continue;
    // 입고완료를 처음 확인한 시각(대표 2026-12-10 "입고완료 시각 없는 이유"): 상품화 앱 시각을 못 찾을 때 대신 보인다
    if (live.status === "requested") delete live.inSeen;
    else if (live.status === "reception_completed" || live.status === "completed") live.inSeen = old?.inSeen ?? at;
    // 상품화 완료를 처음 확인한 시각(완료 시각을 못 읽을 때 대신)
    if (live.status === "completed") live.doneSeen = old?.status === "completed" ? (old.doneSeen ?? old.readAt ?? at) : (old?.doneSeen ?? at);
    const differs = old?.status !== live.status || JSON.stringify(old?.report ?? null) !== JSON.stringify(live.report ?? null);
    if (differs) changed++;
    // 취소·되돌림 알림(대표 2026-12-07 점검 7번): 모르는 상태(취소 등)로 바뀌었거나 입고완료가 상품화접수로 돌아감
    if (old?.status && old.status !== live.status) await noteStateChange(db, r, old.status, live, now);
    // 번호 사슬(대표 2026-12-06): 요청 항목에 상품화 항목 번호를 채우고, 입고 뒤 새로 생긴 요청은 알린다
    // 바뀐 것이 없으면(상태·결과·읽은 때·바뀐 표시 그대로) 쓰지 않는다(대표 2026-12-11 자원 낭비 없이)
    if (!differs && old && old.readAt === live.readAt && old.mark === live.mark && old.inSeen === live.inSeen && old.inAt === live.inAt) continue;
    await applyLive(db, r, live, f, now, differs);
  }
  // 결과 값 이름을 아직 다 모른다: 처음 보는 값은 감사 로그에 남겨 다음에 이름을 맞춘다
  if (unknown.size || shapes.size)
    await writeAudit(db, {
      actorId,
      action: "portal.read",
      entityType: "app_config",
      entityId: KEY,
      after: {
        scan: "result_values",
        unknown: [...unknown],
        mediaShapes: [...shapes],
      },
    });
  // 상품화 앱에서만 끝난 주문(대표 2026-12-15 "제안대로 수량을 맞출 것"): 10분에 한 번(↻는 바로) 상품화완료 목록 앞쪽만 본다
  if (force || Date.now() - lastOutside >= OUTSIDE_EVERY_MS) {
    lastOutside = Date.now();
    changed += await techbayDoneOutside(db, c, actorId, now).catch(() => 0);
  }
  return { at, changed, read: detailReads };
}

const OUTSIDE_EVERY_MS = 10 * 60_000;
const OUTSIDE_KEY = "techbay.outside";
/** 시간대 없는 상품화 앱 시각(한국 시각) → Date */
function kstAt(v: string | null | undefined) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(:\d{2})?)/.exec(String(v ?? ""));
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+09:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}
async function ownerId(db: Db) {
  const { userRole } = await import("@/db/schema");
  const [u] = await db.select({ id: userRole.userId }).from(userRole).where(eq(userRole.role, "owner")).limit(1);
  return u?.id ?? null;
}
/** 같은 차의 수리 건이 주문 요청 3일 전부터 완료 다음 날 사이에 생겼나 */
async function roNear(db: Db, plate: string, requestedAt: string, completedAt: string) {
  const key = normalizePlate(plate);
  const from = new Date(Date.parse(`${(requestedAt || completedAt).slice(0, 10)}T00:00:00+09:00`) - 3 * 86400_000);
  const to = new Date(Date.parse(`${(completedAt || requestedAt).slice(0, 10)}T00:00:00+09:00`) + 2 * 86400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return false;
  const rows = await db
    .select({ plate: vehicle.plateNo, at: repairOrder.createdAt })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(gte(repairOrder.createdAt, from), lt(repairOrder.createdAt, to)));
  return rows.some((r) => normalizePlate(r.plate) === key);
}
let lastOutside = 0;
/**
 * 우리 앱을 거치지 않고 상품화 앱에서 '상품화 완료'된 주문(작업불가로 바로 끝낸 차 등)을 주문 기록으로 남긴다.
 * 접수 건은 모두 통계에 잡히게(대표 2026-12-15) 상담·수리 건을 그 주문 날짜로 만들고 '수리 없이 출고'로 닫는다(청구 없음).
 * 공장장(수리 없이 출고 알림)·대표에게 한 번 알린다. 넣은 수를 돌려준다
 */
export async function techbayDoneOutside(db: Db, c: { doneOutside: ReturnType<typeof createTechbay>["doneOutside"] }, actorId: string | null, now = new Date()) {
  const [cust] = await db.select({ id: customer.id }).from(customer).where(and(eq(customer.kind, "business"), eq(customer.portal, "techbay"))).orderBy(customer.createdAt).limit(1);
  if (!cust) return 0;
  const known = new Set((await db.select({ e: portalOrder.extId }).from(portalOrder).where(eq(portalOrder.platform, "techbay"))).map((r) => r.e));
  // 처음 한 번은 상품화완료 목록 끝까지 본다(지난 주문 가운데 빠진 것), 그 뒤로는 앞쪽만
  const [mark] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, OUTSIDE_KEY));
  const full = !(mark?.data as { scanned?: string } | undefined)?.scanned;
  const found = await c.doneOutside((h) => known.has(h), { full });
  if (!found) return 0;
  const at = now.toISOString();
  if (full) await db.insert(appConfig).values({ key: OUTSIDE_KEY, data: { scanned: at } }).onConflictDoUpdate({ target: appConfig.key, set: { data: { scanned: at }, updatedAt: now } });
  let n = 0;
  // 접수 건은 모두 통계에 잡혀야 한다(대표 2026-12-15): 상담 → 수리 건 → '수리 없이 출고'로 남긴다(그 주문 날짜로)
  const sysId = await ownerId(db);
  if (!sysId) return 0;
  const actor: Actor = { id: sysId, roles: ["owner"] };
  for (const { order: o, det, completedAt } of found) {
    // 손으로 이은 주문(주문 번호를 따로 적은 것)일 수 있으면 넣지 않는다: 같은 차의 수리 건이 그 주문 기간에 있음
    if (!o.plateNo || (await roNear(db, o.plateNo, o.requestedAt, completedAt))) continue;
    if (importing.has(o.hashId)) continue;
    importing.add(o.hashId);
    try {
      const [already] = await db.select({ id: portalOrder.id }).from(portalOrder).where(and(eq(portalOrder.platform, "techbay"), eq(portalOrder.extId, o.hashId))).limit(1);
      if (already) continue;
      const reason = outsideReason(det) || "상품화 앱에서 상품화 완료";
      const reqAt = kstAt(o.requestedAt) ?? now;
      const doneAt = kstAt(completedAt) ?? reqAt;
      const made = await importOne(db, actor, cust.id, o, false, "reception_completed", reqAt);
      const [po] = await db.select({ id: portalOrder.id }).from(portalOrder).where(and(eq(portalOrder.platform, "techbay"), eq(portalOrder.extId, o.hashId)));
      await db.update(portalOrder).set({ checked: { at, by: sysId, lines: [] } }).where(eq(portalOrder.id, po.id));
      await mergePayload(db, po.id, { outside: { at, reason, completedAt }, live: { status: "completed", label: "상품화 완료", at, readAt: at, doneRead: true, doneSeen: at, ...(doneAt ? { doneAt: doneAt.toISOString() } : {}) } });
      const { startRepair } = await import("@/modules/repair/service");
      const ro = await startRepair(db, sysId, made.consultId, reqAt);
      // 통계·목록이 접수한 날로 세도록 만든 시각도 그 주문 날짜로
      await db.update(consultation).set({ createdAt: reqAt }).where(eq(consultation.id, made.consultId));
      await db.update(repairOrder).set({ createdAt: reqAt }).where(eq(repairOrder.id, ro.id));
      const { sendOutNoRepair } = await import("@/modules/repair/no-repair");
      await sendOutNoRepair(db, actor, ro.id, { reason: "상품화 앱에서만 완료(작업불가 등)", confirmName: "", confirmVia: "" }, doneAt);
      n++;
      await writeAudit(db, { actorId: null, action: "portal.outside", entityType: "portal_order", entityId: o.hashId, after: { plate: o.plateNo, reason, completedAt, consult: made.docNo } });
      const title = `상품화 앱에서만 완료된 주문을 수리 건으로 남김: ${o.plateNo} ${o.carName ?? ""} — ${reason}. 수리 없이 출고(청구 없음)`.replace(/\s+/g, " ");
      await notifyRole(db, "owner", title.slice(0, 300), `tb-outside-${o.hashId}`, `/repairs/${ro.id}`);
    } catch (e) {
      await writeAudit(db, { actorId: null, action: "portal.outside", entityType: "portal_order", entityId: o.hashId, after: { error: e instanceof Error ? e.message.slice(0, 200) : "실패" } });
    } finally {
      importing.delete(o.hashId);
    }
  }
  return n;
}

/**
 * 입고완료 주문을 다시 읽지 않아도 되나: 목록의 바뀐 표시가 달라졌으면 곧바로 다시 읽고,
 * 같거나 없으면 정한 간격(동기화 시간 '결과보고서 다시 읽기', null=다시 안 읽음)마다 한 번 읽는다.
 * 바뀐 표시는 칸 이름을 실제 응답으로 확인하지 못했고, 사진·결과를 고칠 때 바뀌는지도 모른다(대표 2026-12-11 "짐작 금지", 점검 ①).
 * 그래서 표시가 같다는 것만 믿고 영영 안 읽지는 않는다
 */
export function unchanged(old: { mark?: string }, mark: string, readAgo: number, detailMs: number | null) {
  if (mark && old.mark !== mark) return false;
  return detailMs === null || readAgo < detailMs;
}

/** 상품화 앱 주문 상태가 뜻밖으로 바뀜: 공장장에게 한 번 알린다(막지 않음) */
async function noteStateChange(
  db: Db,
  r: {
    id: string;
    extId: string;
    plateNo: string | null;
    consultationId: string | null;
  },
  was: string,
  live: PortalLive,
  now: Date,
) {
  const known = (TB_KNOWN_STATUS as readonly string[]).includes(live.status);
  const back = live.status === "requested" && (was === "reception_completed" || was === "completed");
  if (known && !back) return;
  const [ro] = r.consultationId ? await db.select({ id: repairOrder.id, docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.consultationId, r.consultationId)).limit(1) : [];
  const who = `${r.plateNo ?? ""}${ro ? ` ${ro.docNo}` : ""}`.trim();
  const title = back ? `${who}: 상품화 앱에서 입고완료가 '상품화접수'로 되돌려졌습니다. 테크베이에 까닭을 확인하세요` : `${who}: 상품화 앱 주문 상태가 '${live.label || live.status}'${josa(live.label || live.status, "으로")} 바뀌었습니다(취소일 수 있음). 작업을 멈출지 테크베이에 확인하세요`;
  await notifyRole(db, "plant_manager", title, `tb-state-${r.extId}-${live.status}`.slice(0, 180), ro ? `/repairs/${ro.id}` : "/portal-orders?tab=in");
  await writeAudit(db, {
    actorId: null,
    action: "portal.state",
    entityType: "portal_order",
    entityId: r.extId,
    before: { status: was },
    after: { status: live.status, label: live.label },
  });
  void now;
}
/** 결과보고서 사진 한 장(대표 2026-12-05 "앱 링크로 보면 안 되는데"): 갱신 때 남긴 주소만 받아 우리 앱에서 보여 준다(주소를 밖에서 받지 않음) */
export async function techbayResultMedia(db: Db, actor: Actor, orderId: string, item: number, photo: number, f?: typeof fetch) {
  must(actor);
  const [po] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(and(eq(portalOrder.id, orderId), eq(portalOrder.platform, "techbay")));
  const live = liveOf({ payload: po?.payload });
  // item -1 = 결과보고서 전체 사진(result.images)
  const pick = (r: { items?: ResultItem[]; images?: string[] } | undefined) => (item < 0 ? r?.images?.[photo] : r?.items?.[item]?.urls?.[photo]);
  // 우리 서버에 저장해 둔 사본이 있으면 그것을 보여 준다(대표 2026-12-05 "이미 우리 서버에 있는 것은 읽어오지 않아도"). 없을 때만 상품화 앱에서
  // 받은 기록 열쇠: 파일 번호(m:번호·w:번호, 2026-12-11부터) 먼저, 없으면 예전 차례 열쇠
  const files = ((po?.payload ?? {}) as { mediaFiles?: Record<string, string> }).mediaFiles ?? {};
  const u = pick(live?.report);
  const mid = u ? (item < 0 ? live?.report?.wholeMedia : live?.report?.items?.[item]?.media)?.find((m) => m.url === u)?.id : undefined;
  const saved = (mid ? files[`${item < 0 ? "w" : "m"}:${mid}`] : undefined) || files[`${item}:${photo}`];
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
      const report = {
        pending: d.report.pending,
        fail: d.report.fail,
        done: d.report.done,
        items: d.report.items,
        memo: d.report.memo,
        images: d.report.images,
        ...(d.report.wholeMedia ? { wholeMedia: d.report.wholeMedia } : {}),
        ...(d.report.acc ? { acc: d.report.acc } : {}),
        whole: true,
      };
      await mergePayload(db, orderId, {
        live: { ...live, status: d.state.status, label: d.state.label, report, ...(d.state.status === "completed" ? { doneRead: true } : {}) },
      });
      res = await c.media(fresh);
    }
  }
  const type = res.headers.get("content-type") ?? "";
  if (!ok(res)) throw new PortalError("사진을 받아 오지 못했습니다. ↻ 로 다시 갱신해 보세요");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > 25 * 1024 * 1024) throw new PortalError("사진이 너무 큽니다");
  return { bytes, type };
}
/**
 * 새로 읽은 상품화 상태(live)를 주문에 적는다: 요청 항목 번호 채우기·입고 뒤 새 요청 → 저장 → (수리 건이 있으면) 메모 바뀜·요청 다시 맞추기.
 * 상태 읽기(refreshCore)와 결과보고서 열 때 한 대 맞추기(syncReportNow)가 같이 쓴다
 */
export async function applyLive(db: Db, r: { id: string; payload: unknown; consultationId: string | null }, live: PortalLive, f: typeof fetch | undefined, now: Date, differs = true) {
  const ids = live.report?.items?.length ? await syncRequestIds(db, r, live.report.items, now) : null;
  await mergePayload(db, r.id, {
    live,
    ...(ids ? { items: ids.items, ...(ids.added ? { added: ids.added } : {}) } : {}),
  });
  // 수리 건이 있는 주문(입고 뒤): 담당자 메모 바뀜 알림·요청 바뀜 다시 맞추기(대표 2026-12-15)
  if (r.consultationId && (differs || ids)) await afterLiveChange(db, r.id, r.consultationId, live, f, now).catch(() => null);
}

/**
 * 입고 뒤 상품화 앱이 바뀌었을 때(대표 2026-12-15 "우리 앱을 기준으로"):
 * - 담당자 메모가 입고 때와 다르면 메모·희망 납기를 새 값으로 고치고 공장장에게 알림
 * - 요청이 더해지거나 빠졌으면 요청 목록 전체를 견적 줄에 다시 맞춤(설정 › 테크베이 › 번호 잇기)
 */
async function afterLiveChange(db: Db, poId: string, consultationId: string, live: PortalLive, f: typeof fetch | undefined, now: Date) {
  const [ro] = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.consultationId, consultationId)).orderBy(desc(repairOrder.createdAt)).limit(1);
  // 출고했거나 취소한 수리 건은 건드리지 않는다
  if (!ro || ro.status === "cancelled" || ro.status === "delivered") return;
  const memo = live.report?.orderMemo;
  if (memo !== undefined) {
    const [po] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, poId));
    const pl = (po?.payload ?? {}) as Partial<TechbayOrder>;
    if ((pl.memo ?? "").trim() !== memo.trim()) {
      await mergePayload(db, poId, { memo, memoChangedAt: now.toISOString(), memoBefore: pl.memo ?? "" });
      const due = dueFromMemo(memo, pl.requestedAt || seoulDate(now));
      if (due) await db.update(consultation).set({ wantDate: due }).where(eq(consultation.id, consultationId));
      await writeAudit(db, { actorId: null, action: "portal.memo", entityType: "repair_order", entityId: ro.docNo, before: { memo: pl.memo ?? "" }, after: { memo, ...(due ? { wantDate: due } : {}) } });
      await notifyRole(db, "plant_manager", `${ro.docNo} 상품화 담당자 메모가 바뀌었습니다: ${memo.replace(/\s+/g, " ").slice(0, 120) || "(비움)"}${due ? ` · 희망 납기 ${due}` : ""}`, `tb-memo-${ro.id}-${now.toISOString().slice(0, 16)}`, `/repairs/${ro.id}`);
    }
  }
  const { rematchRequests } = await import("@/modules/repair/req-rematch");
  await rematchRequests(db, ro.id, now, f);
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

export type PortalLive = {
  status: string;
  label: string;
  at: string;
  readAt?: string;
  /** 상품화 목록 줄의 바뀐 표시(판 번호·고친 시각, 있을 때만) — 같으면 상세를 다시 읽지 않는다 */
  mark?: string;
  /** 상품화 앱이 입고완료한 시각(주문 상세에서 찾았을 때, 대표 2026-12-10) */
  inAt?: string;
  /** 우리 앱이 입고완료(또는 상품화 완료)를 처음 확인한 시각 */
  inSeen?: string;
  /** 상품화 앱의 상품화 완료 시각(주문 상세 completed_at, 대표 2026-12-21) */
  doneAt?: string;
  /** 우리 앱이 상품화 완료를 처음 확인한 시각 */
  doneSeen?: string;
  report?: {
    pending: number;
    fail: number;
    done: number;
    items?: ResultItem[];
    memo?: string;
    images?: string[];
    /** 결과보고서 전체 사진의 파일 번호(사진 받기가 새것·빠진 것을 가림) */
    wholeMedia?: ResultMedia[];
    /** 교환/판금 부위 체크(상품화 앱 result.accident_repairs) */
    acc?: { part: string; repair: "exchange" | "weld" }[];
    /** 판금/도색 묶음이 있나(없으면 교환/판금 칸 숨김) */
    painting?: boolean;
    /** 담당자 메모(주문 상세 memo): 입고 때 받은 메모(payload.memo)와 다르면 고치고 공장장 알림 */
    orderMemo?: string;
    whole?: boolean;
  };
  /** 상품화 완료된 뒤 결과보고서를 한 번 읽었음(점검 ⑩): 완료 직전에 바뀐 것까지 받은 뒤에만 다시 읽지 않는다 */
  doneRead?: boolean;
};

/**
 * 더 읽지 않아도 되는 주문(대표 2026-12-11 점검 ⑦·⑩):
 * - 상품화 완료 뒤 결과보고서를 한 번 읽음(예전 기록은 마지막으로 읽은 지 3일 지난 것)
 * - 모르는 상태(취소 등)로 이미 읽어 알린 것: 두 목록 어디에 다시 나타나면 그때 다시 본다
 */
export function liveClosed(l: PortalLive | null | undefined, now: Date) {
  if (!l?.status) return false;
  if (l.status === "completed") return !!l.report?.whole && (!!l.doneRead || now.getTime() - Date.parse(l.readAt ?? l.at ?? "") > 3 * 86400_000);
  return !(TB_KNOWN_STATUS as readonly string[]).includes(l.status) && !!l.readAt;
}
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
  let tb: Awaited<ReturnType<typeof techbayClient>>;
  try {
    tb = await techbayClient(db, actor.id, f);
    fresh = await tb.order(po.extId);
  } catch (e) {
    return { error: e instanceof Error ? e.message.slice(0, 160) : "테크베이에서 읽지 못함" };
  }
  if (!fresh) return { error: "테크베이 연결이 끝나 요청 항목이 바뀌었는지 확인하지 못했습니다" };
  // 입고 때 다시 읽은 차량 정보로 빈 칸 채우기·주행거리 새 값(대표 2026-12-15)
  const [cv] = await db.select({ vehicleId: consultation.vehicleId }).from(consultation).where(eq(consultation.id, consultationId));
  if (cv?.vehicleId && (await carInfoOn(db, now))) await fillCarFromTechbay(db, actor.id, cv.vehicleId, fresh, { mileage: "up", now, why: "입고 때 상품화 다시 읽기" });
  // 요청 사진: 입고 전에 새로 붙은 사진만 받는다(대표 2026-12-16)
  await saveReqPhotos(db, po.id, fresh, tb.media, now).catch(() => 0);
  // 요청 사진을 받으며 payload 가 바뀌었을 수 있어 다시 읽는다
  const [poNow] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, po.id));
  const old = (poNow?.payload ?? po.payload ?? {}) as Partial<TechbayOrder> & { source?: string };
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
    await fillColor(db, actor.id, cs.vehicleId, code);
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
  return r.changed ? ` · 테크베이 주문의 ${r.what.join("·")}${josa(r.what.join("·"), "이")} 바뀌어 최종본으로 고쳤습니다` : "";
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
  if (v.posted.some((p) => p.step === step)) throw new PortalError(`'${PORTAL_STEPS[step]}'${josa(PORTAL_STEPS[step], "은")} 이미 등록했다고 적혀 있습니다`);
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
  return viewOf(r.o, r.c, ro ?? null);
}

type RoBrief = { id: string; docNo: string; status: (typeof repairOrder.$inferSelect)["status"] };
function viewOf(o: typeof portalOrder.$inferSelect, c: typeof customer.$inferSelect, ro: RoBrief | null) {
  const reached = reachedSteps(ro?.status ?? null);
  const posted = o.posted ?? [];
  return {
    o,
    customerName: c.name,
    platformLabel: PORTALS[o.platform as keyof typeof PORTALS] ?? o.platform,
    url: c.portalUrl || (o.platform === "techbay" ? TECHBAY_DEFAULT_URL : null),
    note: c.portalNote,
    ro,
    reached,
    posted,
    // 테크베이(대표 결정 2026-12-03 '단추 없애고 상태만'): 그쪽 앱 단계는 상품화접수 → 입고완료 → 상품화 완료뿐이라
    // 작업 시작·수리 완료·출고 '등록함'은 두지 않는다. 남는 일은 상품화접수에서 불러온 건의 입고완료를 보내지 못했을 때뿐
    todo: o.platform === "techbay" ? (isFromRequested(o) && reached.includes("intake") && !posted.some((p) => p.step === "intake") ? (["intake"] as PortalStep[]) : []) : reached.filter((s) => !posted.some((p) => p.step === s)),
    /** 상품화접수에서 불러와 입고완료를 이 앱이 보내는 건 */
    autoIntake: isFromRequested(o),
  };
}

/**
 * 불러온 주문 목록(최근 먼저). limit 없으면 전부(대표 2026-12-15 "수량을 맞출 것": 상품화 앱 숫자와 같게 100건 한도 없앰).
 * 줄마다 따로 읽지 않고 업체·수리 건을 한 번에 읽는다
 */
export async function portalOrders(db: Db, limit?: number) {
  const base = db.select({ o: portalOrder, c: customer }).from(portalOrder).innerJoin(customer, eq(customer.id, portalOrder.customerId)).orderBy(desc(portalOrder.createdAt));
  const rows = limit ? await base.limit(limit) : await base;
  if (!rows.length) return [];
  const roIds = [...new Set(rows.map((r) => r.o.repairOrderId).filter((x): x is string => !!x))];
  const csIds = [...new Set(rows.filter((r) => !r.o.repairOrderId).map((r) => r.o.consultationId).filter((x): x is string => !!x))];
  const pick = { id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, consultationId: repairOrder.consultationId, createdAt: repairOrder.createdAt };
  const byId = new Map((roIds.length ? await db.select(pick).from(repairOrder).where(inArray(repairOrder.id, roIds)) : []).map((r) => [r.id, r]));
  // 상담마다 가장 늦게 연 수리 건(portalOrderView와 같음)
  const byCs = new Map<string, (typeof byId extends Map<string, infer V> ? V : never)>();
  for (const r of csIds.length ? await db.select(pick).from(repairOrder).where(inArray(repairOrder.consultationId, csIds)) : []) {
    const had = byCs.get(r.consultationId!);
    if (!had || r.createdAt > had.createdAt) byCs.set(r.consultationId!, r);
  }
  return rows.map(({ o, c }) => {
    const ro = o.repairOrderId ? byId.get(o.repairOrderId) : o.consultationId ? byCs.get(o.consultationId) : undefined;
    return viewOf(o, c, ro ? { id: ro.id, docNo: ro.docNo, status: ro.status } : null);
  });
}


/**
 * 상품화 완료 주문의 구분(청구·수리 없이 출고·보증·출고 전, 대표 2026-12-15 '진행').
 * 수리 건의 '수리 없이 출고'·보증 재작업 기록과 마지막 정비명세서 금액을 한 번에 읽는다. 열쇠 = portal_order id
 */
export async function portalDoneKinds(db: Db, rows: { o: typeof portalOrder.$inferSelect; ro: { id: string } | null }[]) {
  const roIds = [...new Set(rows.map((r) => r.ro?.id).filter((x): x is string => !!x))];
  const ros = new Map(
    (roIds.length ? await db.select({ id: repairOrder.id, noRepair: repairOrder.noRepair, rework: repairOrder.rework }).from(repairOrder).where(inArray(repairOrder.id, roIds)) : []).map((r) => [r.id, r]),
  );
  // 수리 건마다 가장 늦게 만든 정비명세서
  const won = new Map<string, { won: number; at: Date; out: Date | null }>();
  for (const st of roIds.length ? await db.select({ ro: repairStatement.repairOrderId, won: repairStatement.totalWon, at: repairStatement.createdAt, out: repairStatement.deliveredAt }).from(repairStatement).where(inArray(repairStatement.repairOrderId, roIds)) : []) {
    const had = won.get(st.ro);
    if (!had || st.at > had.at) won.set(st.ro, { won: st.won, at: st.at, out: st.out });
  }
  const out = new Map<string, DoneInfo>();
  for (const { o, ro } of rows) {
    const r = ro ? ros.get(ro.id) : undefined;
    const outside = (o.payload as { outside?: { reason?: string } } | null)?.outside;
    const rw = r?.rework ?? null;
    out.set(
      o.id,
      doneKindOf({
        noRepairReason: r?.noRepair ? r.noRepair.reason || "" : null,
        outsideReason: !ro && outside ? outside.reason || "" : null,
        statementWon: ro ? (won.get(ro.id)?.won ?? null) : null,
        priorRo: rw?.priorRoId && rw.priorDocNo ? { id: rw.priorRoId, docNo: rw.priorDocNo } : null,
        reworkReason: rw?.reason ?? null,
        // 출고 일시: 수리 없이 출고는 그 처리 시각, 그 밖은 마지막 정비명세서 인도 시각
        outAt: r?.noRepair?.at ?? (ro ? (won.get(ro.id)?.out?.toISOString() ?? null) : null),
      }),
    );
  }
  return out;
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
// 기본 감시 시간 = 하루 내내(대표 2026-12-09 "기본 확인시간을 24시간으로"). 끝 '23:59'는 그 1분까지 포함한다
export const WATCH_DEFAULT = {
  from: "00:00",
  to: "23:59",
  every: 5,
  roles: WATCH_ROLES,
  stateEvery: 30,
};
const WATCH_LINK = "/portal-orders?src=requested";
/** 감시 끝이 이 값이면 자정까지(시각 칸에 24:00을 적을 수 없어서) */
export const WATCH_ALL_DAY_END = "23:59";
/** 00:00~23:59 = 하루 내내 */
export const watchAllDay = (st: { from: string; to: string }) => st.from === "00:00" && st.to === WATCH_ALL_DAY_END;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function watchSettingsOf(w: TechbayWatch | undefined) {
  return {
    on: !!w?.on,
    roles: (w?.roles ?? WATCH_DEFAULT.roles).filter((r) => WATCH_ROLES.includes(r)),
    from: w?.from && HM.test(w.from) ? w.from : WATCH_DEFAULT.from,
    to: w?.to && HM.test(w.to) ? w.to : WATCH_DEFAULT.to,
    every: w?.every && w.every >= 1 && w.every <= 60 ? Math.round(w.every) : WATCH_DEFAULT.every,
    stateEvery: typeof w?.stateEvery === "number" && w.stateEvery >= 0 && w.stateEvery <= 240 ? Math.round(w.stateEvery) : WATCH_DEFAULT.stateEvery,
  };
}

async function saveWatch(db: Db, patch: Partial<TechbayWatch>, by: string | null) {
  const c = await loadConf(db);
  await saveConf(db, { watch: { ...(c.watch ?? {}), ...patch } }, by);
}

export async function techbayWatchInfo(db: Db) {
  const w = (await loadConf(db)).watch;
  return {
    ...watchSettingsOf(w),
    error: w?.error ?? null,
    shapeMsg: w?.shapeMsg ?? null,
    lastOk: w?.lastOk ?? null,
    lastTry: w?.lastTry ?? null,
    lastState: w?.lastState ?? null,
    waiting: (w?.fresh ?? []).length,
  };
}

export async function techbayWatchSettings(
  db: Db,
  actor: Actor,
  input: {
    on: boolean;
    roles: string[];
    from: string;
    to: string;
    every?: number;
    stateEvery?: number;
  },
) {
  must(actor);
  if (!HM.test(input.from) || !HM.test(input.to)) throw new PortalError("감시 시간은 '08:00'처럼 시:분으로 적어 주세요");
  if (input.from >= input.to) throw new PortalError("감시 끝 시각은 시작 시각보다 늦어야 합니다");
  // 감시 간격은 동기화 시간으로 옮김(점검 ⑧). 예전 값은 동기화 시간을 저장하기 전까지 쓰려고 그대로 둔다
  const prev = watchSettingsOf((await loadConf(db)).watch).every;
  const every = input.every === undefined || !Number.isFinite(input.every) ? prev : Math.round(input.every);
  if (!(every >= 1 && every <= 60)) throw new PortalError("감시 간격은 1분에서 60분 사이로 적어 주세요");
  const stateEvery = input.stateEvery === undefined || !Number.isFinite(input.stateEvery) ? undefined : Math.round(input.stateEvery);
  if (stateEvery !== undefined && !(stateEvery >= 0 && stateEvery <= 240)) throw new PortalError("입고한 주문 상태 읽기 간격은 0(읽지 않음)에서 240분 사이로 적어 주세요");
  const roles = WATCH_ROLES.filter((r) => input.roles.includes(r));
  if (input.on && !roles.length) throw new PortalError("알림 받을 사람을 한 명 이상 골라 주세요");
  const before = (await loadConf(db)).watch;
  // 새로 켤 때는 지난 기록을 비워, 켠 뒤 처음 읽을 때 이미 와 있던 주문도 한 번 알린다
  const reset = input.on && !before?.on ? { seen: [], fresh: [], error: null, fails: 0, lastTry: undefined } : {};
  await saveWatch(
    db,
    {
      on: input.on,
      roles,
      from: input.from,
      to: input.to,
      every,
      ...(stateEvery !== undefined ? { stateEvery } : {}),
      ...reset,
    },
    actor.id,
  );
  await writeAudit(db, {
    actorId: actor.id,
    action: "techbay.watch",
    entityType: "app_config",
    entityId: KEY,
    after: {
      on: input.on,
      roles,
      from: input.from,
      to: input.to,
      every,
      stateEvery,
    },
  });
}

/** 지금 감시 시간인지: 영업일이고 시작~끝 시각 사이 */
export async function inWatchHours(db: Db, w: TechbayWatch | undefined, now: Date) {
  const st = watchSettingsOf(w);
  const hm = seoulDateTime(now).slice(11, 16);
  if (hm < st.from || (st.to === WATCH_ALL_DAY_END ? hm > st.to : hm >= st.to)) return false;
  return isBusinessDay(await loadShopCalendar(db), seoulDate(now));
}

/** 미니 PC 의 1분 보고 때마다 불린다. 켜져 있고 감시 시간이며 간격이 지났을 때만 읽는다 */
export async function techbayWatchTick(db: Db, now = new Date(), f?: typeof fetch, force = false) {
  // 입고한 주문 상태 백그라운드 읽기(대표 2026-12-07 점검 7번): 감시 켜기와 따로, 감시 시간 안에 정한 간격마다
  await techbayStateTick(db, now, f, force).catch(() => {});
  const w = (await loadConf(db)).watch;
  const st = watchSettingsOf(w);
  if (!st.on) return { ran: false as const, why: "off" };
  if (!(await inWatchHours(db, w, now))) return { ran: false as const, why: "closed" };
  // 간격은 설정 › 테크베이 › 동기화 시간 '상품화 새 주문 감시'(점검 ⑧, 공통 기준 3)
  const t = await loadSync(db);
  // force: 빠른 확인(fast-sync.ts)이 상품화 건수가 바뀐 것을 봤을 때. 간격은 건너뛰지만 켜기·감시 시간은 그대로 따른다
  if (!force && !isDue(t, "spNew", await workNow(db, t, now), w?.lastTry, w?.fails ?? 0, now)) return { ran: false as const, why: "wait" };
  await saveWatch(db, { lastTry: now.toISOString() }, null);
  const day = seoulDate(now);
  let list: { id: string; plate: string; at: string }[] | null;
  let late: { id: string; plate: string; at: string }[] | null = [];
  const rule = await missedRule(db);
  try {
    const c = await techbayClient(db, null, f);
    list = await briefs(c, "requested", f);
    // 놓친 건(대표 2026-12-03): 상품화 앱에서 누가 먼저 입고완료를 누르면 상품화접수 목록에서 빠지므로 입고완료 목록도 본다
    if (list && rule.since) late = await briefs(c, "reception_completed", f);
  } catch (e) {
    // 모양이 바뀜(예고 없는 업데이트, 대표 2026-12-07): 기다리지 않고 바로 대표에게
    if (e instanceof TechbayShapeError) {
      await saveWatch(db, { error: "shape", shapeMsg: e.message, fails: 0 }, null);
      await notifyRole(db, "owner", `테크베이 상품화 앱이 바뀐 것 같습니다: ${e.message}. 불러오기를 멈췄습니다. 주문은 상품화 앱에서 직접 보고 ? 도움말 '막혔을 때' 순서로 처리하세요`, `tb-watch-shape:${day}`, WATCH_LINK);
      return { ran: true as const, why: "shape" };
    }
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
    for (const r of st.roles)
      await notifyRole(
        db,
        r,
        title,
        `tb-new:${rows
          .map((x) => x.id)
          .sort()
          .join(",")
          .slice(0, 180)}`,
        WATCH_LINK,
      );
  };
  await say(
    neu.filter((x) => !x.late),
    "테크베이 상품화 접수 N건 새로 들어옴",
  );
  await say(
    neu.filter((x) => x.late),
    "테크베이 놓친 건 N건(상품화 앱에서 먼저 입고완료)",
  );
  await saveWatch(
    db,
    {
      seen: [...list, ...missed].map((x) => x.id).slice(0, 300),
      fresh,
      error: null,
      shapeMsg: null,
      fails: 0,
      lastOk: now.toISOString(),
    },
    null,
  );
  // 메뉴 숫자(watch.fresh)가 바뀐 그 순간 화면 목록도 같이(재사용 버리고 열린 화면 다시 그림)
  if (intakeKey(fresh) !== intakeKey(w?.fresh ?? []) || intakeBox.c) await intakeChanged(db, fresh).catch(() => {});
  return {
    ran: true as const,
    why: "ok",
    fresh: fresh.length,
    neu: neu.length,
  };
}

/** 빠른 확인(fast-sync.ts)을 해도 되나: 로그인돼 있고, 새 주문 감시가 켜져 있거나 끝나지 않은 주문이 있을 때만 */
export async function techbayFastReady(db: Db, now = new Date()): Promise<string | null> {
  const conf = await loadConf(db);
  if (!conf.sessionEnc) return "로그인 안 됨";
  if (watchSettingsOf(conf.watch).on && (await inWatchHours(db, conf.watch, now))) return null;
  return (await techbayHasOpen(db, now)) ? null : "진행 중인 주문 없음";
}

/** 불러온 테크베이 주문 중 아직 끝나지 않은 것이 있나(상태 읽기·빠른 확인은 이때만) */
export async function techbayHasOpen(db: Db, now = new Date()) {
  const open = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.platform, "techbay")).orderBy(desc(portalOrder.createdAt)).limit(200);
  return open.some((r) => {
    const l = (r.payload as { live?: PortalLive } | null)?.live;
    return !liveClosed(l, now);
  });
}

/** 관제 출고를 본 즉시 상품화 주문 상태를 바로 읽는다(대표 2026-12-21 "관제 출고를 10초 안에"): 간격 건너뜀 */
export async function techbayStateNow(db: Db, now = new Date(), f?: typeof fetch) {
  await techbayStateTick(db, now, f, true);
}

/** 입고한 주문 상태 백그라운드 읽기(설정 › 테크베이 › 동기화 시간, 대표 2026-12-11): 로그인돼 있고, 근무 시간·쉬는 시간 간격이 지났고,
 *  아직 끝나지 않은 주문이 있을 때만. 연달아 실패하면 간격을 늘리고(설정) 그날 한 번 대표에게 알린다 */
async function techbayStateTick(db: Db, now: Date, f?: typeof fetch, force = false) {
  const conf = await loadConf(db);
  const w = conf.watch;
  if (!conf.sessionEnc) return;
  const t = await loadSync(db);
  const work = await workNow(db, t, now);
  const fails = w?.stateFails ?? 0;
  if (!force && !isDue(t, "spState", work, w?.lastState, fails, now)) return;
  // 불러온 주문 중 아직 상품화 완료(결과보고서 다 읽음)가 아닌 것이 없으면 읽지 않는다(두 곳 읽기 줄이기)
  if (!(await techbayHasOpen(db, now))) return;
  await saveWatch(db, { lastState: now.toISOString() }, null);
  const day = seoulDate(now);
  const failed = async () => {
    const n = fails + 1;
    await saveWatch(db, { stateFails: n }, null);
    if (t.slow && n >= 2 && w?.stateSlowDay !== day) {
      await saveWatch(db, { stateSlowDay: day }, null);
      await notifyRole(db, "owner", `상품화 앱 주문 상태를 ${n}번 연달아 읽지 못해 읽는 간격을 늘렸습니다. 다시 읽히면 원래 간격으로 돌아갑니다`, `tb-state-slow:${day}`, SYNC_LINK);
    }
  };
  try {
    const r = await refreshCore(db, null, f, now, false, { detailMs: paceNow(t, "spDetail", work) > 0 ? paceNow(t, "spDetail", work) * 60_000 : null, batch: t.batch });
    if (r) {
      await saveWatch(db, { stateFails: 0, stateOk: now.toISOString() }, null);
      // 결과보고서 사진·동영상 받기는 상태 읽기 바로 뒤에(공통 기준 3, 점검 ④: 관제 따라가기를 꺼도 받음)
      await (await import("./result-photos")).importResultPhotos(db, now, f).catch(() => 0);
    } else await failed();
  } catch (e) {
    if (e instanceof TechbayShapeError) {
      await saveWatch(db, { error: "shape", shapeMsg: e.message }, null);
      await notifyRole(db, "owner", `테크베이 상품화 앱이 바뀐 것 같습니다: ${e.message}. 불러오기를 멈췄습니다. ? 도움말 '막혔을 때'를 보세요`, `tb-watch-shape:${day}`, WATCH_LINK);
    } else await failed();
  }
}
const SYNC_LINK = "/settings/techbay?tab=sync";

/** 동기화 시간 탭에 보일 상품화 쪽 마지막·다음 읽기 */
export async function techbaySyncState(db: Db) {
  const c = await loadConf(db);
  return { connected: !!c.sessionEnc, last: c.watch?.lastState ?? null, ok: c.watch?.stateOk ?? null, fails: c.watch?.stateFails ?? 0 };
}

/** 불러왔지만 아직 입고(수리 건) 전인 주문 수. 화면 '상품화접수' 목록에 남아 있는 줄과 같은 기준(상품화 완료된 것은 뺌) */
async function importedWaiting(db: Db) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(portalOrder)
    .where(
      and(
        isNull(portalOrder.repairOrderId),
        sql`${portalOrder.payload}->'live'->>'status' is distinct from 'completed'`,
        notExists(db.select({ x: sql`1` }).from(repairOrder).where(eq(repairOrder.consultationId, portalOrder.consultationId))),
      ),
    );
  return r?.n ?? 0;
}

/** 사이드 메뉴 '테크베이 상품화 접수' 옆 숫자 = 아직 안 불러온 주문·놓친 건 + 불러왔지만 입고 전인 주문
 *  (대표 2026-12-23 "접수건이 1이면 배지도 1": '입고'만 누르고 작업 내용 확인을 안 마친 차도 센다).
 *  감시를 껐으면 null, 로그인이 끊겼으면 '!' */
export async function techbayWatchBadge(db: Db): Promise<number | "!" | null> {
  const conf = await loadConf(db);
  const w = conf.watch;
  if (w?.error === "shape") return "!";
  if (!w?.on) return null;
  if (w.error === "login") return "!";
  const waiting = await importedWaiting(db);
  const fresh = w.fresh ?? [];
  if (!fresh.length) return waiting || null;
  const done = await importedIds(db);
  const skip = new Set(conf.missed?.skip ?? []);
  return fresh.filter((x) => !done.has(x.id) && !skip.has(x.id)).length + waiting || null;
}

// ── 손으로 만든 상담을 상품화 주문과 잇기(대표 2026-12-07 점검 12번) ─────────────────────────────
// 상품화 앱이 끊겼을 때 직원이 상담을 손으로 만들어 입고했다가, 로그인이 돌아오면 그 주문과 잇는다.
// 이으면 입고완료 보내기·결과보고서·요청 번호 사슬이 다른 주문과 같게 돈다. 같은 차 상담이 하나 더 생기지 않는다.

/** 상품화 주문(번호판) → 이을 수 있는 상담: 30일 안 테크베이 업체 고객 상담 가운데 상품화 주문과 아직 안 이어진 것(손으로 적은 주문번호만 있는 것 포함) */
export async function techbayAttachCandidates(db: Db, orders: { hashId: string; plateNo: string }[], now = new Date()) {
  const out = new Map<string, { consultId: string; docNo: string; roDocNo: string | null }>();
  const plates = [...new Set(orders.map((o) => normalizePlate(o.plateNo)).filter(Boolean))];
  if (!plates.length) return out;
  const since = new Date(now.getTime() - 30 * 86400_000);
  const rows = await db
    .select({
      id: consultation.id,
      docNo: consultation.docNo,
      plate: vehicle.plateNo,
      at: consultation.createdAt,
      portal: customer.portal,
    })
    .from(consultation)
    .innerJoin(vehicle, eq(vehicle.id, consultation.vehicleId))
    .innerJoin(customer, eq(customer.id, consultation.customerId))
    .where(and(inArray(vehicle.plateNo, plates), eq(customer.portal, "techbay")));
  const recent = rows.filter((r) => r.at >= since && r.portal === "techbay");
  if (!recent.length) return out;
  const pos = await db
    .select({ c: portalOrder.consultationId, payload: portalOrder.payload })
    .from(portalOrder)
    .where(
      inArray(
        portalOrder.consultationId,
        recent.map((r) => r.id),
      ),
    );
  const linked = new Set(pos.filter((p) => (p.payload as { hashId?: unknown } | null)?.hashId).map((p) => p.c));
  const ros = await db
    .select({ c: repairOrder.consultationId, docNo: repairOrder.docNo })
    .from(repairOrder)
    .where(
      inArray(
        repairOrder.consultationId,
        recent.map((r) => r.id),
      ),
    );
  for (const o of orders) {
    const key = normalizePlate(o.plateNo);
    const c = recent.filter((r) => r.plate === key && !linked.has(r.id)).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    if (c)
      out.set(o.hashId, {
        consultId: c.id,
        docNo: c.docNo,
        roDocNo: ros.find((r) => r.c === c.id)?.docNo ?? null,
      });
  }
  return out;
}

/** 상담 하나를 상품화 주문과 잇는다. 수리 건 전이면 상담 '기타 요구'도 주문 내용으로 바꾼다 */
export async function techbayAttachOrder(db: Db, actor: Actor, consultationId: string, hashId: string, f?: typeof fetch, now = new Date()) {
  must(actor);
  const [cs] = await db.select({ cs: consultation, c: customer }).from(consultation).innerJoin(customer, eq(customer.id, consultation.customerId)).where(eq(consultation.id, consultationId));
  if (!cs || cs.c.portal !== "techbay") throw new PortalError("테크베이 업체 고객의 상담만 잇습니다");
  const [dup] = await db
    .select({ id: portalOrder.id })
    .from(portalOrder)
    .where(and(eq(portalOrder.platform, "techbay"), eq(portalOrder.extId, hashId)));
  if (dup) throw new PortalError("이 상품화 주문은 이미 다른 상담과 이어져 있습니다");
  const r = await wrap(async () => {
    const c = await techbayClient(db, actor.id, f);
    const o = await c.order(hashId);
    if (!o) return null;
    const req = await c.listIds("requested");
    return {
      o,
      source: (req ?? []).includes(hashId) ? ("requested" as const) : ("reception_completed" as const),
    };
  });
  if (!r) throw new PortalError("테크베이 연결이 끝났습니다. 인증번호로 다시 로그인해 주세요");
  const plate = normalizePlate(r.o.plateNo);
  const [v] = cs.cs.vehicleId ? await db.select({ p: vehicle.plateNo }).from(vehicle).where(eq(vehicle.id, cs.cs.vehicleId)) : [];
  if (v && plate && v.p !== plate) throw new PortalError(`번호판이 다릅니다(상담 ${v.p}, 상품화 주문 ${plate})`);
  const payload = { ...r.o, source: r.source } as unknown as Record<string, unknown>;
  const [exist] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, consultationId));
  if (exist && (exist.payload as { hashId?: unknown } | null)?.hashId) throw new PortalError("이 상담은 이미 상품화 주문과 이어져 있습니다");
  if (exist)
    await db
      .update(portalOrder)
      .set({
        platform: "techbay",
        extId: hashId,
        extNo: hashId.slice(0, 10),
        requestedAt: r.o.requestedAt || null,
        plateNo: plate || exist.plateNo,
        payload,
      })
      .where(eq(portalOrder.id, exist.id));
  else
    await db.insert(portalOrder).values({
      customerId: cs.c.id,
      platform: "techbay",
      extId: hashId,
      extNo: hashId.slice(0, 10),
      requestedAt: r.o.requestedAt || null,
      plateNo: plate || null,
      payload,
      consultationId,
      createdBy: actor.id,
    });
  const [ro] = await db.select({ id: repairOrder.id }).from(repairOrder).where(eq(repairOrder.consultationId, consultationId)).limit(1);
  // 수리 건 전이면 요청 항목을 상담에 넣는다(입고 때 작업 내용 확인을 거침). 수리 건이 있으면 손으로 쓴 내용은 그대로 둔다
  if (!ro)
    await db
      .update(consultation)
      .set({ needs: needsOf(r.o), updatedAt: now })
      .where(eq(consultation.id, consultationId));
  clearIntakeCache();
  await writeAudit(db, {
    actorId: actor.id,
    action: "portal.attach",
    entityType: "consultation",
    entityId: cs.cs.docNo,
    before: exist ? { ext: exist.extId } : null,
    after: { ext: hashId, source: r.source, ro: !!ro },
  });
  return { docNo: cs.cs.docNo, ro: !!ro, source: r.source };
}
