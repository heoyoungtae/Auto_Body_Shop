// 테크베이 관제시스템 읽기 설정과 읽기(입고 차량 현황표, 대표 2026-12-04).
// 관제 주소·아이디·비밀번호·업체 번호는 설정 › 테크베이 › 관제시스템에서 대표가 넣는다(비밀번호·토큰은 암호화, 화면에 다시 안 보임).
// 현황표에 무엇을 실을지(관제 남은 작업, 관제에만 있는 차)도 같은 곳에서 고친다(대표 원칙 "모든 규칙은 설정에서").
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, customer, vehicle, vehicleColor } from "@/db/schema";
import { vehicleById } from "@/modules/customer/colors";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { loadAliases } from "@/modules/repair/sub-names";
import { loadEp } from "./endpoint-conf";
import {
  applyRscFill,
  FILL_DEFAULTS,
  fillCandidates,
  fillVehicle,
  type FillOpts,
} from "./rsc-fill";
import {
  createRsc,
  RSC_DEFAULT_URL,
  RSC_DEFAULT_VENDOR,
  RscError,
  type RscCar,
} from "./rsc";

const KEY = "techbay-rsc";
type Actor = { id: string; roles: Role[] };

/** 현황표 기준(처음 값: 관제 남은 작업 싣기 켬, 관제에만 있는 차도 싣기 켬, 손글씨 메모 칸 켬) */
export type ShopSheetOpts = {
  rsc: boolean;
  rscOnly: boolean;
  memo: boolean;
  /** 실시간 현황 화면을 저절로 새로 보는 간격(초, 대표 2026-12-05 "메뉴 누르면 실시간 현황") */
  live: number;
  /** 인쇄 2쪽 '작업별 보기'(대표 2026-12-05 작업별 보기 더하기) */
  batch: boolean;
  /** 도장 한 번에 드는 시간(분). 작업별 보기에서 그날 도장 시간을 대략 셀 때 씀. 처음 75 = 관제 기록 4일(12/1~12/4) 중앙값 74분 */
  paintMin: number;
  /** 다른 파츠에 맞지 않는 견적 줄을 받는 관제 파츠 이름(쉼표로, 앞이 먼저) */
  catchAll: string;
  /** 관제 파츠 이름마다 견적 줄 이름에서 찾을 낱말('도어캐치: 캐치 / 가니시: 가니시·가니쉬') */
  partWords: string;
};
export const SHEET_DEFAULTS: ShopSheetOpts = {
  rsc: true,
  rscOnly: true,
  memo: true,
  live: 60,
  batch: true,
  paintMin: 75,
  catchAll: "차체, 기타 부품, 차량전체",
  partWords: "도어캐치: 캐치 / 가니시: 가니시·가니쉬·클래딩 / 사이드미러: 미러",
};

type Conf = {
  url?: string;
  vendorId?: number;
  username?: string;
  passwordEnc?: string | null;
  tokenEnc?: string | null;
  /** 토큰을 받은 때(대표 2026-12-15 관제 토큰 만료 전 새벽 다시 로그인) */
  tokenAt?: string | null;
  lastOk?: string | null;
  lastError?: string | null;
  sheet?: Partial<ShopSheetOpts>;
  /** 입고완료 뒤 차량 정보 채우기 설정과 이미 채운 차(vehicle id → 때) */
  fill?: Partial<FillOpts>;
  filled?: Record<string, string>;
  lastFillTry?: string | null;
  /** 아이디·비밀번호가 틀려 자동 로그인을 멈춰 둠(대표 2026-12-07 계정 잠김 막기). 비밀번호를 다시 저장하거나 연결 시험이 되면 비운다 */
  loginBlock?: { at: string; msg: string } | null;
};

async function loadConf(db: Db): Promise<Conf> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as Conf;
}
/**
 * 바꾼 칸만 합쳐 쓴다(대표 2026-12-07 점검 6번): 매분 여러 일(따라가기·차량 정보 채우기·현황표)이 같은 설정을 동시에 쓰므로
 * 통째로 다시 쓰면 서로 지운다. 데이터베이스 안에서 jsonb || 로 합쳐 한 번에 쓴다
 */
async function saveConf(db: Db, patch: Partial<Conf>, by: string | null) {
  const data = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { data: sql`${appConfig.data} || excluded.data`, updatedBy: by, updatedAt: new Date() },
    });
}

