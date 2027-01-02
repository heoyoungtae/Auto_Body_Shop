"use client";
// 받은 청구서 대조: 업체 청구서(거래 내역) 엑셀을 올려 고른 매입 건과 줄마다 맞춰 보기(대표 2027-01-02).
// 같음·금액 다름·앱에만·청구서에만. 금액 다름은 '청구서대로'로 입고한 줄의 단가를 바로잡는다(외상·재고·단가표 함께).
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MATCH_LABEL, type MatchRow, type MatchState } from "@/modules/money/bill-match";
import type { BillFill, DupGroup, FillPlan } from "@/modules/purchase/bill-fill";
import { HelpButton } from "../../../_help-drawer";
import { fixPriceFromBill } from "../../../purchases/price-fix-actions";
import { splitItemFromBill } from "../../../stock/actions";
import { mergePartItemsAction } from "../actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const TONE: Record<MatchState, string> = { same: "text-[var(--ok)]", price: "text-[var(--warn)]", app_only: "text-[var(--danger)]", bill_only: "text-[var(--danger)]" };
type Res = { rows: MatchRow[]; billSupply: number; billVat: number | null; billTotal: number | null; appSupply: number; skipped: number; cancelled: number; plans: FillPlan[]; dups: DupGroup[] };
/** 줄마다 고른 것: take = 번호 넣기(짐작 줄·번호 여럿인 품목), replace = 품목 번호를 청구서 번호로 바꾸기 */
type Pick = { take?: boolean; replace?: boolean };

/** 대조 확인 때 보낼 것(부품번호는 확실한 짝·고른 줄만, 업체 품명은 확실한 짝·고른 줄) */
function fillOf(p: FillPlan, k: Pick): BillFill | null {
  const take = p.part === "fill" ? (k.take ?? p.sure) : p.part === "hold" && p.note?.startsWith("이 품목") ? !!k.take : false;
  const replace = p.part === "differ" && !!k.replace;
  const name = p.supName && (p.sure || take || replace) ? p.supName : null;
  if (!take && !replace && !name) return null;
  return { itemId: p.itemId, unitWon: p.unitWon, partNo: take || replace ? p.partNo : null, replace, supName: name };
}

