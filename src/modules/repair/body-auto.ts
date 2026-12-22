// 차체 탈거·장착 자동(대표 2026-12-22 "차체의 탈거, 장착은 사람이 누를 필요가 없을 것 같다",
// "차체의 탈거·장착은 단독으로 있을 수 없으며 떼는 부품의 모든 탈거·장착을 포함"). 순수 함수: 칸 기록만 보고 차체 칸 값을 정한다.
//
// 탈거
// - 시작 = 다른 파츠 탈거 첫 시작(시각·작업자·장소)
//   단, 부품을 떼기 전에 차체 판금·샌딩·도장이 먼저 시작했으면 그 순간 시작·끝(0분), 작업자 = 그 차체 작업자
// - 끝 = '마지막 파츠 탈거 끝'과 '차체 판금·샌딩·도장 첫 시작' 중 이른 시각, 작업자 = 그 시각을 만든 사람
// 장착
// - 시작은 차체 도장이 끝난 순간에 정한다: 그때 다른 파츠 장착이 진행 중이면 그 순간, 진행 중 칸 중 먼저 시작한 작업자·장소.
//   진행 중이 없으면 '대기' → 다음 파츠 장착이 시작할 때(그 사람·장소). 차체 도장 칸이 없으면 다른 파츠 장착 첫 시작
// - 끝 = '마지막 파츠 장착 끝'과 '차체 도장 끝' 중 늦은 시각. 부품 장착이 차체 도장 끝 전에 모두 끝났으면 도장 끝 순간 시작·끝(0분), 작업자 = 마지막 장착한 사람
// 근거 칸 = 다른 파츠의 모든 칸(출고 때 저절로 끝난 칸 포함)
import { BODY_WORK, isBodyPart } from "./parts-task";

export type BodyCellIn = {
  id: string;
  part: string | null;
  process: string;
  startedAt: Date | null;
  startedBy: string | null;
  assignee: string | null;
  endedAt: Date | null;
  endedBy: string | null;
  workplaceId: string | null;
};
/** 차체 칸이 가질 값. null = 아직 시작 전(대기) */
export type BodyAt = { startedAt: Date; startedBy: string | null; workplaceId: string | null; endedAt: Date | null; endedBy: string | null } | null;
/** undefined = 근거 칸(다른 파츠 탈거·장착)이 없어 손대지 않음 */
export type BodyPlan = { detach: BodyAt | undefined; assemble: BodyAt | undefined };

const t = (d: Date | null) => d?.getTime() ?? 0;
const who = (c: BodyCellIn) => c.startedBy ?? c.assignee;
const endWho = (c: BodyCellIn) => c.endedBy ?? c.startedBy ?? c.assignee;
const byStart = (a: BodyCellIn, b: BodyCellIn) => t(a.startedAt) - t(b.startedAt);

export function bodyAutoPlan(cells: BodyCellIn[]): BodyPlan {
  const others = cells.filter((c) => c.part && !isBodyPart(c.part));
  const body = cells.filter((c) => isBodyPart(c.part));
  return { detach: detachPlan(others, body), assemble: assemblePlan(others, body) };
}

function detachPlan(others: BodyCellIn[], body: BodyCellIn[]): BodyAt | undefined {
  const od = others.filter((c) => c.process === "detach");
  if (!od.length) return undefined;
  const started = od.filter((c) => c.startedAt).sort(byStart);
  const bw = body.filter((c) => BODY_WORK.includes(c.process as never) && c.startedAt).sort(byStart)[0];
  // 부품을 떼기 전에 차체 작업이 먼저: 그 순간 시작·끝(0분)
  if (bw && (!started.length || t(bw.startedAt) < t(started[0].startedAt))) return { startedAt: bw.startedAt!, startedBy: who(bw), workplaceId: bw.workplaceId, endedAt: bw.startedAt, endedBy: who(bw) };
  if (!started.length) return null;
  const first = started[0];
  const ends: { at: Date; by: string | null }[] = [];
  if (od.every((c) => c.startedAt && c.endedAt)) {
    const last = [...od].sort((a, b) => t(b.endedAt) - t(a.endedAt))[0];
    ends.push({ at: last.endedAt!, by: endWho(last) });
  }
  if (bw) ends.push({ at: bw.startedAt!, by: who(bw) });
  const end = ends.sort((a, b) => a.at.getTime() - b.at.getTime())[0] ?? null;
  return { startedAt: first.startedAt!, startedBy: who(first), workplaceId: first.workplaceId, endedAt: end?.at ?? null, endedBy: end?.by ?? null };
}

