// 조사 고르기 — 앞 낱말 끝소리(받침)를 보고 은/는·이/가·을/를·과/와·으로/로 중 맞는 것을 고른다.
// 화면·알림 글에서 "탈착이"처럼 두 꼴을 함께 적지 않으려고 쓴다.

export type Josa = "은" | "는" | "이" | "가" | "을" | "를" | "과" | "와" | "으로" | "로" | "이라" | "라";

const PAIR: Record<Josa, [string, string]> = {
  은: ["은", "는"], 는: ["은", "는"],
  이: ["이", "가"], 가: ["이", "가"],
  을: ["을", "를"], 를: ["을", "를"],
  과: ["과", "와"], 와: ["과", "와"],
  으로: ["으로", "로"], 로: ["으로", "로"],
  이라: ["이라", "라"], 라: ["이라", "라"],
};

// 숫자 끝자리 읽는 소리의 받침: 0 영·1 일·2 이·3 삼·4 사·5 오·6 육·7 칠·8 팔·9 구
const DIGIT: Record<string, "none" | "rieul" | "other"> = {
  "0": "other", "1": "rieul", "2": "none", "3": "other", "4": "none",
  "5": "none", "6": "other", "7": "rieul", "8": "rieul", "9": "none",
};

// 영문: 대문자 줄임말(PDF·SMS)은 글자 이름으로(L 엘·R 알=ㄹ, M 엠·N 엔=받침), 낱말(Excel·Kakao)은 끝소리로.
function latinTail(w: string): "none" | "rieul" | "other" {
  const c = w.slice(-1);
  if (w === w.toUpperCase()) return c === "L" || c === "R" ? "rieul" : c === "M" || c === "N" ? "other" : "none";
  const l = c.toLowerCase();
  if (l === "l") return "rieul";
  return /[mnkptbdg]/.test(l) ? "other" : "none";
}

/** 낱말 끝소리: 받침 없음 / ㄹ 받침 / 그 밖의 받침. 알 수 없으면 null. */
export function tailSound(word: unknown): "none" | "rieul" | "other" | null {
  // 끝의 괄호·따옴표·공백 같은 꾸밈은 건너뛰고 읽는다: "앞범퍼(교환)"→"앞범퍼(교환)"의 '환', "'탈착'"→'착'
  let s = String(word ?? "").replace(/[\s'"‘’“”»›.,·…]+$/u, "");
  for (let i = 0; i < 3 && /\)$/.test(s); i++) {
    // 괄호 안은 덧말이라 괄호 앞 낱말로 읽는다(예: "범퍼(앞)" → 범퍼)
    const open = s.lastIndexOf("(");
    if (open <= 0) break;
    s = s.slice(0, open).replace(/[\s'"]+$/u, "");
  }
  const ch = s.slice(-1);
  if (!ch) return null;
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return jong === 0 ? "none" : jong === 8 ? "rieul" : "other";
  }
  // 숫자 끝자리: 0은 영·십·백·천·만 모두 받침 있음
  if (/[0-9]/.test(ch)) return DIGIT[ch];
  if (/[a-zA-Z]/.test(ch)) return latinTail(s.match(/[a-zA-Z]+$/)![0]);
  return null;
}

/** 앞 낱말에 맞는 조사만 돌려준다. josa("탈착", "이") → "이", josa("샌딩", "을") → "을", josa("범퍼", "을") → "를" */
export function josa(word: unknown, kind: Josa): string {
  const [withB, noB] = PAIR[kind];
  const t = tailSound(word);
  if (t === null) return `${withB}(${noB})`;
  if (withB === "으로") return t === "other" ? "으로" : "로"; // ㄹ 받침은 '로'
  return t === "none" ? noB : withB;
}

/** 낱말에 조사를 붙여 돌려준다. withJosa("탈착", "이") → "탈착이" */
export const withJosa = (word: unknown, kind: Josa): string => `${String(word ?? "")}${josa(word, kind)}`;