const dec = (v: string | null | undefined) => {
  if (!v) return "";
  try {
    return decrypt(v);
  } catch {
    return "";
  }
};

/**
 * 회사 계정 직원(대표 2026-12-22): 관제 회사 계정 아이디를 자기 관제 계정(내 계정)으로 가진 쓰는 직원(허준수 = 상품화 앱 로그인).
 * 관제가 먼저 출고한 차의 남은 칸·자동 합격 검사자로 적는다. 없으면 null
 */
export async function companyUser(db: Db): Promise<{ id: string; name: string } | null> {
  const name = ((await loadConf(db)).username ?? "").trim().toLowerCase();
  if (!name) return null;
  const rows = await db.select({ id: appUser.id, name: appUser.name, login: appUser.rscLogin, active: appUser.active }).from(appUser).where(isNotNull(appUser.rscLogin));
  const hit = rows.filter((r) => r.active && (r.login ?? "").trim().toLowerCase() === name);
  return hit.length === 1 ? { id: hit[0].id, name: hit[0].name } : null;
}

/** 설정 화면에 보이는 값(비밀번호는 넣었는지만) */
export async function rscInfo(db: Db) {
  const c = await loadConf(db);
  return {
    url: c.url || RSC_DEFAULT_URL,
    vendorId: c.vendorId ?? RSC_DEFAULT_VENDOR,
    username: c.username ?? "",
    hasPassword: !!c.passwordEnc,
    lastOk: c.lastOk ?? null,
    lastError: c.lastError ?? null,
    loginBlock: c.loginBlock ?? null,
    sheet: { ...SHEET_DEFAULTS, ...(c.sheet ?? {}) },
    fill: { ...FILL_DEFAULTS, ...(c.fill ?? {}) },
    filledCount: Object.keys(c.filled ?? {}).length,
    lastFillTry: c.lastFillTry ?? null,
    company: await companyUser(db),
  };
}

const mustOwner = (a: Actor) => {
  if (!can(a, "settings.edit"))
    throw new UserError("관제시스템 연결은 대표가 정합니다");
};

export async function rscSettings(
  db: Db,
  actor: Actor,
  input: {
    url: string;
    vendorId: string;
    username: string;
    password: string;
    clear?: boolean;
  },
) {
  mustOwner(actor);
  if (input.clear) {
    await saveConf(
      db,
      {
        username: "",
        passwordEnc: null,
        tokenEnc: null,
        lastOk: null,
        lastError: null,
        loginBlock: null,
      },
      actor.id,
    );
    await writeAudit(db, {
      actorId: actor.id,
      action: "rsc.clear",
      entityType: "app_config",
      entityId: KEY,
    });
    return;
  }
  let url: URL;
  try {
    url = new URL(input.url.trim() || RSC_DEFAULT_URL);
  } catch {
    throw new UserError(
      `관제 주소를 정확히 적어 주세요(예: ${RSC_DEFAULT_URL})`,
    );
  }
  if (url.protocol !== "https:")
    throw new UserError("관제 주소는 https:// 로 시작해야 합니다");
  const vendorId = Number(input.vendorId.trim() || RSC_DEFAULT_VENDOR);
  if (!Number.isInteger(vendorId) || vendorId <= 0)
    throw new UserError("업체 번호는 숫자입니다(제이모터스 228)");
  const before = await loadConf(db);
  const username = input.username.trim();
  const patch: Partial<Conf> = { url: url.origin, vendorId, username };
  // 비밀번호 칸을 비워 두면 예전 비밀번호를 그대로 쓴다
  if (input.password) patch.passwordEnc = encrypt(input.password, "sensitive");
  // 계정을 고쳐 저장하면 멈춰 둔 자동 로그인을 다시 연다
  if (input.password || username !== (before.username ?? "")) patch.loginBlock = null;
  // 계정·주소가 바뀌면 예전 토큰은 버린다
  if (
    input.password ||
    username !== (before.username ?? "") ||
    url.origin !== (before.url || RSC_DEFAULT_URL)
  )
    patch.tokenEnc = null;
  await saveConf(db, patch, actor.id);
  await writeAudit(db, {
    actorId: actor.id,
    action: "rsc.settings",
    entityType: "app_config",
    entityId: KEY,
    after: {
      url: url.origin,
      vendorId,
      username,
      password: input.password ? "바꿈" : "그대로",
    },
  });
}

