// 요청 항목 번호 사슬: DB 에서 모아 진행표·빠짐 점검을 만든다(대표 2026-12-06). 읽기만 한다(번호 저장은 각 단계에서)
import { parseShape, reqMismatchesAll, SHAPE_WORDS, shapeText, type ShapeWords } from "./line-damage";
import { loadPolicy, reqCut } from "@/modules/platform/policy";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, estimate, estimateLine, portalOrder, repairOrder, roDamage, workOrder, workStep } from "@/db/schema";
import { isWorkRequest, type CheckedLine } from "@/modules/partner/techbay-items";
import { loadRules } from "@/modules/partner/techbay-check";
import { notifyRole } from "@/modules/platform/notify";
import { rscReadable, sheetRsc } from "./sheet-rsc";
import { issuesAt, linkProgress, type LinkIssue, type LinkLine, type LinkResult } from "./item-link";

/** 업체 주문에 남기는 번호 짝(상품화 ↔ 관제). portal_order.payload 안 */
export type LinkPayload = {
  items?: { type: string; content: string; hashId?: string }[];
  /** 관제 요청 항목(짝지을 때 읽은 것) */
  rscItems?: { id: string; content: string }[];
  /** 관제 파츠 번호 → 그 파츠가 맡은 관제 요청 항목 번호(parts[].order_item_ids, 같은 이름 파츠 구분용, 대표 2026-12-12) */
  rscPartItems?: Record<string, string[]>;
  /** 입고 뒤 상품화 앱에 새로 생긴 요청 */
  added?: { hashId?: string; content: string; at: string }[];
  live?: { report?: { items?: LinkResult[] } };
};

export async function techbayOrderOfRo(db: Db, roId: string) {
  const [r] = await db.select({ consultationId: repairOrder.consultationId }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) return null;
  const [o] = await db.select().from(portalOrder).where(and(eq(portalOrder.consultationId, r.consultationId), eq(portalOrder.platform, "techbay")));
  return o ?? null;
}

/** 견적 줄의 처음 줄(앞 차수) 번호: 수리 건 모든 차수 줄 id → 처음 줄 id */
export async function lineRoots(db: Db, roId: string) {
  const rows = await db
    .select({ id: estimateLine.id, fromLineId: estimateLine.fromLineId })
    .from(estimateLine)
    .innerJoin(estimate, eq(estimate.id, estimateLine.estimateId))
    .where(eq(estimate.repairOrderId, roId));
  return new Map(rows.map((r) => [r.id, r.fromLineId ?? r.id]));
}

/** 수리 건 하나의 요청 항목 진행표와 빠짐 점검 */
export async function itemLinkOf(db: Db, roId: string) {
  const po = await techbayOrderOfRo(db, roId);
  const damages = await db.select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part, subPart: roDamage.subPart, reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  const [cur] = await db.select().from(estimate).where(and(eq(estimate.repairOrderId, roId), ne(estimate.status, "void"))).orderBy(desc(estimate.rev)).limit(1);
  const roots = await lineRoots(db, roId);
  const rawLines = cur ? await db.select().from(estimateLine).where(eq(estimateLine.estimateId, cur.id)).orderBy(asc(estimateLine.seq)) : null;
  const lines: LinkLine[] | null = rawLines ? rawLines.map((l) => ({ id: l.id, root: roots.get(l.id) ?? l.id, damageId: l.damageId, subNo: l.subNo, name: l.name, approved: l.approved })) : null;
  const wos = await db.select({ id: workOrder.id }).from(workOrder).where(eq(workOrder.repairOrderId, roId));
  const steps = wos.length
    ? (await db.select().from(workStep).where(inArray(workStep.workOrderId, wos.map((w) => w.id)))).map((s) => ({ id: s.id, seq: s.seq, part: s.part, process: s.process, lineRoots: s.lineIds.map((i) => roots.get(i) ?? i), startedAt: s.startedAt, endedAt: s.endedAt, rscTaskId: s.rscTaskId, stat: s.stat, panels: s.panels }))
    : null;
  const payload = (po?.payload ?? {}) as LinkPayload;
  const checked = (po?.checked as { lines?: CheckedLine[] } | null)?.lines ?? [];
  const rules = po ? await loadRules(db) : null;
  const reqs = checked.map((l) => ({ no: l.no, text: l.text, skip: l.skip, kept: l.kept, ext: l.ext, rsc: l.rsc, workRequest: isWorkRequest(l.read || l.text, rules) }));
  const opts = await linkOpts(db);
  const out = linkProgress({
    techbay: !!po,
    reqs,
    damages,
    lines,
    sent: !!cur && !["draft", "review"].includes(cur.status),
    steps,
    results: payload.live?.report?.items ?? [],
    rscItems: payload.rscItems ?? [],
  });
  // 줄 글이 다른 번호의 요청 글과 같음(대표 2026-12-06 08어8149 ①-3 그릴): 견적에서 번호 바꾸기를 안내
  // 글이 달라도 짜임(작은 부품·판·앞뒤·좌우)이 다른 번호의 요청과만 맞으면 알림(대표 2026-12-19 잇기 2번)
  if (po && rawLines)
    for (const m of reqMismatchesAll(rawLines.map((l) => ({ id: l.id, damageId: l.damageId, name: l.name, category: l.category as string })), damages, reqs.filter((r) => !r.skip), reqCut(await loadPolicy(db)), shapeWordsOf(opts)))
      out.issues.push({ at: "estimate", key: `요${m.req!.no}`, msg: `'${m.name}' 줄은 ${[m.req!, ...(m.alt ?? []).map((a) => a.req)].map((r) => `요${r.no}`).join(" 또는 ")} 요청의 일로 보입니다. 견적에서 그 줄의 번호를 ${[m.suggest!, ...(m.alt ?? []).map((a) => a.d)].map((d) => `${d.seq}번`).join(" 또는 ")}으로 바꾸세요` });
  return { techbay: !!po, ...out };
}

