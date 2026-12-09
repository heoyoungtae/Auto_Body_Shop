// 종이 양식 쪽 나누기(대표 2026-12-08 "A4 가로방향 사이즈가 맞나?" → "고쳐라").
// 예전에는 한 쪽에 차 10대(우리 양식 15대)를 줄 높이와 상관없이 실었다. 작업내용이 여러 줄이거나 차종이 두세 줄로 접히면
// 쪽이 A4보다 길어져(화면에서는 거의 정사각형) 인쇄하면 한 장을 넘었다.
// 이제는 줄마다 높이(mm)를 글자 수로 어림해, 쪽의 표 자리(mm)에 들어가는 만큼만 싣는다. 마지막 쪽만 남는 자리를 빈 줄로 채우고,
// 앞 쪽은 빈 줄 없이 줄 높이를 조금씩 늘려 쪽 끝까지 채운다(대표 2026-12-09).
// 글자 폭 어림: 한글 1em, 숫자·영문 0.56em, 띄어쓰기 0.3em 남짓. 조금 넉넉하게(넘치는 것보다 한 줄 덜 싣는 편이 낫다).

const PX = 25.4 / 96; // 1px = 0.2646mm

/** 글자 하나의 폭(em) */
function em(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (ch === " ") return 0.3;
  if (c >= 0x1100 && c <= 0x11ff) return 1; // 한글 자모
  if (c >= 0x3000 && c <= 0x9fff) return 1; // 한글 호환 자모·한자·전각 기호
  if (c >= 0xac00 && c <= 0xd7a3) return 1; // 한글 음절
  if (c >= 0xff00 && c <= 0xffef) return 1; // 전각
  if (/[ilI.,:;'|!()[\]{}]/.test(ch)) return 0.34;
  if (/[A-Z]/.test(ch)) return 0.68;
  return 0.58; // 숫자·영문 소문자·기호
}

/**
 * 폭 widthMm, 글자 크기 fontPx 칸에서 글이 몇 줄로 접히는지.
 * 한글은 글자 사이 어디서나 접히고, 숫자·영문이 이어진 덩어리는 통째로 넘어간다(브라우저와 같게).
 */
export function textLines(text: string, widthMm: number, fontPx: number): number {
  const room = widthMm / (fontPx * PX); // 한 줄에 들어가는 em
  let lines = 0;
  for (const para of String(text ?? "").split("\n")) {
    lines += 1;
    let used = 0;
    // 덩어리: 한글 한 글자, 띄어쓰기, 또는 이어진 숫자·영문
    const parts = para.match(/[A-Za-z0-9.,~\-/()]+|[\s\S]/gu) ?? [];
    for (const p of parts) {
      const w = [...p].reduce((s, ch) => s + em(ch), 0);
      if (p === " ") {
        if (used > 0) used += w;
        continue;
      }
      if (used > 0 && used + w > room) {
        lines += 1;
        used = 0;
      }
      // 한 덩어리가 한 줄보다 길면 여러 줄
      if (w > room) {
        const extra = Math.ceil(w / room) - 1;
        lines += extra;
        used = w - extra * room;
      } else used += w;
    }
  }
  return Math.max(1, lines);
}

/** 칸 안 글 높이(mm): 줄 수 × 줄 높이(글자 크기 × 줄 간격, 반올림 몫 3% 더) + 위아래 안쪽 여백 + 선 */
export function cellMm(lines: number, fontPx: number, leading: number, padYpx: number): number {
  return lines * fontPx * leading * PX * 1.03 + padYpx * 2 * PX + 0.5;
}

/**
 * 줄 높이(mm) 목록을 쪽마다 들어가는 만큼 나눈다.
 * room: 쪽 하나의 표 줄 자리(mm), lastRoom: 마지막 쪽(합계 줄·아래 글이 붙는 쪽)의 표 줄 자리(mm).
 * 대표 2026-12-09 "다음 장이 있는 경우에는 어떤 경우라도 이전 장의 빈칸을 두어선 안된다":
 * 앞 쪽은 들어가는 만큼 끝까지 채운다. 끝 쪽에 합계 자리가 모자라도 줄을 다음 쪽으로 빼지 않고, 합계만 다음 쪽으로 넘긴다.
 * 줄 하나가 쪽보다 높으면 그 줄만 한 쪽에 싣는다(빠뜨리지 않는다).
 */
export function pagesByHeight<T>(items: T[], heightOf: (it: T) => number, room: number, lastRoom: number): T[][] {
  if (!items.length) return [[]];
  const pages: T[][] = [];
  let cur: T[] = [];
  let used = 0;
  for (const it of items) {
    const h = heightOf(it);
    if (cur.length && used + h > room) {
      pages.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(it);
    used += h;
  }
  pages.push(cur);
  if (used > lastRoom) pages.push([]); // 합계 줄·아래 글 자리가 없으면 합계만 다음 쪽
  return pages;
}

/** 앞 쪽(다음 쪽이 있는 쪽)에서 줄마다 더할 높이(mm): 줄 하나도 안 되는 남은 자리를 줄들에 나눠 쪽 끝까지 채운다(빈 줄 없이) */
export function stretchMm(used: number, room: number, count: number): number {
  return count ? Math.max(0, room - used) / count : 0;
}

/** 남은 자리를 채울 빈 줄 수 */
export function fillerRows(used: number, room: number, rowMm: number): number {
  return Math.max(0, Math.floor((room - used - 0.5) / rowMm));
}