export async function rscSheetSettings(
  db: Db,
  actor: Actor,
  sheet: ShopSheetOpts,
) {
  mustOwner(actor);
  if (!Number.isInteger(sheet.live) || sheet.live < 30 || sheet.live > 600)
    throw new UserError("새로 보는 간격은 30~600초입니다");
  if (!Number.isInteger(sheet.paintMin) || sheet.paintMin < 10 || sheet.paintMin > 480)
    throw new UserError("도장 한 번 시간은 10~480분입니다");
  sheet = { ...sheet, catchAll: sheet.catchAll.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean).join(", ") };
  const before = (await rscInfo(db)).sheet;
  await saveConf(db, { sheet }, actor.id);
  await writeAudit(db, {
    actorId: actor.id,
    action: "rsc.sheet",
    entityType: "app_config",
    entityId: KEY,
    before,
    after: sheet,
  });
}

/** manual: 대표가 누른 '연결 시험'처럼 멈춘 로그인도 한 번 해 보는 읽기 */
async function client(db: Db, f?: typeof fetch, manual = false, over?: { url?: string; paths?: Record<string, string>; count?: boolean }) {
  const c = await loadConf(db);
  const ep = await loadEp(db);
  return createRsc({
    words: (await loadAliases(db)).words,
    paths: over?.paths ?? ep.rsc.paths,
    count: over?.count ?? !manual,
    gate: {
      blocked: async () => (manual ? null : ((await loadConf(db)).loginBlock?.msg ?? null)),
      failed: async (msg) => {
        const now = new Date();
        await saveConf(db, { loginBlock: { at: now.toISOString(), msg }, tokenEnc: null }, null);
        await notifyRole(db, "owner", `관제 로그인이 거절되어 자동 읽기를 멈췄습니다(계정 잠김 막기): ${msg}. 설정 › 테크베이 › 관제시스템에서 비밀번호를 확인해 다시 저장하세요`, `rsc-login-block-${now.toISOString().slice(0, 10)}`, "/settings/techbay?tab=rsc");
      },
      ok: async () => {
        if ((await loadConf(db)).loginBlock) await saveConf(db, { loginBlock: null }, null);
      },
    },
    fetch: f,
    url: over?.url ?? (c.url || RSC_DEFAULT_URL),
    vendorId: c.vendorId ?? RSC_DEFAULT_VENDOR,
    username: c.username ?? "",
    password: dec(c.passwordEnc),
    getToken: async () => dec((await loadConf(db)).tokenEnc) || null,
    putToken: async (t) =>
      saveConf(db, { tokenEnc: t ? encrypt(t, "sensitive") : null, tokenAt: t ? new Date().toISOString() : null }, null),
  });
}

/** 관제 토큰이 끝나는 때. 토큰이 JWT 면 그 안의 exp, 아니면 받은 때 + days(관제 토큰 약 30일, 2026-12-02 확인). 토큰이 없으면 null */
export async function rscTokenExpiry(db: Db, days: number): Promise<{ exp: string | null; at: string | null }> {
  const c = await loadConf(db);
  const t = dec(c.tokenEnc);
  if (!t) return { exp: null, at: null };
  const parts = t.split(".");
  if (parts.length === 3) {
    try {
      const p = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { exp?: number };
      if (typeof p.exp === "number") return { exp: new Date(p.exp * 1000).toISOString(), at: c.tokenAt ?? null };
    } catch {
      /* JWT 가 아니면 아래 */
    }
  }
  if (!c.tokenAt) return { exp: null, at: null };
  return { exp: new Date(Date.parse(c.tokenAt) + days * 86400_000).toISOString(), at: c.tokenAt };
}

/** 회사 계정으로 관제에 다시 로그인(새 토큰). 실패하면 던진다(아이디·비밀번호 거절이면 자동 로그인 멈춤·대표 알림은 client 가 함) */
export async function rscRelogin(db: Db, f?: typeof fetch) {
  const c = await client(db, f);
  await c.login();
}

export type RscRead =
  | { ok: true; cars: RscCar[]; at: string }
  | { ok: false; error: string; at: string };