// ── 설정(대표 원칙: 규칙은 설정에서) ─────────────────────────────────
export const LINK_KEY = "techbay.link";
/** rematch = 견적 승인 뒤 상품화 요청이 바뀌면 저절로 다시 맞추기(대표 2026-12-15, 처음 켬) */
/** block = 테크베이 차 견적 검토 요청 때 빠진 고리가 있으면 막기(대표 2026-12-19 처음 끔). small·panel = 짜임 비교 낱말표 글(빈 글이면 기본표) */
export type LinkOpts = { diag: boolean; estimate: boolean; release: boolean; rematch: boolean; block: boolean; small?: string; panel?: string };
export const LINK_DEFAULTS: LinkOpts = { diag: true, estimate: true, release: true, rematch: true, block: false };
/** 설정 글 → 짜임 낱말표(비었거나 못 읽으면 기본표) */
export function shapeWordsOf(o: Pick<LinkOpts, "small" | "panel">): ShapeWords {
  const small = o.small?.trim() ? parseShape(o.small) : [];
  const panel = o.panel?.trim() ? parseShape(o.panel) : [];
  return { small: small.length ? small : SHAPE_WORDS.small, panel: panel.length ? panel : SHAPE_WORDS.panel };
}
export const SHAPE_TEXT_DEFAULT = { small: shapeText(SHAPE_WORDS.small), panel: shapeText(SHAPE_WORDS.panel) };
export async function linkOpts(db: Db): Promise<LinkOpts> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, LINK_KEY));
  return { ...LINK_DEFAULTS, ...((c?.data ?? {}) as Partial<LinkOpts>) };
}
export async function saveLinkOpts(db: Db, by: string, o: LinkOpts) {
  const data = { diag: !!o.diag, estimate: !!o.estimate, release: !!o.release, rematch: !!o.rematch, block: !!o.block, small: o.small?.trim() || undefined, panel: o.panel?.trim() || undefined };
  await db.insert(appConfig).values({ key: LINK_KEY, data, updatedBy: by }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: by, updatedAt: new Date() } });
}

/** 점검 때 볼 빠짐(설정에서 끈 때는 빈 목록). 막지 않고 안내 글·알림에만 쓴다 */
export async function linkIssuesAt(db: Db, roId: string, moment: "diag" | "estimate" | "release"): Promise<LinkIssue[]> {
  const o = await linkOpts(db);
  if (!o[moment]) return [];
  const r = await itemLinkOf(db, roId);
  return r.techbay ? issuesAt(r.issues, moment) : [];
}

/** 견적 검토 요청을 막을 빠짐: 설정 '막기'가 켜졌고 테크베이 차일 때만(알림 켬·끔과 따로) */
export async function linkBlockIssues(db: Db, roId: string): Promise<LinkIssue[]> {
  const o = await linkOpts(db);
  if (!o.block) return [];
  const r = await itemLinkOf(db, roId);
  return r.techbay ? issuesAt(r.issues, "estimate") : [];
}

/** 안내 글에 붙일 한 마디 */
export const issuesText = (xs: readonly LinkIssue[]) => (xs.length ? ` · 요청 항목 확인 ${xs.length}건: ${xs.slice(0, 3).map((i) => i.msg).join(" / ")}${xs.length > 3 ? " 외" : ""}` : "");

const MOMENT_LABEL = { diag: "진단 확인", estimate: "견적 검토 요청", release: "출고" } as const;
/** 점검 때 빠진 고리가 있으면 공장장에게 알린다(막지 않음). 실패해도 그 단계는 그대로 간다 */
export async function notifyLinkIssues(db: Db, roId: string, docNo: string, moment: "diag" | "estimate" | "release", now = new Date()) {
  try {
    const xs = await linkIssuesAt(db, roId, moment);
    if (!xs.length) return [];
    await notifyRole(db, "plant_manager", `${docNo} ${MOMENT_LABEL[moment]}: 요청 항목 확인 ${xs.length}건 — ${xs.slice(0, 2).map((i) => i.msg).join(" / ")}${xs.length > 2 ? " 외" : ""}`, `link-${moment}-${docNo}-${now.toISOString().slice(0, 13)}`, `/repairs/${roId}`);
    return xs;
  } catch {
    return [];
  }
}

/** 작업자용 견적표의 관제 공정(대표 2026-12-07): 최근 작업 지시서가 파츠×작업이고 관제와 짝지은 칸이 있을 때만. 아니면 null(지금처럼 인쇄) */
export async function sheetRscOf(db: Db, roId: string, rows: { key: string; seq: number | null; lineIds: string[] }[]) {
  const [wo] = await db.select({ id: workOrder.id, mode: workOrder.mode }).from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  if (!wo || wo.mode !== "parts") return null;
  const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
  if (!rscReadable(steps)) return null;
  const roots = await lineRoots(db, roId);
  return sheetRsc(
    rows.map((r) => ({ key: r.key, seq: r.seq, roots: r.lineIds.map((i) => roots.get(i) ?? i) })),
    steps.map((s) => ({ id: s.id, seq: s.seq, part: s.part, process: s.process, lineRoots: s.lineIds.map((i) => roots.get(i) ?? i), endedAt: s.endedAt, rscTaskId: s.rscTaskId, stat: s.stat, panels: s.panels })),
  );
}