function assemblePlan(others: BodyCellIn[], body: BodyCellIn[]): BodyAt | undefined {
  const oa = others.filter((c) => c.process === "assemble");
  if (!oa.length) return undefined;
  const started = oa.filter((c) => c.startedAt).sort(byStart);
  const allEnded = oa.every((c) => c.startedAt && c.endedAt);
  const last = allEnded ? [...oa].sort((a, b) => t(b.endedAt) - t(a.endedAt))[0] : null;
  const paint = body.find((c) => c.process === "paint") ?? null;
  let start: { at: Date; by: string | null; wp: string | null } | null = null;
  if (paint) {
    if (!paint.endedAt) return null;
    const T = t(paint.endedAt);
    const running = started.filter((c) => t(c.startedAt) <= T && (!c.endedAt || t(c.endedAt) > T));
    const next = started.find((c) => t(c.startedAt) > T);
    if (running.length) start = { at: paint.endedAt, by: who(running[0]), wp: running[0].workplaceId };
    else if (next) start = { at: next.startedAt!, by: who(next), wp: next.workplaceId };
    // 부품 장착이 차체 도장 끝 전에 모두 끝남: 도장 끝 순간 시작·끝(0분), 마지막 장착한 사람
    else if (last) return { startedAt: paint.endedAt, startedBy: endWho(last), workplaceId: last.workplaceId, endedAt: paint.endedAt, endedBy: endWho(last) };
    else return null;
  } else if (started.length) start = { at: started[0].startedAt!, by: who(started[0]), wp: started[0].workplaceId };
  if (!start) return null;
  const endAt = last ? new Date(Math.max(t(last.endedAt), t(paint?.endedAt ?? null), start.at.getTime())) : null;
  return { startedAt: start.at, startedBy: start.by, workplaceId: start.wp, endedAt: endAt, endedBy: last ? endWho(last) : null };
}

/** 지금 칸 값과 정할 값이 다른가, 바뀌는 단계(관제에 보낼 것) */
export type BodyMove = "start" | "finish" | "unstart" | "reopen";
export function bodyMoves(cur: { startedAt: Date | null; endedAt: Date | null }, want: BodyAt): BodyMove[] {
  const was = cur.endedAt ? 2 : cur.startedAt ? 1 : 0;
  const now = want?.endedAt ? 2 : want ? 1 : 0;
  if (now === was) return [];
  // 시작 전 → 끝: 관제는 잡지 않고 끝(완료)만 보내면 된다
  if (now > was) return now === 2 ? ["finish"] : ["start"];
  return now === 0 ? (was === 2 ? ["reopen", "unstart"] : ["unstart"]) : ["reopen"];
}
export function sameBody(cur: { startedAt: Date | null; startedBy: string | null; workplaceId: string | null; endedAt: Date | null; endedBy: string | null }, want: BodyAt): boolean {
  if (!want) return !cur.startedAt && !cur.endedAt;
  return t(cur.startedAt) === want.startedAt.getTime() && cur.startedBy === want.startedBy && (cur.workplaceId === want.workplaceId || !want.workplaceId) && t(cur.endedAt) === t(want.endedAt) && (cur.endedBy ?? null) === (want.endedBy ?? null);
}
