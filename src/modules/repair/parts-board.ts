// 작업 보드(대표 2026-12-05 "테크베이 아닌 공정을 위해 관제와 유사한 파츠 x 작업 형태를 만들어 작업자가 선택하여 공정 진행하는 심플한 메뉴").
// 여러 차를 한 화면에: 차 = 줄, 작업(탈거·부품·판금·샌딩·조색/도장·장착) = 칸, 칸 안에 파츠 칩. 출고 약속 순.
// 칩 한 번 = 잡기+시작, 한 번 더 = 끝(자주 검사는 간소화 '모두 이상 없음'이 켜져 있을 때만 한 번에, 아니면 지시서 화면으로).
// 테크베이 차(관제 따라가기)는 보기만 한다(작업자 이중 입력 금지).
import { currentOut } from "./parts-out-rules";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { findInCar, findWords } from "./board-find";
import type { Db } from "@/db/client";
import { rscPartInfo } from "./rsc-part-tags";
import { normalizePhone, phoneHash } from "@/modules/auth/crypto";
import { PHONE_RE } from "@/modules/customer/rules";
import {
  appUser,
  customer,
  repairOrder,
  repairStatement,
  vehicle, vehicleColor,
  workOrder,
  workStep,
} from "@/db/schema";
import { rolesFor } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { followedRoIds } from "@/modules/partner/rsc-follow-state";
import { addDays, seoulDate } from "@/modules/platform/time";
import { isProcess, processLabel } from "./work-rules";
import { subProcs } from "./parts-task";
import { loadWorkBasis } from "./work-basis-store";

type Actor = { id: string; roles: readonly Role[] };
export const isBossRole = (a: Actor) =>
  a.roles.some((r) => rolesFor("work.assign").includes(r));

export type BoardCell = {
  id: string;
  part: string | null;
  process: string;
  assignee: string | null;
  assigneeName: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  rscAuto: boolean;
  /** 관제 파츠 번호(관제 기록에서). 같은 이름 파츠가 여럿일 때 줄을 나누는 데 쓴다 */
  rscPart?: number | null;
  /** 그 관제 파츠가 맡은 요청 글(짧게). 같은 이름 파츠가 여럿일 때 줄 옆에 보인다 */
  rscTag?: string | null;
  /** app = 앱만(관제에 없는 우리 칸), rsc = 관제만(실제 작업 아님). 테크베이 차만(대표 2026-12-14) */
  mark?: "app" | "rsc" | null;
};
export type BoardCar = {
  id: string;
  docNo: string;
  roId: string;
  roNo: string;
  /** 작업 지시서를 만든(또는 바꾼) 견적 — 차량번호를 누르면 그 견적의 작업 지시서 종이(대표 2026-12-11) */
  estimateId?: string;
  plateNo: string;
  model: string | null;
  /** 색상 코드(휴대폰 차 줄, 대표 2026-12-10) */
  colorCode?: string | null;
  dueDate: string | null;
  /** 작업 지시서 만든 때(첫 작업 대기 시작) */
  createdAt: Date;
  late: boolean;
  rsc: boolean;
  cells: BoardCell[];
  /** 칸은 모두 끝났고 최종 검사·상품화 완료를 기다림(대표 2026-12-13 "그 전까지는 남아 있어야") */
  checkWait?: boolean;
  /** 지난 차(작업 지시서 끝)만: 공정 끝난 때(대표 2026-12-13 지난 차량 공정 찾기) */
  doneAt?: Date | null;
  /** 지난 차만: 출고 처리한 때(없으면 출고 대기 등 roStatus 로) */
  outAt?: Date | null;
  roStatus?: string;
};

/** 칩에서 할 수 있는 일: start(잡기+시작), finish(끝), none */
export function chipAction(
  a: Actor,
  c: Pick<BoardCell, "assignee" | "startedAt" | "endedAt">,
  rsc: boolean,
): "start" | "finish" | "none" {
  if (rsc || c.endedAt) return "none";
  const mine = c.assignee === a.id || isBossRole(a);
  if (c.startedAt) return mine ? "finish" : "none";
  if (c.assignee && !mine) return "none";
  return a.roles.includes("technician") || isBossRole(a) ? "start" : "none";
}

