// 작업장 결과보고서 서버 쪽(대표 2026-12-10). 수리 건마다 한 장. 테크베이 차는 상품화 요청 줄, 일반 고객 차는 진단 부위가 항목.
// 처음 열 때 상품화 앱에서 읽어 둔 결과·특이사항을 미리 채운다. 사진·동영상은 찍는 대로 하나씩 더한다(동시에 올려도 안 겹침).
// 상품화 앱으로 보내기는 설정 › 작업장 태블릿 '상품화 앱으로 결과보고서 보내기'(처음 끔)가 켜져 있을 때 저장하면 보낼 차례(queued)로 표시한다.
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, repairOrder, roDamage, vehicle, vehicleColor, workOrder, workReport, workStep, type WorkReportItem } from "@/db/schema";
import { PART_TASKS, rulePart, lineKey } from "./parts-task";
import { processLabel } from "./work-rules";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { bodyOf, carOf, partLabel, type BodyType } from "./body-map";
import { loadBasis } from "./estimate-basis-store";
import { photoTakenAt } from "@/modules/platform/photo-time";
import { stageOfProcess, type Stage } from "./photo-stage";
import type { PhotoHow } from "./photo-records";
import { techbayOrderOfRo } from "./item-link-store";
import { accDamages } from "./accident-damages";
import { loadTablet } from "./tablet";
import { notePhotoInfo } from "./plate-check";
import { mayDropMedia, MEDIA_DROP_LABEL, type MediaDropWho, type SpCompleteWho } from "./tablet-rules";
import { accFromSp, accOurs, accSame, accStart, accSuggest, type AccMark, type AccRule } from "./accident-repairs";
import { clearsWithMedia, fillDoneWithMedia, isResult, isVideoBytes, MAX_VIDEO_BYTES, mergeEdits, mergeSource, type ReportEdit } from "./work-report-rules";

type Actor = { id: string; roles: Role[] };
type LiveItem = { hashId?: string; type?: string; content: string; result?: string; memo?: string; photos?: number; media?: unknown[] };
type ReqLine = { no: number; text: string; skip?: boolean; ext?: string; /** 상품화 앱에서 빠진 요청(요N−) */ gone?: string; /** 입고 뒤 새 요청(요N+) */ late?: string };

const toResult = (r: string | undefined) => (!r ? "" : /부품|pending/i.test(r) ? "pending" : /불가|impossib|unable|fail/i.test(r) ? "fail" : /완료|complet|done|finish/i.test(r) ? "done" : "");

export const mayReport = (a: Actor) => can(a, "work.do") || can(a, "work.assign");

/**
 * 결과보고서에 올리는 요청 줄: 상품화 앱에서 빠진 요청은 내리고, 기타 요구(skip)는 빼되
 * 입고 뒤 상품화 앱에 새로 생긴 요청은 기타 요구로 남아 있어도 올린다(대표 2026-12-16 "결과보고서에 요3이 없는가?" → 진행).
 * 상품화 항목은 빠짐없이 결과보고서에 있어야 상품화 완료와 숫자가 맞는다. 출고된 차도 보기만 바뀌고 저장 값은 그대로
 */
export function reportLines(o: { checked: unknown; payload?: unknown }): (ReqLine & { lateShow?: boolean })[] {
  const added = (((o.payload ?? null) as { added?: { content: string; hashId?: string }[] } | null)?.added ?? []);
  const isLate = (l: ReqLine) => !!l.late || added.some((a) => (a.hashId && l.ext ? a.hashId === l.ext : a.content.trim() === l.text.trim()));
  return ((o.checked as { lines?: ReqLine[] } | null)?.lines ?? []).filter((l) => !l.gone && (!l.skip || isLate(l))).map((l) => (isLate(l) ? { ...l, lateShow: true } : l));
}

