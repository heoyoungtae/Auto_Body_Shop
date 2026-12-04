// 업체별 단가표 읽기·바꾸기(대표 결정 2026-12-01, 테크베이 별도 단가). 규칙은 partner-rate-rules.ts.
// 단가는 partner_rate 표에 '코드 × 국산·수입'마다 시행일과 함께 쌓고, 업체 전용 항목·부분 도장 비율은 app_config 'partner_rates' 에 둔다.
// 견적은 수리 건의 입고일 단가를 쓰고(소급 없음), 보험 수리 건에는 쓰지 않는다(보험사 계약 단가가 우선).
import { and, asc, desc, eq, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  appConfig,
  appUser,
  customer,
  partnerRate,
  repairOrder,
  vehicle,
} from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { readSheet, SheetError } from "@/modules/bank/sheet-read";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { writeXlsx } from "@/modules/platform/xlsx-write";
import { laborForRo } from "./insurers";
import type { LaborTable } from "./labor";
import { laborCatalog, loadLabor } from "./labor-store";
import {
  DEFAULT_SPOT_PCT,
  isOrigin,
  isPartnerCat,
  ORIGINS,
  originOf,
  pairWon,
  PARTNER_OWN_SECTION,
  partnerCatalog,
  partnerLabel,
  RATE_MAX,
  RATE_SHEET_HEAD,
  SHEET_RANGE,
  TECHBAY_OWN,
  techbaySeed,
  type Origin,
  type PartnerDef,
  type PartnerItem,
  type PartnerRates,
  type RatePair,
} from "./partner-rate-rules";

export class PartnerRateError extends UserError {}
type Actor = { id: string; roles: Role[] };

const KEY = "partner_rates";
export type PartnerConfig = {
  items: PartnerItem[];
  spotPct: number;
  createdAt: string;
};
type Cfg = Record<string, PartnerConfig>;

export async function partnerConfigs(db: Db): Promise<Cfg> {
  const [r] = await db
    .select({ data: appConfig.data })
    .from(appConfig)
    .where(eq(appConfig.key, KEY));
  return (r?.data as Cfg | undefined) ?? {};
}
async function putConfigs(db: Db, data: Cfg, actorId: string) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: actorId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { data, updatedBy: actorId, updatedAt: new Date() },
    });
}

function mustEdit(actor: Actor) {
  if (!can(actor, "rates.partner"))
    throw new PartnerRateError("업체 단가표는 대표·회계 담당이 정합니다");
}

/** 바꾼 사람이 대표가 아니면 대표에게 알린다 */
async function tellOwner(
  db: Db,
  actor: Actor,
  customerId: string,
  what: string,
  now: Date,
) {
  if (actor.roles.includes("owner")) return;
  await notifyRole(
    db,
    "owner",
    `업체 단가표 바뀜: ${what}`,
    `prate-${customerId}-${now.getTime()}`,
    `/settings/labor/partner?c=${customerId}`,
  );
}

/** 단가표가 있는 업체 목록 */
export async function partnerTables(db: Db) {
  const cfg = await partnerConfigs(db);
  const ids = Object.keys(cfg);
  if (!ids.length) return [];
  const rows = await db
    .select({ id: customer.id, name: customer.name, portal: customer.portal })
    .from(customer);
  return rows
    .filter((r) => ids.includes(r.id))
    .map((r) => ({ ...r, cfg: cfg[r.id] }));
}

/** 업체 단가표 항목 목록(기준표 + 판금 부위×손상 + 부분 도장 + 업체 전용) */
export async function partnerDefs(
  db: Db,
  customerId: string,
): Promise<PartnerDef[]> {
  const [base, cfg] = await Promise.all([laborCatalog(db), partnerConfigs(db)]);
  return partnerCatalog(base, cfg[customerId]?.items ?? []);
}

