// 테크베이 관제시스템 읽기 설정과 읽기(입고 차량 현황표, 대표 2026-12-04).
// 관제 주소·아이디·비밀번호·업체 번호는 설정 › 테크베이 › 관제시스템에서 대표가 넣는다(비밀번호·토큰은 암호화, 화면에 다시 안 보임).
// 현황표에 무엇을 실을지(관제 남은 작업, 관제에만 있는 차)도 같은 곳에서 고친다(대표 원칙 "모든 규칙은 설정에서").
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import {
  applyRscFill,
  FILL_DEFAULTS,
  fillCandidates,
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
  /** 관제 파츠 이름마다 견적 줄 이름에서 찾을 낱말('도어캐치: 캐치 / 가니쉬: 가니시·가니쉬') */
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
  partWords: "도어캐치: 캐치 / 가니쉬: 가니시·가니쉬 / 사이드미러: 미러",
};

type Conf = {
  url?: string;
  vendorId?: number;
  username?: string;
  passwordEnc?: string | null;
  tokenEnc?: string | null;
  lastOk?: string | null;
  lastError?: string | null;
  sheet?: Partial<ShopSheetOpts>;
  /** 입고완료 뒤 차량 정보 채우기 설정과 이미 채운 차(vehicle id → 때) */
  fill?: Partial<FillOpts>;
  filled?: Record<string, string>;
  lastFillTry?: string | null;
};

async function loadConf(db: Db): Promise<Conf> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as Conf;
}
async function saveConf(db: Db, patch: Partial<Conf>, by: string | null) {
  const data = { ...(await loadConf(db)), ...patch };
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { data, updatedBy: by, updatedAt: new Date() },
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
    sheet: { ...SHEET_DEFAULTS, ...(c.sheet ?? {}) },
    fill: { ...FILL_DEFAULTS, ...(c.fill ?? {}) },
    filledCount: Object.keys(c.filled ?? {}).length,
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

async function client(db: Db, f?: typeof fetch) {
  const c = await loadConf(db);
  return createRsc({
    fetch: f,
    url: c.url || RSC_DEFAULT_URL,
    vendorId: c.vendorId ?? RSC_DEFAULT_VENDOR,
    username: c.username ?? "",
    password: dec(c.passwordEnc),
    getToken: async () => dec((await loadConf(db)).tokenEnc) || null,
    putToken: async (t) =>
      saveConf(db, { tokenEnc: t ? encrypt(t, "sensitive") : null }, null),
  });
}

export type RscRead =
  | { ok: true; cars: RscCar[]; at: string }
  | { ok: false; error: string; at: string };

/** 관제에서 지금 공정 진행 중·상품화 완료 차를 읽는다. 실패해도 던지지 않는다(현황표는 우리 앱 기준으로 그대로 뽑힘) */
export async function rscShopCars(
  db: Db,
  f?: typeof fetch,
  now = new Date(),
): Promise<RscRead | null> {
  const c = await loadConf(db);
  if (!c.username || !c.passwordEnc) return null;
  const at = now.toISOString();
  try {
    const cars = await (await client(db, f)).shopCars();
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
  const r = await rscShopCars(db, f);
  if (!r) throw new UserError("관제 아이디·비밀번호를 먼저 저장해 주세요");
  if (!r.ok) throw new UserError(r.error);
  const n = r.cars.filter((c) => c.group === "in_progress").length;
  return `관제시스템을 읽었습니다: 공정 진행 중 ${n}대, 상품화 완료 ${r.cars.length - n}대`;
}

export async function rscFillSettings(db: Db, actor: Actor, fill: FillOpts) {
  mustOwner(actor);
  if (!Number.isInteger(fill.every) || fill.every < 5 || fill.every > 120)
    throw new UserError("읽는 간격은 5~120분입니다");
  if (!Number.isInteger(fill.hours) || fill.hours < 1 || fill.hours > 24)
    throw new UserError("읽는 기간은 1~24시간입니다");
  const before = (await rscInfo(db)).fill;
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
  if (
    c.lastFillTry &&
    now.getTime() - Date.parse(c.lastFillTry) < o.every * 60_000 - 5_000
  )
    return;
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
export const rscClient = (db: Db, f?: typeof fetch) => client(db, f);
export const rscPatch = (db: Db, patch: Record<string, unknown>, by: string | null) => saveConf(db, patch as Partial<Conf>, by);

/** 임시 확인(대표 2026-12-06, 읽기만): 번호판마다 관제의 업체 주문 연결(주문 번호·요청 항목 번호) */
export async function rscOrderLinks(db: Db, plates: string[], f?: typeof fetch) {
  const c = await loadConf(db);
  if (!c.username || !c.passwordEnc) return null;
  const r = await client(db, f);
  const want = new Set(plates.map((p) => p.replace(/\s/g, "")));
  const out = new Map<string, Awaited<ReturnType<typeof r.orderLinks>>>();
  for (const v of await r.allCars()) {
    const p = v.plate.replace(/\s/g, "");
    if (!want.has(p) || out.has(p)) continue;
    out.set(p, await r.orderLinks(v.id));
  }
  return out;
}