/** 테크베이 차 항목: 확인한 요청 줄(상품화 앱 결과 미리 채움), 확인한 줄이 없으면 상품화 앱 항목 그대로 */
export function techbayItems(o: { checked: unknown; payload: unknown }): WorkReportItem[] {
  const lines = reportLines(o);
  const live = ((o.payload as { live?: { report?: { items?: LiveItem[] } } } | null)?.live?.report?.items ?? []) as LiveItem[];
  const fromLines = lines.map((l) => {
    const m = live.find((x) => (l.ext && x.hashId === l.ext) || x.content.trim() === l.text.trim());
    return { key: `req:${l.no}`, no: l.no, type: m?.type ?? "", content: l.text, result: toResult(m?.result), memo: m?.memo ?? "", media: [], ...(l.lateShow ? { late: true } : {}), ...((m?.media?.length ?? m?.photos ?? 0) > 0 ? { spMedia: m?.media?.length ?? m?.photos } : {}), ...(m ? { sp: { result: toResult(m.result), memo: m.memo ?? "" } } : {}) };
  });
  return fromLines.length ? fromLines : live.map((x, i) => ({ key: `sp:${x.hashId ?? i}`, no: i + 1, type: x.type ?? "", content: x.content, result: toResult(x.result), memo: x.memo ?? "", media: [], sp: { result: toResult(x.result), memo: x.memo ?? "" } }));
}

/** 상품화 앱 항목(hash_id·글) → 우리 결과보고서 항목 열쇠 */
export function itemKeyOf(o: { checked: unknown; payload?: unknown }, it: { hashId?: string; content: string }, items: readonly WorkReportItem[]): string | null {
  const lines = reportLines(o);
  const l = lines.find((x) => !!it.hashId && x.ext === it.hashId) ?? lines.find((x) => x.text.trim() === it.content.trim());
  const key = l ? `req:${l.no}` : it.hashId ? `sp:${it.hashId}` : null;
  return key && items.some((i) => i.key === key) ? key : null;
}

/** 항목 원본: 테크베이 = 확인한 요청 줄(상품화 앱 결과 미리 채움), 일반 = 진단 부위 */
async function sourceItems(db: Db, roId: string): Promise<{ techbay: boolean; items: WorkReportItem[] }> {
  const o = await techbayOrderOfRo(db, roId);
  if (o) return { techbay: true, items: techbayItems(o) };
  const ds = await db.select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part, subPart: roDamage.subPart }).from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  return { techbay: false, items: ds.map((d) => ({ key: `dmg:${d.id}`, no: d.seq, type: "", content: [partLabel(d.part), d.subPart].filter(Boolean).join(" "), result: "", memo: "", media: [] })) };
}

/** 상품화 앱 상태가 상품화 완료인가(우리가 마지막으로 읽은 값) */
async function spDoneOf(db: Db, roId: string) {
  const o = await techbayOrderOfRo(db, roId);
  return (o?.payload as { live?: { status?: string } } | null)?.live?.status === "completed";
}

/**
 * 고칠 수 없는 차(대표 2026-12-11 "진행 중인 건에만. 상품화 완료·출고 건은 수정/삭제 불가"): 출고·취소된 수리 건, 상품화 앱 상태가 상품화 완료.
 * 까닭 글, 고칠 수 있으면 null
 */
