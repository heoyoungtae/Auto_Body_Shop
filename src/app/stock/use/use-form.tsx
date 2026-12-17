"use client";
// 자재 사용 기록 한 줄 양식(대표 2026-12-17 '화면정리정돈'): 칸마다 이름 상자·? 대신 이름은 칸 앞 흐린 글(마우스를 올리면 설명),
// 쓴 양 옆에 고른 자재의 단위, 남은 양보다 많으면 칸 옆에 바로 알림(막지는 않음 — 서버가 쓸 수 있는 양을 다시 본다).
// PC 는 자재·쓴 양·수리 건·메모·단추가 한 줄, 휴대폰은 자재 / 쓴 양 / 수리 건 / 메모 / 단추로 흐른다.
import { useState } from "react";
import { AssistForm } from "../../_assist";
import { InlineNumber, InlineSelect, InlineText } from "../../_input";
import { SubmitButton } from "../../_submit";

export type UseItem = { id: string; label: string; qty: number; unit: string };
type Opt = { value: string; label: string };

/** 휴대폰에서 이름 폭을 맞춰 칸 왼쪽 끝을 가지런히 */
const lab = "w-14 sm:w-auto";

export function StockUseForm({ formId, action, back, items, ros, item, ro }: { formId: string; action: (f: FormData) => void | Promise<void>; back: string; items: UseItem[]; ros: Opt[]; item?: string; ro?: string }) {
  const [itemId, setItemId] = useState(item ?? "");
  const [qty, setQty] = useState<number | null>(1);
  const cur = items.find((i) => i.id === itemId);
  const over = cur != null && qty != null && qty > cur.qty;
  return (
    <AssistForm id={formId} action={action} className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <input type="hidden" name="intent" value="use" />
      <input type="hidden" name="back" value={back} />
      <div className="flex min-w-0 basis-full lg:basis-auto lg:flex-[2_1_22rem]">
        <InlineSelect help="st.item" name="itemId" required grow labelClass={lab} defaultValue={item ?? ""} placeholder="자재 고르기" options={items.map((i) => ({ value: i.id, label: i.label }))} onPick={setItemId} />
      </div>
      <div className="flex basis-full sm:basis-auto">
        <InlineNumber
          help="st.qty"
          name="qty"
          required
          min={1}
          defaultValue={1}
          labelClass={lab}
          unit={cur?.unit}
          onValue={setQty}
          after={over && <span className="text-xs font-medium text-[var(--warn)]">남은 {cur.qty.toLocaleString("ko-KR")}{cur.unit}보다 많음</span>}
        />
      </div>
      <div className="flex min-w-0 basis-full sm:basis-auto sm:flex-[1_1_16rem]">
        <InlineSelect help="st.roId" name="repairOrderId" grow labelClass={lab} defaultValue={ro ?? ""} placeholder="공용(수리 건 없음)" options={ros} />
      </div>
      <div className="flex min-w-0 basis-full sm:basis-auto sm:flex-[1_1_16rem]">
        <InlineText help="st.useNote" name="useNote" grow labelClass={lab} placeholder="후드 도장" />
      </div>
      <div className="basis-full sm:basis-auto">
        <SubmitButton full>사용 기록</SubmitButton>
      </div>
    </AssistForm>
  );
}