export async function partsBoard(
  db: Db,
  now = new Date(),
  branchId?: string | null,
): Promise<BoardCar[]> {
  const wos = await db
    .select({
      id: workOrder.id,
      docNo: workOrder.docNo,
      dueDate: workOrder.dueDate,
      createdAt: workOrder.createdAt,
      estimateId: workOrder.estimateId,
      roId: repairOrder.id,
      roNo: repairOrder.docNo,
      plateNo: vehicle.plateNo,
      model: vehicle.model,
      colorCode: vehicleColor.code,
      partsOut: repairOrder.partsOut,
      woStatus: workOrder.status,
    })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId))
    .where(
      and(
        // 칸이 다 끝나도 최종 검사(일반 차)·상품화 완료(테크베이 차)로 합격하기 전까지는 보드에 남긴다(대표 2026-12-13)
        or(inArray(workOrder.status, ["planned", "working"]), and(eq(workOrder.status, "done"), eq(repairOrder.status, "inspecting"))),
        eq(workOrder.mode, "parts"),
        branchId ? eq(repairOrder.branchId, branchId) : undefined,
      ),
    )
    .orderBy(asc(workOrder.dueDate), asc(workOrder.createdAt))
    // 부품대기로 나가 있는 차는 작업 보드에서 뺀다(재입고하면 다시 보임, 대표 2026-12-07)
    .then((rows) => rows.filter((w) => !currentOut(w.partsOut)).map(({ partsOut: _p, woStatus, ...w }) => ({ ...w, checkWait: woStatus === "done" })));
  return boardCars(db, wos, now);
}

/** 작업 지시서 하나를 보드 차 한 대로(공정 관리 화면, 대표 2026-12-15 "한 대 공정을 보드 칸으로 진행"). 상태와 관계없이 읽는다 */
export async function boardCarOf(db: Db, woId: string, now = new Date()): Promise<BoardCar | null> {
  const wos = await db
    .select({
      id: workOrder.id,
      docNo: workOrder.docNo,
      dueDate: workOrder.dueDate,
      createdAt: workOrder.createdAt,
      estimateId: workOrder.estimateId,
      roId: repairOrder.id,
      roNo: repairOrder.docNo,
      plateNo: vehicle.plateNo,
      model: vehicle.model,
      colorCode: vehicleColor.code,
      woStatus: workOrder.status,
      roStatus: repairOrder.status,
    })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId))
    .where(and(eq(workOrder.id, woId), eq(workOrder.mode, "parts")))
    .then((rows) => rows.map(({ woStatus, roStatus, ...w }) => ({ ...w, checkWait: woStatus === "done" && roStatus === "inspecting" })));
  const [car] = await boardCars(db, wos, now);
  return car ?? null;
}

type WoRow = { id: string; docNo: string; dueDate: string | null; createdAt: Date; estimateId: string; roId: string; roNo: string; plateNo: string; model: string | null; colorCode: string | null; completedAt?: Date | null; checkWait?: boolean };

