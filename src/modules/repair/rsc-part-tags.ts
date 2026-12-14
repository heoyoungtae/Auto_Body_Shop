// 같은 이름 관제 파츠(기타 부품 #1·#2·#3 등)를 구분하는 값 모으기(대표 2026-12-12 10라0363).
// - 관제 작업 번호 → 관제 파츠 번호: 관제 기록(rsc_log)
// - 관제 파츠 번호 → 맡은 요청 글: 관제를 읽을 때 업체 주문(portal_order.payload)에 남긴 rscItems·rscPartItems
// 관제 응답 확인(2026-12-12): parts[].order_item_ids = 그 파츠가 맡은 요청, 글은 order_links[].order_items[].content
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { portalOrder, repairOrder, rscLog } from "@/db/schema";
import { rscShort } from "./parts-task";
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
    return of(sib?.rscTaskId ?? null);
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
