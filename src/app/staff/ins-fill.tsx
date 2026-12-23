"use client";
// 4대보험 신고 보수 패널: 근로계약서로 어림한 보수월액을 맨 아래 빈 줄에 넣는다(대표 2026-12-23 "보수월액은 계산 안해줘?" → '진행').
// 넣기만 하고 저장은 사람이 '저장'을 눌러야 한다(공단 신고 값과 다르면 고쳐서 저장).

const setValue = (el: HTMLInputElement | null, v: string) => {
  if (!el) return;
  // 금액 칸은 React 가 값을 쥐고 있어 바로 넣으면 되돌아간다 → 브라우저 값 넣기 + input 사건으로 칸이 따라오게
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
};

export function InsFillButton({ from, pension, health }: { from: string; pension: number; health: number }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        const f = e.currentTarget.closest("form");
        if (!f) return;
        const get = (n: string) => f.querySelector<HTMLInputElement>(`input[name="${n}"]`);
        setValue(get("insFrom_new"), from);
        setValue(get("insPension_new"), pension.toLocaleString("ko-KR"));
        setValue(get("insHealth_new"), health.toLocaleString("ko-KR"));
        get("insHealth_new")?.focus();
      }}
      className="h-8 shrink-0 rounded-md border border-[var(--accent)] px-2.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
    >
      빈 줄에 넣기
    </button>
  );
}