/** 작업 지시서 줄 → 보드 차(칸·작업자 이름·관제 파츠 번호) */
async function boardCars(db: Db, wos: WoRow[], now: Date, keepOrder = false): Promise<BoardCar[]> {
  const today = seoulDate(now);
  if (!wos.length) return [];
  const steps = await db
    .select()
    .from(workStep)
    .where(
      inArray(
        workStep.workOrderId,
        wos.map((w) => w.id),
      ),
    )
    .orderBy(asc(workStep.seq));
  const ids = [
    ...new Set(steps.map((s) => s.assignee).filter((x): x is string => !!x)),
  ];
  const users = ids.length
    ? await db
        .select({ id: appUser.id, name: appUser.name })
        .from(appUser)
        .where(inArray(appUser.id, ids))
    : [];
  const nm = new Map(users.map((u) => [u.id, u.name]));
  // 관제 작업 번호 → 관제 파츠 번호·맡은 요청 글(같은 이름 파츠 '기타 부품 #1·#2' 구분, 대표 2026-12-11·12)
  const rp = await rscPartInfo(db, steps, wos.map((w) => w.roId));
  const rsc = await followedRoIds(
    db,
    wos.map((w) => w.roId),
    now,
  );
  // 출고 약속 없는 차는 뒤로(지난 차는 끝난 차례 그대로)
  const sorted = keepOrder ? wos : [...wos].sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  return sorted.map(({ completedAt, ...w }) => ({
    ...w,
    late: !keepOrder && !!w.dueDate && w.dueDate < today,
    ...(keepOrder ? { doneAt: completedAt ?? null } : {}),
    rsc: rsc.has(w.roId),
    cells: steps
      .filter((s) => s.workOrderId === w.id)
      .map((s) => ({
        id: s.id,
        part: s.part,
        process: s.process,
        assignee: s.assignee,
        assigneeName: s.assignee ? (nm.get(s.assignee) ?? null) : null,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        rscAuto: s.rscAuto,
        mark: !rsc.has(w.roId) ? null : s.rscLocal ? ("app" as const) : s.stat === "rsc_only" ? ("rsc" as const) : null,
        ...rp.ofCell(s),
      })),
  }));
}

/** 지난 차량 공정 찾기(대표 2026-12-13 "작업 공정 메뉴에서만 지난 차량 공정을 검색"): 끝난 작업 지시서 가운데
 *  차량번호·차종·전화번호(전체 또는 끝 4자리)·전표 번호·파츠·작업·작업자가 낱말마다 맞는 차를 최근 끝난 차례로. 보기만 한다 */
export async function pastBoard(
  db: Db,
  q: string,
  now = new Date(),
  branchId?: string | null,
  opts: { limit?: number; out?: string } = {},
): Promise<{ cars: BoardCar[]; more: boolean }> {
  const limit = opts.limit ?? PAST_LIMIT;
  // 출고일 거르기(대표 2026-12-20 "공정이력 거르기에 출고일자 추가"): 그날(한국 시각) 정비명세서를 인도한 수리 건만. 낱말 없이 날짜만 넣어도 찾는다
  const out = opts.out && /^\d{4}-\d{2}-\d{2}$/.test(opts.out) ? opts.out : null;
  let outRoIds: string[] | null = null;
  if (out) {
    const rows = await db
      .select({ roId: repairStatement.repairOrderId })
      .from(repairStatement)
      .where(and(gte(repairStatement.deliveredAt, new Date(`${out}T00:00:00+09:00`)), lt(repairStatement.deliveredAt, new Date(`${addDays(out, 1)}T00:00:00+09:00`))));
    outRoIds = [...new Set(rows.map((r) => r.roId))];
    if (!outRoIds.length) return { cars: [], more: false };
  }
  // 전화번호(대표 2026-12-13 "차량번호 차종 전화번호"): 전체 번호는 암호화 사본의 해시로, 끝 4자리는 가린 번호(010-****-1234)로 맞춘다
  const words = q
    .split(/\s+/)
    .map((w) => {
      const d = normalizePhone(w);
      return PHONE_RE.test(d) ? phoneHash(d) : w;
    })
    .flatMap((w) => findWords(w));
  if (!words.length && !outRoIds) return { cars: [], more: false };
  const wos = await db
    .select({
      id: workOrder.id,
      docNo: workOrder.docNo,
      dueDate: workOrder.dueDate,
      createdAt: workOrder.createdAt,
      completedAt: workOrder.completedAt,
      estimateId: workOrder.estimateId,
      roId: repairOrder.id,
      roNo: repairOrder.docNo,
      roStatus: repairOrder.status,
      phoneHash: customer.phoneHash,
      phoneMasked: customer.phoneMasked,
      plateNo: vehicle.plateNo,
      model: vehicle.model,
      colorCode: vehicleColor.code,
    })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId))
    .leftJoin(customer, eq(customer.id, repairOrder.customerId))
    // 검사 대기(아직 보드에 있음)는 빼고, 합격·출고·취소된 수리 건의 끝난 지시서만
    .where(and(eq(workOrder.status, "done"), ne(repairOrder.status, "inspecting"), eq(workOrder.mode, "parts"), branchId ? eq(repairOrder.branchId, branchId) : undefined, outRoIds ? inArray(repairOrder.id, outRoIds) : undefined))
    .orderBy(desc(workOrder.completedAt), desc(workOrder.createdAt))
    .limit(PAST_SCAN);
  if (!wos.length) return { cars: [], more: false };
  const status = new Map(wos.map((w) => [w.id, w.roStatus]));
  const phone = new Map(wos.map((w) => [w.id, `${w.phoneMasked ?? ""} ${w.phoneHash ?? ""}`]));
  const cars = await boardCars(db, wos.map(({ roStatus: _s, phoneHash: _h, phoneMasked: _m, ...w }) => w), now, true);
  const hit = cars.filter((c) =>
    findInCar(
      words,
      `${c.plateNo} ${c.model ?? ""} ${c.docNo} ${c.roNo} ${phone.get(c.id) ?? ""}`,
      c.cells.map((x) => `${x.part ?? ""} ${processLabel(x.process)} ${x.assigneeName ?? ""}`),
    ).show,
  );
  const shown = hit.slice(0, limit);
  // 출고일(정비명세서 인도) — '공정 끝 12-13 · 출고 12-14 / 출고 대기'(대표 2026-12-13)
  const outs = shown.length
    ? await db.select({ roId: repairStatement.repairOrderId, at: repairStatement.deliveredAt }).from(repairStatement).where(and(inArray(repairStatement.repairOrderId, shown.map((c) => c.roId)), isNotNull(repairStatement.deliveredAt)))
    : [];
  const outOf = new Map(outs.map((o) => [o.roId, o.at]));
  return { cars: shown.map((c) => ({ ...c, roStatus: status.get(c.id), outAt: outOf.get(c.roId) ?? null })), more: hit.length > limit };
}
/** 한 번에 보여 줄 지난 차 수, 찾아볼 최근 끝난 지시서 수 */
export const PAST_LIMIT = 20;
const PAST_SCAN = 500;

