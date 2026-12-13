// 만들기만 되고 결재에 올라가지 못한 문서 찾기(대표 2026-12-13 "왜 임시저장인가?").
// 근태·지출·공문 등은 문서를 만든 뒤 바로 올린다. 올리기가 실패하면(예전 시각 비교 오류, PR #464) '작성'만 남은
// 임시저장 문서가 생기고, 쓴 사람은 그 사실을 모른 채 같은 신청이 '이미 있습니다'로 막힌다.
// 쓴 사람에게 한 번 알려 문서에서 '올리기' 또는 '버리기'를 누르게 한다.
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { approvalDoc, approvalEvent } from "@/db/schema";
import { notifyUser } from "@/modules/platform/notify";

/** 만든 지 이만큼 지나도 그대로면 멈춘 것으로 본다(만들기와 올리기 사이는 1초 안쪽) */
const STUCK_AFTER_MS = 10 * 60 * 1000;

/** 일부러 임시저장으로 두는 문서가 아닌가: 연장근무 지시(직원 답 기다림)는 빼고, 한 번이라도 올렸다 회수한 문서도 뺀다 */
export function isStuckDraft(doc: { status: string; data: unknown }, eventTypes: string[]) {
  if (doc.status !== "draft") return false;
  if ((doc.data as { orderedBy?: string } | null)?.orderedBy) return false;
  return eventTypes.every((t) => t === "created");
}

export async function stuckDrafts(db: Db, now = new Date()) {
  const rows = await db
    .select({ id: approvalDoc.id, docNo: approvalDoc.docNo, title: approvalDoc.title, drafterId: approvalDoc.drafterId, status: approvalDoc.status, data: approvalDoc.data })
    .from(approvalDoc)
    .where(and(eq(approvalDoc.status, "draft"), isNull(sql`${approvalDoc.data}->>'orderedBy'`), lt(approvalDoc.createdAt, new Date(now.getTime() - STUCK_AFTER_MS))));
  if (!rows.length) return [];
  const evs = await db.select({ docId: approvalEvent.docId, type: approvalEvent.type }).from(approvalEvent).where(inArray(approvalEvent.docId, rows.map((r) => r.id)));
  const types = new Map<string, string[]>();
  for (const e of evs) types.set(e.docId, [...(types.get(e.docId) ?? []), e.type]);
  return rows.filter((r) => r.drafterId && isStuckDraft(r, types.get(r.id) ?? []));
}

/** 쓴 사람에게 문서마다 한 번만 알린다(같은 알림 번호는 다시 만들지 않음) */
export async function notifyStuckDrafts(db: Db, now = new Date()) {
  const list = await stuckDrafts(db, now);
  for (const d of list)
    await notifyUser(db, d.drafterId!, `결재에 올리지 못한 문서: ${d.docNo} ${d.title}. 열어서 '올리기' 또는 '버리기'를 눌러 주세요`, `stuck-draft-${d.id}`, `/approvals/${d.id}`, { always: true });
  return list.length;
}

/** 미니PC 1분 보고에서 10분마다 */
export async function stuckDraftTick(db: Db, now = new Date()) {
  if (now.getUTCMinutes() % 10 !== 5) return 0;
  return notifyStuckDrafts(db, now);
}