export async function reportLock(db: Db, roId: string): Promise<string | null> {
  const [ro] = await db.select({ status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!ro) return "수리 건을 찾지 못했습니다";
  if (ro.status === "delivered") return "출고된 차라 결과보고서·사진을 고치거나 뺄 수 없습니다";
  if (ro.status === "cancelled") return "취소된 수리 건이라 결과보고서·사진을 고치거나 뺄 수 없습니다";
  const o = await techbayOrderOfRo(db, roId);
  const st = (o?.payload as { live?: { status?: string } } | null)?.live?.status;
  if (st === "completed") return "상품화 완료된 차라 결과보고서·사진을 고치거나 뺄 수 없습니다";
  return null;
}
async function assertOpen(db: Db, roId: string) {
  const why = await reportLock(db, roId);
  if (why) throw new UserError(why);
}

export type WorkReportView = { /** 사진 딱지(대표 2026-12-14): 사진 경로 → 공정·알아낸 방법(수리 사진 기록과 같은 계산) */ tags: Record<string, { stage: Stage; how: PhotoHow }>; locked: string | null; mediaDrop: MediaDropWho[]; spComplete: SpCompleteWho[]; spCompleteUsers: string[]; spDone: boolean; stages: { label: string; at: string; stage: Stage }[]; roId: string; plate: string; model: string | null; techbay: boolean; updatedBy: string | null; version: number; items: WorkReportItem[]; progress: Record<string, string>; spState: string | null; spNote: string | null; spOn: boolean; /** 결과 고른 뒤에만 사진·동영상·특이사항(테크베이 차, 설정) */ needResult: boolean; updatedAt: string | null; /** 교환/판금 부위 체크(테크베이 차, 대표 2026-12-14): 보일 값·어디서 왔나·진단에서 채운 처음 값 */ acc: { list: AccMark[]; from: "saved" | "suggest" | "none"; suggested: AccMark[]; /** 상품화 앱 지금 값(마지막으로 읽은 것) */ sp: AccMark[]; /** 그림 차형(차량 차형, 없으면 차종 이름으로, 모닝 = 해치백) */ body: BodyType; /** 판금/도색 묶음 없는 주문: 칸 비활성 */ off: boolean; /** 차 색(차량 색 값, 그림 칠하기) */ color?: string } | null };

export async function loadWorkReport(db: Db, roId: string): Promise<WorkReportView> {
  const [ro] = await db.select({ id: repairOrder.id, plate: vehicle.plateNo, model: vehicle.model, maker: vehicle.maker, bodyType: vehicle.bodyType, colorHex: vehicleColor.hex }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId)).where(eq(repairOrder.id, roId));
  if (!ro) throw new UserError("수리 건을 찾지 못했습니다");
  const [[row], src, cfg, locked] = await Promise.all([db.select().from(workReport).where(eq(workReport.repairOrderId, roId)), sourceItems(db, roId), loadTablet(db), reportLock(db, roId)]);
  // 사진 딱지(시안 7번 '찍은 시각으로 나눈 공정'): 작업 칸 시작 시각 차례
  const steps = await db.select({ process: workStep.process, at: workStep.startedAt }).from(workStep).innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId)).where(eq(workOrder.repairOrderId, roId));
  const progress = src.techbay ? {} : await partProgress(db, roId);
  const stages = steps.filter((x): x is { process: string; at: Date } => !!x.at).sort((a, b) => a.at.getTime() - b.at.getTime()).map((x) => ({ label: processLabel(x.process), at: x.at.toISOString(), stage: stageOfProcess(x.process) }));
  // 사진 딱지: 수리 사진 기록 화면과 같은 공정 나누기(설정 › 테크베이 › 관제 따라가기 기준). 서로 불러 쓰는 고리를 피해 여기서 불러온다
  const { reportPhotoStages } = await import("./photo-records");
  const { followOpts } = await import("@/modules/partner/rsc-follow-state");
  const fo = await followOpts(db);
  const tags = await reportPhotoStages(db, roId, { margin: fo.photoMargin, burst: fo.photoBurst, before: fo.photoBefore }).catch(() => ({}));
  return {
    tags,
    locked,
    mediaDrop: cfg.mediaDrop,
    spComplete: cfg.spComplete,
    spCompleteUsers: cfg.spCompleteUsers,
    spDone: src.techbay && (await spDoneOf(db, roId)),
    stages,
    roId,
    plate: ro.plate,
    model: ro.model,
    techbay: src.techbay,
    updatedBy: row?.updatedBy ?? null,
    version: row?.version ?? 0,
    items: mergeSource(row?.items ?? [], src.items),
    progress,
    spState: row?.spState ?? null,
    spNote: row?.spNote ?? null,
    spOn: cfg.spSend && src.techbay,
    needResult: cfg.needResult && src.techbay,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    acc: src.techbay ? { ...(await accView(db, roId, cfg.acc, row?.acc ?? null, bodyOf(ro, (await loadBasis(db)).bodyWords))), ...(carOf(ro).color ? { color: carOf(ro).color } : {}) } : null,
  };
}

/**
 * 교환/판금 칸: 상품화 앱처럼 판금/도색 묶음이 있는 주문만 쓴다. 없으면 칸은 두고 비활성(대표 2026-12-14 "숨기지 말고 비활성만").
 * 아직 상품화 앱을 안 읽은 주문은 쓸 수 있게 둔다
 */
async function accView(db: Db, roId: string, rule: AccRule, saved: AccMark[] | null, body: BodyType) {
  const o = await techbayOrderOfRo(db, roId);
  const off = (o?.payload as { live?: { report?: { painting?: boolean } } } | null)?.live?.report?.painting === false;
  if (off) return { list: [], from: "none" as const, suggested: [], sp: [], body, off };
  return { ...(await accOf(db, roId, rule, saved)), body, off };
}

/** 교환/판금 보일 값: 우리 앱에 저장한 값 → 진단 줄 작업 체크(설정 › 작업장 태블릿 › 결과보고서 교환/판금). 상품화 앱 값은 다른 곳 알림용 */
async function accOf(db: Db, roId: string, rule: AccRule, saved: AccMark[] | null) {
  const ds = await accDamages(db, roId);
  const suggested = accSuggest(ds, rule);
  const o = await techbayOrderOfRo(db, roId);
  const sp = accFromSp((o?.payload as { live?: { report?: { acc?: unknown } } } | null)?.live?.report?.acc).filter((m) => accOurs(m.part));
  return { ...accStart(saved, sp, suggested), suggested, sp };
}

