"use client";
// 발주서 품목 한꺼번에 넣기(대표 지시 2026-11-12 "항목 추가는 한꺼번에").
// '재고 품목'·'품명' 두 칸을 '품목' 한 칸으로 합침(대표 2026-12-08): 이름·품번·초성으로 등록 품목을 찾아 고르고,
// 목록에 없는 이름이면 넣을 때 그 자리에서 간편 등록(수리 건은 그 차종 부품, 재고 발주는 고른 구분). 수리 건은 그 차종 부품이 먼저.
// 고른 품목 줄은 수량·단가만 고친다(대표 2026-12-08). 품명·품번·규격·부품 코드는 품목 값 그대로라, 바꾸려면 줄을 비우고 다른 품목을 고른다.
// 목록에 없는 품목은 '+ 새 품목 등록' 옆 창(재고 품목 등록과 같은 규칙, quick-item.tsx)으로 등록해 바로 줄에 넣는다.
// 붙여 넣은 줄 중 등록 안 된 이름은 '등록 안 된 품목'으로 모아 하나씩 등록한다.
// 줄을 여러 개 펼쳐 두고 한 번에 저장한다. 재고 품목을 고르면 품명·규격·단가·권장 수량이 채워지고,
// 전에 발주한 품명을 적으면 직전 단가·품번·규격을 불러온다. 엑셀에서 여러 줄을 복사해 품명 칸에 붙여 넣으면 줄마다 나뉜다.
import { useEffect, useMemo, useRef, useState } from "react";
import type { FieldHelpKey } from "@/modules/help/fields";
import { HelpButton } from "../_help-drawer";
import { SubmitButton } from "../_submit";
import { SuggestInput, type SuggestOpt } from "../_suggest";
import { poTotals, VAT } from "@/modules/purchase/rules";
import { codeShort, ShortSelect } from "../_input";
import { QuickItemDialog, type QuickItem, type QuickKind } from "../stock/quick-item";
import type { SupOpt } from "../stock/supplier-picker";
import { josa } from "@/modules/platform/josa";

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
  /** 품목 구분(도료·소모품은 부품 코드 없음). 없으면 부품 */
  kind?: string;
};
const TAG = { fit: "이 차종", any: "범용", other: "다른 차종" } as const;
/** 새 품목 등록 구분: 수리 건 발주는 그 차 부품·소모품·도료, 재고 발주는 소모품·도료·상비 부품 */
const NEW_KINDS: Record<"repair" | "stock", QuickKind[]> = { repair: ["car_part", "consumable", "paint"], stock: ["consumable", "paint", "part"] };
const isPartKind = (k?: string) => !k || k === "car_part" || k === "part";
/** 품목별 업체 단가(업체별 단가표). 업체를 고르면 그 업체 단가를 불러오고, 더 싼 업체를 알려 준다 */
export type SupPrice = { supplierId: string; name: string; unitWon: number };
export type PastLine = { name: string; partNo: string | null; spec: string | null; unitWon: number; partCode: string | null; on: string };

type Row = { key: number; stockItemId: string; name: string; partNo: string; spec: string; partCode: string; qty: string; unitWon: string; from: string };
/** 붙여 넣었는데 등록 안 된 이름(등록하면 줄로 들어간다) */
type Pending = { key: number; name: string; partNo: string; spec: string; qty: string; unitWon: string };

const box = "h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-base outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15 invalid:[&:not(:placeholder-shown)]:border-[var(--danger)]";
const digits = (v: string) => v.replace(/[^\d]/g, "");
const comma = (v: string) => (digits(v) ? Number(digits(v)).toLocaleString("ko-KR") : "");

// 줄 번호(key)는 칸 이름에 들어가므로 서버·브라우저가 같게 1부터 매긴다(화면 그리기 어긋남 방지)
const empty = (key: number): Row => ({ key, stockItemId: "", name: "", partNo: "", spec: "", partCode: "", qty: "1", unitWon: "", from: "" });
const UNLINKED = "등록 안 된 품목입니다. 목록에서 고르거나 '새 품목으로 등록'을 누르세요";

