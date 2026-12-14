// 테크베이 재접수 주문 메모 읽기(대표 2026-12-10 "불량1의 내용은 보증수리 견적항목에 자동으로 넣어야"). 화면과 서버가 같이 쓴다(DB 없음).
// 재접수 주문은 메모에 '불량1 : 운전석 앞 도어 - 한판도색'(다시 고칠 요청), '사유1 : … 밝은 도장면 조색작업 필요'(까닭)를 적어 온다.
// 사유N 은 불량N 이 있을 때만 재접수 까닭으로 본다(메모누락N 에도 사유N 이 붙어 온다, 대표 2026-12-14).
//  · 불량N 줄은 요청 줄처럼 읽는다. 같은 글의 작업 항목이 있으면 그 줄을 불량 줄로 표시하고, 없으면 요청 줄 끝에 더한다(메모에만 있던 줄).
//  · 사유N 글은 재접수 까닭(들은 곳 '그쪽 앱')과 흠 종류 짐작에 쓰고, 요청에 없는 부위가 적혀 있으면 알린다(견적에 넣지 않음).
import { memoLines } from "./techbay-needs";

export type MemoTag = { no: number; text: string };
export type ReworkMemo = { bad: MemoTag[]; why: MemoTag[] };

const TAG = /^(불량|사유)\s*(\d{1,2})\s*[:：]?\s*(.+)$/;

/** 메모 → 불량N·사유N 줄 */
export function reworkMemo(memo: string | null | undefined): ReworkMemo {
  const out: ReworkMemo = { bad: [], why: [] };
  if (!memo?.trim()) return out;
  for (const l of memoLines(memo)) {
    const m = TAG.exec(l.text.trim());
    if (!m) continue;
    const text = [m[3], ...l.steps].join(" ").trim();
    if (!text) continue;
    (m[1] === "불량" ? out.bad : out.why).push({ no: Number(m[2]), text });
  }
  // '사유N'은 재접수에만 붙지 않는다: '메모누락1 : 루프 한판도색 / 사유1 : 랩핑 노후…'처럼 빠진 작업을 더할 때도 온다
  // (대표 2026-12-14 48도0701, "고쳐라"). 불량N 이 없으면 사유는 재접수 까닭이 아니므로 버린다
  if (!out.bad.length) out.why = [];
  return out;
}

/** 견주기용: 띄어쓰기·괄호 글·끝 문장부호를 뺀다('한판도색(상품화 불량건)' = '한판도색') */
const flat = (s: string) => s.replace(/\([^)]*\)/g, "").replace(/[\s.,]/g, "");

/** 이 작업 항목 글이 불량 줄과 같은가 */
export const sameAsBad = (content: string, bad: string) => {
  const a = flat(content);
  const b = flat(bad);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
};

export type MemoItem = { type: string; content: string; hashId?: string; bad?: number; fromMemo?: boolean };

/**
 * 작업 항목 + 메모 불량 줄. 같은 글의 작업 항목에는 bad 번호를 붙이고, 짝이 없는 불량 줄은 끝에 더한다(fromMemo).
 * 기존 줄 번호(요N)는 그대로라 상품화 앱 번호와 어긋나지 않는다
 */
export function withMemoBad<T extends { type: string; content: string }>(items: T[], memo: string | null | undefined): (T & { bad?: number; fromMemo?: boolean })[] {
  const { bad } = reworkMemo(memo);
  if (!bad.length) return items;
  const out: (T & { bad?: number; fromMemo?: boolean })[] = items.map((x) => ({ ...x }));
  for (const b of bad) {
    const hit = out.find((x) => !x.fromMemo && x.bad == null && sameAsBad(x.content, b.text));
    if (hit) hit.bad = b.no;
    else out.push({ type: `메모 불량${b.no}`, content: b.text, bad: b.no, fromMemo: true } as T & { bad: number; fromMemo: boolean });
  }
  return out;
}

/** 재접수 까닭 처음 값: 사유 글(여럿이면 번호를 붙여 한 줄씩) */
export function reasonFromMemo(m: ReworkMemo): string | null {
  if (!m.why.length) return null;
  if (m.why.length === 1 && !m.bad.length) return m.why[0].text;
  return m.why.map((w) => `사유${w.no}: ${w.text}`).join("\n");
}

/** 사유 글에만 있는 부위(요청 줄이 맡은 부위에 없는 것). parts 는 부위 열쇠 */
export function extraParts(whyParts: readonly string[], reqParts: readonly string[]): string[] {
  const have = new Set(reqParts);
  return [...new Set(whyParts)].filter((p) => !have.has(p));
}