/** 시안 7번 부위 이름 옆 '· 탈거 끝(정민섭) · 장착 대기': 그 부위가 속한 관제 파츠(앞범퍼·차체…)의 작업 칸 진행 */
async function partProgress(db: Db, roId: string): Promise<Record<string, string>> {
  const [ds, steps, users] = await Promise.all([
    db.select({ id: roDamage.id, part: roDamage.part }).from(roDamage).where(eq(roDamage.repairOrderId, roId)),
    db.select({ process: workStep.process, part: workStep.part, startedAt: workStep.startedAt, endedAt: workStep.endedAt, assignee: workStep.assignee, startedBy: workStep.startedBy, endedBy: workStep.endedBy }).from(workStep).innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId)).where(eq(workOrder.repairOrderId, roId)),
    db.select({ id: appUser.id, name: appUser.name }).from(appUser),
  ]);
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  const out: Record<string, string> = {};
  for (const d of ds) {
    const part = rulePart(lineKey({ name: "" }, d.part));
    const mine = steps.filter((s) => s.part === part && (PART_TASKS as string[]).includes(s.process)).sort((a, b) => PART_TASKS.indexOf(a.process as never) - PART_TASKS.indexOf(b.process as never));
    if (!mine.length) continue;
    const bits: string[] = [];
    const now = mine.find((s) => s.startedAt && !s.endedAt);
    const done = [...mine].reverse().find((s) => s.endedAt);
    const who = (id: string | null) => (id && nameOf.get(id) ? `(${nameOf.get(id)})` : "");
    if (now) bits.push(`${processLabel(now.process)} 작업 중${who(now.startedBy ?? now.assignee)}`);
    else if (done) bits.push(`${processLabel(done.process)} 끝${who(done.endedBy ?? done.assignee)}`);
    const next = mine.find((s) => !s.startedAt);
    if (!now && next) bits.push(`${processLabel(next.process)} 대기`);
    if (bits.length) out[`dmg:${d.id}`] = bits.join(" · ");
  }
  return out;
}

/** 줄을 만들거나 가져온다(사진 더하기·저장 전) */
export const ensureReport = (db: Db, roId: string) => ensureRow(db, roId);
async function ensureRow(db: Db, roId: string) {
  const [row] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  if (row) return row;
  const v = await loadWorkReport(db, roId);
  const [made] = await db.insert(workReport).values({ repairOrderId: roId, items: v.items, version: 1 }).onConflictDoNothing().returning();
  if (made) return made;
  const [again] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  return again;
}

type ReportRow = typeof workReport.$inferSelect;
type ReportPatch = { items: WorkReportItem[]; set?: Partial<Pick<ReportRow, "spState" | "spNote" | "spAt" | "updatedBy" | "updatedAt" | "acc" | "accSeen">> };

/**
 * 결과보고서 한 장 고치기(대표 2026-12-11 점검 ⑫ "동시에 통째로 덮어씀"): 읽은 판 번호(version)가 그대로일 때만 쓰고 판 번호를 올린다.
 * 그사이 다른 곳(작업자 저장·사진 넣기·보낸 번호 적기·상품화 사진 받기)이 먼저 썼으면 새로 읽어 같은 고치기를 다시 한다.
 * fn 이 null 이면 쓰지 않는다. 돌려주는 값: 쓴 뒤의 줄(안 썼으면 읽은 줄, 줄이 없으면 null)
 */
export async function patchReport(db: Db, roId: string, fn: (row: ReportRow) => ReportPatch | null): Promise<ReportRow | null> {
  for (let i = 0; i < 8; i++) {
    const [row] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
    if (!row) return null;
    const p = fn(row);
    if (!p) return row;
    const [done] = await db
      .update(workReport)
      .set({ items: p.items, version: row.version + 1, ...(p.set ?? {}) })
      .where(and(eq(workReport.repairOrderId, roId), eq(workReport.version, row.version)))
      .returning();
    if (done) return done;
  }
  throw new UserError("결과보고서를 여럿이 동시에 고치고 있어 저장하지 못했습니다. 잠시 뒤 다시 해 주세요");
}

