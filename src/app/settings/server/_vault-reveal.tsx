"use client";
// 도난 대비 복구 열쇠 보기(대표 2026-12-10): 앱 비밀번호를 다시 넣으면 60초 동안만 보이고 저절로 가린다
import { useActionState, useEffect, useState } from "react";
import { PasswordField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { revealRecoveryAction } from "./actions";

export function VaultReveal() {
  const [state, act] = useActionState(revealRecoveryAction, null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!state?.value) return;
    setLeft(60);
    const t = setInterval(() => setLeft((x) => (x > 0 ? x - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [state?.at, state?.value]);
  const shown = !!state?.value && left > 0;
  return shown ? (
    <div className="space-y-1 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
      <b className="block select-all break-all font-mono text-base tracking-wide">{state!.value}</b>
      <span className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
        종이에 그대로 옮겨 적으세요(8묶음, 줄표 포함).
        <button type="button" className="rounded border border-[var(--line-strong)] px-2 py-0.5" onClick={() => setLeft(0)}>
          지금 가리기
        </button>
        {left}초 뒤 가림
      </span>
    </div>
  ) : (
    <form action={act} className="space-y-2">
      <PasswordField help="server.vaultPassword" name="appPassword" required autoComplete="current-password" />
      {state?.error && <p className="text-sm text-[var(--danger)]">{state.error}</p>}
      <SubmitButton variant="secondary">복구 열쇠 보기(60초)</SubmitButton>
    </form>
  );
}