export function BillLineCheck({ supplierId, picked, onTotal }: { supplierId: string; picked: string[]; /** 청구서 합계(부가세 포함)를 청구 금액 칸에 */ onTotal: (won: number) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [keepName, setKeepName] = useState<Record<string, string>>({});
  const [merged, setMerged] = useState<Record<string, string>>({});
  const [splitName, setSplitName] = useState<Record<string, string>>({});
  const read = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setRes(null);
    setDone({});
    setPicks({});
    setKeepName({});
    setMerged({});
    setSplitName({});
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
  const planOf = new Map((res?.plans ?? []).map((p) => [p.key, p]));
  const pick = (p: FillPlan, k: Pick) =>
    setPicks((all) => {
      const next = { ...all, [p.key]: { ...all[p.key], ...k } };
      // 번호가 여럿 맞은 품목은 한 줄만 고른다(한 품목에 번호 하나)
      if (k.take) for (const o of res?.plans ?? []) if (o.key !== p.key && o.itemId === p.itemId && o.part === "hold") next[o.key] = { ...next[o.key], take: false };
      return next;
    });
  const differ = (res?.plans ?? []).filter((p) => p.part === "differ" && picks[p.key]?.replace == null);
  const merge = async (g: DupGroup) => {
    const name = keepName[g.partNo] ?? "";
    const out = await mergePartItemsAction(
      g.items.map((i) => i.id),
      name,
      g.partNo,
    );
    setMerged((m) => ({ ...m, [g.partNo]: out.ok ? `✓ ${out.msg}. 파일을 다시 올려 맞춰 보세요` : out.msg }));
    if (out.ok) router.refresh();
  };
  // 한 품목에 번호가 여럿: 이 줄이 다른 부품이면 새 품목으로 나눈다(원래 품목에는 남은 번호 하나를 넣음)
  const split = async (p: FillPlan) => {
    const others = [...new Set((res?.plans ?? []).filter((o) => o.itemId === p.itemId && o.partNo && o.partNo !== p.partNo).map((o) => o.partNo!))];
    const name = splitName[p.key] ?? p.supName ?? `${p.itemName} (${p.partNo})`;
    const out = await splitItemFromBill(p.itemId, [p.key], name, p.partNo ?? "", others.length === 1 ? others[0] : null);
    setMerged((m) => ({ ...m, [p.key]: out.ok ? `✓ ${out.msg}. 파일을 다시 올려 맞춰 보세요` : out.msg }));
    if (out.ok) router.refresh();
  };
  const fillCell = (p: FillPlan | undefined) => {
    if (!p) return null;
    const k = picks[p.key] ?? {};
    const guess = !p.sure && <span className="ml-0.5 rounded bg-[var(--warn)]/15 px-1 text-[var(--warn)]">짐작</span>;
    const name = p.supName && (p.sure || k.take || k.replace) ? <span className="block text-[var(--muted)]">업체 품명 저장</span> : null;
    if (p.part === "same") return <>✓ {p.partNo}{name}</>;
    if (p.part === "fill" || (p.part === "hold" && p.note?.startsWith("이 품목")))
      return (
        <span className="inline-flex flex-wrap items-center gap-1">
          <label className="inline-flex items-center gap-1">
            <input type="checkbox" data-assist="grid" checked={p.part === "fill" ? (k.take ?? p.sure) : !!k.take} onChange={(e) => pick(p, { take: e.currentTarget.checked })} />
            넣기 {p.partNo}
          </label>
          {guess}
          {p.note && <span className="text-[var(--warn)]">{p.note}</span>}
          {name}
          {p.part === "hold" &&
            (merged[p.key] ? (
              <span className="block text-[var(--muted)]">{merged[p.key]}</span>
            ) : (
              <details className="w-full">
                <summary className="cursor-pointer text-[var(--accent)]">다른 부품이면 나누기</summary>
                <span className="mt-1 flex flex-wrap items-center gap-1">
                  새 품목 이름
                  <input data-assist="grid" className="w-56 rounded border border-[var(--line)] bg-transparent px-1" value={splitName[p.key] ?? p.supName ?? `${p.itemName} (${p.partNo})`} onChange={(e) => setSplitName((m) => ({ ...m, [p.key]: e.currentTarget.value }))} />
                  <button type="button" data-confirm={`이 발주 줄을 '${p.itemName}'에서 떼어 새 품목(부품번호 ${p.partNo})으로 나눕니다. 그 발주서 재고 기록·견적 줄도 옮깁니다. 나눌까요?`} className="rounded border border-[var(--line)] px-1.5 text-[var(--accent)]" onClick={() => void split(p)}>
                    나누기
                  </button>
                </span>
              </details>
            ))}
        </span>
      );
    if (p.part === "differ")
      return (
        <span className="text-[var(--warn)]">
          품목 {p.itemPartNo} · 청구서 {p.partNo}
          {guess}
          <select data-assist="grid" className="ml-1 rounded border border-[var(--line)] bg-transparent" value={k.replace == null ? "" : k.replace ? "bill" : "keep"} onChange={(e) => pick(p, { replace: e.currentTarget.value === "" ? undefined : e.currentTarget.value === "bill" })}>
            <option value="">어느 번호가 맞나요?</option>
            <option value="keep">품목 번호 그대로</option>
            <option value="bill">청구서 번호로 바꾸기</option>
          </select>
          {name}
        </span>
      );
    if (p.part === "hold") return <span className="text-[var(--warn)]">{p.partNo} · {p.note}</span>;
    return name;
  };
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
          {res.dups.length > 0 && (
            <div className="space-y-1 border-t border-[var(--line)] px-2.5 py-1.5 text-xs">
              <p className="text-[var(--warn)]">같은 부품번호인데 우리 품목이 여럿입니다. 같은 부품이면 남길 품명을 골라 합치세요(번호는 합친 품목에 넣음).</p>
              {res.dups.map((g) => {
                const names = [...new Set([...g.items.map((i) => i.name), g.billName])];
                return (
                  <div key={g.partNo} className="rounded border border-[var(--line)] px-2 py-1">
                    <p>
                      {g.partNo} · 청구서 {g.billName}
                    </p>
                    {g.items.map((i) => (
                      <p key={i.id} className="text-[var(--muted)]">
                        우리 품목 {i.name} · {i.docNos.join(", ")}
                      </p>
                    ))}
                    {merged[g.partNo] ? (
                      <p className="text-[var(--muted)]">{merged[g.partNo]}</p>
                    ) : (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>남길 품명</span>
                        {names.map((n) => (
                          <label key={n} className="inline-flex items-center gap-1">
                            <input type="radio" data-assist="grid" name={`keep-${g.partNo}`} checked={keepName[g.partNo] === n} onChange={() => setKeepName((m) => ({ ...m, [g.partNo]: n }))} />
                            {n}
                            {n === g.billName && !g.items.some((i) => i.name === n) && <span className="text-[var(--muted)]">(업체 품명)</span>}
                          </label>
                        ))}
                        <button type="button" disabled={!keepName[g.partNo]} data-confirm={`품목 ${g.items.length}개를 '${keepName[g.partNo] ?? ""}' 하나로 합칩니다. 나머지 품목은 지워지고 발주·견적·재고 기록은 남길 품목으로 옮깁니다(변경 이력에 남음). 합칠까요?`} className="rounded border border-[var(--line)] px-1.5 text-[var(--accent)] disabled:opacity-50" onClick={() => void merge(g)}>
                          합치기
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {differ.length > 0 && <p className="border-t border-[var(--line)] px-2.5 py-1.5 text-xs text-[var(--warn)]">부품번호가 품목과 다른 줄 {differ.length}개: 어느 번호가 맞는지 골라 주세요(고르지 않으면 품목 번호를 그대로 둡니다).</p>}
          {res.plans.map((p) => {
            const f = fillOf(p, picks[p.key] ?? {});
            return f ? <input key={p.key} type="hidden" name="fill" value={JSON.stringify(f)} /> : null;
          })}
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
                  <th className="px-2 text-left">
                    <span className="inline-flex items-center gap-1">
                      부품번호·업체 품명
                      <HelpButton topic={{ kind: "field", id: "apbill.fillPart" }} name="부품번호·업체 품명" />
                    </span>
                  </th>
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
                      <td className="px-2">{r.app ? fillCell(planOf.get(r.app.id)) : r.bill?.partNo ? <span className="text-[var(--muted)]">{r.bill.partNo}</span> : null}</td>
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