/** 저장: 바꾼 칸만 합친다. 그사이 다른 사람이 같은 칸을 바꿨으면 그 항목은 남기지 않고 알린다 */
export async function saveWorkReport(db: Db, actor: Actor, by: string, roId: string, edits: ReportEdit[], now = new Date(), acc?: AccMark[] | null) {
  if (!mayReport(actor)) throw new UserError("결과보고서는 작업자·공장장이 적습니다");
  await assertOpen(db, roId);
  await ensureRow(db, roId);
  const src = await sourceItems(db, roId);
  const cfg = await loadTablet(db);
  let r = { items: [] as WorkReportItem[], changed: 0, clash: [] as string[] } as ReturnType<typeof mergeEdits>;
  // 교환/판금(테크베이 차만): 창에서 보낸 값이 저장된 값과 다를 때만 저장한다. 알 수 없는 부위는 버림
  const accIn = src.techbay && acc ? cleanAcc(acc) : null;
  let accChanged = false;
  await patchReport(db, roId, (row) => {
    accChanged = !!accIn && !(row.acc && accSame(row.acc, accIn));
    r = mergeEdits(mergeSource(row.items, src.items), edits, by, now.toISOString());
    // 결과 없이 특이사항 금지(대표 2026-12-13, 테크베이 차·설정). 결과만 고르고 사진·특이사항 없이 저장은 됨
    if (cfg.needResult && src.techbay) {
      const bad = r.items.filter((i) => !i.result && i.memo.trim() && edits.some((e) => e.key === i.key && e.memo.trim() !== e.orig.memo.trim()));
      if (bad.length) throw new UserError(`결과(부품대기·작업불가·작업완료)를 먼저 골라야 특이사항을 적습니다: ${bad.map((i) => (i.no ? `요${i.no}` : i.content)).join(", ")}`);
      // 사진·동영상이 있는 항목은 결과를 비우지 못한다(대표 2026-12-16 123나2239: 결과만 지워져 두 앱 모두 '결과 없음 + 사진'). 다른 결과로 바꾸기는 됨
      const clear = clearsWithMedia(r.items, edits);
      if (clear.length) throw new UserError(`사진·동영상이 있는 항목은 결과를 비울 수 없습니다(다른 결과로 바꾸세요): ${clear.map((i) => (i.no ? `요${i.no}` : i.content)).join(", ")}`);
    }
    const sp = cfg.spSend && src.techbay && (r.changed > 0 || accChanged) ? "queued" : undefined;
    return { items: r.items, set: { updatedBy: by, updatedAt: now, ...(accChanged && accIn ? { acc: accIn } : {}), ...(sp ? { spState: sp, spNote: null } : {}) } };
  });
  await writeAudit(db, { actorId: actor.id, action: "work.report_save", entityType: "repair_order", entityId: roId, after: { by, changed: r.changed, clash: r.clash, ...(accChanged && accIn ? { acc: accIn } : {}) } });
  return { ...r, accChanged };
}

/** 창에서 온 교환/판금: 15부위·교환/판금만, 부위마다 하나 */
function cleanAcc(list: readonly AccMark[]): AccMark[] {
  const out: AccMark[] = [];
  for (const m of list) if (m && accOurs(m.part) && (m.repair === "exchange" || m.repair === "weld") && !out.some((x) => x.part === m.part)) out.push({ part: m.part, repair: m.repair });
  return out;
}

