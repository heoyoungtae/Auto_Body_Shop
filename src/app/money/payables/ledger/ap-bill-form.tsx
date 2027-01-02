"use client";
// 받은 청구서 대조 한 입고월의 입력(대표 2026-12-16 "화면 정리정돈"): 매입 건은 한 줄씩 표처럼, 고른 금액은 바로 합계,
// 번호·청구일 한 줄, 청구 금액 옆에 고른 금액과 같음·차이, 금액 차이 까닭은 다를 때만, 증빙 붙이기와 대조 확인 단추는 한 줄.
import { useState } from "react";
import { InlineAmount, InlineDate, InlineText } from "../../../_input";
import { SubmitButton } from "../../../_submit";
import { EvidenceFiles } from "../../evidence-files";
import { checkApBillAction } from "../actions";
import { BillLineCheck } from "./bill-line-check";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
// 휴대폰에서 칸 이름 폭을 맞춰 가지런하게. 넓은 화면의 청구일은 번호 옆(두 번째 자리)이라 맞추지 않음
const lab = "w-[4.6rem]";
const lab2 = "w-[4.6rem] sm:w-auto";

export type ApBillItem = { id: string; on: string; no: string; kind: string; invoiceNo?: string | null; amount: number };

export function ApBillForm({ supplierId, items, today }: { supplierId: string; items: ApBillItem[]; today: string }) {
  const [on, setOn] = useState<string[]>(items.map((x) => x.id));
  const [amt, setAmt] = useState<number | null>(null);
  const [disc, setDisc] = useState<number | null>(null);
  // 청구서 파일에서 읽은 합계를 청구 금액 칸에(칸을 새로 그림)
  const [fill, setFill] = useState<{ n: number; won: number } | null>(null);
  const sum = items.filter((x) => on.includes(x.id)).reduce((s, x) => s + x.amount, 0);
  const all = on.length === items.length;
  // 할인 칸은 청구 금액이 바뀌면 처음 값(차이)으로 다시 열린다. 손대기 전에는 그 처음 값을 쓴다
  const dc = disc ?? (amt != null && amt < sum ? sum - amt : 0);
  const net = dc ? sum - dc : null;
  return (
    <form action={checkApBillAction} className="mt-2 space-y-2">
      <input type="hidden" name="supplierId" value={supplierId} />
      <div role="group" aria-label="청구서에 든 매입 건" data-help="apbill.items" className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)] text-sm">
        <label className="flex h-8 cursor-pointer items-center gap-2 px-2.5 text-xs text-[var(--muted)]">
          <input type="checkbox" data-assist="group" checked={all} onChange={() => setOn(all ? [] : items.map((x) => x.id))} className="size-4" />
          청구서에 든 매입 건 · 모두 {all ? "빼기" : "고르기"}
        </label>
        {items.map((x) => (
          <label key={x.id} className="flex min-h-9 cursor-pointer items-center gap-2 px-2.5 py-1 has-[:checked]:bg-[var(--accent-soft)]">
            <input
              type="checkbox"
              data-assist="group"
              name="p"
              value={x.id}
              checked={on.includes(x.id)}
              onChange={(e) => setOn((p) => (e.target.checked ? [...p, x.id] : p.filter((v) => v !== x.id)))}
              className="size-4 shrink-0"
            />
            <span className="w-11 shrink-0 tabular-nums text-[var(--muted)]">{x.on.slice(5)}</span>
            <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-1">
              <span className="truncate">{x.no}</span>
              <span className="truncate text-xs text-[var(--muted)]">
                <span className="hidden sm:inline">· </span>
                {x.kind}
                {x.invoiceNo ? ` · 계산서 ${x.invoiceNo}` : ""}
              </span>
            </span>
            <span className="shrink-0 tabular-nums">{won(x.amount)}</span>
          </label>
        ))}
        <div className="flex h-9 items-center justify-between px-2.5 font-semibold">
          <span>
            고른 금액 <span className="font-normal text-[var(--muted)]">({on.length}/{items.length})</span>
          </span>
          <span className="tabular-nums">{won(sum)}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <InlineText help="apbill.no" name="billNo" label="청구서 번호" placeholder="없으면 비움" labelClass={lab} />
        <InlineDate help="apbill.on" name="billedOn" required defaultValue={today} max={today} labelClass={lab2} />
      </div>
      <BillLineCheck
        supplierId={supplierId}
        picked={on}
        onTotal={(w) => {
          setFill((f) => ({ n: (f?.n ?? 0) + 1, won: w }));
          setAmt(w);
          setDisc(null);
        }}
      />
      <InlineAmount key={`a${fill?.n ?? 0}`} help="apbill.amount" name="amountWon" label="청구 금액" required placeholder="청구서 합계" compare={sum} defaultValue={fill?.won} onValue={(n) => { setAmt(n); setDisc(null); }} labelClass={lab} />
      {amt != null && (
        // 매입할인(대표 2027-01-02): 청구 금액이 적으면 처음 값 = 차이. 세금계산서는 할인을 뺀 금액으로 나온다
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <InlineAmount key={Math.max(0, sum - amt)} help="apbill.discount" name="discountWon" label="매입할인" placeholder="없으면 비움" defaultValue={amt < sum ? sum - amt : undefined} onValue={setDisc} labelClass={lab} />
          {net != null && <span className="text-xs text-[var(--muted)]">할인 뒤 외상·세금계산서 {won(net)}</span>}
        </div>
      )}
      {amt != null && (amt !== sum || dc > 0) && (
        <InlineText help="apbill.note" name="diffNote" label={dc > 0 ? "할인·차이 까닭" : "차이 까닭"} required grow placeholder={dc > 0 ? "예: 12월 거래 할인" : "예: 반품 1건 빠짐"} labelClass={lab} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <EvidenceFiles bare help="apbill.files" pickLabel="+ 업체 청구서 사진·PDF 붙이기" />
        <SubmitButton>대조 확인</SubmitButton>
      </div>
    </form>
  );
}
