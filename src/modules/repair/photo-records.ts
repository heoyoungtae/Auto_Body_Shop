// 수리 사진 기록(대표 2026-12-09 "진행", 수리 업무 › 수리 사진 기록): 수리 건 × 부위마다 입고·진단·작업·출고 검사 사진을 한곳에 모은다.
// 작업 사진은 찍은 시각(photo_meta)을 공정 칸 시작~끝(테크베이 차는 관제 값)에 맞춰 진단·탈거…출고 검사로 나누고(photo-stage.ts),
// 관제 이동 기록으로 찍은 자리를 붙인다. 직원이 고친 공정이 있으면 그것이 먼저. 읽기만 하고, 고치기는 setPhotoStage 하나.
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, customer, estimate, estimateLine, inspection, photoMeta, portalOrder, repairOrder, repairStatement, roDamage, roPhoto, rscLog, vehicle, workOrder, workReport, workStep, type WorkReportItem } from "@/db/schema";
import { UserError } from "@/modules/platform/errors";
import { writeAudit } from "@/modules/platform/audit";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { partName } from "./body-map";
import { mergeSource } from "./work-report-rules";
import { itemKeyOf, techbayItems } from "./work-report";
import type { ResultItem } from "@/modules/partner/techbay";
import { FIX_STAGES, GROUPS, placeAt, stageAt, stageOf, stageOfProcess, taskWhere, trustSpans, type MoveLite, type Stage, type StageOpts, type StepSpan, type TaskLog } from "./photo-stage";

export type RecPhoto = {
  path: string;
  stage: Stage;
  /** 직원이 고친 공정 */
  fixed: boolean;
  /** 찍은 시각(없으면 받은 때, 그것도 없으면 null) */
  at: Date | null;
  /** at 이 사진 속 찍은 시각인지 */
  taken: boolean;
  place: string | null;
  /** 그 공정을 한 작업자(관제 작업 기록·우리 공정 칸 담당) */
  who: string | null;
  /** 작업 사진이 붙은 공정 칸의 파츠 */
  part: string | null;
  techbay: boolean;
  /** 테크베이 사진인데 원본에서 찍은 시각을 아직 못 읽음(관제 따라가기 때 채움) */
  wait: boolean;
  /** 작업 공정 칸에 붙은 사진(공정을 고칠 수 있음) */
  step: boolean;
  /** 공정을 어떻게 알았나(사진 딱지 모양): fixed 직원이 고침, shot 찍는 순간 하던 공정(태블릿), step 그 공정 칸에서 올림, slot 입고·진단·검사 사진 자리, time 찍은 시각으로 맞춤, none 시각을 몰라 정하지 못함 */
  how: PhotoHow;
};
export type PhotoHow = "fixed" | "shot" | "step" | "slot" | "time" | "none";
/** 확실한 공정(딱지를 진하게). time 은 찍은 시각으로 맞춘 값이라 옅게, none 은 딱지 없음 */
export const SURE_HOW: readonly PhotoHow[] = ["fixed", "shot", "step", "slot"];
export type RecKind = "techbay" | "ins" | "gen";
export type RecRow = {
  key: string;
  roId: string;
  branchId: string | null;
  docNo: string;
  status: string;
  inAt: Date;
  outAt: Date | null;
  plate: string;
  model: string | null;
  customerName: string;
  kind: RecKind;
  damageId: string | null;
  /** ① 조수석 앞펜더 */
  label: string;
  won: number;
  photos: RecPhoto[];
  counts: Record<keyof typeof GROUPS, number>;
  total: number;
  /** 관제 시각을 몰아 누른 칸이 있어 공정 나누기를 일부 쓰지 않음 */
  doubt: boolean;
  /** 입고·진단·작업·검사 중 0장인 칸이 있음(테크베이 차는 사진·동영상이 하나도 없음) */
  missing: boolean;
  /** 테크베이 차(대표 2026-12-11 "부위와 사진/동영상은 상품화 앱 내용대로"): 줄 = 상품화 요청 항목, 결과·특이사항·사진·동영상 수 */
  sp?: { result: string; memo: string; photos: number; videos: string[] };
};