/** 사진·동영상 하나 더하기(찍는 대로). 사진은 숨은 정보를 지우고 저장, 동영상은 28MB까지 */
export type MediaInfo = {
  /** 원본 앞머리(화면이 줄이기 전, 사진 속 찍은 시각을 읽으려고. 대표 2026-12-13 "갤러리 사진도 찍은 때로") */
  head?: Uint8Array | null;
  /** camera = 앱 카메라로 바로 찍음, gallery = 갤러리에서 고름 */
  how?: "camera" | "gallery" | null;
  /** tablet·phone·board */
  device?: string | null;
  /** 창에서 고른 결과(저장 전이어도). 결과 고른 뒤에만 사진(대표 2026-12-13) */
  result?: string;
};
export async function addReportMedia(db: Db, actor: Actor, by: string, roId: string, key: string, bytes: Uint8Array, takenAt: Date | null, now = new Date(), info: MediaInfo = {}) {
  if (!mayReport(actor)) throw new UserError("결과보고서는 작업자·공장장이 적습니다");
  await assertOpen(db, roId);
  const row = await ensureRow(db, roId);
  const view = await loadWorkReport(db, roId);
  const items = mergeSource(row.items, view.items);
  const it = items.find((i) => i.key === key);
  if (!it) throw new UserError("항목을 찾지 못했습니다(창을 닫고 다시 여세요)");
  // 결과 고른 뒤에만 사진·동영상(대표 2026-12-13, 상품화 앱과 같음). 창에서 막 고르고 아직 저장 안 한 결과(picked)도 받아 함께 저장한다
  const picked = info.result ?? "";
  const pick = picked && isResult(picked) ? picked : "";
  if (view.needResult && !it.result && !pick) throw new UserError("결과(부품대기·작업불가·작업완료)를 먼저 고른 뒤 사진·동영상을 올립니다");
  const setResult = view.needResult && !it.result ? pick : "";
  let path: string;
  let kind: "photo" | "video";
  const img = sniffImage(bytes);
  // 찍은 시각: 원본 사진 속 시각이 있으면 그것(갤러리에서 고른 사진은 화면이 보낸 파일 시각이 틀릴 수 있음, 대표 2026-12-13), 저장 때 지우기 전에 읽는다
  // 화면은 사진을 줄여 보내며 숨은 정보가 지워지므로, 원본 앞머리를 따로 받아 먼저 본다
  if (img) takenAt = (info.head ? photoTakenAt(info.head) : null) ?? photoTakenAt(bytes) ?? takenAt;
  // 찍는 순간 이 차에서 하던 공정(대표 2026-12-13 ②): 올린 사람이 잡고 있는 작업, 없으면 이 차에서 누가 하고 있는 작업
  const shot = img ? await shotStage(db, roId, by) : null;
  if (img) {
    if (bytes.length > MAX_IMAGE_BYTES) throw new UserError("사진이 너무 큽니다(6MB까지)");
    path = await storeFile(`report/${roId}`, bytes, IMAGE_TYPES[img]);
    kind = "photo";
  } else if (isVideoBytes(bytes)) {
    if (bytes.length > MAX_VIDEO_BYTES) throw new UserError("동영상이 너무 깁니다(28MB까지, 30초 안쪽으로 찍어 주세요)");
    path = await storeFile(`report/${roId}`, bytes, "mp4");
    kind = "video";
  } else throw new UserError("사진(JPG·PNG·WEBP) 또는 동영상(MP4·MOV)만 올립니다");
  // 사진만 넣고 저장을 안 눌러도 상품화 앱으로 보낼 차례에 올린다(대표 2026-12-11, 다음 1분 틱)
  const cfg = await loadTablet(db);
  const queue = cfg.spSend && (await techbayOrderOfRo(db, roId)) ? { spState: "queued", spNote: null } : {};
  // 다른 사람이 동시에 올려도 안 겹치게, 판 번호를 올리며 마지막 값에 더한다(점검 ⑪·⑫: 보내는 중이던 차례가 이 사진을 '보냄'으로 묻지 않게)
  await patchReport(db, roId, (fresh) => ({
    items: mergeSource(fresh.items, items).map((i) =>
      i.key === key
        ? { ...i, ...(setResult && !i.result ? { result: setResult, by, at: now.toISOString() } : {}), media: [...i.media, { path, kind, at: now.toISOString(), by, takenAt: takenAt?.toISOString() ?? null, ...(shot ? { stage: shot.stage, step: shot.stepId } : {}) }] }
        : i,
    ),
    set: { updatedBy: by, updatedAt: now, ...queue },
  }));
  // 사진 정보(누가·언제 찍음·어떻게·어느 기기·지문). 번호판은 화면이 따로 부르는 판독에서 읽는다(올리기를 늦추지 않게)
  if (kind === "photo") await notePhotoInfo(db, { path, roId, by, takenAt, how: info.how ?? null, device: info.device ?? null, bytes }, now);
  return { path, kind };
}

/**
 * 사진을 찍는 순간 이 차에서 하던 공정(수리 사진 기록의 공정 칸). 올린 사람이 잡고 있는(시작·안 끝남) 칸 먼저, 없으면 이 차에서 누가 하고 있는 칸.
 * 그중 가장 나중에 시작한 칸. 부품(부품 기다림)·재작업 칸은 안 본다. 하는 작업이 없으면 null(찍은 시각으로 나눈다)
 */
