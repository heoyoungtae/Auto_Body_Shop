"use client";
// 지급 결의 때 세금계산서 대조(대표 2027-01-02 "결제시 세금계산서와 대조하는 기능, 매입할인도 처리").
// 공급가·부가세는 세금계산서 금액(실제 낼 돈)을 적는다. 고른 외상(공급가·부가세)과 바로 견주고,
// 세금계산서가 적으면 그 차이를 매입할인으로 적는 칸이 열린다(낼 돈 + 매입할인 = 외상 합계).
import { useRef, useState, type FormEvent } from "react";
import { NumberField, TextField } from "../../../_input";
import { josa } from "@/modules/platform/josa";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

type Read = { approvalNo: string | null; on: string | null; supplyWon: number; vatWon: number; totalWon: number; sellerName: string | null };

/** 바깥 칸(증빙 종류·번호·날짜)에 값 넣기: 칸이 스스로 바뀐 줄 알게 input·change 를 보낸다 */
function setField(form: HTMLFormElement | null, name: string, value: string) {
  const el = form?.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
  if (!el || !value) return;
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

export function SettleInvoice({ ourSupply, ourVat, from, supplierId }: { ourSupply: number; ourVat: number; from?: string; supplierId?: string }) {
  const [bill, setBill] = useState({ supply: ourSupply, vat: ourVat });
  // 파일에서 읽은 값(칸을 새로 그려 넣음)
  const [got, setGot] = useState<{ n: number; supply: number; vat: number; from: string } | null>(null);
  const [picks, setPicks] = useState<Read[] | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const apply = (x: Read) => {
    const form = box.current?.closest("form") ?? null;
    setGot((g) => ({ n: (g?.n ?? 0) + 1, supply: x.supplyWon, vat: x.vatWon, from: "세금계산서 파일" }));
    setBill({ supply: x.supplyWon, vat: x.vatWon });
    setPicks(null);
    setField(form, "evidenceKind", "tax_invoice");
    setField(form, "evidenceNo", x.approvalNo ?? "");
    setField(form, "evidenceOn", x.on ?? "");
    setMsg({ tone: "ok", text: `읽음: ${x.sellerName ?? "업체"} ${x.on ?? ""} 공급가 ${won(x.supplyWon)} · 부가세 ${won(x.vatWon)}${x.approvalNo ? ` · 승인번호 ${x.approvalNo}` : ""}` });
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    setPicks(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("supplierId", supplierId ?? "");
      fd.set("target", String(ourSupply + ourVat));
      const r = (await (await fetch("/api/tax-invoice-read", { method: "POST", body: fd })).json()) as { ok: boolean; error?: string; items?: Read[]; other?: boolean };
      if (!r.ok || !r.items?.length) setMsg({ tone: "warn", text: r.error ?? "세금계산서를 찾지 못했습니다" });
      else if (r.items.length === 1 && !r.other) apply(r.items[0]);
      else {
        setPicks(r.items);
        setMsg({ tone: "warn", text: r.other ? "이 업체 사업자번호와 같은 세금계산서가 없습니다. 맞는 것을 골라 주세요" : `세금계산서가 ${r.items.length}장 있습니다. 이번 결의의 것을 골라 주세요(금액이 가까운 것부터)` });
      }
    } catch {
      setMsg({ tone: "warn", text: "파일을 읽지 못했습니다. 금액을 손으로 적어도 됩니다" });
    } finally {
      setBusy(false);
    }
  };
  const total = ourSupply + ourVat;
  const pay = bill.supply + bill.vat;
  const gap = total - pay;
  // 숨은 칸(쉼표 뺀 값)은 입력 직후 바뀌므로 한 박자 뒤에 읽는다
  const read = (e: FormEvent<HTMLDivElement>) => {
    const f = (e.target as HTMLElement).closest("form");
    setTimeout(() => {
      const v = (k: string) => Number(((f?.elements.namedItem(k) as HTMLInputElement | null)?.value ?? "").replace(/[^\d]/g, "")) || 0;
      setBill({ supply: v("supplyWon"), vat: v("vatWon") });
    }, 0);
  };
  return (
    <div ref={box} className="contents" onInput={read} onChange={read}>
      <div className="md:col-span-2" data-help="exp.invoiceFile">
        <label className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--line)] px-3 py-1.5 text-sm ${busy ? "opacity-60" : ""}`}>
          {busy ? "읽는 중…" : "세금계산서 파일 읽기"}
          <input type="file" data-assist="upload" className="hidden" accept=".xml,.xls,.xlsx,.csv,text/xml,application/xml" disabled={busy} onChange={(e) => { void readFile(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
        </label>
        <span className="ml-2 text-xs text-[var(--muted)]">홈택스 매입 목록 엑셀이나 전자세금계산서 XML</span>
        {msg && <p className={`mt-1 text-xs ${msg.tone === "ok" ? "text-[var(--ok)]" : "text-[var(--warn)]"}`}>{msg.text}</p>}
        {picks && (
          <ul className="mt-1 space-y-1 text-xs">
            {picks.map((x, i) => (
              <li key={`${x.approvalNo ?? ""}${i}`}>
                <button type="button" className="w-full rounded border border-[var(--line)] px-2 py-1 text-left tabular-nums hover:bg-[var(--zebra)]" onClick={() => apply(x)}>
                  {x.on ?? "-"} · {x.sellerName ?? "업체"} · 공급가 {won(x.supplyWon)} · 부가세 {won(x.vatWon)} · 합계 <b>{won(x.totalWon)}</b>
                  {x.approvalNo ? <span className="text-[var(--muted)]"> · {x.approvalNo}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <NumberField key={`s${got?.n ?? 0}`} help="exp.supplyWon" name="supplyWon" label="공급가(세금계산서)" required unit="원" min={1} defaultValue={got?.supply ?? ourSupply} from={got?.from ?? from} />
      <NumberField key={`v${got?.n ?? 0}`} help="exp.vatWon" name="vatWon" label="부가세(세금계산서)" unit="원" min={0} defaultValue={got?.vat ?? ourVat} from={got?.from ?? from} />
      <div className="rounded-md border border-[var(--line)] px-3 py-2 text-xs md:col-span-2">
        <div className="grid grid-cols-[auto_1fr_1fr_1fr] gap-x-3 gap-y-0.5 tabular-nums">
          <span />
          <span className="text-right text-[var(--muted)]">공급가</span>
          <span className="text-right text-[var(--muted)]">부가세</span>
          <span className="text-right text-[var(--muted)]">합계</span>
          <span>고른 외상</span>
          <span className="text-right">{won(ourSupply)}</span>
          <span className="text-right">{won(ourVat)}</span>
          <span className="text-right">{won(total)}</span>
          <span>세금계산서</span>
          <span className="text-right">{won(bill.supply)}</span>
          <span className="text-right">{won(bill.vat)}</span>
          <span className="text-right font-semibold">{won(pay)}</span>
        </div>
        <p className={`mt-1 ${gap === 0 ? "text-[var(--ok)]" : "font-medium text-[var(--warn)]"}`}>
          {gap === 0
            ? "✓ 세금계산서와 외상이 같습니다"
            : gap > 0
              ? `세금계산서가 ${won(gap)} 적습니다. 업체가 깎아 준 것이면 아래 매입할인에 적고, 단가가 틀린 것이면 입고한 줄의 단가를 먼저 바로잡으세요.`
              : `세금계산서가 ${won(-gap)} 많습니다. 빠진 매입이 있는지 업체에 확인하세요(이대로는 올라가지 않습니다).`}
        </p>
      </div>
      {gap > 0 && (
        <>
          <NumberField key={gap} help="exp.discountWon" name="discountWon" unit="원" min={0} defaultValue={gap} />
          <TextField help="exp.discountNote" name="discountNote" required />
        </>
      )}
      {gap > 0 && <p className="text-xs text-[var(--muted)] md:col-span-2">낼 돈 {won(pay)} + 매입할인 = 고른 외상 {won(total)}{josa(won(total), "이")} 되어야 올라갑니다.</p>}
    </div>
  );
}
