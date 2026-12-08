"use client";
// 발주서 품목 한꺼번에 넣기(대표 지시 2026-11-12 "항목 추가는 한꺼번에").
// '재고 품목'·'품명' 두 칸을 '품목' 한 칸으로 합침(대표 2026-12-08): 이름·품번·초성으로 등록 품목을 찾아 고르고,
// 목록에 없는 이름이면 넣을 때 그 자리에서 간편 등록(수리 건은 그 차종 부품, 재고 발주는 고른 구분). 수리 건은 그 차종 부품이 먼저.
// 줄을 여러 개 펼쳐 두고 한 번에 저장한다. 재고 품목을 고르면 품명·규격·단가·권장 수량이 채워지고,
// 전에 발주한 품명을 적으면 직전 단가·품번·규격을 불러온다. 엑셀에서 여러 줄을 복사해 품명 칸에 붙여 넣으면 줄마다 나뉜다.
import { useEffect, useMemo, useRef, useState } from "react";
import type { FieldHelpKey } from "@/modules/help/fields";
import { HelpButton } from "../_help-drawer";
import { SubmitButton } from "../_submit";
import { SuggestInput, type SuggestOpt } from "../_suggest";
import { poTotals, VAT } from "@/modules/purchase/rules";

export type StockPick = {
  id: string;
  name: string;
  spec: string | null;
  unit: string;
  pack?: string;
  unitWon: number;
  qty: number;
  suggest: number;
  low: boolean;
  mine: boolean;
  /** 차량 부품: 부품번호·부품 코드·차종 맞춤(fit 이 차종, any 범용, other 다른 차종) */
  partNo?: string | null;
  partCode?: string | null;
  tag?: "fit" | "any" | "other";
};
const TAG = { fit: "이 차종", any: "범용", other: "다른 차종" } as const;
/** 재고 발주 새 품목 구분(차량 부품은 수리 건 발주에서만) */
const NEW_KINDS = [
  { value: "consumable", label: "소모품" },
  { value: "paint", label: "도료" },
  { value: "part", label: "상비 부품" },
];
/** 품목별 업체 단가(업체별 단가표). 업체를 고르면 그 업체 단가를 불러오고, 더 싼 업체를 알려 준다 */
export type SupPrice = { supplierId: string; name: string; unitWon: number };
export type PastLine = { name: string; partNo: string | null; spec: string | null; unitWon: number; partCode: string | null; on: string };

type Row = { key: number; stockItemId: string; name: string; partNo: string; spec: string; partCode: string; qty: string; unitWon: string; from: string; newKind: string };

const box = "h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-base outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15 invalid:[&:not(:placeholder-shown)]:border-[var(--danger)]";
const digits = (v: string) => v.replace(/[^\d]/g, "");
const comma = (v: string) => (digits(v) ? Number(digits(v)).toLocaleString("ko-KR") : "");

// 줄 번호(key)는 칸 이름에 들어가므로 서버·브라우저가 같게 1부터 매긴다(화면 그리기 어긋남 방지)
const empty = (key: number): Row => ({ key, stockItemId: "", name: "", partNo: "", spec: "", partCode: "", qty: "1", unitWon: "", from: "", newKind: "consumable" });

