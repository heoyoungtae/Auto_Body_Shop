// 입고 차량 현황표(대표 2026-12-04 "업무 시작 전 현재 입고된 차량 현황을 A4 용지 한 장으로 출력"):
// 우리 앱에 입고된(출고·취소 전) 차를 TV 현황판과 같은 기준으로 모으고, 차마다 남은 작업을 붙인다.
// 테크베이 차는 관제시스템 '차량 정보 › 공정 진행 중'의 파츠 × 작업 표에서 체크 안 된 작업을 남은 작업으로 쓴다.
// 관제에서 공정 진행 중인데 우리 앱에 입고 안 된 차는 '관제에만 있음'으로 맨 아래에 싣는다(설정에서 끌 수 있음).
import { and, desc, eq as eqCol, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, purchaseLine, purchaseOrder, repairOrder, roDamage, vehicle, vehicleColor, workOrder } from "@/db/schema";
import { loadRules } from "@/modules/partner/techbay-check";
import { compileRules } from "@/modules/partner/techbay-rule-set";
import { buildBatch, parseAlias, type BatchCar, type BatchLine, type PoState, type ShopBatch } from "./shop-batch";
import { normalizePlate } from "@/modules/customer/rules";
import { rscFillFrom } from "@/modules/partner/rsc-service";
import {
  rscRemaining,
  rscRemainText,
  type RscCar,
} from "@/modules/partner/rsc";
import {
  rscInfo,
  rscShopCars,
  type RscRead,
} from "@/modules/partner/rsc-service";
import type { FloorView } from "./floor-plan";
import { floorView } from "./floor-store";
import { tvBoard, type TvCar } from "./tv";
import { TV_STATES, type TvState } from "./tv-rules";

export type SheetRow = {
  key: string;
  plate: string;
  model: string;
  tags: string[];
  inAt: string | null;
  due: string | null;
  dueWord: string;
  late: number;
  state: string;
  /** 상태 구분(색). 관제에만 있는 차는 null */
  tone: TvState | null;
  /** 우리 앱 수리 건 id(관제에만 있는 차는 null) */
  ro: string | null;
  /** 공정 막대: 끝난 수·전체 */
  done: number;
  total: number;
  sub: string;
  /** 남은 작업 줄(테크베이 관제 차는 파츠마다 한 줄) */
  remain: string[];
  /** 남은 작업을 나눈 것(실시간 화면용): 부위·위치·작업(지금 하는 작업 now) */
  work: SheetWork[];
  /** 남은 작업을 어디서 읽었나: app 우리 앱 공정 · rsc 관제 */
  from: "app" | "rsc";
  /** 관제 파츠마다 지금 위치(작업이 다 끝난 파츠 포함). 남은 작업이 없는 테크베이 차도 배치도에서 관제 위치에 놓는다(대표 2026-12-06) */
  parked?: { part: string; loc: string | null }[];
  note: string | null;
};

export type SheetWork = {
  part: string | null;
  loc: string | null;
  steps: { label: string; now: boolean; who: string | null }[];
};

export type ShopSheet = {
  shop: string;
  today: string;
  at: string;
  rows: SheetRow[];
  kpi: {
    inShop: number;
    techbay: number;
    work: number;
    hold: number;
    ready: number;
    late: number;
    dueToday: number;
  };
  incoming: { when: string; plate: string; model: string; kind: string }[];
  /** 관제를 읽었나: null 설정 안 함·끔 */
  rsc: { ok: boolean; at: string; error?: string; n: number } | null;
  memo: boolean;
  /** 실시간 화면 새로 보는 간격(초) */
  live: number;
  /** 공장 배치도(대표 2026-12-05). 못 만들면 null(목록은 그대로) */
  floor: FloorView | null;
  /** 작업별 보기(대표 2026-12-05). 못 만들면 null */
  batch: ShopBatch | null;
  /** 인쇄 2쪽에 작업별 보기를 싣나 */
  batchPrint: boolean;
};

function appWork(c: Pick<TvCar, "steps">): SheetWork[] {
  const left = c.steps.filter((s) => !s.ended);
  return left.length
    ? [{ part: null, loc: null, steps: left.map((s) => ({ label: s.label, now: s.started, who: s.assignee })) }]
    : [];
}
function rscWork(parts: ReturnType<typeof rscRemaining>): SheetWork[] {
  return parts.map((p) => ({
    part: p.name,
    loc: p.location || null,
    steps: p.tasks.map((t) => ({ label: t.name, now: !!t.doing, who: t.doing ? t.who || null : null })),
  }));
}

/** 우리 앱 공정에서 남은 작업 한 줄: "▶판금(김기사) · 도장 · 조립" */
export function appRemain(c: Pick<TvCar, "steps" | "sub">): string[] {
  const left = c.steps.filter((s) => !s.ended);
  if (!left.length) return [];
  return [
    left
      .map(
        (s) =>
          `${s.started ? "▶" : ""}${s.label}${s.assignee ? `(${s.assignee})` : ""}`,
      )
      .join(" · "),
  ];
}

