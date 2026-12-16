// 작업장 결과보고서(대표 2026-12-10): 상품화 앱 결과보고서와 같은 모양. 항목마다 부품대기·작업불가·작업완료 중 하나, 특이사항 한 줄, 사진·동영상.
// 저장은 그냥 '저장'(다시 열어 이어서 넣고 또 저장). 사진은 찍는 대로 올라가고(더하기만), 결과·특이사항은 동시 수정 보호.
// 상품화 완료가 막히는 것 = 결과를 골랐는데 사진·동영상이 없는 항목 → 그때만 노란 경고(안 고른 항목은 경고 없음, 대표 2026-12-10)
import type { WorkReportItem } from "@/db/schema";

export const REPORT_RESULTS = [
  { key: "pending", label: "부품대기" },
  { key: "fail", label: "작업불가" },
  { key: "done", label: "작업완료" },
] as const;
export type ReportResult = (typeof REPORT_RESULTS)[number]["key"] | "";
export const isResult = (v: string): v is ReportResult => v === "" || REPORT_RESULTS.some((r) => r.key === v);
export const resultLabel = (v: string) => REPORT_RESULTS.find((r) => r.key === v)?.label ?? "미입력";

/** 노란 경고: 결과를 골랐는데 사진·동영상이 없음 */
/** 사진·동영상이 있어야 하는 항목: 상품화 앱과 같이 작업완료만(대표 2026-12-15 "상품화 앱과 똑같이", 부품대기·작업불가는 사진 없어도 됨) */
export const itemWarn = (it: Pick<WorkReportItem, "result" | "media">) => it.result === "done" && it.media.length === 0;

export function reportCounts(items: Pick<WorkReportItem, "result" | "media">[]) {
  const n = (k: string) => items.filter((i) => i.result === k).length;
  return { pending: n("pending"), fail: n("fail"), done: n("done"), none: n(""), warn: items.filter(itemWarn).length, media: items.reduce((s, i) => s + i.media.length, 0) };
}

/** 한 항목 고친 내용. orig = 창을 열 때 본 값(다른 사람이 그사이 바꿨는지 보려고) */
export type ReportEdit = { key: string; result: string; memo: string; orig: { result: string; memo: string } };

/**
 * 저장 합치기: 내가 바꾼 칸만 넣는다. 그사이 다른 사람이 같은 칸을 다르게 바꿨으면 그 항목은 겹침으로 돌려준다(안 덮어씀).
 * 사진은 따로 더하므로 여기서 건드리지 않는다
 */
export function mergeEdits(cur: WorkReportItem[], edits: ReportEdit[], by: string, at: string): { items: WorkReportItem[]; changed: number; clash: string[] } {
  const items = cur.map((i) => ({ ...i }));
  const clash: string[] = [];
  let changed = 0;
  for (const e of edits) {
    const it = items.find((i) => i.key === e.key);
    if (!it) continue;
    const result = isResult(e.result) ? e.result : it.result;
    const memo = e.memo.trim().slice(0, 500);
    const wantR = result !== e.orig.result;
    const wantM = memo !== e.orig.memo.trim();
    if (!wantR && !wantM) continue;
    if ((wantR && it.result !== e.orig.result && it.result !== result) || (wantM && it.memo.trim() !== e.orig.memo.trim() && it.memo.trim() !== memo)) {
      clash.push(it.content);
      continue;
    }
    if (wantR) it.result = result;
    if (wantM) it.memo = memo;
    it.by = by;
    it.at = at;
    changed++;
  }
  return { items, changed, clash };
}

/**
 * 원본(요청 줄·진단 부위)과 저장된 항목 합치기: 새 원본 항목은 더하고, 원본에서 빠진 항목도 지우지 않는다(사진 보호).
 * 결과·특이사항은 우리 값이 기본이지만, 상품화 앱에서 지난번 맞춘 뒤 바뀌었으면 그 값을 따른다(대표 2026-12-11 "바꿔서 진행").
 * 처음 맞추는 항목(spSeen 없음)은 우리 칸이 비었을 때만 상품화 값을 채운다. 맞춘 값은 spSeen 으로 남겨 다음 저장 때 같이 저장된다
 */
export function mergeSource(saved: WorkReportItem[], source: WorkReportItem[]): WorkReportItem[] {
  const out = source.map((s) => {
    const { sp, ...src } = s;
    const old = saved.find((x) => x.key === s.key);
    if (!old) return sp ? { ...src, spSeen: sp } : src;
    const { sp: _drop, ...keep } = old;
    const { late: _late, spMedia: _spm, ...kept } = keep;
    const it: WorkReportItem = { ...kept, no: s.no, type: s.type || old.type, content: s.content, ...(s.late ? { late: true } : {}), ...(s.spMedia ? { spMedia: s.spMedia } : {}) };
    if (!sp) return it;
    return { ...it, ...followSp(old, sp), spSeen: sp };
  });
  // 원본에서 빠진 항목(상품화 앱에서 빠진 요청 등): 결과·사진·특이사항이 하나라도 있으면 지우지 않고(사진 보호), 빈 것은 내린다
  for (const o of saved) if (!out.some((x) => x.key === o.key) && (o.result || o.memo || o.media.length)) out.push(o);
  return out;
}

