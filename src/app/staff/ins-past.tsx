"use client";
// 4대보험 신고 보수 지난 이력 한 줄 고치기(대표 2026-12-23 "사업주와 같은 방식으로"): 대표만·까닭·비밀번호,
// 고치기 전에 바뀌는 달과 금액을 미리 보여 준다(설정 › 인사 기준 › 사업주 지난 이력 고치기와 같은 모양)
import { useState } from "react";
import { InlineAmount, InlineMonth, InlineText, PasswordField } from "../_input";
import { SubmitButton } from "../_submit";
import { editInsPastAction } from "./actions";

type Row = { from: string; pension: number | null; health: number | null };
const won = (n: number | null) => (n == null ? "앞 줄 값" : `${n.toLocaleString("ko-KR")}원`);
const two = (r: { pension: number | null; health: number | null }) => `국민연금 ${won(r.pension)} · 건강보험 ${won(r.health)}`;
const addM = (ym: string, d: number) => {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

export function InsPastForm({ userId, row, prev, next }: { userId: string; row: Row; prev: Row | null; next: { from: string } }) {
  const [from, setFrom] = useState(row.from);
  const [pension, setPension] = useState<number | null>(row.pension);
  const [health, setHealth] = useState<number | null>(row.health);
  const min = prev ? addM(prev.from, 1) : undefined;
  const max = addM(next.from, -1);
  const ok = /^\d{4}-\d{2}$/.test(from) && (!min || from >= min) && from <= max && (pension != null || health != null);
  const changed = pension !== row.pension || health !== row.health;
  const lines: string[] = [];
  if (ok && (from !== row.from || changed)) {
    if (from > row.from) lines.push(`${row.from} ~ ${addM(from, -1)}: ${two(row)} → ${prev ? `${two(prev)}(앞 줄)` : "신고 보수 없음(그 달 과세 보수로 계산)"}`);
    if (from < row.from) lines.push(`${from} ~ ${addM(row.from, -1)}: ${prev ? two(prev) : "신고 보수 없음"}(앞 줄) → ${two({ pension, health })}`);
    if (changed) lines.push(`${from > row.from ? from : row.from} ~ ${max}: ${two(row)} → ${two({ pension, health })}`);
  }
  return (
    <form action={editInsPastAction} className="mt-2 space-y-2 rounded-md bg-[var(--surface-2)] p-2 text-sm">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="orig" value={row.from} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <InlineMonth help="staff.insFrom" name="insFrom" label="적용 시작 달" required defaultValue={row.from} min={min} max={max} onValue={setFrom} />
        <InlineAmount help="staff.insPension" name="insPension" label="국민연금" defaultValue={row.pension ?? undefined} onValue={setPension} narrow />
        <InlineAmount help="staff.insHealth" name="insHealth" label="건강보험" defaultValue={row.health ?? undefined} onValue={setHealth} narrow />
      </div>
      <p className="text-xs text-[var(--muted)]">옮길 수 있는 달: {min ?? "처음"} ~ {max}</p>
      {!ok ? (
        <p className="text-xs text-[var(--danger)]">{pension == null && health == null ? "국민연금이나 건강보험 금액을 적어 주세요" : `적용 시작 달은 ${min ? `${min}부터 ` : ""}${max}까지만 고를 수 있습니다`}</p>
      ) : lines.length ? (
        <div className="rounded border border-[var(--warn)] p-2 text-xs">
          <b>바뀌는 신고 보수</b>
          <ul className="mt-1 list-disc pl-4">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="mt-1 text-[var(--muted)]">이미 확정한 급여대장은 그대로입니다. 계산 중인 달은 '다시 계산'부터 이 값을 씁니다.</p>
        </div>
      ) : (
        <p className="text-xs text-[var(--muted)]">바뀐 것이 없습니다</p>
      )}
      <InlineText help="staff.insReason" name="reason" required grow />
      <PasswordField help="staff.insPassword" name="password" required autoComplete="current-password" />
      <SubmitButton disabled={!ok || !lines.length}>지난 이력 고치기</SubmitButton>
    </form>
  );
}