/** 관제에서 지금 공정 진행 중·상품화 완료 차를 읽는다. 실패해도 던지지 않는다(현황표는 우리 앱 기준으로 그대로 뽑힘) */
export async function rscShopCars(
  db: Db,
  f?: typeof fetch,
  now = new Date(),
  manual = false,
): Promise<RscRead | null> {
  const c = await loadConf(db);
  if (!c.username || !c.passwordEnc) return null;
  const at = now.toISOString();
  try {
    const cars = await (await client(db, f, manual)).shopCars();
    await saveConf(db, { lastOk: at, lastError: null }, null);
    return { ok: true, cars, at };
  } catch (e) {
    const error =
      e instanceof RscError
        ? e.message
        : "관제시스템을 읽다가 문제가 생겼습니다";
    await saveConf(db, { lastError: `${at} ${error}` }, null);
    return { ok: false, error, at };
  }
}

/** 설정 화면 '연결 시험': 로그인하고 공정 진행 중 차가 몇 대인지 */
export async function rscTest(db: Db, actor: Actor, f?: typeof fetch) {
  mustOwner(actor);
  const r = await rscShopCars(db, f, new Date(), true);
  if (!r) throw new UserError("관제 아이디·비밀번호를 먼저 저장해 주세요");
  if (!r.ok) throw new UserError(r.error);
  const n = r.cars.filter((c) => c.group === "in_progress").length;
  return `관제시스템을 읽었습니다: 공정 진행 중 ${n}대, 상품화 완료 ${r.cars.length - n}대`;
}

export async function rscFillSettings(db: Db, actor: Actor, input: Omit<FillOpts, "every">) {
  mustOwner(actor);
  if (!Number.isInteger(input.hours) || input.hours < 1 || input.hours > 24)
    throw new UserError("읽는 기간은 1~24시간입니다");
  const before = (await rscInfo(db)).fill;
  // 읽는 간격은 동기화 시간으로 옮김(점검 ⑧). 예전 값은 그대로 둬 동기화 시간을 저장하기 전까지 쓰게 한다
  const fill: FillOpts = { ...input, every: before.every };
  await saveConf(db, { fill }, actor.id);
  await writeAudit(db, {
    actorId: actor.id,
    action: "rsc.fill_settings",
    entityType: "app_config",
    entityId: KEY,
    before,
    after: fill,
  });
}

/** 반영한 차를 기억한다(최근 300대) */
async function markFilled(db: Db, ids: string[], now: Date) {
  if (!ids.length) return;
  const c = await loadConf(db);
  const all = {
    ...(c.filled ?? {}),
    ...Object.fromEntries(ids.map((id) => [id, now.toISOString()])),
  };
  const keep = Object.fromEntries(
    Object.entries(all)
      .sort((a, b) => b[1].localeCompare(a[1]))
      .slice(0, 300),
  );
  await saveConf(db, { filled: keep }, null);
}

/** 관제에서 읽은 차(현황표 등)로 차량 정보 채우기 */
export async function rscFillFrom(db: Db, cars: RscCar[], now = new Date()) {
  const o = (await rscInfo(db)).fill;
  if (!o.on) return;
  await markFilled(db, await applyRscFill(db, cars, o, now), now);
}

/** 미니 PC 1분 보고마다: 입고완료 뒤 정한 시간 안의 테크베이 차가 있으면 정한 간격으로 관제를 읽어 채운다 */
export async function rscFillTick(db: Db, now = new Date(), f?: typeof fetch) {
  const c = await loadConf(db);
  const o = { ...FILL_DEFAULTS, ...(c.fill ?? {}) };
  if (!o.on || !c.username || !c.passwordEnc) return;
  // 간격은 설정 › 테크베이 › 동기화 시간 '관제 차량 정보 채우기'(점검 ⑧, 공통 기준 3)
  const { loadSync, workNow } = await import("./sync-timing");
  const { isDue } = await import("./sync-timing-rules");
  const t = await loadSync(db);
  if (!isDue(t, "rscFill", await workNow(db, t, now), c.lastFillTry, 0, now)) return;
  const want = await fillCandidates(db, o, c.filled ?? {}, now);
  if (!want.size) return;
  await saveConf(db, { lastFillTry: now.toISOString() }, null);
  try {
    const cars = await (await client(db, f)).findCars([...want.values()]);
    await markFilled(db, await applyRscFill(db, cars, o, now), now);
    await saveConf(db, { lastOk: now.toISOString() }, null);
  } catch (e) {
    await saveConf(
      db,
      {
        lastError: `${now.toISOString()} ${e instanceof RscError ? e.message : "관제시스템을 읽다가 문제가 생겼습니다"}`,
      },
      null,
    );
  }
}