/** 그날 적용되는 단가(코드 → 국산·수입). 시행일이 늦은 것, 같은 날이면 나중에 적은 것이 이긴다 */
export async function ratePairs(
  db: Db,
  customerId: string,
  onDate = seoulDate(),
): Promise<Record<string, RatePair>> {
  const rows = await db
    .select({
      code: partnerRate.code,
      origin: partnerRate.origin,
      v: partnerRate.valueWon,
    })
    .from(partnerRate)
    .where(
      and(
        eq(partnerRate.customerId, customerId),
        lte(partnerRate.effectiveFrom, onDate),
      ),
    )
    .orderBy(asc(partnerRate.effectiveFrom), asc(partnerRate.createdAt));
  const out: Record<string, RatePair> = {};
  for (const r of rows) {
    const p = (out[r.code] ??= { dom: null, imp: null });
    if (r.origin === "imp") p.imp = r.v;
    else p.dom = r.v;
  }
  for (const [k, p] of Object.entries(out))
    if (p.dom == null && p.imp == null) delete out[k];
  return out;
}

/** 시행일이 아직 안 온(예정) 단가 */
export async function upcomingRates(
  db: Db,
  customerId: string,
  today = seoulDate(),
) {
  const rows = await db
    .select()
    .from(partnerRate)
    .where(eq(partnerRate.customerId, customerId))
    .orderBy(asc(partnerRate.effectiveFrom));
  return rows.filter((r) => r.effectiveFrom > today);
}

export async function loadPartnerRates(
  db: Db,
  customerId: string,
  onDate: string,
  origin: Origin,
): Promise<PartnerRates | null> {
  const cfg = (await partnerConfigs(db))[customerId];
  if (!cfg) return null;
  const [c] = await db
    .select({ name: customer.name })
    .from(customer)
    .where(eq(customer.id, customerId));
  const pairs = await ratePairs(db, customerId, onDate);
  const values: Record<string, number> = {};
  for (const [code, p] of Object.entries(pairs)) {
    const w = pairWon(p, origin);
    if (w != null) values[code] = w;
  }
  return {
    customerId,
    name: c?.name ?? "업체",
    onDate,
    origin,
    values,
    spotPct: cfg.spotPct ?? DEFAULT_SPOT_PCT,
  };
}

/** 견적 계산 단가: 공임 기준표(t), 붙일 이름, 업체 단가(있으면) */
export type RateCtx = {
  t: LaborTable;
  label: string;
  partner: PartnerRates | null;
  originGuessed?: boolean;
};

export const BASE_LABEL = "기본 공임 기준표";

/**
 * 수리 건에 맞는 단가(견적 만들 때 저절로 고름): ① 보험 건 → 보험사 계약 단가(없으면 기본표) ② 업체 단가표가 있는 업체 → 입고일의 업체 단가 ③ 기본표.
 * origin 을 주면 그 국산·수입으로, 안 주면 차량 제조사로 정한다(모르면 국산으로 잡고 originGuessed).
 */
export async function rateContext(
  db: Db,
  roId: string,
  now = new Date(),
  origin?: string | null,
): Promise<RateCtx> {
  const [r] = await db
    .select()
    .from(repairOrder)
    .where(eq(repairOrder.id, roId));
  if (!r) throw new PartnerRateError("없는 수리 건입니다");
  if (r.insurance !== "self") {
    const t = await laborForRo(db, roId, now);
    return {
      t,
      label: t._insurerRate ? `보험사 계약 공임: ${r.insurer}` : BASE_LABEL,
      partner: null,
    };
  }
  const cfg = (await partnerConfigs(db))[r.customerId];
  const t = await loadLabor(db, seoulDate(now));
  if (!cfg) return { t, label: BASE_LABEL, partner: null };
  let o: Origin | null = isOrigin(origin) ? origin : null;
  let guessed = false;
  if (!o) {
    // 차량정보의 국산·수입(관제에서 채움·사람이 고름)이 먼저, 없으면 제조사로 짐작(대표 2026-12-04)
    const [v] = await db
      .select({ maker: vehicle.maker, origin: vehicle.origin })
      .from(vehicle)
      .where(eq(vehicle.id, r.vehicleId));
    o = isOrigin(v?.origin) ? v.origin : originOf(v?.maker);
    if (!o) {
      o = "dom";
      guessed = true;
    }
  }
  const partner = await loadPartnerRates(
    db,
    r.customerId,
    seoulDate(r.inAt),
    o,
  );
  return { t, label: partnerLabel(partner!), partner, originGuessed: guessed };
}

