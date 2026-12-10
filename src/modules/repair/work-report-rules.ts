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
export const itemWarn = (it: Pick<WorkReportItem, "result" | "media">) => !!it.result && it.media.length === 0;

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

/** 원본(요청 줄·진단 부위)과 저장된 항목 합치기: 저장된 값은 그대로, 새 원본 항목은 더하고, 원본에서 빠진 항목도 지우지 않는다(사진 보호) */
export function mergeSource(saved: WorkReportItem[], source: WorkReportItem[]): WorkReportItem[] {
  const out = source.map((s) => {
    const old = saved.find((x) => x.key === s.key);
    return old ? { ...old, no: s.no, type: s.type || old.type, content: s.content } : s;
  });
  for (const o of saved) if (!out.some((x) => x.key === o.key)) out.push(o);
  return out;
}

/** 동영상 앞머리(…ftyp): mp4·mov */
export const isVideoBytes = (b: Uint8Array) => b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;
export const MAX_VIDEO_BYTES = 28 * 1024 * 1024;