/** 관제 따라 공정 진행(rsc-follow.ts)이 쓰는 읽기 부품과 설정 저장(같은 'techbay-rsc' 안에 follow·followState) */
export const rscClient = (db: Db, f?: typeof fetch, manual = false) => client(db, f, manual);
export const rscPatch = (db: Db, patch: Record<string, unknown>, by: string | null) => saveConf(db, patch as Partial<Conf>, by);

/**
 * 주소 자동 대처(대표 2026-12-12)용: 다른 관제 주소·경로로 시험 읽기(차 목록 한 번, 우리 앱 기록은 안 씀).
 * 로그인은 저장한 아이디·비밀번호로 하되 토큰은 저장하지 않는다(시험이 틀리면 지금 토큰을 지키려고)
 */
export async function rscTryRead(db: Db, over: { url?: string; paths?: Record<string, string> }, f?: typeof fetch) {
  const c = await loadConf(db);
  const ep = await loadEp(db);
  let token: string | null = null;
  const rsc = createRsc({
    fetch: f,
    url: over.url ?? (c.url || RSC_DEFAULT_URL),
    paths: over.paths ?? ep.rsc.paths,
    count: false,
    vendorId: c.vendorId ?? RSC_DEFAULT_VENDOR,
    username: c.username ?? "",
    password: dec(c.passwordEnc),
    getToken: async () => token,
    putToken: async (t) => void (token = t),
  });
  const cars = await rsc.allCars();
  return { cars: cars.length };
}

/** 주소 자동 대처: 관제 주소 바꾸기(바꾼 이력에 '자동'으로 남음, 예전 토큰은 버림) */
export async function rscSetUrl(db: Db, url: string, by: string | null) {
  await saveConf(db, { url, tokenEnc: null }, by);
}
export async function rscUrlNow(db: Db) {
  return (await loadConf(db)).url || RSC_DEFAULT_URL;
}

/** 관제 권한 확인 결과 한 줄(작업자 본인 관제 계정 또는 회사 계정) */
export type RscRightRow = { who: string; login: string; company?: boolean; role: string; edit: { pc: boolean; tablet: boolean; mobile: boolean } | null; error: string | null };
export type RscRights = { at: string; by: string; rows: RscRightRow[] };
const RIGHTS_KEY = "rsc.rights";

/** 마지막 관제 권한 확인 결과(설정 › 작업장 태블릿) */
export async function loadRscRights(db: Db): Promise<RscRights | null> {
  const [r] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, RIGHTS_KEY));
  return (r?.data as RscRights | undefined) ?? null;
}

/**
 * 관제 권한 확인(대표 2026-12-14 "정확도·신뢰도 검증"): 회사 계정과 내 계정에 관제 계정을 넣은 사람마다 관제에 로그인해 '내 정보'(권한표)만 읽는다.
 * 관제에는 아무것도 바꾸지 않는다. '완료 취소'·'작업 시작 취소'는 작업 보드 고치기 권한이 있는 계정만 관제가 받아 준다
 */
export async function rscCheckRights(db: Db, actor: Actor, f?: typeof fetch, now = new Date()): Promise<RscRights> {
  mustOwner(actor);
  const { workerRsc } = await import("./rsc-mine");
  const rows: RscRightRow[] = [];
  const read = async (who: string, login: string, company: boolean, get: () => Promise<ReturnType<typeof createRsc> | null>) => {
    try {
      const c = await get();
      if (!c) return;
      const m = await c.me();
      rows.push({ who, login, company, role: m.role, edit: m.edit, error: null });
    } catch (e) {
      rows.push({ who, login, company, role: "", edit: null, error: e instanceof Error ? e.message : String(e) });
    }
  };
  const conf = await rscInfo(db);
  if (conf.username && conf.hasPassword) await read("회사 계정", conf.username, true, () => client(db, f, true));
  const people = await db.select({ id: appUser.id, name: appUser.name, login: appUser.rscLogin }).from(appUser).where(and(eq(appUser.active, true), isNotNull(appUser.rscLogin), isNotNull(appUser.rscPasswordEnc)));
  for (const u of people.sort((a, b) => a.name.localeCompare(b.name, "ko"))) await read(u.name, u.login ?? "", false, () => workerRsc(db, u.id, f));
  const out: RscRights = { at: now.toISOString(), by: actor.id, rows };
  await db
    .insert(appConfig)
    .values({ key: RIGHTS_KEY, data: out, updatedBy: actor.id, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: out, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "rsc.rights", entityType: "app_config", entityId: RIGHTS_KEY, after: { n: rows.length, canUndo: rows.filter((r) => r.edit?.tablet || r.edit?.mobile).map((r) => r.who) } });
  return out;
}