/** 이미 만든 견적의 단가: 업체 단가표로 만든 견적은 그 기준일·국산·수입 그대로(단가표를 바꿔도 그대로), 아니면 기본표·보험사 단가 */
export async function ratesForEstimate(
  db: Db,
  e: {
    repairOrderId: string;
    rateCustomerId: string | null;
    rateOn: string | null;
    origin: string | null;
    rateLabel: string | null;
  },
  now = new Date(),
): Promise<RateCtx> {
  if (e.rateCustomerId && e.rateOn) {
    const partner = await loadPartnerRates(
      db,
      e.rateCustomerId,
      e.rateOn,
      isOrigin(e.origin) ? e.origin : "dom",
    );
    if (partner)
      return {
        t: await loadLabor(db, seoulDate(now)),
        label: partnerLabel(partner),
        partner,
      };
  }
  const t = await laborForRo(db, e.repairOrderId, now);
  return { t, label: e.rateLabel ?? BASE_LABEL, partner: null };
}

// ── 바꾸기(대표·회계)

/** 업체 단가표 만들기. 테크베이 업체면 대표가 준 단가로 채울 수 있다 */
export async function createPartnerTable(
  db: Db,
  actor: Actor,
  customerId: string,
  seed: boolean,
  now = new Date(),
) {
  mustEdit(actor);
  const [c] = await db
    .select()
    .from(customer)
    .where(eq(customer.id, customerId));
  if (!c) throw new PartnerRateError("없는 고객입니다");
  if (c.kind !== "business")
    throw new PartnerRateError(
      "업체 고객만 단가표를 둡니다(고객 상세에서 구분을 '업체'로)",
    );
  const cfg = await partnerConfigs(db);
  if (cfg[customerId])
    throw new PartnerRateError(`${c.name}의 단가표가 이미 있습니다`);
  const today = seoulDate(now);
  cfg[customerId] = {
    items: seed ? TECHBAY_OWN : [],
    spotPct: DEFAULT_SPOT_PCT,
    createdAt: today,
  };
  await putConfigs(db, cfg, actor.id);
  if (seed) {
    const rows = Object.entries(techbaySeed()).flatMap(([code, p]) => [
      {
        customerId,
        code,
        origin: "dom",
        valueWon: p.dom,
        effectiveFrom: today,
        reason: "테크베이가 준 단가(대표 2026-12-01)",
        changedBy: actor.id,
      },
      {
        customerId,
        code,
        origin: "imp",
        valueWon: p.imp ?? p.dom,
        effectiveFrom: today,
        reason: "테크베이가 준 단가(대표 2026-12-01)",
        changedBy: actor.id,
      },
    ]);
    await db.insert(partnerRate).values(rows);
  }
  await writeAudit(db, {
    actorId: actor.id,
    action: "partner_rate.create",
    entityType: "customer",
    entityId: c.name,
    after: { seed },
  });
  await tellOwner(
    db,
    actor,
    customerId,
    `${c.name} 단가표를 만들었습니다`,
    now,
  );
}

export type RateInput = {
  customerId: string;
  code: string;
  dom: number | null;
  imp: number | null;
  effectiveFrom: string;
  reason: string;
  clear?: boolean;
  outOfRange?: boolean;
};

function checkWon(n: number | null, what: string) {
  if (n == null) return;
  if (!Number.isInteger(n) || n < 0 || n > RATE_MAX)
    throw new PartnerRateError(
      `${what}: 0~${RATE_MAX.toLocaleString("ko-KR")}원 사이 정수로 적어 주세요`,
    );
}

