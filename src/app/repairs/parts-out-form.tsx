"use client";
// 부품대기 먼저 출고 양식(대표 2026-12-10 정돈 시안2): 기다리는 부품은 승인 견적 부품 줄에서 고르기(딱지: 도착·발주함·미발주, 입고됨은 막음),
// 일반 고객은 받을 돈·받은 방법 한 줄, 가져간 사람·구역 칸과 '먼저 출고' 단추 한 줄.
import { useState } from "react";
import { BareSuggest, BareText, ChipCheck, ChipRadio, MiniSelect } from "../_input";
import { SubmitButton } from "../_submit";
import { sendOutAction } from "./parts-out-actions";

export type PartOpt = { id: string; name: string; tag: string; state: string };
const PAY = [
  { value: "card", label: "카드" },
  { value: "cash", label: "현금" },
  { value: "transfer", label: "이체" },
  { value: "receivable", label: "미수" },
];

export function PartsOutForm({ roId, parts, receivers, general, remain, receiptKinds }: { roId: string; parts: PartOpt[]; receivers: string[]; general: boolean; remain: number; receiptKinds: { value: string; label: string }[] }) {
  const [pay, setPay] = useState("");
  const cashLike = pay === "cash" || pay === "transfer";
  return (
    <form action={sendOutAction} className="space-y-2">
      <input type="hidden" name="roId" value={roId} />
      {parts.length ? (
        <ChipCheck help="pout.parts" name="line" options={parts.map((p) => ({ value: p.id, label: p.name, tag: p.tag, checked: p.state !== "in", disabled: p.state === "in" }))} />
      ) : (
        <div className="flex">
          <BareText help="pout.note" name="note" required />
        </div>
      )}
      {general && (
        <ChipRadio
          help="pout.pay"
          name="payMethod"
          required
          options={PAY}
          onPick={setPay}
          after={
            <>
              <span className="text-sm">
                받을 돈 <b className="tabular-nums">{remain.toLocaleString("ko-KR")}원</b>
              </span>
              {cashLike && <MiniSelect help="pout.receiptKind" name="receiptKind" defaultValue="cash_receipt" options={receiptKinds} />}
              {cashLike && <BareText help="pout.receiptNo" name="receiptNo" className="max-w-40" />}
            </>
          }
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <BareSuggest help="pout.receiver" name="receiver" options={receivers} />
        <SubmitButton variant="secondary" small>
          ⏏ 먼저 출고
        </SubmitButton>
      </div>
    </form>
  );
}
