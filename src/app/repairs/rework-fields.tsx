"use client";
// 보증 재작업 칸 묶음(대표 2026-12-07): 입고 전 확인과 수리 건 화면이 같이 쓴다.
// 고르기(보증 아님·전부 보증·일부 보증) → 지난 수리 건 → 재접수 까닭(들은 방법·들은 사람·내용). 까닭은 비워도 된다(할 일로 남음).
import { RadioRow, SelectField, TextAreaField, TextField } from "../_input";
import { REWORK_MODES, REWORK_VIA } from "@/modules/repair/rework-rules";

export type ReworkDefaults = { mode?: string; priorRoId?: string | null; reason?: string | null; via?: string | null; from?: string | null };

export function ReworkFields({ priors, d = {}, withNone }: { priors: { value: string; label: string }[]; d?: ReworkDefaults; withNone?: boolean }) {
  const modes = [
    ...(withNone ? [{ value: "none", label: "보증 아님(새 유상 주문)" }] : []),
    { value: "all", label: REWORK_MODES.all, tone: "warn" as const },
    { value: "part", label: REWORK_MODES.part },
  ];
  return (
    <div className="space-y-2">
      <RadioRow help="rw.mode" name="rw_mode" options={modes} defaultValue={d.mode ?? (withNone ? "none" : "all")} required />
      <SelectField help="rw.prior" name="rw_prior" options={priors} defaultValue={d.priorRoId ?? priors[0]?.value ?? ""} placeholder="지난 수리 건 없음·모름" />
      <div className="grid gap-2 sm:grid-cols-2">
        <SelectField help="rw.via" name="rw_via" options={Object.entries(REWORK_VIA).map(([value, label]) => ({ value, label }))} defaultValue={d.via ?? ""} placeholder="아직 못 들음" />
        <TextField help="rw.from" name="rw_from" defaultValue={d.from ?? ""} maxLength={40} />
      </div>
      <TextAreaField help="rw.reason" name="rw_reason" defaultValue={d.reason ?? ""} rows={2} />
    </div>
  );
}