/** 보드·태블릿에서 끝낼 때 적는 자주 검사(그 작업의 항목 모두 이상 없음) */
export async function boardChecks(
  db: Db,
  process: string,
  _now = new Date(),
): Promise<string[]> {
  // 자주 검사는 하나씩 체크하지 않는다(대표 2026-12-11 "지금 쓰지 않는다"): 칸을 끝내면 그 작업의 자주 검사를 모두 이상 없음으로 적는다
  const { procs } = await loadWorkBasis(db);
  return subProcs(process).flatMap((p) =>
    isProcess(p) ? procs[p].checks.map((c) => `${p}|${c}`) : [],
  );
}

/** 내가 시작한 칸(관제를 따르지 않는 파츠×작업 지시서) — '내 칸 모두 끝' */
export async function myStartedCells(db: Db, actor: Actor, now = new Date()) {
  const rows = await db
    .select({
      id: workStep.id,
      woId: workStep.workOrderId,
      process: workStep.process,
      roId: workOrder.repairOrderId,
    })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .where(
      and(
        eq(workStep.assignee, actor.id),
        isNotNull(workStep.startedAt),
        isNull(workStep.endedAt),
        eq(workOrder.mode, "parts"),
        inArray(workOrder.status, ["planned", "working"]),
      ),
    );
  const rsc = await followedRoIds(
    db,
    [...new Set(rows.map((r) => r.roId))],
    now,
  );
  const by = new Map<
    string,
    { woId: string; process: string; ids: string[] }
  >();
  for (const r of rows.filter((x) => !rsc.has(x.roId))) {
    const k = `${r.woId}|${r.process}`;
    const g = by.get(k) ?? { woId: r.woId, process: r.process, ids: [] };
    g.ids.push(r.id);
    by.set(k, g);
  }
  return [...by.values()];
}