/** 동영상 앞머리(…ftyp): mp4·mov */
export const isVideoBytes = (b: Uint8Array) => b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;
export const MAX_VIDEO_BYTES = 28 * 1024 * 1024;

/** 상품화 앱 값(sp)이 지난번 맞춘 값(spSeen)과 다르면 그 칸은 상품화 값으로. 처음이면 빈 칸만 채움 */
export function followSp(old: Pick<WorkReportItem, "result" | "memo" | "spSeen"> & { media?: readonly unknown[] }, sp: { result: string; memo: string }) {
  const seen = old.spSeen;
  if (!seen) return { result: old.result || sp.result, memo: old.memo || sp.memo };
  const result = sp.result !== seen.result ? sp.result : old.result;
  // 사진·동영상이 있는 항목은 상품화 앱에서 결과가 비어도 우리 결과를 지우지 않는다(대표 2026-12-16 123나2239 "결과 없이 사진만"). 다음 보내기 때 그쪽도 다시 채움
  return { result: !result && old.result && old.media?.length ? old.result : result, memo: sp.memo !== seen.memo ? sp.memo : old.memo };
}

/** 사진·동영상이 있는데 결과를 비우려는 항목(대표 2026-12-16): 결과는 다른 결과로 바꿀 수만 있다 */
export function clearsWithMedia<T extends Pick<WorkReportItem, "key" | "result" | "media">>(items: readonly T[], edits: readonly ReportEdit[]) {
  return items.filter((i) => !i.result && i.media.length > 0 && edits.some((e) => e.key === i.key && !e.result && !!e.orig.result));
}

/** 지난 기록 바로잡기(대표 2026-12-16 "작업완료로 바로 잡아라"): 사진·동영상이 있는데 결과가 빈 항목 → 작업완료 */
export function fillDoneWithMedia(items: readonly WorkReportItem[], at: string): { items: WorkReportItem[]; fixed: string[] } {
  const fixed: string[] = [];
  const out = items.map((i) => {
    if (i.result || !i.media.length) return i;
    fixed.push(i.no ? `요${i.no}` : i.content);
    return { ...i, result: "done", by: "", at };
  });
  return { items: out, fixed };
}

/**
 * 상품화 완료 뒤라 못 간 것 가려 남기기(대표 2026-12-11 "보내지 못한 것은 그대로 두고 구분"):
 * - 특이사항: 상품화 앱 글(sp.memo)과 다르면 우리 글을 spLate 에 남기고 칸은 상품화 앱 글로(화면에서 못 간 부분만 취소줄)
 * - 결과: 상품화 앱 값으로 맞춤(표시 없음, 대표 "결과 표시는 상품화 앱에 맞춘다")
 * - 사진·동영상: 아직 안 보낸 것(우리가 올린 것)에 late 시각
 * spOf(key) = 그 항목의 상품화 앱 지금 값(짝 없으면 null → 그대로 둠). 표시한 개수도 돌려준다
 */
export function markLate(items: readonly WorkReportItem[], spOf: (key: string) => { result: string; memo: string } | null, at: string): { items: WorkReportItem[]; memos: number; media: number } {
  let memos = 0;
  let media = 0;
  const out = items.map((it) => {
    const sp = spOf(it.key);
    if (!sp) return it;
    const late = it.memo.trim() && it.memo.trim() !== sp.memo.trim() ? { memo: it.memo, at } : it.spLate;
    if (late !== it.spLate) memos++;
    const ms = it.media.map((m) => {
      if (m.spId !== undefined || m.src === "sp" || m.late) return m;
      media++;
      return { ...m, late: at };
    });
    const { spDrop: _gone, ...rest } = it;
    return { ...rest, result: sp.result, memo: sp.memo, media: ms, spSeen: sp, ...(late ? { spLate: late } : {}) };
  });
  return { items: out, memos, media };
}

/** 못 간 특이사항 나누기: 상품화 앱 글 뒤에 덧붙인 것이면 덧붙인 부분만(extra), 앞뒤를 못 나누면 우리 글 전체(whole) */
export function lateMemoSplit(sent: string, ours: string): { sent: string; extra: string } | { sent: string; whole: string } {
  const a = sent.trim();
  const b = ours.trim();
  if (a && b.startsWith(a)) return { sent: a, extra: b.slice(a.length) };
  return { sent: a, whole: b };
}
