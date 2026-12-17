// 간편 등록 전에 비슷한 이름의 품목 먼저 보이기(대표 2026-12-17 빈틈 2-①).
// 같은 부품을 이름만 조금 다르게(가니쉬/가니시, 띄어쓰기, 차 이름 앞에 붙임) 또 등록해 품목이 겹치는 것을 막는다.
// 후보는 이 차종에 맞는 품목과 범용 품목 안에서만 찾는다(대표: 비슷한 이름은 차종이 같을 때만). 알림만, 등록을 막지 않음.
import { fixWords, type WordAlias } from "@/modules/repair/sub-alias";
import { similarity, SIMILAR_MIN } from "./quote-rules";

export type SimilarCand = { id: string; name: string; tag?: "fit" | "any" | "other" };

/** 이름 name 과 비슷한 품목(점수 높은 순, 최대 n개). tag 가 있으면 이 차종·범용만 */
export function similarItems<T extends SimilarCand>(name: string, items: T[], words: WordAlias[], n = 5): T[] {
  const want = fixWords(name.trim(), words);
  if (want.replace(/\s/g, "").length < 2) return [];
  return items
    .filter((i) => !i.tag || i.tag === "fit" || i.tag === "any")
    .map((i) => ({ i, s: similarity(want, fixWords(i.name, words)) }))
    .filter((x) => x.s >= SIMILAR_MIN)
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.i);
}