/** 항목 하나의 국산·수입 단가 바꾸기(시행일부터 새 입고 차에 적용, 이미 낸 견적은 그대로) */
export async function setPartnerRate(
  db: Db,
  actor: Actor,
  input: RateInput,
  now = new Date(),
) {
  mustEdit(actor);
  const cfg = (await partnerConfigs(db))[input.customerId];
  if (!cfg)
    throw new PartnerRateError(
      "이 업체의 단가표가 없습니다. 먼저 '단가표 만들기'를 누르세요",
    );
  const def = (await partnerDefs(db, input.customerId)).find(
    (d) => d.code === input.code,
  );
  if (!def) throw new PartnerRateError("없는 단가표 항목입니다");
  if (def.spot)
    throw new PartnerRateError(
      `부분 도장은 그 판 도장 단가의 ${cfg.spotPct}%로 저절로 계산됩니다. 비율은 '부분 도장 비율'에서 바꾸세요`,
    );
  const today = seoulDate(now);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom) ||
    input.effectiveFrom < today
  )
    throw new PartnerRateError(
      "시행일은 오늘 이후 날짜여야 합니다(지난 거래에 거슬러 적용하지 않음)",
    );
  if (!input.reason.trim())
    throw new PartnerRateError(
      "바꾸는 사유를 적어 주세요(예: 테크베이 단가 변경 통보)",
    );
  const dom = input.clear ? null : input.dom;
  const imp = input.clear ? null : (input.imp ?? input.dom);
  if (!input.clear && dom == null)
    throw new PartnerRateError(
      "국산 단가를 적어 주세요(수입을 비우면 국산과 같게 들어갑니다)",
    );
  checkWon(dom, "국산");
  checkWon(imp, "수입");
  if (
    def.cat === "sheet" &&
    !input.clear &&
    !input.outOfRange &&
    [dom, imp].some(
      (x) => x != null && (x < SHEET_RANGE[0] || x > SHEET_RANGE[1]),
    )
  )
    throw new PartnerRateError(
      `판금은 ${SHEET_RANGE[0].toLocaleString("ko-KR")}~${SHEET_RANGE[1].toLocaleString("ko-KR")}원 사이로 정했습니다. 맞으면 '범위 밖이어도 저장'을 체크하세요`,
    );
  const before = (await ratePairs(db, input.customerId, input.effectiveFrom))[
    input.code
  ];
  if (before && before.dom === dom && (before.imp ?? before.dom) === imp)
    throw new PartnerRateError("지금 단가와 같습니다");
  const reason = input.reason.trim();
  await db.insert(partnerRate).values([
    {
      customerId: input.customerId,
      code: input.code,
      origin: "dom",
      valueWon: dom,
      effectiveFrom: input.effectiveFrom,
      reason,
      changedBy: actor.id,
    },
    {
      customerId: input.customerId,
      code: input.code,
      origin: "imp",
      valueWon: imp,
      effectiveFrom: input.effectiveFrom,
      reason,
      changedBy: actor.id,
    },
  ]);
  await writeAudit(db, {
    actorId: actor.id,
    action: "partner_rate.change",
    entityType: "customer",
    entityId: input.customerId,
    before: { code: input.code, ...before },
    after: { code: input.code, dom, imp, effectiveFrom: input.effectiveFrom },
  });
  await tellOwner(
    db,
    actor,
    input.customerId,
    `${def.section} › ${def.name} ${dom == null ? "단가 지움" : `국산 ${dom.toLocaleString("ko-KR")}원·수입 ${(imp ?? dom).toLocaleString("ko-KR")}원`} (${input.effectiveFrom}부터)`,
    now,
  );
}

