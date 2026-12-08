"use client";
// 견적 판금 줄의 판금 단계(경·중·심) 고르기(대표 2026-12-09). 고르면 바로 저장되어 금액이 바뀐다. 심은 범위 안 금액을 적고 저장.
import { SelectField, NumberField } from "../_input";
import { SubmitButton } from "../_submit";

export type SheetTierOpt = { k: string; name: string; text: string; signs: string; range: boolean };

export function SheetGradePick({ action, roId, estimateId, lineId, current, won, tiers }: { action: (f: FormData) => void | Promise<void>; roId: string; estimateId: string; lineId: string; current: string; won: number | null; tiers: SheetTierOpt[] }) {
  const cur = tiers.find((t) => t.k === current);
  return (
    <form
      action={action}
      className="mt-1 flex flex-wrap items-end gap-2"
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit();
      }}
    >
      <input type="hidden" name="roId" value={roId} />
      <input type="hidden" name="estimateId" value={estimateId} />
      <input type="hidden" name="intent" value="sheetGrade" />
      <input type="hidden" name="lineId" value={lineId} />
      <div className="w-44">
        <SelectField help="est.sheetGrade" name="sheetGrade" defaultValue={current} options={tiers.map((t) => ({ value: t.k, label: `${t.name} ${t.text}` }))} />
      </div>
      {cur?.range && (
        <>
          <div className="w-36">
            <NumberField help="est.sheetWon" name="sheetWon" unit="원" min={0} max={5_000_000} defaultValue={won} />
          </div>
          <SubmitButton variant="secondary">금액 저장</SubmitButton>
        </>
      )}
    </form>
  );
}
