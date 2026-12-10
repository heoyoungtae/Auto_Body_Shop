// 상품화 앱 결과보고서: 요구 항목(부위)마다 부품대기·작업불가·작업완료 중 하나를 고르고, 사진/동영상·특이사항은 부위마다 하나씩.
// 결과보고서는 사진 없이도 저장되지만 상품화 완료는 사진 빠진 부위가 있으면 막힌다(대표 2026-12-10) → 미리 알려 줄 부위를 센다
export type ResultKind = "pending" | "fail" | "done" | "none" | "other";
export const resultKind = (r: string): ResultKind => (!r.trim() ? "none" : /부품|pending/i.test(r) ? "pending" : /불가|impossib|unable|fail/i.test(r) ? "fail" : /완료|complet|done|finish/i.test(r) ? "done" : "other");

/** 상품화 완료 전에 손볼 부위: 결과 미입력, 결과는 골랐지만 사진/동영상 0장 */
export const itemTodo = (it: { result: string; photos: number }): "result" | "photo" | null => (resultKind(it.result) === "none" ? "result" : it.photos > 0 ? null : "photo");
export function reportTodo(items: { result: string; photos: number }[]) {
  const t = items.map(itemTodo);
  return { result: t.filter((x) => x === "result").length, photo: t.filter((x) => x === "photo").length };
}

/** 상품화 앱 결과 보고서의 '교환 n / 판금 n' 칸처럼(대표 2026-12-10): 그쪽이 숫자를 따로 주지 않아 요구 항목 글의 '교환(교체)'·'판금'을 센다 */
export const workCounts = (items: { content: string }[]) => ({
  replace: items.filter((it) => /교환|교체/.test(it.content)).length,
  sheet: items.filter((it) => /판금/.test(it.content)).length,
});