export async function shotStage(db: Db, roId: string, by: string) {
  const doing = (
    await db
      .select({ id: workStep.id, process: workStep.process, assignee: workStep.assignee, startedAt: workStep.startedAt })
      .from(workStep)
      .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
      .where(and(eq(workOrder.repairOrderId, roId), isNotNull(workStep.startedAt), isNull(workStep.endedAt)))
  ).filter((s) => s.process !== "parts" && s.process !== "rework");
  const mine = doing.filter((s) => s.assignee === by);
  const s = (mine.length ? mine : doing).sort((a, b) => b.startedAt!.getTime() - a.startedAt!.getTime())[0];
  return s ? { stage: stageOfProcess(s.process), stepId: s.id } : null;
}

/**
 * 사진 빼기(설정 › 작업장 태블릿 '사진 빼기'로 누가 빼나, 대표 2026-12-11). 화면은 빼기 전에 늘 확인 창을 띄운다.
 * 상품화 앱 번호가 있는 사진(우리가 보낸 것·상품화 앱에서 받은 것)은 그 번호를 남겨 다음 보내기 때 상품화 앱 결과보고서에서도 뺀다.
 */
export async function removeReportMedia(db: Db, actor: Actor, by: string, roId: string, key: string, path: string, now = new Date()) {
  await assertOpen(db, roId);
  const [row] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
  const it = row?.items.find((i) => i.key === key);
  const m = it?.media.find((x) => x.path === path);
  if (!row || !it || !m) throw new UserError("사진을 찾지 못했습니다");
  const cfg = await loadTablet(db);
  if (!mayDropMedia(cfg.mediaDrop, { id: by, roles: actor.roles }, m)) throw new UserError(`이 사진은 뺄 수 없습니다(설정 › 작업장 태블릿 '사진 빼기': ${cfg.mediaDrop.map((k) => MEDIA_DROP_LABEL[k]).join("·") || "아무도 없음"})`);
  // 상품화 앱에서 받은 사진은 상품화 앱에서도 빼야 어긋나지 않는다 → 보내기가 꺼져 있으면 막는다
  if (m.src === "sp" && !cfg.spSend) throw new UserError("상품화 앱으로 보내기가 꺼져 있어 상품화 앱에서 받은 사진은 상품화 앱에서 뺍니다");
  // 상품화 앱 번호는 고치는 순간의 값으로 본다(그사이 보내기가 번호를 적었을 수 있음)
  await patchReport(db, roId, (fresh) => {
    const spId = fresh.items.find((i) => i.key === key)?.media.find((x) => x.path === path)?.spId;
    const sent = spId !== undefined;
    return {
      items: fresh.items.map((i) => (i.key === key ? { ...i, media: i.media.filter((x) => x.path !== path), ...(sent ? { spDrop: [...(i.spDrop ?? []), spId] } : {}) } : i)),
      set: { updatedBy: by, updatedAt: now, ...(sent && cfg.spSend ? { spState: "queued", spNote: null } : {}) },
    };
  });
  await removeStored(path);
  await writeAudit(db, { actorId: actor.id, action: "work.report_media_remove", entityType: "repair_order", entityId: roId, before: { key, path, by: m.by, ...(m.src === "sp" ? { src: "sp" } : {}) }, after: { by } });
}

/** 차 줄 오른쪽 단추 글 재료. done = 상품화 앱 상품화 완료(대표 2026-12-11 "작업 보드에서 상품화 완료 여부 표시") */
export type ReportSummary = { techbay: boolean; items: number; none: number; media: number; done: boolean };

/** 차 줄 오른쪽 단추 글(대표 시안 '요 2건 · 미입력 1', 일반 고객 차는 '사진') */
export async function reportSummaries(db: Db, roIds: string[]) {
  const out = new Map<string, ReportSummary>();
  for (const id of roIds) {
    const r = await loadWorkReport(db, id).catch(() => null);
    if (r) out.set(id, { techbay: r.techbay, items: r.items.length, none: r.items.filter((i) => !i.result).length, media: r.items.reduce((n, i) => n + i.media.length, 0), done: r.spDone });
  }
  return out;
}

/** 상품화 앱 파일 번호 가운데 우리가 올린 것(보낸 것·보낸 뒤 뺀 것). 받아 오기에서 다시 받지 않는다 */
export function ourSpIds(items: readonly WorkReportItem[]): Set<string> {
  const out = new Set<string>();
  for (const i of items) {
    for (const m of i.media) if (m.spId !== undefined && m.src !== "sp") out.add(String(m.spId));
    for (const d of i.spDrop ?? []) out.add(String(d));
  }
  return out;
}