/** 업체 전용 항목 더하기(예: 외캐치·트림 같이 탈부착). 코드는 P-001 순서 */
export async function addPartnerItem(
  db: Db,
  actor: Actor,
  input: {
    customerId: string;
    section: string;
    name: string;
    cat: string;
    dom: number;
    imp: number | null;
  },
  now = new Date(),
): Promise<string> {
  mustEdit(actor);
  const all = await partnerConfigs(db);
  const cfg = all[input.customerId];
  if (!cfg) throw new PartnerRateError("이 업체의 단가표가 없습니다");
  const name = input.name.trim();
  if (!name) throw new PartnerRateError("항목 이름을 적어 주세요");
  if (!isPartnerCat(input.cat))
    throw new PartnerRateError("견적 줄 구분을 골라 주세요");
  if (cfg.items.some((i) => i.name === name))
    throw new PartnerRateError(
      `'${name}'은(는) 이미 있습니다. 단가를 바꾸려면 그 항목의 '바꾸기'를 쓰세요`,
    );
  checkWon(input.dom, "국산");
  checkWon(input.imp, "수입");
  if (!input.dom) throw new PartnerRateError("국산 단가를 적어 주세요");
  const n =
    cfg.items.reduce((m, i) => Math.max(m, Number(i.code.slice(2)) || 0), 0) +
    1;
  const code = `P-${String(n).padStart(3, "0")}`;
  cfg.items = [
    ...cfg.items,
    {
      code,
      section: input.section.trim() || PARTNER_OWN_SECTION,
      name,
      cat: input.cat,
    },
  ];
  await putConfigs(db, all, actor.id);
  const today = seoulDate(now);
  await db.insert(partnerRate).values([
    {
      customerId: input.customerId,
      code,
      origin: "dom",
      valueWon: input.dom,
      effectiveFrom: today,
      reason: "업체 전용 항목 추가",
      changedBy: actor.id,
    },
    {
      customerId: input.customerId,
      code,
      origin: "imp",
      valueWon: input.imp ?? input.dom,
      effectiveFrom: today,
      reason: "업체 전용 항목 추가",
      changedBy: actor.id,
    },
  ]);
  await writeAudit(db, {
    actorId: actor.id,
    action: "partner_rate.add",
    entityType: "customer",
    entityId: input.customerId,
    after: { code, name, dom: input.dom, imp: input.imp },
  });
  await tellOwner(
    db,
    actor,
    input.customerId,
    `업체 전용 항목 '${name}' 추가`,
    now,
  );
  return code;
}

/** 부분 도장 비율(그 판 도장 단가의 %, 처음 50%) */
export async function setSpotPct(
  db: Db,
  actor: Actor,
  customerId: string,
  pct: number,
  now = new Date(),
) {
  mustEdit(actor);
  const all = await partnerConfigs(db);
  if (!all[customerId])
    throw new PartnerRateError("이 업체의 단가표가 없습니다");
  if (!Number.isInteger(pct) || pct < 10 || pct > 100)
    throw new PartnerRateError("부분 도장 비율은 10~100% 사이로 적어 주세요");
  const before = all[customerId].spotPct;
  all[customerId].spotPct = pct;
  await putConfigs(db, all, actor.id);
  await writeAudit(db, {
    actorId: actor.id,
    action: "partner_rate.spot",
    entityType: "customer",
    entityId: customerId,
    before: { pct: before },
    after: { pct },
  });
  await tellOwner(
    db,
    actor,
    customerId,
    `부분 도장 비율 ${before}% → ${pct}%`,
    now,
  );
}

export async function partnerHistory(db: Db, customerId: string) {
  return db
    .select({
      code: partnerRate.code,
      origin: partnerRate.origin,
      value: partnerRate.valueWon,
      effectiveFrom: partnerRate.effectiveFrom,
      reason: partnerRate.reason,
      by: appUser.name,
      at: partnerRate.createdAt,
    })
    .from(partnerRate)
    .leftJoin(appUser, eq(appUser.id, partnerRate.changedBy))
    .where(eq(partnerRate.customerId, customerId))
    .orderBy(desc(partnerRate.createdAt))
    .limit(200);
}

// ── 엑셀 내려받기·올리기

export async function partnerSheet(
  db: Db,
  customerId: string,
  onDate = seoulDate(),
): Promise<{ name: string; file: Buffer }> {
  const [c] = await db
    .select({ name: customer.name })
    .from(customer)
    .where(eq(customer.id, customerId));
  if (!c) throw new PartnerRateError("없는 고객입니다");
  const [defs, pairs] = await Promise.all([
    partnerDefs(db, customerId),
    ratePairs(db, customerId, onDate),
  ]);
  const rows = defs
    .filter((d) => !d.spot)
    .map((d) => [
      d.code,
      d.section,
      d.name,
      pairs[d.code]?.dom ?? null,
      pairs[d.code] ? pairWon(pairs[d.code], "imp") : null,
    ]);
  const file = writeXlsx([
    {
      name: "업체 단가표",
      rows: [RATE_SHEET_HEAD, ...rows],
      widths: [18, 26, 30, 12, 12],
      header: true,
    },
  ]);
  return { name: c.name, file };
}

