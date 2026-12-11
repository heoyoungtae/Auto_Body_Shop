"use client";
// 지우기 확인 창(대표 원칙 2026-12-11 "삭제 관련 행위는 반드시 확인창 열어 확인을 받는다").
// 앱 전체(사무실·휴대폰·고객용 내 차 수첩·홈페이지)에서 지우기·빼기·취소·버리기·처음 값으로 같은 단추를 누르면
// 보내기 전에 앱 모양 확인 창(_confirm.ts)을 띄운다. [아니요]면 아무 일도 없다.
//
// 어떤 단추가 묻나
//  1) 단추나 양식에 data-confirm="창에 쓸 글"이 있으면 그 글로 묻는다(무엇이 지워지는지·되돌릴 수 있는지를 직접 적은 곳).
//  2) 없으면 서버로 보내는 단추(submit)의 글자·title·aria-label 이나 intent/op 값이 지우기 낱말이면 저절로 묻는다.
//     그래서 새로 만드는 지우기 단추도 따로 손대지 않아도 확인 창이 뜬다.
//  3) 서버로 보내지 않는 단추(type="button")는 data-confirm 을 붙인 것만 묻는다(찾기 칸 × 같은 것은 묻지 않음).
//  data-confirm="off" 는 묻지 않는다(지우기 낱말이 들어 있지만 지우는 일이 아닌 단추, 예: '일자별 소계 빼기').
import { useEffect } from "react";
import { askConfirm } from "./_confirm";

/** 지우기 낱말(단추 글자). '되돌리기'는 끝 되돌리기처럼 지우는 일이 아닌 곳이 많아 data-confirm 을 붙인 곳만 묻는다 */
const WORD = /(삭제|지우기|지움|지워|빼기|폐기|버리기|비우기|없애기|철회|거두기|취소|처음 값으로|처음 문구로|처음대로|원래대로|기본 그림으로)/;
/** intent·op 값(양식 안 숨은 칸이나 단추 value) */
const VALUE = /^(delete|del|remove|cancel|drop|clear|discard|erase|purge|revoke|void|reset|dispose|unlink)/i;

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

function labelOf(el: HTMLElement): string {
  const t = clean(el.textContent);
  // 아이콘만 있는 단추(✕·🗑)는 aria-label·title 을 쓴다
  if (t && /[가-힣A-Za-z]/.test(t)) return t;
  return clean(el.getAttribute("aria-label")) || clean(el.getAttribute("title")) || clean(el.dataset.tip) || t;
}

/** 무엇을 지우는지: data-confirm-what > 표 줄·목록 줄의 첫 칸 > 가까운 패널 제목 */
function whatOf(el: HTMLElement, label: string): string {
  const own = el.closest<HTMLElement>("[data-confirm-what]")?.dataset.confirmWhat;
  if (own) return clean(own);
  const row = el.closest("tr, li");
  if (row) {
    const first = row.querySelector("td, th, a, b, strong, span");
    const t = clean(first?.textContent);
    if (t && t !== label && !t.includes(label)) return t.length > 40 ? `${t.slice(0, 40)}…` : t;
  }
  let p: Element | null = el;
  while (p && p !== document.body) {
    const h = p.querySelector(":scope > h2, :scope > h3, :scope > header h2, :scope > header h3, :scope > summary");
    const t = clean(h?.textContent);
    if (t && t !== label) return t.length > 40 ? `${t.slice(0, 40)}…` : t;
    p = p.parentElement;
  }
  return "";
}

const VERBS: [RegExp, string][] = [
  [/지우기$|지움$/, "지울까요?"],
  [/빼기$/, "뺄까요?"],
  [/비우기$/, "비울까요?"],
  [/버리기$/, "버릴까요?"],
  [/없애기$/, "없앨까요?"],
  [/거두기$/, "거둘까요?"],
  [/(삭제|폐기|취소|철회)(\s*처리|하기)?$/, "$1할까요?"],
];

/** 단추 글자를 물음으로: '이 글 지우기' → '이 글 지울까요?', '발주 취소' → '발주 취소할까요?' */
function ask(label: string): string {
  const l = label.replace(/\([^)]*\)/g, "").replace(/[✕×🗑]/g, "").trim() || "지우기";
  for (const [re, to] of VERBS) if (re.test(l)) return l.replace(re, (_m, a: string) => (to.includes("$1") ? to.replace("$1", a) : to));
  return `‘${l}’ 할까요?`;
}

