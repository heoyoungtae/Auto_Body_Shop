// 작업 보드 찾기 칸(대표 2026-12-07 "작업자별로도 볼 수 있게", "반응형으로 차량번호 부위 등도 검색"): 치는 대로 바로 거른다.
// 낱말(띄어쓰기로 나눔)마다 차(차량번호·차종·출고 약속) 또는 그 차의 칸(파츠·작업·작업자) 어딘가에 있어야 그 차를 보인다.
// 칸에 맞은 낱말이 있으면 그 칸을 강조하고 나머지 칸은 흐리게. 차량번호로만 맞으면 칸은 그대로 둔다.
export const findNorm = (s: string) => s.toLowerCase().replace(/[\s·-]+/g, "");

export function findWords(q: string): string[] {
  return q
    .split(/\s+/)
    .map(findNorm)
    .filter(Boolean);
}

export type FindResult = { show: boolean; hits: boolean[] | null };

/** car = 차 글(번호판 등), chips = 칸마다 글(파츠·작업·작업자). hits null = 칸 강조 없음 */
export function findInCar(words: string[], car: string, chips: string[]): FindResult {
  if (!words.length) return { show: true, hits: null };
  const c = findNorm(car);
  const ch = chips.map(findNorm);
  const chipWords = words.filter((w) => !c.includes(w));
  const show = chipWords.every((w) => ch.some((x) => x.includes(w)));
  if (!show || !chipWords.length) return { show, hits: null };
  return { show, hits: ch.map((x) => chipWords.some((w) => x.includes(w))) };
}
