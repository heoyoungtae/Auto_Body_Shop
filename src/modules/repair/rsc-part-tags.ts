// 같은 이름 관제 파츠(기타 부품 #1·#2·#3 등)를 구분하는 값 모으기(대표 2026-12-12 10라0363).
// - 관제 작업 번호 → 관제 파츠 번호: 관제 기록(rsc_log)
// - 관제 파츠 번호 → 맡은 요청 글: 관제를 읽을 때 업체 주문(portal_order.payload)에 남긴 rscItems·rscPartItems
// 관제 응답 확인(2026-12-12): parts[].order_item_ids = 그 파츠가 맡은 요청, 글은 order_links[].order_items[].content
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimateLine, portalOrder, repairOrder, rscLog } from "@/db/schema";
import { lineTag, NAMED_BY_LINE, rscShort } from "./parts-task";
import type { LinkPayload } from "./item-link-store";

type StepRef = { rscTaskId: number | null; lineIds?: string[]; part?: string | null; workOrderId?: string };
export async function rscPartInfo(db: Db, steps: StepRef[], roIds: string[]) {
  const taskIds = [...new Set(steps.map((s) => s.rscTaskId).filter((x): x is number => x != null))];
  const partOf = new Map<number, number>();
  if (taskIds.length)
    for (const r of await db
      .selectDistinct({ t: rscLog.rscTaskId, p: rscLog.partId })
      .from(rscLog)
      .where(and(inArray(rscLog.rscTaskId, taskIds), isNotNull(rscLog.partId))))
      if (r.t != null && r.p != null) partOf.set(r.t, r.p);
  const tagOf = new Map<number, string>();
  const ros = [...new Set(roIds)];
  if (partOf.size && ros.length) {
    const rows = await db
      .select({ payload: portalOrder.payload })
      .from(repairOrder)
      .innerJoin(portalOrder, and(eq(portalOrder.consultationId, repairOrder.consultationId), eq(portalOrder.platform, "techbay")))
      .where(inArray(repairOrder.id, ros));
    for (const r of rows) for (const [k, v] of rscTagsOf(r.payload as LinkPayload | null)) tagOf.set(k, v);
  }
  // 앱만 칸(관제 작업 없음)의 이름 딱지(대표 2026-12-14 358오7838 "기타 부품만으론 헷갈림, 매칭"): 이은 견적 줄 이름(예: 리어램프(양쪽))
  const lineIds = [...new Set(steps.filter((s) => s.rscTaskId == null && NAMED_BY_LINE.includes(s.part ?? "")).flatMap((s) => s.lineIds ?? []))];
  const lineName = new Map<string, string>();
  if (lineIds.length) for (const l of await db.select({ id: estimateLine.id, name: estimateLine.name }).from(estimateLine).where(inArray(estimateLine.id, lineIds))) lineName.set(l.id, l.name);
  const fromLines = (s: StepRef) => {
    const t = [...new Set((s.lineIds ?? []).map((i) => lineName.get(i)).filter((x): x is string => !!x).map(lineTag).filter(Boolean))];
    return t.length ? t.join(" · ") : null;
  };
  const of = (taskId: number | null) => {
    const part = taskId != null ? (partOf.get(taskId) ?? null) : null;
    return { rscPart: part, rscTag: part != null ? (tagOf.get(part) ?? null) : null };
  };
  /**
   * 관제 작업이 없는 칸(앱만, 대표 2026-12-14)도 같은 이름 파츠 줄(#1·#2)을 요청 내용으로 정한다(대표 12-12 PR #461 기준):
   * 같은 지시서·같은 파츠 이름의 관제 칸 가운데 같은 견적 줄(= 같은 요청)을 이은 칸의 관제 파츠를 따른다. 없으면 모름(칸 차례)
   */
  const ofCell = (s: StepRef) => {
    if (s.rscTaskId != null) return of(s.rscTaskId);
    const mine = new Set(s.lineIds ?? []);
    if (!mine.size) return of(null);
    const sib = steps.find((x) => x.rscTaskId != null && partOf.has(x.rscTaskId) && x.part === s.part && (s.workOrderId == null || x.workOrderId === s.workOrderId) && (x.lineIds ?? []).some((l) => mine.has(l)));
    if (sib) return of(sib.rscTaskId);
    // 관제 짝이 없는 앱만 칸: 견적 줄 이름으로
    return { rscPart: null, rscTag: fromLines(s) };
  };
  return { partOf, tagOf, of, ofCell };
}

/** 업체 주문 payload → 관제 파츠 번호별 요청 글(짧게, 여럿이면 ·) */
export function rscTagsOf(p: LinkPayload | null | undefined) {
  const out = new Map<number, string>();
  const text = new Map((p?.rscItems ?? []).map((i) => [String(i.id), i.content]));
  for (const [part, ids] of Object.entries(p?.rscPartItems ?? {})) {
    const t = [...new Set(ids.map((i) => text.get(String(i))).filter((x): x is string => !!x).map(rscShort))];
    if (t.length) out.set(Number(part), t.join(" · "));
  }
  return out;
}

/**
 * 관제 칸마다 그 관제 파츠가 맡은 요청의 승인 견적 줄(대표 2026-12-14 전수 점검: 같은 요청이면 파츠 이름이 달라도 같은 일).
 * 관제 기록(작업→파츠)·업체 주문 payload.rscPartItems(파츠→관제 요청)·checked.lines[].rsc(관제 요청→요N)·손상 req_nos(요N→견적 줄)로 잇는다.
 * 요청을 맡지 않은 파츠(떼고 남은 차체 등)·짝이 없는 것은 넣지 않는다(짐작으로 잇지 않음)
 */
export async function rscReqLines(db: Db, steps: { rscTaskId: number | null; wo: string }[], wos: { id: string; ro: string }[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  const { partOf } = await rscPartInfo(db, steps.map((s) => ({ rscTaskId: s.rscTaskId })), []);
  if (!partOf.size) return out;
  const { techbayOrderOfRo } = await import("./item-link-store");
  const { linesForRscPart } = await import("@/modules/partner/rsc-pair");
  const roOf = new Map(wos.map((w) => [w.id, w.ro]));
  const memo = new Map<string, string[] | null>();
  const orders = new Map<string, { partItems: Record<string, string[]>; byItem: Map<string, number> } | null>();
  for (const s of steps) {
    if (s.rscTaskId == null || out.has(s.rscTaskId)) continue;
    const part = partOf.get(s.rscTaskId);
    const ro = roOf.get(s.wo);
    if (part == null || !ro) continue;
    if (!orders.has(ro)) {
      const po = await techbayOrderOfRo(db, ro);
      const p = (po?.payload ?? {}) as LinkPayload;
      const ck = (po?.checked ?? null) as { lines?: { no: number; rsc?: string }[] } | null;
      orders.set(ro, po ? { partItems: p.rscPartItems ?? {}, byItem: new Map((ck?.lines ?? []).filter((l) => l.rsc).map((l) => [String(l.rsc), l.no])) } : null);
    }
    const o = orders.get(ro);
    const items = o?.partItems[String(part)];
    if (!o || !items?.length) continue;
    const k = `${s.wo}|${part}`;
    if (!memo.has(k)) memo.set(k, await linesForRscPart(db, s.wo, ro, items.map(String), o.byItem));
    const ls = memo.get(k);
    if (ls?.length) out.set(s.rscTaskId, ls);
  }
  return out;
}
