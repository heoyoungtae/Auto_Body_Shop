"use client";
// 사업주 지난 이력 한 줄 고치기(대표 2026-12-23 "가능하도록 하되 까다로운 조건"): 대표만·까닭·비밀번호, 고치기 전에 바뀌는 달과 금액을 미리 보여 준다
import { useState } from "react";
import { InlineAmount, InlineMonth, InlineText, PasswordField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { editOwnerPastAction } from "./actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const addM = (ym: string, d: number) => {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

export function OwnerPastForm({ row, prev, next }: { row: { from: string; amount: number }; prev: { from: string; amount: number } | null; next: { from: string } }) {
  const [from, setFrom] = useState(row.from);
  const [n, setN] = useState(row.amount);
  const min = prev ? addM(prev.from, 1) : undefined;
  const max = addM(next.from, -1);
  const ok = /^\d{4}-\d{2}$/.test(from) && (!min || from >= min) && from <= max;
  // 바뀌는 달: 옛 범위와 새 범위를 합친 달마다 옛 값 → 새 값
  const lo = from < row.from ? from : row.from;
  const lines: string[] = [];
  if (ok && (from !== row.from || n !== row.amount)) {
    if (from > row.from) lines.push(`${row.from} ~ ${addM(from, -1)}: 월 ${won(row.amount)} → ${prev ? `월 ${won(prev.amount)}(앞 줄)` : "분석용 금액 없음"}`);
    if (from < row.from) lines.push(`${from} ~ ${addM(row.from, -1)}: 월 ${won(prev!.amount)}(앞 줄) → 월 ${won(n)}`);
    if (n !== row.amount) lines.push(`${from > row.from ? from : row.from} ~ ${max}: 월 ${won(row.amount)} → 월 ${won(n)}`);
  }
  return (
    <form action={editOwnerPastAction} className="mt-2 space-y-2 rounded-md bg-[var(--surface-2)] p-2 text-sm">
      <input type="hidden" name="orig" value={row.from} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <InlineMonth help="pb.ownerFrom" name="from" label="적용 시작 달" required defaultValue={row.from} min={min} max={max} onValue={setFrom} />
        <InlineAmount help="pb.ownerPay" name="amt" label="월 금액" required defaultValue={row.amount} onValue={(v) => setN(v ?? 0)} />
      </div>
      <p className="text-xs text-[var(--muted)]">옮길 수 있는 달: {min ?? "처음"} ~ {max}</p>
      {!ok ? (
        <p className="text-xs text-[var(--danger)]">적용 시작 달은 {min ? `${min}부터 ` : ""}{max}까지만 고를 수 있습니다</p>
      ) : lines.length ? (
        <div className="rounded border border-[var(--warn)] p-2 text-xs">
          <b>바뀌는 작업시간 분석 인건비(대표 몫)</b>
          <ul className="mt-1 list-disc pl-4">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="mt-1 text-[var(--muted)]">진행 중인 달은 오늘까지 날 수 비율로 줄여 씁니다. 변경 범위: {lo} ~ {max}</p>
        </div>
      ) : (
        <p className="text-xs text-[var(--muted)]">바뀐 것이 없습니다</p>
      )}
      <InlineText help="pb.ownerReason" name="reason" required grow />
      <PasswordField help="pb.ownerPassword" name="password" required autoComplete="current-password" />
      <SubmitButton disabled={!ok || !lines.length}>지난 이력 고치기</SubmitButton>
    </form>
  );
}
