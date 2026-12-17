// 공임 줄에 부품이 잘못 들어간 것 찾기(대표 2026-12-04 "공임 줄에 부품항목이 잘못 들어갈 경우는?").
// 부품 줄은 등록 품목·부품 코드가 없으면 저장되지 않지만, 공임·기타 줄은 이름과 금액을 자유롭게 적어
// '테일램프 50,000원'처럼 부품 값이 공임으로 들어갈 수 있다. 이름에 작업 낱말이 없고 등록 품목 이름과 겹치면 알린다.
// 알림일 뿐 검토 요청을 막지 않는다(대표 2026-12-04 "입력 도움은 어디까지나 도움이지 작업진행을 막아서는 안된다").
import type { Issue } from "./rules";

/** 공임 줄 이름에 들어가는 작업 낱말(있으면 공임으로 본다) */
const WORK = /교환|교체|탈부착|탈착|탈거|부착|장착|도장|도색|조색|붓펜|판금|덴트|수리|복원|오버홀|보정|용접|절단|재조립|조립|점검|진단|세척|세차|코팅|광택|공임|작업|재료비|탁송|외주|렌트|대차|보관|폐기|처리|검사/;
const squash = (s: string) => s.replace(/[\s·,./()\-_]+/g, "").toLowerCase();

type L = { id: string; name: string; category: string; laborCode?: string | null };
type Item = { id: string; name: string; tag?: string };

/** 부품 같은 공임 줄 → 겹치는 등록 품목(이 차에 맞는 것 먼저). 공임 기준표에서 고른 줄(laborCode)은 공임이 확실해 뺀다 */
export function partLikeLines<I extends Item>(lines: L[], items: I[]): Map<string, I> {
  const out = new Map<string, I>();
  const rank = (t?: string) => (t === "fit" ? 0 : t === "any" ? 1 : 2);
  const cands = items.map((i) => ({ i, k: squash(i.name) })).filter((x) => x.k.length >= 2).sort((a, b) => rank(a.i.tag) - rank(b.i.tag) || b.k.length - a.k.length);
  for (const l of lines) {
    if (l.category === "part" || l.laborCode) continue;
    if (WORK.test(l.name)) continue;
    const n = squash(l.name);
    if (n.length < 2) continue;
    const hit = cands.find((x) => n.includes(x.k) || x.k.includes(n));
    if (hit) out.set(l.id, hit.i);
  }
  return out;
}

export const partLikeMsg = (name: string, item: string) => `'${name}' 줄이 부품 같은데 공임 줄입니다(등록 품목 '${item}'). 맞으면 그 줄의 '부품 줄로 바꾸기'를 누르세요`;

/** 알림 목록(검토 요청은 막지 않음) */
export const partLikeIssues = (lines: L[], items: Item[]): Issue[] => [...partLikeLines(lines, items)].map(([id, i]) => ({ field: "lines", msg: partLikeMsg(lines.find((l) => l.id === id)!.name, i.name) }));