/** 우리 앱 차와 관제 차를 번호판으로 잇는다(띄어쓰기 무시) */
export function mergeRsc(
  cars: TvCar[],
  rsc: RscCar[],
  opts: { rscOnly: boolean },
) {
  const key = (p: string) => normalizePlate(p);
  const byPlate = new Map(
    rsc.filter((r) => r.plate).map((r) => [key(r.plate), r]),
  );
  const used = new Set<string>();
  const rows: SheetRow[] = cars.map((c) => {
    const r = byPlate.get(key(c.plate));
    const base = {
      key: c.id,
      plate: c.plate,
      model: c.model,
      tags: c.tags,
      inAt: c.inAt,
      due: c.due,
      dueWord: c.dueWord,
      late: c.late,
      state: TV_STATES[c.state].label,
      tone: c.state,
      ro: c.id,
      done: c.done,
      total: c.total,
      sub: c.sub,
    };
    if (r) {
      used.add(key(r.plate));
      const parked = r.parts.map((p) => ({ part: p.name, loc: p.location || null }));
      if (r.group === "in_progress") {
        const parts = rscRemaining(r);
        return {
          ...base,
          remain: parts.map((p) => rscRemainText(p)),
          work: rscWork(parts),
          from: "rsc" as const,
          parked,
          note: parts.length ? null : "관제: 작업 모두 체크됨",
        };
      }
      return {
        ...base,
        remain: [],
        work: [],
        from: "rsc" as const,
        parked,
        note: `관제: ${r.status || "상품화 완료"}`,
      };
    }
    const techbay = c.tags.includes("테크베이");
    return {
      ...base,
      remain: appRemain(c),
      work: appWork(c),
      from: "app" as const,
      note: techbay && rsc.length ? "관제 공정 진행 중 목록에 없음" : null,
    };
  });
  if (opts.rscOnly) {
    for (const r of rsc) {
      if (r.group !== "in_progress" || used.has(key(r.plate))) continue;
      rows.push({
        key: `rsc-${r.id}`,
        plate: r.plate,
        model: r.model,
        tags: ["테크베이"],
        inAt: r.intakeAt ? `${r.intakeAt.replace(/Z?$/, "")}Z` : null,
        due: null,
        dueWord: "",
        late: 0,
        state: "관제에만 있음",
        tone: null,
        ro: null,
        done: 0,
        total: 0,
        sub: "우리 앱 입고 전",
        remain: rscRemaining(r).map((p) => rscRemainText(p)),
        work: rscWork(rscRemaining(r)),
        from: "rsc",
        note: null,
      });
    }
  }
  return rows;
}

// 실시간 화면을 여러 사람이 열어 두어도 관제를 너무 자주 읽지 않게, 방금(25초 안) 읽은 것은 다시 쓴다
let lastRead: { t: number; read: RscRead } | null = null;
const READ_REUSE_MS = 25_000;

export async function shopSheet(
  db: Db,
  now = new Date(),
  f?: typeof fetch,
): Promise<ShopSheet> {
  const [board, info] = await Promise.all([tvBoard(db, now), rscInfo(db)]);
  const opts = info.sheet;
  let read: RscRead | null = null;
  if (opts.rsc) {
    if (!f && lastRead && Date.now() - lastRead.t < READ_REUSE_MS) read = lastRead.read;
    else {
      read = await rscShopCars(db, f, now);
      if (!f && read) lastRead = { t: Date.now(), read };
    }
  }
  const rscCars = read?.ok ? read.cars : [];
  // 읽은 김에 테크베이 차의 빈 차량 정보도 채운다(대표 2026-12-04). 실패해도 현황표는 뽑힌다
  if (read?.ok) await rscFillFrom(db, rscCars, now).catch(() => {});
  const rows = mergeRsc(board.cars, rscCars, { rscOnly: opts.rscOnly });
  const spots = Object.fromEntries(board.cars.map((c) => [c.id, { wp: c.spot?.wp ?? null, since: c.spot?.since ?? null, task: c.spot?.task ?? null }]));
  const floor = await floorView(db, rows, spots, now).catch(() => null);
  const batch = await shopBatch(db, rows, board.cars, rscCars, board.today, opts).catch((e) => {
    console.error("작업별 보기", e);
    return null;
  });
  return {
    shop: board.shop,
    today: board.today,
    at: now.toISOString(),
    rows,
    kpi: {
      inShop: board.cars.length,
      techbay: board.cars.filter((c) => c.tags.includes("테크베이")).length,
      work: board.kpi.work,
      hold: board.kpi.hold,
      ready: board.kpi.ready,
      late: board.kpi.late,
      dueToday: board.cars.filter((c) => c.due === board.today).length,
    },
    incoming: board.incoming
      .filter((i) => i.today || i.kind === "업체 주문")
      .map((i) => ({
        when: i.when,
        plate: i.plate,
        model: i.model,
        kind: i.kind,
      })),
    rsc: read
      ? read.ok
        ? {
            ok: true,
            at: read.at,
            n: read.cars.filter((c) => c.group === "in_progress").length,
          }
        : { ok: false, at: read.at, error: read.error, n: 0 }
      : null,
    memo: opts.memo,
    live: opts.live,
    floor,
    batch,
    batchPrint: opts.batch,
  };
}

