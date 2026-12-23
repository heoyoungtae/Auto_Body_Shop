"use client";
// 사업주 지난 이력 한 줄 고치기(대표 2026-12-23 "가능하도록 하되 까다로운 조건"): 대표만·까닭·비밀번호, 고치기 전에 바뀌는 달과 금액을 미리 보여 준다
import { useState } from "react";
import { SubmitButton } from "../../_submit";
import { editOwnerPastAction } from "./actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const addM = (ym: string, d: number) => {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const box = "h-9 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm";

export function OwnerPastForm({ row, prev, next }: { row: { from: string; amount: number }; prev: { from: string; amount: number } | null; next: { from: string } }) {
  const [from, setFrom] = useState(row.from);
  const [amt, setAmt] = useState(row.amount.toLocaleString("ko-KR"));
  const n = Number(amt.replace(/[^\d]/g, "")) || 0;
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
        <label className="flex items-center gap-1.5">
          <span className="text-[var(--muted)]">적용 시작 달</span>
          <input name="from" type="month" required value={from} min={min} max={max} onChange={(e) => setFrom(e.target.value)} onClick={(e) => e.currentTarget.showPicker?.()} className={`${box} w-[9.5rem]`} />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="text-[var(--muted)]">월 금액</span>
          <input name="amt" inputMode="numeric" required value={amt} onChange={(e) => { const d = e.target.value.replace(/[^\d]/g, ""); setAmt(d ? Number(d).toLocaleString("ko-KR") : ""); }} className={`${box} w-32 text-right tabular-nums`} />
          원
        </label>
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
      <label className="block">
        <span className="text-[var(--muted)]">고치는 까닭(5자 이상)</span>
        <input name="reason" required minLength={5} maxLength={200} className={`${box} mt-1 w-full`} />
      </label>
      <label className="flex flex-wrap items-center gap-1.5">
        <span className="text-[var(--muted)]">대표 앱 비밀번호</span>
        <input name="password" type="password" required autoComplete="current-password" className={`${box} w-48`} />
      </label>
      <SubmitButton disabled={!ok || !lines.length}>지난 이력 고치기</SubmitButton>
    </form>
  );
}