export function LineRows({
  kind,
  stock: stock0,
  past,
  partCodes,
  start = 1,
  submit = true,
  prices = {},
  supplierId: fixedSup,
  suppliers = [],
  canAddSupplier = false,
  sources = {},
  roId = null,
}: {
  /** 새 품목 등록 창의 거래처 목록 */
  suppliers?: SupOpt[];
  canAddSupplier?: boolean;
  /** 부품 코드 이름(법정 코드) */
  sources?: Record<string, string>;
  /** 수리 건 발주: 새 차량 부품의 차종 */
  roId?: string | null;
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
  // 이 화면에서 새로 등록한 품목(서버 목록을 다시 받지 않고 바로 고를 수 있게)
  const [extra, setExtra] = useState<StockPick[]>([]);
  const stock = useMemo(() => [...stock0.filter((s) => !extra.some((x) => x.id === s.id)), ...extra], [stock0, extra]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [dialog, setDialog] = useState<{ name: string; partNo?: string; rowKey?: number; pendingKey?: number } | null>(null);
  const [note, setNote] = useState("");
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
  // 등록 안 된 이름이 남은 줄은 넣지 않는다: 그 칸에 브라우저 확인 문구를 걸어 저장 때 그 칸을 짚는다
  useEffect(() => {
    for (const r of rows) {
      const el = root.current?.querySelector<HTMLInputElement>(`input[name="r${r.key}_name"]`);
      el?.setCustomValidity(r.name.trim() && !r.stockItemId ? UNLINKED : "");
    }
  }, [rows]);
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
    return c ? `${c.name}${josa(c.name, "이")} ${(now - c.unitWon).toLocaleString("ko-KR")}원 쌉니다(${c.unitWon.toLocaleString("ko-KR")}원)` : "";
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
    // 전에 발주했지만 등록 안 된 이름이면 직전 값(품번·단가)을 기억해 두었다가 등록 창·줄에 쓴다
    const p = pastBy.get(t);
    if (p) set(r.key, { name: v, stockItemId: "", partNo: p.partNo ?? "", spec: p.spec ?? "", unitWon: r.unitWon || String(p.unitWon), partCode: p.partCode ?? "", from: `직전 발주(${p.on})` });
    else set(r.key, { name: v, stockItemId: "", from: "" });
  };

  /** 엑셀·표에서 여러 줄을 붙여 넣으면 품명·품번·규격·수량·단가 순으로 나눈다 */
  const onPaste = (r: Row, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").split("\n").map((l) => l.split("\t").map((c) => c.trim())).filter((c) => c[0]);
    // 등록 품목 이름이면 그 품목 줄로(품번·규격은 품목 값), 아니면 '등록 안 된 품목'으로 모은다
    const hit: Partial<Row>[] = [];
    const miss: Pending[] = [];
    const taken = new Set(used);
    for (const [name, partNo = "", spec = "", qty = "", unitWon = ""] of lines) {
      const it = itemByName.get(name);
      if (it && !taken.has(it.id)) {
        taken.add(it.id);
        hit.push({ ...fromStock(it), qty: digits(qty) || "1", ...(digits(unitWon) ? { unitWon: digits(unitWon) } : {}), from: "붙여 넣음" });
      } else if (!it) {
        const p = pastBy.get(name);
        miss.push({ key: ++seed.current, name, partNo: partNo || p?.partNo || "", spec: spec || p?.spec || "", qty: digits(qty) || "1", unitWon: digits(unitWon) || (p ? String(p.unitWon) : "") });
      }
    }
    setRows((rs) => {
      const out = [...rs];
      let i = out.findIndex((x) => x.key === r.key);
      if (i >= 0 && !out[i].stockItemId) out[i] = { ...out[i], name: "" };
      for (const row of hit) {
        while (i < out.length && out[i].name.trim()) i++;
        if (i < out.length) out[i] = { ...out[i], ...row };
        else out.push({ ...blank(), ...row });
        i++;
      }
      return out;
    });
    if (miss.length) setPending((ps) => [...ps, ...miss]);
  };

  /** 새 품목 등록 창에서 등록(또는 이미 있던 품목)을 받으면 그 줄·모아 둔 이름·빈 줄에 넣는다 */
  const onRegistered = (q: QuickItem, existed: boolean, similar = false) => {
    const pick: StockPick = { id: q.id, name: q.name, spec: q.spec, unit: q.unit, unitWon: q.unitWon, qty: 0, suggest: 1, low: false, mine: false, partNo: q.partNo, partCode: q.partCode, kind: q.kind };
    if (!stockBy.has(q.id)) setExtra((xs) => [...xs, pick]);
    const d = dialog;
    setDialog(null);
    if (used.has(q.id)) return setNote(`${q.name}: 이미 위 줄에 있는 품목입니다`);
    const pend = d?.pendingKey ? pending.find((p) => p.key === d.pendingKey) : undefined;
    const row = d?.rowKey ? rows.find((r) => r.key === d.rowKey) : undefined;
    const base = { ...fromStock(pick), from: existed ? "이미 등록된 품목" : "새로 등록한 품목" };
    const patch: Partial<Row> = pend ? { ...base, qty: pend.qty || "1", ...(pend.unitWon ? { unitWon: pend.unitWon } : {}) } : row ? { ...base, qty: row.qty || "1" } : base;
    if (pend) setPending((ps) => ps.filter((p) => p.key !== pend.key));
    if (row) set(row.key, patch);
    else fill([patch]);
    setNote(similar ? `비슷한 이름의 등록 품목(${q.name})을 넣었습니다` : existed ? `같은 품번·이름의 품목이 이미 있어 그 품목(${q.name})을 넣었습니다` : "");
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
              {head("po.spec", "규격", "w-28")}
              {kind === "repair" && head("po.partCode", "부품 코드", "w-24")}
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
                    {it ? (
                      <input readOnly tabIndex={-1} data-assist="grid" aria-label={`${i + 1}번째 줄 품목`} title="품목 값은 고칠 수 없습니다. 다른 품목이면 ✕로 줄을 비우고 다시 고르세요" name={`r${r.key}_name`} value={r.name} className={`${box} bg-[var(--surface-2)]`} />
                    ) : (
                      <SuggestInput options={pastOpts} data-assist="grid" aria-label={`${i + 1}번째 줄 품명`} name={`r${r.key}_name`} value={r.name} className={box} placeholder={i === 0 ? "품목 이름·품번(초성 가능)" : ""} onChange={(e) => onName(r, e.target.value)} onPaste={(e) => onPaste(r, e)} />
                    )}
                    <input type="hidden" name={`r${r.key}_stockItemId`} value={r.stockItemId} />
                    {need && !r.stockItemId && (
                      <p className="mt-0.5 text-xs text-[var(--warn)]">
                        등록 안 된 품목입니다.{" "}
                        <button type="button" className="font-medium text-[var(--accent)] underline" onClick={() => setDialog({ name: r.name.trim(), partNo: r.partNo, rowKey: r.key })}>
                          새 품목으로 등록
                        </button>
                      </p>
                    )}
                    {r.stockItemId && it && <p className="mt-0.5 text-xs text-[var(--muted)]">등록 품목{it.tag ? ` · ${TAG[it.tag]}` : ""}{kind === "stock" ? ` · 지금 ${it.qty}${it.low ? "(미달)" : ""}` : ""}</p>}
                    {r.from && need && <p className="mt-0.5 text-xs text-[var(--accent)]">↳ {r.from}에서 불러옴</p>}
                    {r.stockItemId && cheaper(r.stockItemId, Number(digits(r.unitWon)) || 0) && <p className="mt-0.5 text-xs text-[var(--warn)]">{cheaper(r.stockItemId, Number(digits(r.unitWon)) || 0)}</p>}
                  </td>
                  <td className="py-1 pr-2">
                    <input type="hidden" name={`r${r.key}_partNo`} value={it ? r.partNo : ""} />
                    <p className="pt-2.5 text-sm break-all">{it ? r.partNo || "-" : ""}</p>
                  </td>
                  <td className="py-1 pr-2">
                    <input type="hidden" name={`r${r.key}_spec`} value={it ? r.spec : ""} />
                    <p className="pt-2.5 text-sm">{it ? r.spec || "-" : ""}</p>
                  </td>
                  {kind === "repair" && (
                    <td className="py-1 pr-2">
                      {/* 품목에 부품 코드가 있으면 그 값(고치지 않음), 부품인데 코드가 없는 옛 품목만 고른다. 도료·소모품은 없음 */}
                      {it && !isPartKind(it.kind) ? (
                        <p className="pt-2.5 text-sm text-[var(--muted)]">-</p>
                      ) : it && it.partCode ? (
                        <>
                          <input type="hidden" name={`r${r.key}_partCode`} value={it.partCode} />
                          <p className="pt-2.5 text-sm font-medium" title={partCodes.find((p) => p.value === it.partCode)?.label}>
                            {codeShort(partCodes.find((p) => p.value === it.partCode)?.label ?? it.partCode)}
                          </p>
                        </>
                      ) : it ? (
                        <ShortSelect data-assist="grid" aria-label={`${i + 1}번째 줄 부품 코드`} name={`r${r.key}_partCode`} value={r.partCode} required placeholder="고르기" options={partCodes} className={box} onChange={(e) => set(r.key, { partCode: e.target.value })} />
                      ) : null}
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
                    <button type="button" aria-label={`${i + 1}번째 줄 비우기`} title="이 줄 비우기" data-confirm={`${i + 1}번째 줄을 비울까요?\n이 줄에 넣은 품목·수량·금액이 지워지고, 되돌릴 수 없어 다시 넣어야 합니다.`} className="size-10 rounded-md text-[var(--muted)] hover:text-[var(--danger)]" onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [blank()]))}>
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
      {pending.length > 0 && (
        <div className="rounded-md border border-[var(--warn)] bg-[var(--surface-2)] p-2 text-sm">
          <p className="mb-1 font-medium text-[var(--warn)]">
            붙여 넣은 줄 중 등록 안 된 품목 {pending.length}개: 눌러서 등록하면 줄에 들어갑니다
            <button type="button" className="ml-2 text-xs font-normal text-[var(--muted)] underline" data-confirm={`등록 안 된 품목 ${pending.length}개를 모두 버릴까요?\n버린 줄은 되돌릴 수 없어 다시 붙여 넣어야 합니다.`} onClick={() => setPending([])}>
              모두 버리기
            </button>
          </p>
          <div className="flex flex-wrap gap-1">
            {pending.map((p) => (
              <button key={p.key} type="button" className="rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 py-1 hover:border-[var(--accent)]" onClick={() => setDialog({ name: p.name, partNo: p.partNo, pendingKey: p.key })}>
                {p.name}
                <span className="ml-1 text-xs text-[var(--muted)]">×{p.qty}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {note && <p className="text-sm text-[var(--accent)]">{note}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2">
        {/* 따로 있던 '+ 새 품목 등록' 단추는 뺌(대표 2026-12-08 중복): 품목 칸에 친 이름이 목록에 없을 때 줄 아래 '새 품목으로 등록' */}
        <span />
        {submit && (
          <SubmitButton variant="secondary" disabled={!filled.length}>
            {filled.length ? `${filled.length}줄 한꺼번에 넣기` : "품목을 적으면 넣을 수 있습니다"}
          </SubmitButton>
        )}
      </div>
      {dialog && (
        <QuickItemDialog
          kinds={NEW_KINDS[kind]}
          initialName={dialog.name}
          initialPartNo={dialog.partNo}
          sources={sources}
          suppliers={suppliers}
          supplierId={sup || null}
          canAddSupplier={canAddSupplier}
          roId={roId}
          onClose={() => setDialog(null)}
          onDone={onRegistered}
          items={stock}
          onPick={(id) => {
            const s = stockBy.get(id);
            if (s) onRegistered({ id: s.id, name: s.name, partNo: s.partNo ?? null, spec: s.spec, unit: s.unit, unitWon: s.unitWon, partCode: s.partCode ?? null, kind: s.kind ?? "car_part" }, true, true);
          }}
        />
      )}
    </div>
  );
}
