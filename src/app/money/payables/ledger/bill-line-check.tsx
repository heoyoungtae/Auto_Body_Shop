"use client";
// 받은 청구서 대조: 업체 청구서(거래 내역) 엑셀을 올려 고른 매입 건과 줄마다 맞춰 보기(대표 2027-01-02).
// 같음·금액 다름·앱에만·청구서에만. 금액 다름은 '청구서대로'로 입고한 줄의 단가를 바로잡는다(외상·재고·단가표 함께).
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MATCH_LABEL, type MatchRow, type MatchState } from "@/modules/money/bill-match";
import { fixPriceFromBill } from "../../../purchases/price-fix-actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const TONE: Record<MatchState, string> = { same: "text-[var(--ok)]", price: "text-[var(--warn)]", app_only: "text-[var(--danger)]", bill_only: "text-[var(--danger)]" };
type Res = { rows: MatchRow[]; billSupply: number; billVat: number | null; billTotal: number | null; appSupply: number; skipped: number; cancelled: number };

export function BillLineCheck({ supplierId, picked, onTotal }: { supplierId: string; picked: string[]; /** 청구서 합계(부가세 포함)를 청구 금액 칸에 */ onTotal: (won: number) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const read = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setRes(null);
    setDone({});
    try {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("supplierId", supplierId);
      for (const p of picked) fd.append("p", p);
      const r = (await (await fetch("/api/ap-bill-read", { method: "POST", body: fd })).json()) as { ok: boolean; error?: string } & Partial<Res>;
      if (!r.ok || !r.rows) setErr(r.error ?? "파일을 읽지 못했습니다");
      else {
        setRes(r as Res);
        onTotal(r.billTotal ?? r.billSupply! + (r.billVat ?? Math.round(r.billSupply! * 0.1)));
      }
    } catch {
      setErr("파일을 읽지 못했습니다");
    } finally {
      setBusy(false);
    }
  };
  const fix = async (r: MatchRow) => {
    if (!r.app?.lineId || r.billUnit == null) return;
    const out = await fixPriceFromBill(r.app.lineId, r.billUnit);
    setDone((d) => ({ ...d, [r.app!.id]: out.ok ? `✓ ${out.msg}` : out.msg }));
    if (out.ok) router.refresh();
  };
  const count = (s: MatchState) => res?.rows.filter((r) => r.state === s).length ?? 0;
  return (
    <div data-help="apbill.file" className="space-y-1 text-sm">
      <label className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--line)] px-3 py-1.5 ${busy ? "opacity-60" : ""}`}>
        {busy ? "읽는 중…" : "청구서 파일로 줄마다 맞춰 보기"}
        <input type="file" data-assist="upload" className="hidden" accept=".xls,.xlsx,.csv,.pdf,application/pdf" disabled={busy} onChange={(e) => { void read(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
      </label>
      {err && <p className="text-xs text-[var(--warn)]">{err}</p>}
      {res && (
        <div className="rounded-md border border-[var(--line)]">
          <p className="px-2.5 py-1.5 text-xs">
            같음 {count("same")} · <span className={TONE.price}>금액 다름 {count("price")}</span> · <span className={TONE.app_only}>앱에만 {count("app_only")}</span> · <span className={TONE.bill_only}>청구서에만 {count("bill_only")}</span>
            <span className="text-[var(--muted)]"> · 공급가 청구서 {won(res.billSupply)} / 앱 {won(res.appSupply)}</span>
          </p>
          <div className="max-h-96 overflow-auto">
            <table className="zebra w-full text-xs tabular-nums">
              <thead className="sticky top-0 bg-[var(--bg)] text-[var(--muted)]">
                <tr>
                  <th className="px-2 text-left">날짜</th>
                  <th className="px-2 text-left">품명</th>
                  <th className="px-2 text-right">수량</th>
                  <th className="px-2 text-right">앱 단가</th>
                  <th className="px-2 text-right">청구서 단가</th>
                  <th className="px-2 text-left">결과</th>
                </tr>
              </thead>
              <tbody>
                {res.rows
                  .filter((r) => r.state !== "same")
                  .concat(res.rows.filter((r) => r.state === "same"))
                  .map((r, i) => (
                    <tr key={`${r.app?.id ?? "b"}${i}`}>
                      <td className="whitespace-nowrap px-2">{(r.app?.on ?? r.bill?.on ?? "").slice(5)}</td>
                      <td className="px-2">
                        {r.app?.name ?? r.bill?.name}
                        {r.app && r.bill && r.app.name !== r.bill.name && <span className="text-[var(--muted)]"> · 청구서 {r.bill.name}</span>}
                        {r.app && <span className="text-[var(--muted)]"> · {r.app.docNo}</span>}
                        {(r.app?.plate ?? r.bill?.plate) && <span className="text-[var(--muted)]"> · {r.app?.plate ?? r.bill?.plate}</span>}
                      </td>
                      <td className="px-2 text-right">{r.app?.qty ?? r.bill?.qty}</td>
                      <td className="px-2 text-right">{r.app ? won(r.app.unitWon) : "-"}</td>
                      <td className="px-2 text-right">{r.bill ? won(r.bill.unitWon) : "-"}</td>
                      <td className={`px-2 ${TONE[r.state]}`}>
                        {MATCH_LABEL[r.state]}
                        {r.note && <span className="text-[var(--muted)]"> · {r.note}</span>}
                        {r.state === "price" && r.app?.lineId && r.billUnit != null && !r.note?.startsWith("수량") && !done[r.app.id] && (
                          <button type="button" className="ml-1 rounded border border-[var(--line)] px-1.5 text-[var(--accent)]" onClick={() => void fix(r)} title={`단가를 ${won(r.billUnit)}(공급가)로 바로잡기`}>
                            청구서대로
                          </button>
                        )}
                        {r.app && done[r.app.id] && <span className="block text-[var(--muted)]">{done[r.app.id]}</span>}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {res.skipped > 0 && <p className="px-2.5 py-1 text-xs text-[var(--muted)]">반품·수량 없음 등 읽지 않은 줄 {res.skipped}개</p>}
          {res.cancelled > 0 && <p className="px-2.5 py-1 text-xs text-[var(--muted)]">팔고 바로 반품해 서로 지운 청구서 줄 {res.cancelled}개(판매·반품 짝)</p>}
          {Object.values(done).some((v) => v.startsWith("✓")) && <p className="px-2.5 py-1 text-xs text-[var(--muted)]">바로잡은 금액으로 위 매입 건이 다시 그려졌습니다. 고른 건을 확인하고 파일을 다시 올려 맞춰 보세요.</p>}
        </div>
      )}
    </div>
  );
}
