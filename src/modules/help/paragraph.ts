// 도움말 긴 글 나누기(대표 2026-12-09 "도움말은 장식이 아니라 도움이 되어야"): 한 덩어리로 긴 설명을 문장 끝에서 나눠 읽기 쉽게 한다.
// 괄호 안 문장 끝(예: "(… 합니다. …)")과 짧은 글은 나누지 않는다.
export const SPLIT_OVER = 140;
export function splitSentences(text: string, over = SPLIT_OVER): string[] {
  if (text.length <= over || text.includes("\n")) return [text];
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[" || c === "{" || c === "‘" || c === "“") depth++;
    else if ((c === ")" || c === "]" || c === "}" || c === "’" || c === "”") && depth > 0) depth--;
    else if (c === "." && depth === 0 && /[다요)]/.test(text[i - 1] ?? "") && text[i + 1] === " ") {
      out.push(text.slice(start, i + 1).trim());
      start = i + 2;
    }
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  // 아주 짧은 조각은 앞 문장에 붙인다
  return out.reduce<string[]>((a, s) => {
    if (a.length && s.length < 25) a[a.length - 1] += " " + s;
    else a.push(s);
    return a;
  }, []);
}