export type SpMediaIn = { key: string; path: string; kind: "photo" | "video"; spId: string; takenAt: Date | null };
/**
 * 상품화 앱에서 받아 온 사진·동영상을 결과보고서 항목에 더한다(대표 2026-12-11 "상호 동기화"). 같은 번호는 한 번만.
 * 결과보고서가 아직 없으면 만든다. 결과·특이사항·version 은 건드리지 않는다(작업자 저장과 겹치지 않게)
 */
export async function addSpMedia(db: Db, roId: string, add: readonly SpMediaIn[], now = new Date()) {
  if (!add.length) return 0;
  await ensureRow(db, roId);
  // 저장본에 아직 없는 항목(입고 뒤 새 요청 줄 등, 대표 2026-12-16)은 지금 원본에서 가져와 함께 둔다
  const missing = new Set(add.map((a) => a.key));
  const view = await loadWorkReport(db, roId).catch(() => null);
  let n = 0;
  await patchReport(db, roId, (fresh) => {
    const have = new Set(fresh.items.flatMap((i) => i.media.map((m) => String(m.spId ?? ""))));
    n = 0;
    const extra = (view?.items ?? []).filter((v) => missing.has(v.key) && !fresh.items.some((i) => i.key === v.key)).map(({ sp: _sp, ...v }) => v);
    const items = [...fresh.items, ...extra].map((i) => {
      const mine = add.filter((a) => a.key === i.key && !have.has(a.spId));
      if (!mine.length) return i;
      n += mine.length;
      return { ...i, media: [...i.media, ...mine.map((a) => ({ path: a.path, kind: a.kind, at: now.toISOString(), by: "", takenAt: a.takenAt?.toISOString() ?? null, spId: a.spId, src: "sp" as const }))] };
    });
    return n ? { items } : null;
  });
  return n;
}

/** 상품화 앱에서 빠진 파일 번호를 결과보고서에서도 뺀다(받아 온 것·우리가 보낸 것 모두). 뺀 경로 */
export async function dropSpMedia(db: Db, roId: string, gone: ReadonlySet<string>): Promise<string[]> {
  if (!gone.size) return [];
  let out: string[] = [];
  await patchReport(db, roId, (r) => {
    out = [];
    const items = r.items.map((i) => {
      const keep = i.media.filter((m) => !(m.spId !== undefined && gone.has(String(m.spId))));
      if (keep.length === i.media.length) return i;
      out.push(...i.media.filter((m) => !keep.includes(m)).map((m) => m.path));
      return { ...i, media: keep };
    });
    return out.length ? { items } : null;
  });
  return out;
}

const FILL_DONE_KEY = "repair.report_media_done_v1";
/**
 * 사진·동영상은 있는데 결과가 빈 항목을 작업완료로 바로잡기(대표 2026-12-16 "현재 이렇게 된 차량들은 작업완료로 바로 잡아라").
 * 새 버전 뒤 한 번. 고칠 수 있는 테크베이 차만(출고·취소·상품화 완료 차는 고치지 않음), 상품화 앱 보내기 차례에도 올린다
 */
export async function reportMediaDoneTick(db: Db, now = new Date()) {
  const [c] = await db.select({ key: appConfig.key }).from(appConfig).where(eq(appConfig.key, FILL_DONE_KEY));
  if (c) return 0;
  const cfg = await loadTablet(db);
  const rows = await db.select({ roId: workReport.repairOrderId, items: workReport.items }).from(workReport);
  const done: { roId: string; items: string[] }[] = [];
  for (const row of rows) {
    if (!row.items.some((i) => !i.result && i.media.length)) continue;
    const src = await sourceItems(db, row.roId);
    if (!src.techbay || (await reportLock(db, row.roId))) continue;
    let fixed: string[] = [];
    await patchReport(db, row.roId, (fresh) => {
      const r = fillDoneWithMedia(mergeSource(fresh.items, src.items), now.toISOString());
      fixed = r.fixed;
      return fixed.length ? { items: r.items, set: { updatedAt: now, ...(cfg.spSend ? { spState: "queued", spNote: null } : {}) } } : null;
    });
    if (!fixed.length) continue;
    done.push({ roId: row.roId, items: fixed });
    await writeAudit(db, { actorId: null, action: "work.report_fill_done", entityType: "repair_order", entityId: row.roId, after: { items: fixed } });
  }
  await db.insert(appConfig).values({ key: FILL_DONE_KEY, data: { fixed: done }, updatedAt: now }).onConflictDoNothing();
  return done.length;
}
