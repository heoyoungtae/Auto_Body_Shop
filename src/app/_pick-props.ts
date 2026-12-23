// 앱 자체 날짜·달·시각 칸(대표 2026-12-23 "내장 브라우저 기능은 안쓴다", "모든 화면의 날짜 칸은 앱 것으로 사용한다").
// 브라우저 날짜 칸(type=date 등)은 글자가 브라우저 언어를 따르고(영어·'----년 ---'), 휴대폰은 브라우저 달력이 떴다.
// 이 속성을 붙인 글자 칸은 늘 2026-12-23·2026-12·09:30·2026-12-23 09:30 처럼 보이고, 누르면 앱 달력·시각 목록(_pickers.tsx)만 뜬다.
// 숫자로 바로 쳐도 된다(20261223·0930처럼 쳐도 칸을 벗어나면 모양을 맞춘다).
export type PickKind = "date" | "month" | "time" | "datetime-local";
export const PICK_KINDS: ReadonlySet<string> = new Set(["date", "month", "time", "datetime-local"]);

const SHAPE: Record<PickKind, { len: number; pattern: string; placeholder: string; title: string }> = {
  date: { len: 10, pattern: "\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])", placeholder: "2026-12-23", title: "2026-12-23처럼(누르면 달력)" },
  month: { len: 7, pattern: "\\d{4}-(0[1-9]|1[0-2])", placeholder: "2026-12", title: "2026-12처럼(누르면 달력)" },
  time: { len: 5, pattern: "([01]\\d|2[0-3]):[0-5]\\d", placeholder: "09:30", title: "09:30처럼(누르면 시각 목록)" },
  "datetime-local": { len: 16, pattern: "\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])[ T]([01]\\d|2[0-3]):[0-5]\\d", placeholder: "2026-12-23 09:30", title: "2026-12-23 09:30처럼(누르면 달력)" },
};

export function appPick(kind: PickKind) {
  const s = SHAPE[kind];
  return { type: "text", "data-pick": kind, inputMode: "numeric" as const, autoComplete: "off", maxLength: s.len, pattern: s.pattern, placeholder: s.placeholder, title: s.title };
}

/** 날짜·시각 값 → 칸에 보일 글자(날짜시각은 T 대신 빈칸) */
export const pickText = (kind: string, v: string | undefined | null) => (v && kind === "datetime-local" ? v.replace("T", " ").slice(0, 16) : (v ?? ""));
