// 손상 부위도 표의 세부 부위 괄호(대표 2026-12-17 "부위가 아닌 세부 부위가 탈부착이면 괄호 안에 세부 부위",
// "열 제목도 부위(세부 부위)로", "도장·판금·교환에도 해당", "수리 방법에도 세부 부위에만 적용된 방법은 괄호 안으로").
// 번호에 붙은 견적 줄 이름에서 그 부위 이름·좌우·작업 낱말을 뺀 나머지를 세부 부위로 본다.
// 예: ③ 조수석 앞도어 + 줄 '조수석 앞도어 캐치/트림/미러 탈부착'(판금·도장은 앞도어 줄)
//     → 부위 '조수석 앞도어(캐치/트림/미러)', 수리 방법 '판금·도장·(탈부착)'.
// 그 작업에 부위 자체 줄(예: '뒷범퍼 탈부착·재조립')이 하나라도 있으면 부위 통째 작업이라 괄호 밖에 둔다.
import { partLabel } from "./body-map";
import { partsIn } from "./damage-text";
import { isDetachLine } from "./line-damage";
import { sideText } from "./side-words";
import { tidyWorks, type Work, workOfLine } from "./works";

type Line = { damageId: string | null; category: string; name: string; laborCode?: string | null };

const SIDE = /운전석|조수석|왼쪽|오른쪽|좌측|우측/g;
/** 작업을 말하는 낱말(세부 부위가 아님) */
const WORK_WORDS = /탈부착|탈착|탈거|재조립|세트|부분\s*도색|부분\s*도장|도장|도색|한판|부분|판금|교환|복원|수리|오버홀|신품|작업|공임/g;
const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

/** 부위 이름에서 좌우를 뺀 말들: '뒤펜더(쿼터)' → ['뒤펜더(쿼터)', '뒤펜더', '쿼터'] (긴 것부터) */
function baseWords(part: string, sub?: string | null): string[] {
  const base = squeeze(sideText(partLabel(part)).replace(SIDE, ""));
  const out = [base, ...base.split(/[()·]/).map(squeeze)];
  if (sub) out.push(squeeze(sub));
  return [...new Set(out.filter(Boolean))].sort((a, b) => b.length - a.length);
}

/** 줄 이름에서 세부 부위만: 빈 글이면 그 부위 통째 줄 */
export function subTarget(name: string, part: string, sub?: string | null, carWords: readonly (string | null | undefined)[] = []): string {
  let t = squeeze(sideText(name).replace(SIDE, " ").replace(WORK_WORDS, " "));
  // 줄 이름 앞에 붙은 차 이름(제조사·차종·세부 모델)은 세부 부위가 아님(대표 2026-12-17 ES-2612-0248):
  // '테슬라 모델 3 1세대 트렁크 테슬라 마크' → '테슬라 마크', 'GV80 FL JX1 앞범퍼 하단 크롬몰딩' → '하단 크롬몰딩'. 앞머리만 뺀다(부위 이름 안 '테슬라 마크'는 둠)
  const car = [...new Set(carWords.flatMap((w) => (w ? [squeeze(w), ...squeeze(w).split(" ")] : [])).filter((w) => w.length >= 2))].sort((a, b) => b.length - a.length);
  for (let before = ""; before !== t; ) {
    before = t;
    for (const w of car) if (t.startsWith(w)) t = squeeze(t.slice(w.length));
    t = squeeze(t.replace(/^(?:[A-Za-z0-9.-]+|\d+\s*세대|모델)(?=\s|$)/, ""));
  }
  for (const w of baseWords(part, sub)) t = t.split(w).join(" ");
  // 괄호 안 괄호를 피함: '리어램프(양쪽)' → '리어램프 양쪽'
  t = squeeze(t.replace(/[()[\]]/g, " ").replace(/^[\s·+,/-]+|[\s·+,/-]+$/g, ""));
  if (!t) return "";
  // 남은 말이 그 부위의 다른 이름이면(테크베이 '우휀다'처럼) 부위 통째 줄
  const side = sideText(partLabel(part)).match(/^(운전석|조수석)/)?.[1] ?? "";
  return partsIn(`${side} ${t}`).parts.includes(part) ? "" : t;
}
/** 예전 이름(탈부착만 다루던 때) */
export const detachTarget = subTarget;

const workOf = (l: Line): Work | null => (isDetachLine(l) ? "detach" : workOfLine({ category: l.category, laborCode: l.laborCode ?? null, name: l.name }));

export type SubInfo = { /** 세부 부위 이름들(줄 차례) */ subs: string[]; /** 세부 부위 줄에만 있는 작업(부위 통째 줄이 없는 작업) */ subOnly: Work[]; /** 세부 부위 줄에 있는 작업 모두(부위 전체에도 있는 작업 포함, 대표 2026-12-17 "부위와 세부 부위 모두 탈부착이어도 뒤에 (탈부착)") */ onSub: Work[];
  /** subs 차례대로 세부 부위마다 작업(대표 2026-12-17 "(탈부착 교환 교환) 세 개면 세 개로") */ perSub: Work[][] };

/** 번호(진단 줄)마다 세부 부위 이름들과 세부 부위에만 하는 작업. 세부 부위 줄이 없는 번호는 빠진다 */
export function subsByDamage(damages: { id: string; part: string; subPart?: string | null }[], lines: Line[], carWords: readonly (string | null | undefined)[] = []): Map<string, SubInfo> {
  const out = new Map<string, SubInfo>();
  for (const d of damages) {
    const subs: string[] = [];
    const per: Work[][] = [];
    const whole = new Set<Work>();
    const onSub = new Set<Work>();
    for (const l of lines) {
      if (l.damageId !== d.id) continue;
      const w = workOf(l);
      if (!w) continue;
      const t = subTarget(l.name, d.part, d.subPart, carWords);
      if (!t) whole.add(w);
      else {
        onSub.add(w);
        let i = subs.indexOf(t);
        if (i < 0) i = subs.push(t) - 1;
        per[i] = [...(per[i] ?? []), w];
      }
    }
    if (subs.length) out.set(d.id, { subs, subOnly: [...onSub].filter((w) => !whole.has(w)), onSub: [...onSub], perSub: per.map((x) => tidyWorks(x)) });
  }
  return out;
}

/**
 * 수리 방법(견적) 규칙(손상 부위도와 같음, 대표 2026-12-17): 부위 작업 · (세부 부위 작업).
 * main = 부위 통째 줄이 있는 작업, bit = 세부 부위 줄에 있는 작업(부위와 겹쳐도 괄호에 다시 적음)
 */
export function methodSplit(ws: Work[], info?: Pick<SubInfo, "subOnly" | "onSub"> | null): { main: Work[]; bit: Work[] } {
  if (!info) return { main: ws, bit: [] };
  return { main: ws.filter((w) => !info.subOnly.includes(w)), bit: ws.filter((w) => info.onSub.includes(w)) };
}

/** 괄호 안 글: 세부 부위마다 하나, 부위 칸 차례대로('탈부착·교환·교환'). 한 세부 부위에 작업이 여럿이면 '+'로('탈부착+도장') */
export const perSubText = (perSub: Work[][], name: (w: Work) => string) => perSub.filter((x) => x.length).map((x) => x.map(name).join("+")).join("·");
