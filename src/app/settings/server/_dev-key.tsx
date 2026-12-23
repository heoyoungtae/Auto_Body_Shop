"use client";
// 개발자 열쇠 발급(대표 2026-12-19): 앱 비밀번호를 다시 넣으면 열쇠가 한 번만 보이고, 가리면 다시 볼 수 없다
import { useActionState, useEffect, useState } from "react";
import { NumberField, PasswordField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { issueDevKeyAction } from "./actions";

export function DevKeyIssue({ maxDays }: { maxDays: number }) {
  const [state, act] = useActionState(issueDevKeyAction, null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => setHidden(false), [state?.at]);
  return state?.token && !hidden ? (
    <div className="space-y-1 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
      <b className="block select-all break-all font-mono">{state.token}</b>
      <span className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
        지금 한 번만 보입니다. 작업 환경 설정의 Network secrets에 붙여 넣으세요(대화창에는 붙여 넣지 마세요).
        <button type="button" className="rounded border border-[var(--line-strong)] px-2 py-0.5" onClick={() => setHidden(true)}>
          다 옮겼으니 가리기
        </button>
      </span>
    </div>
  ) : (
    <form action={act} className="space-y-2">
      <TextField help="server.devLabel" name="label" defaultValue="Claude" required />
      <NumberField help="server.devDays" name="days" defaultValue={365} unit="일" min={1} max={maxDays} required />
      <PasswordField help="server.devPassword" name="appPassword" required autoComplete="current-password" />
      {state?.error && <p className="text-sm text-[var(--danger)]">{state.error}</p>}
      <SubmitButton variant="secondary">열쇠 발급</SubmitButton>
    </form>
  );
}
