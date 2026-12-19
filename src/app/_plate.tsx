// 차량번호 읽기 쉽게(대표 2026-12-19 안 A): 가운데 한글은 80% 크기, 양옆을 조금 띄운다.
// 화면에만 쓴다. 인쇄 종이(법정 양식·거래명세서 등)와 입력 칸은 그대로 둔다.
// 서버·클라이언트 화면 어디서나 쓸 수 있게 훅 없이 만든다.
import type { ReactNode } from "react";

/** 숫자 2~3자리 + 한글 1자 + 숫자 4자리(앞에 지역명 '서울' 등이 붙어도 됨) */
const PLATE_RE = /(\d{2,3})\s?([가-힣])\s?(\d{4})/g;

/** 가운데 글자 꼴(app.css .plate-mid) */
function Mid({ h }: { h: string }) {
  return <span className="plate-mid">{h}</span>;
}

/** 글 안의 차량번호마다 가운데 글자를 작게. 차량번호가 없으면 받은 글 그대로 */
export function plateNodes(text: string): ReactNode {
  PLATE_RE.lastIndex = 0;
  if (!PLATE_RE.test(text)) return text;
  PLATE_RE.lastIndex = 0;
  const out: ReactNode[] = [];
  let at = 0;
  let k = 0;
  for (let m = PLATE_RE.exec(text); m; m = PLATE_RE.exec(text)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(m[1], <Mid key={k++} h={m[2]} />, m[3]);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** 차량번호 보이기. 글이 아니면(빈 값 대신 넣은 딱지 등) 그대로 보인다 */
export function Plate({ v }: { v: ReactNode }) {
  return <>{typeof v === "string" ? plateNodes(v) : v}</>;
}