const SP_RESULT_LABEL: Record<string, string> = { pending: "부품대기", fail: "작업불가", done: "작업완료" };
export const spResultLabel = (r: string) => SP_RESULT_LABEL[r] ?? "미입력";
const isVideoPath = (p: string) => /\.(mp4|mov)$/i.test(p);

export type RecOpts = { margin: number; burst: number; /** 첫 작업 시작 뒤 이 분 안(판금·샌딩·도장 전) 사진은 작업 전 */ before: number; /** 올린 사람이 찍고 이 분 안에 시작한 같은 파츠 자기 칸은 그 칸 사진(없으면 0) */ after?: number };

const CIRCLED = (n: number) => (n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`);
const ORDER: Stage[] = ["intake", ...FIX_STAGES];

/** 사진 기록 줄 전부(최근 입고 limit 대). filter: open=출고 안 함, out=출고됨, all */
export async function photoRecords(db: Db, filter: "open" | "out" | "all", o: RecOpts, limit = 300, only?: readonly string[]): Promise<RecRow[]> {
  const base0 = filter === "open" ? and(ne(repairOrder.status, "delivered"), ne(repairOrder.status, "cancelled")) : filter === "out" ? eq(repairOrder.status, "delivered") : ne(repairOrder.status, "cancelled");
  const where = only ? and(base0, inArray(repairOrder.id, [...only])) : base0;
  const ros = await db
    .select({
      id: repairOrder.id,
      branchId: repairOrder.branchId,
      docNo: repairOrder.docNo,
      status: repairOrder.status,
      inAt: repairOrder.inAt,
      insurance: repairOrder.insurance,
      consultId: repairOrder.consultationId,
      plate: vehicle.plateNo,
      model: vehicle.model,
      customerName: customer.name,
    })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .where(where)
    .orderBy(repairOrder.inAt)
    .limit(100000);
  const pickRos = ros.sort((a, b) => b.inAt.getTime() - a.inAt.getTime()).slice(0, limit);
  if (!pickRos.length) return [];
  const roIds = pickRos.map((r) => r.id);
  const consultIds = pickRos.map((r) => r.consultId).filter((x): x is string => !!x);
  const [tb, outs, damages, photos, wos, insp, moves, ests] = await Promise.all([
    consultIds.length ? db.select({ c: portalOrder.consultationId, checked: portalOrder.checked, payload: portalOrder.payload }).from(portalOrder).where(and(eq(portalOrder.platform, "techbay"), inArray(portalOrder.consultationId, consultIds))) : [],
    db.select({ roId: repairStatement.repairOrderId, at: repairStatement.deliveredAt }).from(repairStatement).where(inArray(repairStatement.repairOrderId, roIds)),
    db.select().from(roDamage).where(inArray(roDamage.repairOrderId, roIds)),
    db.select({ roId: roPhoto.repairOrderId, path: roPhoto.path, slot: roPhoto.slot, damageId: roPhoto.damageId, at: roPhoto.createdAt }).from(roPhoto).where(inArray(roPhoto.repairOrderId, roIds)),
    db
      .select({ roId: workOrder.repairOrderId, id: workStep.id, process: workStep.process, part: workStep.part, lineIds: workStep.lineIds, photos: workStep.photos, startedAt: workStep.startedAt, endedAt: workStep.endedAt, auto: workStep.rscAuto, status: workOrder.status, rscTaskId: workStep.rscTaskId, assignee: workStep.assignee })
      .from(workStep)
      .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
      .where(inArray(workOrder.repairOrderId, roIds)),
    db.select({ roId: inspection.repairOrderId, photos: inspection.photos, inspector: inspection.inspector }).from(inspection).where(inArray(inspection.repairOrderId, roIds)),
    db.select({ roId: rscLog.repairOrderId, kind: rscLog.kind, part: rscLog.partName, pid: rscLog.partId, taskId: rscLog.rscTaskId, event: rscLog.event, worker: rscLog.worker, auto: rscLog.auto, to: rscLog.toLoc, at: rscLog.at }).from(rscLog).where(inArray(rscLog.repairOrderId, roIds)),
    db.select({ id: estimate.id, roId: estimate.repairOrderId, rev: estimate.rev }).from(estimate).where(and(inArray(estimate.repairOrderId, roIds), ne(estimate.status, "void"))),
  ]);
  const tbConsult = new Map(tb.map((x) => [x.c, x]));
  const reports = new Map((await db.select({ roId: workReport.repairOrderId, items: workReport.items }).from(workReport).where(inArray(workReport.repairOrderId, roIds))).map((x) => [x.roId, x.items]));
  // 칸 담당·사진 올린 사람 이름(관제에서 끝낸 사람 이름과 맞추려고)
  const userIds = [...new Set([...wos.map((s) => s.assignee), ...[...reports.values()].flatMap((its) => its.flatMap((i) => i.media.map((m) => m.by)))].filter((x): x is string => !!x))];
  const userName = new Map(userIds.length ? (await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, userIds))).map((u) => [u.id, u.name]) : []);
  const outAt = new Map<string, Date>();
  for (const x of outs) if (x.at && (!outAt.get(x.roId) || outAt.get(x.roId)! < x.at)) outAt.set(x.roId, x.at);
  // 견적 줄: 처음 줄(root) → 진단 줄, 최신 차수 줄로 부위별 금액
  const estIds = ests.map((e) => e.id);
  const lines = estIds.length
    ? await db.select({ id: estimateLine.id, estimateId: estimateLine.estimateId, fromLineId: estimateLine.fromLineId, damageId: estimateLine.damageId, laborWon: estimateLine.laborWon, qty: estimateLine.qty, unitWon: estimateLine.unitWon, approved: estimateLine.approved }).from(estimateLine).where(inArray(estimateLine.estimateId, estIds))
    : [];
  const latest = new Map<string, { id: string; rev: number }>();
  for (const e of ests) if ((latest.get(e.roId)?.rev ?? -1) < e.rev) latest.set(e.roId, e);
  const latestIds = new Set([...latest.values()].map((e) => e.id));
  const wonOf = new Map<string, number>();
  for (const l of lines) if (latestIds.has(l.estimateId) && l.damageId && l.approved !== false) wonOf.set(l.damageId, (wonOf.get(l.damageId) ?? 0) + l.laborWon + l.qty * l.unitWon);
  const root = new Map(lines.map((l) => [l.id, l.fromLineId ?? l.id]));
  const dmgOfRoot = new Map<string, string>();
  for (const l of lines) if (l.damageId) dmgOfRoot.set(root.get(l.id)!, l.damageId);
  // 사진 찍은 시각·고친 공정
  const allPaths = [...photos.map((p) => p.path), ...wos.flatMap((s) => s.photos), ...insp.flatMap((i) => i.photos), ...[...reports.values()].flatMap((its) => its.flatMap((i) => i.media.map((m) => m.path)))];
  const meta = new Map<string, typeof photoMeta.$inferSelect>();
  for (let i = 0; i < allPaths.length; i += 1000) for (const m of await db.select().from(photoMeta).where(inArray(photoMeta.path, allPaths.slice(i, i + 1000)))) meta.set(m.path, m);

  const out: RecRow[] = [];
  for (const r of pickRos) {
    const steps = wos.filter((s) => s.roId === r.id);
    // 관제 작업 기록: 작업마다 관제 파츠 번호·작업 장소(공정 시작 때 고른 장소)·작업자(대표 2026-12-13)
    const logs: TaskLog[] = moves.filter((m) => m.roId === r.id && m.kind === "task").map((m) => ({ taskId: m.taskId, pid: m.pid, event: m.event, worker: m.worker, room: m.to, auto: m.auto, at: m.at }));
    const info = new Map(steps.filter((s) => s.rscTaskId != null).map((s) => [s.id, taskWhere(logs, s.rscTaskId!)]));
    // 칸을 한 사람: 우리 칸 담당(id·이름)·관제에서 끝낸 사람 이름 — 사진 올린 사람의 칸을 먼저 보려고(대표 2026-12-22)
    const spans: StepSpan[] = steps.map((s) => ({ id: s.id, process: s.process, part: s.part, startedAt: s.startedAt, endedAt: s.endedAt, auto: s.auto, pid: info.get(s.id)?.pid ?? null, who: [s.assignee, s.assignee ? userName.get(s.assignee) : null, info.get(s.id)?.done].filter((x): x is string => !!x) }));
    const trust = trustSpans(spans, o.burst);
    // 장착까지 모든 작업 칸이 끝났나(시작 안 한 칸도 따짐, 재작업 칸은 빼고)
    const so: StageOpts = { before: o.before, allDone: steps.filter((s) => s.process !== "rework").every((s) => s.endedAt) };
    // 이 차의 출고 검사자: 작업이 다 끝난 뒤 이 사람이 올린 사진만 출고 검사(대표 2026-12-13)
    const inspectors = new Set(insp.filter((i) => i.roId === r.id && i.inspector).map((i) => i.inspector!));
    const mv: MoveLite[] = moves.filter((m) => m.roId === r.id && m.kind === "move").map((m) => ({ part: m.part, pid: m.pid, to: m.to, at: m.at }));
    /**
     * 사진의 장소·작업자: 그 사진의 공정 칸(찍은 시각에 하던 관제 작업, 우리 앱에서 그 칸에 올린 사진은 그 칸) 하나에서 함께.
     * 장소 = 그 작업의 작업 장소, 없으면 그 시각 그 파츠(관제 파츠 번호)가 있던 자리. 작업자 = 끝낸 사람, 아직이면 우리 칸 담당(관제에서 잡은 사람).
     * 칸이 없으면(작업 전·출고 검사) 그 시각 요청 항목 파츠(없으면 차)가 있던 자리
     */
    const whereOf = (t: Date | null, stepId: string | null, pids: readonly number[], part: string | null): { place: string | null; who: string | null } => {
      const s = stepId ? steps.find((x) => x.id === stepId) : undefined;
      if (!s) return { place: placeAt(t, mv, part, pids), who: null };
      const i = info.get(s.id);
      const own = i?.pid != null ? [i.pid] : [];
      return { place: i?.room ?? placeAt(t, mv, s.part, own), who: i?.done ?? (s.assignee ? (userName.get(s.assignee) ?? null) : null) ?? i?.started ?? null };
    };
    const kind: RecKind = r.consultId && tbConsult.has(r.consultId) ? "techbay" : r.insurance !== "self" ? "ins" : "gen";
    const mk = (path: string, base: Stage, part: string | null, fallbackAt: Date | null, step?: { id: string; process: string; part: string | null }, prefer?: readonly string[], pids: readonly number[] = []): RecPhoto => {
      const m = meta.get(path);
      const techbay = m ? m.src === "techbay" : !!step && kind === "techbay";
      const at = m?.takenAt ?? (techbay ? null : (m?.gotAt ?? fallbackAt));
      let stage = base;
      let stepId: string | null = null;
      let how: PhotoHow = "slot";
      const fixed = stageOf(m?.stage);
      if (fixed) [stage, how] = [fixed, "fixed"];
      // 작업 사진: 우리 앱에서 그 공정 칸에 올린 것은 그 공정, 결과보고서 사진(기록 없는 옛 사진 포함)은 찍은 시각으로
      else if (step && m?.src === "app") [stage, stepId, how] = [stageOfProcess(step.process), step.id, "step"];
      else if (step && m?.takenAt) {
        const g = stageAt(m.takenAt, trust.spans, o.margin, prefer?.length ? prefer : step.part, so);
        [stage, stepId, how] = [g.stage, g.stepId, "time"];
      } else if (step) [stage, how] = ["work", "none"];
      return { path, stage, fixed: !!fixed, at, taken: !!m?.takenAt, ...whereOf(at, stepId, pids, part), part, techbay, wait: techbay && !m, step: !!step, how };
    };
    const dmgs = damages.filter((d) => d.repairOrderId === r.id).sort((a, b) => a.seq - b.seq);
    const po = r.consultId ? tbConsult.get(r.consultId) : undefined;
    if (po) {
      // 테크베이 차: 상품화 앱 결과보고서 항목 그대로(대표 2026-12-11)
      const stepOf = new Map(steps.flatMap((s) => s.photos.map((p) => [p, s] as const)));
      const ck = po.checked as { lines?: { no: number; rsc?: string }[] } | null;
      const partItems = ((po.payload ?? {}) as { rscPartItems?: Record<string, string[]> }).rscPartItems ?? {};
      const base = { roId: r.id, branchId: r.branchId, docNo: r.docNo, status: r.status, inAt: r.inAt, outAt: outAt.get(r.id) ?? null, plate: r.plate, model: r.model, customerName: r.customerName, kind, doubt: trust.doubt };
      for (const x of spRows(po, reports.get(r.id) ?? [])) {
        // 이 요청 항목(요N)이 맡은 파츠: 그 요청의 진단 줄 → 견적 줄 → 그 줄을 가진 공정 칸의 파츠(겹치는 작업 중 이 파츠 작업을 먼저 고른다)
        const reqDmg = new Set(x.no ? dmgs.filter((d) => (d.reqNos ?? []).includes(x.no!)).map((d) => d.id) : []);
        // 관제 파츠 번호로도(같은 이름 파츠 구분): 요N ↔ 관제 요청 항목(입고 전 확인 줄의 짝) → 그 요청을 맡은 관제 파츠
        const rscItem = x.no ? ck?.lines?.find((l) => l.no === x.no)?.rsc : undefined;
        const pids = rscItem ? Object.entries(partItems).filter(([, ids]) => ids.map(String).includes(String(rscItem))).map(([p]) => Number(p)) : [];
        const prefer = [...pids.map((p) => `p${p}`), ...new Set(steps.filter((s) => s.part && s.lineIds.some((i) => reqDmg.has(dmgOfRoot.get(root.get(i) ?? i) ?? ""))).map((s) => s.part!))];
        const ph = x.photos
          .map((p) => {
            const s = stepOf.get(p.path);
            const photo = mk(p.path, "work", s?.part ?? null, null, s ? { id: s.id, process: s.process, part: s.part } : undefined, prefer, pids);
            if (photo.fixed) return photo;
            const at = p.takenAt ?? photo.at;
            // 태블릿에서 찍는 순간 그 작업자가 하던 공정·칸(대표 2026-12-13 ②): 짐작 없이 그대로, 장소·작업자도 그 칸에서
            // 단, 그 칸을 남이 맡았으면(올린 사람에게 하던 칸이 없어 남의 칸을 잡음) 믿지 않고 찍은 시각·올린 사람 칸으로 다시 가린다(대표 2026-12-22 "정밀하게 검토")
            const shotStep = p.step ? spans.find((x) => x.id === p.step) : undefined;
            const othersCell = !!p.by && !!shotStep && (shotStep.who ?? []).length > 0 && !(shotStep.who ?? []).some((w) => w === p.by || w === userName.get(p.by!));
            const shot = othersCell && p.takenAt ? null : stageOf(p.stage);
            if (shot) return { ...photo, ...(p.takenAt ? { at: p.takenAt, taken: true } : {}), stage: shot, how: "shot" as const, ...whereOf(at, p.step ?? null, pids, null) };
            // 결과보고서에만 있는 사진(태블릿에서 찍음): 찍은 시각으로 공정을 가린다
            if (!s && p.takenAt) {
              const g = stageAt(p.takenAt, trust.spans, o.margin, prefer, { ...so, inspector: !!p.by && inspectors.has(p.by), by: p.by ? [p.by, userName.get(p.by) ?? ""] : [], after: o.after ?? 0, mine: spans });
              return { ...photo, at: p.takenAt, taken: true, stage: g.stage, how: "time" as const, ...whereOf(p.takenAt, g.stepId, pids, null) };
            }
            // 공정 칸도 찍은 시각도 없는 결과보고서 사진: 정하지 못함
            return s ? photo : { ...photo, how: "none" as const };
          })
          .sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage) || (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
        const counts = Object.fromEntries((Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => [g, ph.filter((p) => (GROUPS[g] as readonly Stage[]).includes(p.stage)).length])) as RecRow["counts"];
        const won = x.no ? dmgs.filter((d) => (d.reqNos ?? []).includes(x.no!)).reduce((n, d) => n + (wonOf.get(d.id) ?? 0), 0) : 0;
        out.push({ ...base, key: `${r.id}:${x.key}`, damageId: null, label: x.label, won, photos: ph, counts, total: ph.length + x.videos.length, missing: ph.length + x.videos.length === 0, sp: { result: x.result, memo: x.memo, photos: ph.length, videos: x.videos } });
      }
      continue;
    }
    const carPhotos: RecPhoto[] = [
      ...photos.filter((p) => p.roId === r.id && !p.damageId && p.slot !== "close").map((p) => mk(p.path, "intake", null, p.at)),
      ...insp.filter((i) => i.roId === r.id).flatMap((i) => i.photos.map((p) => mk(p, "inspect", null, null))),
    ];
    // 공정 칸 사진 → 진단 줄(칸의 견적 줄로). 진단 줄과 못 이은 칸 사진은 그 차의 모든 부위 줄에
    const stepDmg = new Map<string, Set<string>>();
    for (const s of steps) stepDmg.set(s.id, new Set(s.lineIds.map((i) => dmgOfRoot.get(root.get(i) ?? i)).filter((x): x is string => !!x)));
    const workPhotos = steps.flatMap((s) => s.photos.map((p) => ({ dmg: stepDmg.get(s.id)!, photo: mk(p, "work", s.part, null, s) })));
    const rowsOf = dmgs.length ? dmgs.map((d) => ({ id: d.id as string | null, label: `${CIRCLED(d.seq)} ${partName(d.part, d.subPart)}` })) : [{ id: null, label: "부위 없음" }];
    for (const d of rowsOf) {
      const own: RecPhoto[] = [
        ...carPhotos,
        ...photos.filter((p) => p.roId === r.id && d.id && (p.damageId === d.id || (!p.damageId && p.slot === "close"))).map((p) => mk(p.path, "close", null, p.at)),
        ...workPhotos.filter((w) => !d.id || !w.dmg.size || w.dmg.has(d.id)).map((w) => w.photo),
      ];
      // 같은 사진 한 번만, 칸 차례 → 시각 차례
      const seen = new Set<string>();
      const ph = own
        .filter((p) => (seen.has(p.path) ? false : (seen.add(p.path), true)))
        .sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage) || (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
      const counts = Object.fromEntries((Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => [g, ph.filter((p) => (GROUPS[g] as readonly Stage[]).includes(p.stage)).length])) as RecRow["counts"];
      out.push({
        key: `${r.id}:${d.id ?? "-"}`,
        roId: r.id,
        branchId: r.branchId,
        docNo: r.docNo,
        status: r.status,
        inAt: r.inAt,
        outAt: outAt.get(r.id) ?? null,
        plate: r.plate,
        model: r.model,
        customerName: r.customerName,
        kind,
        damageId: d.id,
        label: d.label,
        won: d.id ? (wonOf.get(d.id) ?? 0) : 0,
        photos: ph,
        counts,
        total: ph.length,
        doubt: trust.doubt,
        missing: Object.values(counts).some((n) => n === 0),
      });
    }
  }
  return out;
}

/** 결과보고서 창 사진 딱지(대표 2026-12-14): 그 차 사진마다 수리 사진 기록과 같은 공정·알아낸 방법 */
export async function reportPhotoStages(db: Db, roId: string, o: RecOpts): Promise<Record<string, { stage: Stage; how: PhotoHow }>> {
  const rows = await photoRecords(db, "all", o, 1, [roId]);
  const out: Record<string, { stage: Stage; how: PhotoHow }> = {};
  for (const r of rows) for (const p of r.photos) out[p.path] ??= { stage: p.stage, how: p.how };
  return out;
}

/** 진단·출고 검사 한 쌍(사진 보기). 진단이 없으면 입고 사진으로 */
export function pairOf(r: RecRow): { before: RecPhoto | null; after: RecPhoto | null; realBefore: boolean } {
  // 수리 전 = 진단 사진(작업 전에 찍은 결과보고서 사진 먼저), 수리 뒤 = 출고 검사 사진(작업 끝난 뒤 찍은 결과보고서 사진 먼저)
  const b = r.photos.find((p) => p.stage === "close" && p.step) ?? r.photos.find((p) => p.stage === "close");
  const a = [...r.photos].reverse().find((p) => p.stage === "inspect" && p.step) ?? [...r.photos].reverse().find((p) => p.stage === "inspect");
  return { before: b ?? r.photos.find((p) => p.stage === "intake") ?? null, after: a ?? null, realBefore: !!b };
}

/** 직원이 사진 공정 고치기(stage=null 이면 찍은 시각대로 되돌림) */
export async function setPhotoStage(db: Db, actor: { id: string; roles: Role[] }, path: string, stage: string | null, now = new Date()) {
  if (!can(actor, "work.do") && !can(actor, "work.assign") && !can(actor, "estimate.write") && !can(actor, "settings.edit")) throw new UserError("사진 공정은 작업·견적 담당과 대표가 고칩니다");
  if (stage !== null && !(FIX_STAGES as string[]).includes(stage)) throw new UserError("고를 수 없는 공정입니다");
  if (!/^[a-z0-9/_.-]+$/i.test(path) || path.includes("..")) throw new UserError("없는 사진입니다");
  const [s] = await db.select({ id: workStep.id }).from(workStep).where(sqlHas(path)).limit(1);
  if (!s) throw new UserError("작업 사진만 공정을 고칠 수 있습니다");
  const [m] = await db.select().from(photoMeta).where(eq(photoMeta.path, path));
  if (m) await db.update(photoMeta).set({ stage, stageBy: stage ? actor.id : null, stageAt: stage ? now : null }).where(eq(photoMeta.path, path));
  else await db.insert(photoMeta).values({ path, takenAt: null, gotAt: now, src: path.startsWith("wo/") ? "techbay" : "app", stage, stageBy: stage ? actor.id : null, stageAt: stage ? now : null });
  await writeAudit(db, { actorId: actor.id, action: "work.photo_stage", entityType: "photo", entityId: path, before: { stage: m?.stage ?? null }, after: { stage } });
}

const sqlHas = (path: string) => sql`${workStep.photos} @> ${JSON.stringify([path])}::jsonb`;

type SpRow = { key: string; no: number | null; label: string; result: string; memo: string; photos: { path: string; takenAt: Date | null; /** 태블릿에서 찍을 때 저장한 공정·칸 */ stage?: string | null; step?: string | null; /** 올린 사람(우리 앱) */ by?: string | null }[]; videos: string[] };
/**
 * 테크베이 차 사진 기록 줄: 결과보고서 항목(상품화 요청 항목) 하나가 한 줄. 사진·동영상은 결과보고서 항목에 모인 것(태블릿·받아 온 것)과
 * 예전에 받아 공정 칸에만 둔 것(받은 기록 mediaFiles 의 열쇠 → 상품화 항목)을 합친다. 결과보고서 전체 사진·짝 없는 것은 '결과보고서 전체' 줄
 */
export function spRows(po: { checked: unknown; payload: unknown }, saved: readonly WorkReportItem[]): SpRow[] {
  const items = mergeSource([...saved], techbayItems(po));
  const pl = (po.payload ?? {}) as { mediaFiles?: Record<string, string>; live?: { report?: { items?: ResultItem[] } } };
  const live = pl.live?.report?.items ?? [];
  const rows = items.map((i) => ({
    key: i.key,
    no: i.no,
    label: `${i.no ? `요${i.no} ` : ""}${i.content}`,
    result: i.result,
    memo: i.memo,
    photos: i.media.filter((m) => m.kind === "photo").map((m) => ({ path: m.path, takenAt: m.takenAt ? new Date(m.takenAt) : null, stage: m.stage ?? null, step: m.step ?? null, by: m.by || null })),
    videos: i.media.filter((m) => m.kind === "video").map((m) => m.path),
  }));
  const seen = new Set(rows.flatMap((x) => [...x.photos.map((p) => p.path), ...x.videos]));
  const whole: SpRow = { key: "whole", no: null, label: "결과보고서 전체", result: "", memo: "", photos: [], videos: [] };
  for (const [k, path] of Object.entries(pl.mediaFiles ?? {})) {
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const [a, b] = k.split(":");
    const ii = a === "m" ? live.findIndex((it) => it.media?.some((m) => m.id === b)) : a === "w" ? -1 : Number(a);
    const it = ii >= 0 ? live[ii] : undefined;
    const key = it ? itemKeyOf(po, it, items) : null;
    const row = (key && rows.find((x) => x.key === key)) || whole;
    if (isVideoPath(path)) row.videos.push(path);
    else row.photos.push({ path, takenAt: null });
  }
  return whole.photos.length || whole.videos.length ? [...rows, whole] : rows;
}