/** 단추 글자로 쉬운 말 창 글을 만든다 */
export function confirmText(label: string, what: string): string {
  const head = what ? `‘${what}’\n` : "";
  const settings = location.pathname.startsWith("/settings");
  if (/(처음 값으로|처음 문구로|처음대로|원래대로|기본 그림으로)/.test(label))
    return `${head}‘${label}’ — 지금 바꿔 둔 값이 처음 값으로 바뀝니다. 계속할까요?\n${settings ? "바뀐 것은 설정 › 바꾼 이력에 남아 다시 되돌릴 수 있습니다." : "바꿔 둔 값은 다시 넣어야 합니다."}`;
  const q = ask(label);
  const l = label.replace(/\([^)]*\)/g, "");
  if (/취소|철회/.test(l)) return `${head}${q}\n취소한 것은 되돌릴 수 없습니다.`;
  if (/거두기/.test(l)) return `${head}${q}\n거둔 것은 되돌릴 수 없습니다.`;
  if (/폐기/.test(l)) return `${head}${q}\n폐기한 것은 되돌릴 수 없습니다.`;
  if (/되돌리기|되돌림/.test(l)) return `${head}${q}\n지금 값이 바뀝니다.`;
  if (/빼기/.test(l)) return `${head}${q}\n뺀 것은 되돌릴 수 없어, 필요하면 다시 넣어야 합니다.`;
  if (/버리기/.test(l)) return `${head}${q}\n버린 것은 되돌릴 수 없습니다.`;
  return `${head}${q}\n지운 것은 되돌릴 수 없습니다.`;
}

/** 이 단추(또는 Enter 로 보낸 양식)가 물어야 하는지, 물을 글은 무엇인지 */
function askFor(el: HTMLElement | null, form: HTMLFormElement | null, submit: boolean): string | null {
  const own = el?.closest<HTMLElement>("[data-confirm]")?.dataset.confirm ?? (submit ? form?.dataset.confirm : undefined);
  if (own === "off") return null;
  const label = el ? labelOf(el) : "";
  if (own) return own === "auto" ? confirmText(label, el ? whatOf(el, label) : "") : own;
  if (!submit || !el) return null;
  const btnVal = el.getAttribute("name") && VALUE.test(el.getAttribute("value") ?? "") ? el.getAttribute("value") : null;
  const hidden = form
    ? Array.from(form.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="intent"], input[type="hidden"][name="op"]')).some((i) => VALUE.test(i.value))
    : false;
  // 숨은 intent 는 단추가 하나뿐인 작은 양식에서만 믿는다(여러 단추 양식은 단추 글자로 판단)
  const oneButton = form ? form.querySelectorAll('button:not([type="button"]), input[type="submit"]').length <= 1 : false;
  if (WORD.test(label) || btnVal || (hidden && oneButton)) return confirmText(label || "지우기", whatOf(el, label));
  return null;
}

/** 확인 받은 단추: 다시 보낼 때 한 번 그냥 지나간다 */
let passing: HTMLElement | HTMLFormElement | null = null;

export function DeleteGuard() {
  useEffect(() => {
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement;
      const btn = (e.submitter as HTMLElement | null) ?? null;
      const key = btn ?? form;
      if (passing === key) {
        passing = null;
        return;
      }
      const text = askFor(btn, form, true);
      if (!text) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void askConfirm(text, { ok: okLabel(btn), danger: true }).then((ok) => {
        if (!ok || !form.isConnected) return;
        passing = key;
        if (btn && btn.isConnected) form.requestSubmit(btn as HTMLButtonElement);
        else form.requestSubmit();
      });
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      const el = t?.closest<HTMLElement>("[data-confirm]");
      if (!el || el.dataset.confirm === "off") return;
      // 보내기 단추는 submit 에서 묻는다
      if (el instanceof HTMLButtonElement && el.type === "submit" && el.form) return;
      if (el instanceof HTMLFormElement) return;
      if (passing === el) {
        passing = null;
        return;
      }
      const text = askFor(el, null, false);
      if (!text) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void askConfirm(text, { ok: okLabel(el), danger: true }).then((ok) => {
        if (!ok || !el.isConnected) return;
        passing = el;
        el.click();
      });
    };
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}

/** 창의 [예] 단추 글자: 단추 글자가 짧으면 그대로(예: '지우기', '발주 취소'), 길면 '예' */
function okLabel(el: HTMLElement | null): string {
  const l = el ? labelOf(el) : "";
  return l && l.length <= 12 && /[가-힣]/.test(l) ? l : "예";
}
