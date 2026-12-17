"use client";
// 앱 모양 확인 창(대표 2026-12-10): 브라우저 confirm()("이 사진을 지울까요?" [확인]/[취소]) 대신 쓴다.
// 글자 크기는 앱 설정 › 글자 크기(rem), 밝은/어두운 화면 색을 따른다. Enter=예, Esc=아니요.

// _ui.tsx 의 buttonClass 와 같은 모양(그 파일은 서버 쪽 모듈까지 끌고 와서 여기서는 따로 둔다)
const BTN = "inline-flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-4 text-sm font-medium transition";
const LOOK = {
  primary: "bg-[var(--accent)] text-[var(--accent-fg)] shadow-[var(--shadow)] hover:brightness-110",
  secondary: "border border-[var(--line-strong)] bg-[var(--surface)] shadow-[var(--shadow)] hover:bg-[var(--surface-2)]",
  danger: "border border-[var(--danger)]/50 bg-[var(--surface)] text-[var(--danger)] hover:bg-[var(--danger-soft)]",
};
const buttonClass = (v: keyof typeof LOOK) => `${BTN} ${LOOK[v]}`;

export function askConfirm(message: string, opts: { ok?: string; cancel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((done) => {
    const d = document.createElement("dialog");
    d.className = "m-auto w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 text-[var(--fg)] shadow-xl backdrop:bg-black/40";
    d.setAttribute("aria-label", "확인");
    const p = document.createElement("p");
    p.className = "whitespace-pre-line text-base leading-relaxed";
    p.textContent = message;
    const row = document.createElement("div");
    row.className = "mt-4 flex justify-end gap-2";
    const no = document.createElement("button");
    no.type = "button";
    no.className = buttonClass("secondary");
    no.textContent = opts.cancel ?? "아니요";
    const yes = document.createElement("button");
    yes.type = "button";
    yes.className = buttonClass(opts.danger ? "danger" : "primary");
    yes.textContent = opts.ok ?? "예";
    row.append(no, yes);
    d.append(p, row);
    let answer = false;
    const end = (v: boolean) => {
      answer = v;
      d.close();
    };
    no.addEventListener("click", () => end(false));
    yes.addEventListener("click", () => end(true));
    d.addEventListener("click", (e) => e.target === d && end(false));
    d.addEventListener("close", () => {
      d.remove();
      done(answer);
    });
    (document.querySelector("dialog[open]:not([data-app-lock])") ?? document.body).appendChild(d);
    d.showModal();
    yes.focus();
  });
}
