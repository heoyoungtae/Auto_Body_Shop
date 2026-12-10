"use client";
// 수리 없이 출고 양식(대표 2026-12-10 정돈 시안): 까닭 작은 단추 한 줄('기타'면 옆 칸 켜짐), 업체 확인 칸과 출고 단추 한 줄
import { useState } from "react";
import { BareText, ChipRadio } from "../_input";
import { SubmitButton } from "../_submit";
import { noRepairAction } from "./no-repair-actions";

export function NoRepairForm({ roId, reasons, warn }: { roId: string; reasons: string[]; warn: string }) {
  const [pick, setPick] = useState("");
  const other = pick === "기타";
  return (
    <form action={noRepairAction} className="space-y-2">
      <input type="hidden" name="roId" value={roId} />
      <ChipRadio help="nr.reason" name="pick" required options={reasons} onPick={setPick} after={other ? <BareText help="nr.other" name="other" required className="min-w-32" /> : null} />
      <input type="hidden" name="reason" value={other ? "" : pick} />
      <div className="flex flex-wrap items-center gap-2">
        <BareText help="nr.confirmName" name="confirmName" />
        <SubmitButton variant="danger" small>
          수리 없이 출고
        </SubmitButton>
      </div>
      <p className="text-xs text-[var(--muted)]">거래명세서·청구서에 안 올라감 · 견적·공정·발주 함께 정리{warn ? ` · ⚠ ${warn}` : ""}</p>
    </form>
  );
}