const toWon = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n =
    typeof v === "number" ? v : Number(String(v).replace(/[,\s원]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : NaN;
};

/** 엑셀로 한꺼번에 바꾸기: 코드 칸이 맞는 줄만, 지금과 다른 단가만 시행일부터 바꾼다. 빈 칸은 그대로 둔다 */
export async function importPartnerSheet(
  db: Db,
  actor: Actor,
  customerId: string,
  file: { bytes: Uint8Array; fileName: string },
  effectiveFrom: string,
  reason: string,
  now = new Date(),
) {
  mustEdit(actor);
  if (!(await partnerConfigs(db))[customerId])
    throw new PartnerRateError("이 업체의 단가표가 없습니다");
  const today = seoulDate(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) || effectiveFrom < today)
    throw new PartnerRateError("시행일은 오늘 이후 날짜여야 합니다");
  if (!reason.trim()) throw new PartnerRateError("바꾸는 사유를 적어 주세요");
  let grid;
  try {
    grid = readSheet(file.bytes, file.fileName);
  } catch (e) {
    throw new PartnerRateError(
      e instanceof SheetError ? e.message : "엑셀을 읽지 못했습니다",
    );
  }
  const hi = grid.findIndex((r) =>
    r.some((c) => String(c ?? "").trim() === "코드"),
  );
  if (hi < 0)
    throw new PartnerRateError(
      "'코드' 머리줄이 없습니다. 이 화면에서 내려받은 엑셀에 고쳐 올려 주세요",
    );
  const head = grid[hi].map((c) => String(c ?? "").trim());
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const [cc, cd, ci] = [col(/^코드$/), col(/^국산/), col(/^수입/)];
  if (cd < 0) throw new PartnerRateError("'국산(원)' 칸이 없습니다");
  const defs = new Map(
    (await partnerDefs(db, customerId)).map((d) => [d.code, d]),
  );
  const pairs = await ratePairs(db, customerId, effectiveFrom);
  const skipped: string[] = [];
  const rows: (typeof partnerRate.$inferInsert)[] = [];
  for (const r of grid.slice(hi + 1)) {
    const code = String(r[cc] ?? "").trim();
    if (!code) continue;
    const def = defs.get(code);
    if (!def || def.spot) {
      skipped.push(`${code}(없는 코드)`);
      continue;
    }
    const dom = toWon(r[cd]);
    const imp = ci >= 0 ? toWon(r[ci]) : null;
    if (dom == null) continue;
    if (
      Number.isNaN(dom) ||
      (imp != null && Number.isNaN(imp)) ||
      dom < 0 ||
      dom > RATE_MAX ||
      (imp != null && (imp < 0 || imp > RATE_MAX))
    ) {
      skipped.push(`${code}(금액을 읽지 못함)`);
      continue;
    }
    const impV = imp ?? dom;
    const b = pairs[code];
    if (b && b.dom === dom && (b.imp ?? b.dom) === impV) continue;
    rows.push(
      {
        customerId,
        code,
        origin: "dom",
        valueWon: dom,
        effectiveFrom,
        reason: reason.trim(),
        changedBy: actor.id,
      },
      {
        customerId,
        code,
        origin: "imp",
        valueWon: impV,
        effectiveFrom,
        reason: reason.trim(),
        changedBy: actor.id,
      },
    );
  }
  if (rows.length) await db.insert(partnerRate).values(rows);
  await writeAudit(db, {
    actorId: actor.id,
    action: "partner_rate.import",
    entityType: "customer",
    entityId: customerId,
    after: {
      file: file.fileName,
      changed: rows.length / 2,
      skipped: skipped.length,
      effectiveFrom,
    },
  });
  if (rows.length)
    await tellOwner(
      db,
      actor,
      customerId,
      `엑셀로 ${rows.length / 2}개 항목 (${effectiveFrom}부터)`,
      now,
    );
  return { changed: rows.length / 2, skipped };
}

export const originLabel = (o: string | null | undefined) =>
  isOrigin(o) ? ORIGINS[o] : "";