// ── 지난 테크베이 차 도장 정보 채우기(대표 2026-12-18 "우리 DB에 없는 것은 관제 값으로 채워 넣어라") ──
// 관제에서 도장 정보를 아직 받지 않은 테크베이 차(색상 코드 표 줄에 관제 원래 값 없음)를 관제 차 목록(최근 300대)에서 찾아
// 한 번에 몇 대씩 상세를 읽어 빈 칸만 채운다(상대 서버 부담을 줄이려 천천히, 대표 2026-12-12 "상호 부담이 없어야").
// 관제 목록에 없는 차는 한 번 보고 넘긴다. 다 보면 멈춘다(새 차는 입고완료 뒤 채우기 rscFillTick 이 맡음).
const BACKFILL_KEY = "rsc-paint-backfill";
const BACKFILL_PER_TICK = 4;
const BACKFILL_EVERY_MS = 5 * 60_000;
type Backfill = { lastTry?: string; tried?: string[]; filled?: number; finished?: string; error?: string };

async function backfillState(db: Db): Promise<Backfill> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, BACKFILL_KEY));
  return (c?.data as Backfill | undefined) ?? {};
}
async function saveBackfill(db: Db, s: Backfill, now: Date) {
  await db.insert(appConfig).values({ key: BACKFILL_KEY, data: s, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: s, updatedAt: now } });
}

/** 관제 도장 정보를 아직 안 받은 테크베이 차(번호판·id) */
export async function paintBackfillTargets(db: Db, tried: string[] = []) {
  const rows = await db
    .select({ id: vehicle.id, plate: vehicle.plateNo })
    .from(vehicle)
    .innerJoin(customer, eq(customer.id, vehicle.customerId))
    .leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId))
    .where(and(eq(customer.portal, "techbay"), sql`${vehicleColor.rscAt} is null`));
  const skip = new Set(tried);
  return rows.filter((r) => !skip.has(r.id));
}

export async function rscPaintBackfillTick(db: Db, now = new Date(), f?: typeof fetch) {
  const c = await loadConf(db);
  const o = { ...FILL_DEFAULTS, ...(c.fill ?? {}) };
  if (!o.on || !c.username || !c.passwordEnc) return;
  const s = await backfillState(db);
  if (s.finished) return;
  if (s.lastTry && now.getTime() - new Date(s.lastTry).getTime() < BACKFILL_EVERY_MS) return;
  const tried = s.tried ?? [];
  const want = await paintBackfillTargets(db, tried);
  if (!want.length) return saveBackfill(db, { ...s, lastTry: now.toISOString(), finished: now.toISOString() }, now);
  await saveBackfill(db, { ...s, lastTry: now.toISOString() }, now);
  try {
    const rsc = await client(db, f);
    const list = await rsc.allCars();
    const idOf = new Map(list.map((x) => [x.plate.replace(/\s/g, ""), x.id]));
    let read = 0;
    let filled = 0;
    const done: string[] = [];
    for (const w of want) {
      if (read >= BACKFILL_PER_TICK) break;
      done.push(w.id);
      const rid = idOf.get(w.plate.replace(/\s/g, ""));
      if (rid === undefined) continue;
      read++;
      const d = await rsc.detail(rid);
      const v = await vehicleById(db, w.id);
      if (!v || !d.info) continue;
      const plan = await fillVehicle(db, v, d.info, o, now, "지난 차 관제 도장 정보 채우기");
      if (Object.keys(plan.set).length) filled++;
    }
    await saveBackfill(db, { ...s, lastTry: now.toISOString(), tried: [...tried, ...done], filled: (s.filled ?? 0) + filled, error: undefined }, now);
  } catch (e) {
    await saveBackfill(db, { ...s, lastTry: now.toISOString(), error: `${now.toISOString()} ${e instanceof RscError ? e.message : "관제시스템을 읽다가 문제가 생겼습니다"}` }, now);
  }
}

/** 설정 화면에 보일 지난 차 채우기 상태 */
export async function paintBackfillInfo(db: Db) {
  const s = await backfillState(db);
  return { ...s, left: (await paintBackfillTargets(db, s.tried ?? [])).length };
}