const PO_OPEN: PoState[] = ["draft", "review", "approved", "sent", "partial", "received"];

/** 작업별 보기 자료: 수리 건마다 지금 견적 줄(진단 부위·발주 상태)과 차 색을 읽어 buildBatch 에 넘긴다 */
async function shopBatch(
  db: Db,
  rows: SheetRow[],
  cars: TvCar[],
  rsc: RscCar[],
  today: string,
  opts: { paintMin: number; catchAll: string; partWords: string },
): Promise<ShopBatch> {
  const roIds = rows.map((r) => r.ro).filter((x): x is string => !!x);
  const none = Promise.resolve([] as never[]);
  const [wos, ests, ros] = await Promise.all([
    roIds.length ? db.select({ ro: workOrder.repairOrderId, est: workOrder.estimateId }).from(workOrder).where(inArray(workOrder.repairOrderId, roIds)).orderBy(desc(workOrder.createdAt)) : none,
    roIds.length ? db.select({ id: estimate.id, ro: estimate.repairOrderId }).from(estimate).where(and(inArray(estimate.repairOrderId, roIds), ne(estimate.status, "void"))).orderBy(desc(estimate.rev), desc(estimate.createdAt)) : none,
    roIds.length ? db.select({ id: repairOrder.id, name: vehicleColor.name, code: vehicleColor.code, coat: vehicleColor.coat }).from(repairOrder).leftJoin(vehicle, eqCol(repairOrder.vehicleId, vehicle.id)).leftJoin(vehicleColor, eqCol(vehicleColor.id, vehicle.colorId)).where(inArray(repairOrder.id, roIds)) : none,
  ]);
  // 지금 견적 = 가장 최근 작업 지시서의 견적(변경 견적이면 바뀐 것), 없으면 가장 최근 차수 견적
  const estOf = new Map<string, string>();
  for (const w of wos) if (!estOf.has(w.ro)) estOf.set(w.ro, w.est);
  for (const e of ests) if (!estOf.has(e.ro)) estOf.set(e.ro, e.id);
  const estIds = [...new Set(estOf.values())];
  const lines = estIds.length
    ? await db.select({ id: estimateLine.id, est: estimateLine.estimateId, seq: estimateLine.seq, name: estimateLine.name, category: estimateLine.category, approved: estimateLine.approved, part: roDamage.part }).from(estimateLine).leftJoin(roDamage, eqCol(estimateLine.damageId, roDamage.id)).where(inArray(estimateLine.estimateId, estIds))
    : [];
  const lineIds = lines.map((l) => l.id);
  const pos = lineIds.length
    ? await db.select({ line: purchaseLine.estimateLineId, status: purchaseOrder.status }).from(purchaseLine).innerJoin(purchaseOrder, eqCol(purchaseLine.orderId, purchaseOrder.id)).where(and(inArray(purchaseLine.estimateLineId, lineIds), inArray(purchaseOrder.status, PO_OPEN)))
    : [];
  const poOf = new Map<string, PoState>();
  for (const p of pos) if (p.line) poOf.set(p.line, p.status as PoState);
  const linesOf = (ro: string | null): BatchLine[] => {
    const e = ro ? estOf.get(ro) : undefined;
    if (!e) return [];
    return lines
      .filter((l) => l.est === e && l.approved !== false)
      .sort((a, b) => a.seq - b.seq)
      .map((l) => ({ name: l.name, category: l.category, part: l.part ?? null, po: poOf.get(l.id) ?? null }));
  };
  const colorOf = new Map(ros.map((r) => [r.id, r]));
  const byPlate = new Map(rsc.filter((r) => r.plate && r.group === "in_progress").map((r) => [normalizePlate(r.plate), r]));
  const carOf = new Map(cars.map((c) => [c.id, c]));
  const text = compileRules(await loadRules(db).catch(() => ({}))).text;
  const list: BatchCar[] = rows.map((r, i) => {
    const rc = r.from === "rsc" ? (byPlate.get(normalizePlate(r.plate)) ?? null) : null;
    const c = r.ro ? carOf.get(r.ro) : undefined;
    const v = r.ro ? colorOf.get(r.ro) : undefined;
    const color = rc?.info && (rc.info.colorName || rc.info.colorCode)
      ? { name: rc.info.colorName, code: rc.info.colorCode, coat: rc.info.coat }
      : v && (v.name || v.code)
        ? { name: v.name ?? null, code: v.code ?? null, coat: v.coat ?? null }
        : null;
    return {
      no: i + 1,
      key: r.key,
      ro: r.ro,
      plate: r.plate,
      due: r.due,
      late: r.late,
      today: r.due === today,
      rsc: rc,
      state: r.tone,
      steps: c?.steps ?? [],
      lines: linesOf(r.ro),
      color,
    };
  });
  return buildBatch(list, {
    paintMin: opts.paintMin,
    catchAll: opts.catchAll.split(",").map((x) => x.trim()).filter(Boolean),
    alias: parseAlias(opts.partWords),
    text,
  });
}