export function LineRows({
  kind,
  stock,
  past,
  partCodes,
  start = 1,
  submit = true,
  prices = {},
  supplierId: fixedSup,
}: {
  prices?: Record<string, SupPrice[]>;
  /** 발주서 업체(고친 화면). 없으면 같은 양식의 업체 칸(supplierId)을 따라간다 */
  supplierId?: string | null;
  /** false: 바깥 양식의 저장 단추로 함께 보낸다(발주서 만들기 화면) */
  submit?: boolean;
  kind: "repair" | "stock";
  stock: StockPick[];
  past: PastLine[];
  partCodes: { value: string; label: string }[];
  start?: number;
}) {
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: start }, (_, i) => empty(i + 1)));
  const seed = useRef(start);
  const blank = () => empty(++seed.current);
  // 빈 줄은 늘 하나만 끝에 둔다: 마지막 줄을 채우면 빈 줄이 저절로 붙는다(대표 2026-12-08 "줄 5개 더" 단추 없앰)
  useEffect(() => {
    if (rows[rows.length - 1]?.name.trim()) setRows((rs) => [...rs, empty(++seed.current)]);
  }, [rows]);
  // 전에 발주한 품명 고르기 목록: 한 줄에 품명 · 품번(규격) … 단가(대표 2026-12-07)
  // 찾기 목록: 등록 품목(재고 수·차종 표시) 먼저, 그다음 전에 발주한 이름(등록 품목에 없는 것만)
  const itemNames = useMemo(() => new Set(stock.map((s) => s.name)), [stock]);
  const pastOpts = useMemo<SuggestOpt[]>(
    () => [
      ...stock.map((s) => ({ value: s.name, meta: [s.tag ? TAG[s.tag] : null, s.partNo, s.spec, s.pack], right: kind === "repair" ? (s.unitWon ? `${s.unitWon.toLocaleString("ko-KR")}원` : "") : `재고 ${s.qty}${s.low ? " 미달" : ""}` })),
      ...past.filter((p) => !itemNames.has(p.name)).map((p) => ({ value: p.name, meta: [p.partNo, p.spec, "등록 안 됨"], right: `${p.unitWon.toLocaleString("ko-KR")}원` })),
    ],
    [stock, past, itemNames, kind],
  );
  /** 이름이 같은 품목이 여럿이면 앞의 것(이 차종·내 업체 순으로 정렬돼 옴) */
  const itemByName = useMemo(() => {
    const m = new Map<string, StockPick>();
    for (const s of stock) if (!m.has(s.name)) m.set(s.name, s);
    return m;
  }, [stock]);
  const pastBy = useMemo(() => new Map(past.map((p) => [p.name, p])), [past]);
  const stockBy = useMemo(() => new Map(stock.map((s) => [s.id, s])), [stock]);
  const low = stock.filter((s) => s.low);
  const used = new Set(rows.map((r) => r.stockItemId).filter(Boolean));
  const root = useRef<HTMLDivElement>(null);
  const [formSup, setFormSup] = useState("");
  const sup = fixedSup ?? formSup;
  useEffect(() => {
    if (fixedSup !== undefined) return;
    const el = root.current?.closest("form")?.querySelector<HTMLInputElement | HTMLSelectElement>('[name="supplierId"]');
    if (!el) return;
    const on = () => setFormSup(el.value);
    on();
    el.addEventListener("change", on);
    return () => el.removeEventListener("change", on);
  }, [fixedSup]);
  /** 고른 업체의 단가 → 없으면 품목 단가 */
  const priceOf = (s: StockPick) => prices[s.id]?.find((p) => p.supplierId === sup)?.unitWon ?? s.unitWon;
  /** 지금 단가보다 싼 다른 업체 */
  const cheaper = (itemId: string, now: number) => {
    const c = (prices[itemId] ?? []).filter((p) => p.supplierId !== sup && p.unitWon < now).sort((a, b) => a.unitWon - b.unitWon)[0];
    return c ? `${c.name}이(가) ${(now - c.unitWon).toLocaleString("ko-KR")}원 쌉니다(${c.unitWon.toLocaleString("ko-KR")}원)` : "";
  };

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const fromStock = (s: StockPick): Partial<Row> => {
    const own = prices[s.id]?.find((p) => p.supplierId === sup);
    const won = priceOf(s);
    return { stockItemId: s.id, name: s.name, spec: s.spec ?? "", partNo: s.partNo ?? "", partCode: s.partCode ?? "", qty: String(Math.max(1, s.suggest)), unitWon: won ? String(won) : "", from: own ? `업체 단가표(${own.name})` : "" };
  };
  /** 빈 줄부터 채우고 모자라면 줄을 늘린다 */
  const fill = (patches: Partial<Row>[]) =>
    setRows((rs) => {
      const out = [...rs];
      let i = 0;
      for (const p of patches) {
        while (i < out.length && out[i].name.trim()) i++;
        if (i < out.length) out[i] = { ...out[i], ...p };
        else out.push({ ...blank(), ...p });
        i++;
      }
      return out;
    });

  const onName = (r: Row, v: string) => {
    const t = v.trim();
    // 등록 품목 이름이면 그 품목으로 잇고 값을 채운다(이미 다른 줄에 넣은 품목은 빼고)
    const it = itemByName.get(t);
    if (it && it.id !== r.stockItemId && !used.has(it.id)) return set(r.key, { ...fromStock(it), qty: r.qty !== "1" ? r.qty : String(Math.max(1, it.suggest)) });
    // 이름을 고쳐 품목 이름과 달라지면 연결을 푼다
    const linked = r.stockItemId && stockBy.get(r.stockItemId)?.name === t ? r.stockItemId : "";
    const p = pastBy.get(t);
    // 전에 발주한 이름이면 직전 값을 불러온다(빈 칸만)
    if (p && !linked)
      set(r.key, { name: v, stockItemId: "", partNo: r.partNo || p.partNo || "", spec: r.spec || p.spec || "", unitWon: r.unitWon || String(p.unitWon), partCode: r.partCode || p.partCode || "", from: `직전 발주(${p.on})` });
    else set(r.key, { name: v, stockItemId: linked, from: t && (linked || !r.stockItemId) ? r.from : "" });
  };

  /** 엑셀·표에서 여러 줄을 붙여 넣으면 품명·품번·규격·수량·단가 순으로 나눈다 */
  const onPaste = (r: Row, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").split("\n").map((l) => l.split("\t").map((c) => c.trim())).filter((c) => c[0]);
    setRows((rs) => {
      const out = [...rs];
      let i = out.findIndex((x) => x.key === r.key);
      for (const [name, partNo = "", spec = "", qty = "", unitWon = ""] of lines) {
        const p = pastBy.get(name);
        const row: Partial<Row> = { name, partNo: partNo || p?.partNo || "", spec: spec || p?.spec || "", qty: digits(qty) || "1", unitWon: digits(unitWon) || (p ? String(p.unitWon) : ""), partCode: p?.partCode ?? "", from: "붙여 넣음" };
        while (i < out.length && out[i].name.trim() && out[i].key !== r.key) i++;
        if (i < out.length) out[i] = { ...out[i], ...row };
        else out.push({ ...blank(), ...row });
        i++;
      }
      return out;
    });
  };

  const filled = rows.filter((r) => r.name.trim());
  const total = filled.reduce((a, r) => a + (Number(digits(r.qty)) || 0) * (Number(digits(r.unitWon)) || 0), 0);
  // 부가세는 발주서 합계와 같은 계산(poTotals)
  const vat = poTotals([{ qty: 1, unitWon: total }]);
  const head = (id: FieldHelpKey, label: string, cls = "") => (
    <th className={`py-1.5 pr-2 font-medium ${cls}`}>
      <span className="inline-flex items-center gap-1">
        {label}
        <HelpButton topic={{ kind: "field", id }} name={label} />
      </span>
    </th>
  );

  return (
    <div ref={root} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {kind === "stock" && low.length > 0 && (
          <button type="button" className="rounded-md border border-[var(--accent)] px-3 py-1.5 text-[var(--accent)] hover:bg-[var(--accent-soft)]" onClick={() => fill(low.filter((s) => !used.has(s.id)).map(fromStock))}>
            안전 재고 미달 {low.length}개 모두 넣기
          </button>
        )}
        <span className="text-xs text-[var(--muted)]">줄을 채우면 빈 줄이 저절로 하나 더 생깁니다. 엑셀에서 여러 줄(품명·품번·규격·수량·단가 순)을 복사해 품목 칸에 붙여 넣으면 줄마다 나뉩니다.</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className="w-8 py-1.5 pr-2">#</th>
              {head("po.lineName", "품목", "min-w-[12rem]")}
              {head("po.partNo", "품번", "w-32")}
              {head("po.spec", "규격", "w-32")}
              {kind === "repair" && head("po.partCode", "부품 코드", "w-36")}
              {head("po.qty", "수량", "w-24")}
              {head("po.unitWon", "단가(원)", "w-32")}
              <th className="w-28 pr-2 text-right font-medium">공급가</th>
              <th className="w-24 pr-2 text-right font-medium">부가세</th>
              <th className="w-28 pr-2 text-right font-medium">합계</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const it = r.stockItemId ? stockBy.get(r.stockItemId) : undefined;
              const need = !!r.name.trim();
              const amt = (Number(digits(r.qty)) || 0) * (Number(digits(r.unitWon)) || 0);
              return (
                <tr key={r.key} className="align-top">
                  <td className="py-1 pr-2 pt-3 text-xs text-[var(--muted)]">{i + 1}</td>
                  <td className="py-1 pr-2">
                    <SuggestInput options={pastOpts} data-assist="grid" aria-label={`${i + 1}번째 줄 품명`} name={`r${r.key}_name`} value={r.name} className={box} placeholder={i === 0 ? "품목 이름·품번(초성 가능)" : ""} onChange={(e) => onName(r, e.target.value)} onPaste={(e) => onPaste(r, e)} />
                    <input type="hidden" name={`r${r.key}_stockItemId`} value={r.stockItemId} />
                    {need && !r.stockItemId && (
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-[var(--warn)]">
                        <span>새 품목: 넣을 때 간편 등록{kind === "repair" ? "(이 차종 부품, 보완 필요)" : ""}</span>
                        {kind === "stock" && (
                          <select data-assist="grid" aria-label={`${i + 1}번째 줄 새 품목 구분`} name={`r${r.key}_newKind`} value={r.newKind} onChange={(e) => set(r.key, { newKind: e.target.value })} className="h-7 rounded border border-[var(--line-strong)] bg-[var(--surface)] px-1 text-xs text-[var(--fg)]">
                            {NEW_KINDS.map((k) => (
                              <option key={k.value} value={k.value}>
                                {k.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}
                    {r.stockItemId && it && <p className="mt-0.5 text-xs text-[var(--muted)]">등록 품목{it.tag ? ` · ${TAG[it.tag]}` : ""}{kind === "stock" ? ` · 지금 ${it.qty}${it.low ? "(미달)" : ""}` : ""}</p>}
                    {r.from && need && <p className="mt-0.5 text-xs text-[var(--accent)]">↳ {r.from}에서 불러옴</p>}
                    {r.stockItemId && cheaper(r.stockItemId, Number(digits(r.unitWon)) || 0) && <p className="mt-0.5 text-xs text-[var(--warn)]">{cheaper(r.stockItemId, Number(digits(r.unitWon)) || 0)}</p>}
                  </td>
                  <td className="py-1 pr-2">
                    <input data-assist="grid" aria-label={`${i + 1}번째 줄 품번`} name={`r${r.key}_partNo`} value={r.partNo} className={box} autoCapitalize="characters" spellCheck={false} onChange={(e) => set(r.key, { partNo: e.target.value.toUpperCase() })} />
                  </td>
                  <td className="py-1 pr-2">
                    <input data-assist="grid" aria-label={`${i + 1}번째 줄 규격`} name={`r${r.key}_spec`} value={r.spec} className={box} onChange={(e) => set(r.key, { spec: e.target.value })} />
                  </td>
                  {kind === "repair" && (
                    <td className="py-1 pr-2">
                      <select data-assist="grid" aria-label={`${i + 1}번째 줄 부품 코드`} name={`r${r.key}_partCode`} value={r.partCode} required={need} className={box} onChange={(e) => set(r.key, { partCode: e.target.value })}>
                        <option value="">고르기</option>
                        {partCodes.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  )}
                  <td className="py-1 pr-2">
                    <div className="flex items-center gap-1">
                      <input data-assist="grid" aria-label={`${i + 1}번째 줄 수량`} name={`r${r.key}_qty`} value={r.qty} inputMode="numeric" required={need} pattern="[1-9][0-9]*" className={`${box} text-right`} onChange={(e) => set(r.key, { qty: digits(e.target.value) })} />
                      <span className="shrink-0 text-xs text-[var(--muted)]" title={it?.pack || undefined}>{it?.unit ?? "개"}</span>
                    </div>
                  </td>
                  <td className="py-1 pr-2">
                    <input data-assist="grid" aria-label={`${i + 1}번째 줄 단가`} name={`r${r.key}_unitWon`} value={comma(r.unitWon)} inputMode="numeric" required={need} className={`${box} text-right`} onChange={(e) => set(r.key, { unitWon: digits(e.target.value) })} />
                  </td>
                  <td className="py-1 pr-2 pt-3 text-right tabular-nums">{amt ? amt.toLocaleString("ko-KR") : ""}</td>
                  <td className="py-1 pr-2 pt-3 text-right tabular-nums">{amt ? Math.round(amt * VAT).toLocaleString("ko-KR") : ""}</td>
                  <td className="py-1 pr-2 pt-3 text-right tabular-nums">{amt ? (amt + Math.round(amt * VAT)).toLocaleString("ko-KR") : ""}</td>
                  <td className="py-1">
                    <button type="button" aria-label={`${i + 1}번째 줄 비우기`} title="이 줄 비우기" className="size-10 rounded-md text-[var(--muted)] hover:text-[var(--danger)]" onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [blank()]))}>
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {/* 총계(대표 2026-12-08): 줄 칸 아래에 공급가·부가세·합계. 부가세는 발주서 합계와 같게 공급가 합계에서 계산 */}
          <tfoot>
            <tr className="border-t-2 border-[var(--line-strong)] font-semibold">
              <td colSpan={kind === "repair" ? 7 : 6} className="py-2 pr-2 text-right">총계</td>
              <td className="py-2 pr-2 text-right tabular-nums">{total.toLocaleString("ko-KR")}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{(vat.total - total).toLocaleString("ko-KR")}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{vat.total.toLocaleString("ko-KR")}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2">
<span />
        {submit && (
          <SubmitButton variant="secondary" disabled={!filled.length}>
            {filled.length ? `${filled.length}줄 한꺼번에 넣기` : "품목을 적으면 넣을 수 있습니다"}
          </SubmitButton>
        )}
      </div>
    </div>
  );
}
