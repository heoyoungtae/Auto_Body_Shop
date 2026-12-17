"use client";
// 견적 부품 찾기(대표 2026-12-01 "등록되지 않은 부품은 쓰지 않는다", "견적은 최대한 빠르게").
// 찾기 칸 하나: 이름·부품번호·초성으로 찾고, 수리 차 차종에 맞는 품목(전용 → 공용) → 범용 → 나머지 순서로 보인다.
// Enter: 첫 품목을 고름 → 한 번 더 Enter 면 넣기. 찾는 품목이 없으면 Enter 로 그 줄에서 간편 등록(창 없음):
// 거래처·매입가·부가세 방식·부품 코드만 넣고(거래처·부가세는 직전 값), 차종·위치·전용은 수리 건에서 저절로.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { EstPartOpt } from "@/modules/purchase/car-part";
import { VAT_MODES } from "@/modules/purchase/rules";
import { findIn, normalize } from "../_menu-search";
import { NumberField, RadioRow, SelectField, Shell } from "../_input";
import { SupplierPicker, type SupOpt } from "../stock/supplier-picker";
import { DEFAULT_ALIASES, fixWords, type Aliases } from "@/modules/repair/sub-alias";
import { similarItems } from "@/modules/purchase/similar-item";

const TAG: Record<EstPartOpt["tag"], { label: string; cls: string }> = {
  fit: { label: "이 차종", cls: "text-[var(--ok)]" },
  any: { label: "범용", cls: "text-[var(--muted)]" },
  other: { label: "다른 차종", cls: "text-[var(--warn)]" },
};

const setValue = (el: HTMLInputElement | HTMLSelectElement | null, v: string) => {
  if (!el) return;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, v);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};

export function PartPick({
  items,
  car,
  suppliers,
  canAddSupplier,
  defaults,
  current,
  ownName = false,
  sources,
  autoFocus = false,
  needSupplier = false,
  aliases = DEFAULT_ALIASES,
}: {
  /** 다른 말 → 표준 말 표: 새로 등록할 이름이 표준과 다르면 권고(대표 2026-12-17) */
  aliases?: Aliases;
  /** 재고가 모자란 줄은 주문 업체 필수(정책값 estimate.order_supplier_required, 대표 2026-12-08) */
  needSupplier?: boolean;
  /** 부품 넣기 양식을 펼친 채 돌아왔으면 찾기 칸에 바로 커서 */
  autoFocus?: boolean;
  /** 부품 코드(법정) 이름. 서버 모듈을 브라우저로 끌어오지 않게 화면에서 넘긴다 */
  sources: Record<string, string>;
  items: EstPartOpt[];
  /** 수리 차 차종(보여 주기) */
  car: string;
  suppliers: SupOpt[];
  canAddSupplier: boolean;
  /** 간편 등록 기본값: 직전에 간편 등록한 거래처·부가세 방식 */
  defaults: { supplierId: string | null; vatMode: string };
  current?: { id: string | null; name: string; supplierId?: string | null } | null;
  /** 폼에 이름 칸이 없으면(빠른 부품 넣기) 이 부품이 이름을 보낸다 */
  ownName?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [value, setVal] = useState(current?.id ?? "");
  const chosen = items.find((i) => i.id === value) ?? null;
  const [q, setQ] = useState(chosen?.name ?? current?.name ?? "");
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);

  // 주문 업체(대표 2026-12-08: 거래처가 그때그때 달라 견적 줄에서 고른다). 미리 고르지 않는다 — 비우면 발주 때 공장장이 고름
  const [sup, setSup] = useState(current?.supplierId ?? "");
  const [otherSup, setOtherSup] = useState(() => !!current?.supplierId && !(items.find((i) => i.id === current?.id)?.sups ?? []).some((x) => x.id === current?.supplierId));
  const [warn, setWarn] = useState("");
  // 보내기 전에 바로 확인(서버에서 거절되면 안내가 화면 맨 위에만 떠 놓치기 쉬움)
  useEffect(() => {
    const f = box.current?.closest("form");
    if (!f) return;
    const check = (e: SubmitEvent) => {
      const fd = new FormData(f);
      let msg = "";
      const it = items.find((i) => i.id === fd.get("stockItemId"));
      const qty = Number(String(fd.get("qty") ?? "1").replace(/[^\d]/g, "")) || 1;
      if (!fd.get("stockItemId") && fd.get("newItem") !== "1") msg = "부품을 목록에서 고르거나, 이름을 치고 Enter로 간편 등록하세요.";
      else if (needSupplier && it && fd.has("orderSupplierId") && !fd.get("orderSupplierId") && it.stockQty < qty) msg = `쓸 수 있는 재고가 ${it.stockQty}개라${it.heldQty ? `(다른 견적이 ${it.heldQty}개 잡아 둠)` : ""} 고객 승인 뒤 자동 발주가 들어갑니다. 주문 업체를 골라 주세요.`;
      else if (fd.get("newItem") === "1" && !fd.get("supplierId")) msg = "간편 등록: 거래처를 골라 주세요(목록에서 업체 이름을 누름).";
      else if (fd.get("newItem") === "1" && !String(fd.get("newUnitWon") ?? "").replace(/[^\d]/g, "")) msg = "간편 등록: 매입가를 넣어 주세요.";
      setWarn(msg);
      if (msg) {
        e.preventDefault();
        e.stopImmediatePropagation();
        box.current?.scrollIntoView({ block: "center" });
      }
    };
    f.addEventListener("submit", check, true);
    return () => f.removeEventListener("submit", check, true);
  }, [items, needSupplier]);

  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const hits = useMemo(() => {
    const n = normalize(q);
    if (!n || (chosen && q === chosen.name)) return items.slice(0, 40);
    const no = q.toUpperCase().replace(/[^0-9A-Z]/g, "");
    return items.filter((i) => findIn(normalize(i.name), n) >= 0 || (no.length >= 3 && (i.partNo ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").includes(no))).slice(0, 40);
  }, [q, items, chosen]);

  // 이름이 조금 다른 같은 부품(이 차종·범용): 찾기 목록에 안 걸린 것만 '비슷한 이름'으로, 간편 등록 칸에는 '이 품목 아닌가요?'로(대표 2026-12-17)
  const similar = useMemo(() => {
    const t = q.trim();
    if (!t || (chosen && t === chosen.name)) return [];
    return similarItems(t, items, aliases.words);
  }, [q, items, chosen, aliases]);
  const extra = similar.filter((s) => !hits.includes(s));

  const form = () => box.current?.closest("form") ?? null;
  const fillForm = (it: EstPartOpt | null, name: string) => {
    const f = form();
    if (!f) return;
    const q2 = <T extends Element>(sel: string) => f.querySelector<T>(sel);
    setValue(q2<HTMLSelectElement>('select[name="category"]'), "part");
    if (!ownName) setValue(q2<HTMLInputElement>('input[name="name"]'), name);
    if (it) {
      setValue(q2<HTMLInputElement>('input[name="partNo"]'), it.partNo ?? "");
      if (it.code) setValue(q2<HTMLSelectElement>('select[name="partCode"]'), it.code);
      const raw = q2<HTMLInputElement>('input[name="unitWon"]');
      const shown = raw?.dataset.rawFor ? (document.getElementById(raw.dataset.rawFor) as HTMLInputElement | null) : null;
      setValue(shown, it.unitWon ? it.unitWon.toLocaleString("ko-KR") : "");
    }
  };

  const fillPrice = (won: number | null) => {
    const raw = form()?.querySelector<HTMLInputElement>('input[name="unitWon"]');
    const shown = raw?.dataset.rawFor ? (document.getElementById(raw.dataset.rawFor) as HTMLInputElement | null) : null;
    if (won) setValue(shown, won.toLocaleString("ko-KR"));
  };
  const pickSup = (id: string, won: number | null) => {
    setSup((cur) => (cur === id ? "" : id));
    if (sup !== id) fillPrice(won);
  };

  const pick = (it: EstPartOpt) => {
    if (it.id !== value) {
      setSup("");
      setOtherSup(false);
    }
    setVal(it.id);
    setQ(it.name);
    setOpen(false);
    setAdding(false);
    fillForm(it, it.name);
  };

  const startNew = () => {
    if (!q.trim()) return;
    setVal("");
    setOpen(false);
    setAdding(true);
    fillForm(null, q.trim());
    setTimeout(() => box.current?.querySelector<HTMLInputElement>('[data-quick] input[inputmode="numeric"], [data-quick] input[type="text"]')?.focus(), 0);
  };

  return (
    <div ref={box} className="relative space-y-3 rounded-md border border-dashed border-[var(--line-strong)] p-3">
      <Shell id={id} helpKey="est.partPick">
        <div className="relative">
          <input
            ref={input}
            id={id}
            autoFocus={autoFocus}
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            autoComplete="off"
            value={q}
            placeholder="부품 이름·부품번호(초성 가능)"
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQ(e.currentTarget.value);
              setOpen(true);
              if (chosen && e.currentTarget.value !== chosen.name) setVal("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") return setOpen(false);
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              // 고른 뒤 한 번 더 Enter = 넣기
              if (chosen && q === chosen.name) return form()?.requestSubmit();
              if (hits[0] && normalize(q)) return pick(hits[0]);
              startNew();
            }}
            className="block h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-base shadow-[var(--shadow)] outline-none focus:border-[var(--accent)] focus:ring-3 focus:ring-[var(--accent)]/15"
          />
          {open && (hits.length > 0 || !!q.trim()) && (
            <ul id={`${id}-list`} role="listbox" className="absolute inset-x-0 top-full z-30 mt-0.5 max-h-72 overflow-auto rounded-md border border-[var(--line-strong)] bg-[var(--surface)] text-base shadow-lg">
              {hits.map((it) => (
                <li key={it.id} role="option" aria-selected={it.id === value}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)} title={[it.name, it.code, it.partNo, it.unitWon ? `${it.unitWon.toLocaleString("ko-KR")}원` : ""].filter(Boolean).join(" · ")} className={`flex w-full items-baseline gap-x-2 whitespace-nowrap px-3 py-1.5 text-left hover:bg-[var(--accent-soft)] ${it.id === value ? "font-semibold" : ""}`}>
                    <span className="min-w-0 truncate">{it.name}</span>
                    <span className={`text-sm ${TAG[it.tag].cls}`}>{TAG[it.tag].label}</span>
                    {it.code && <span className="text-sm text-[var(--muted)]">{it.code}</span>}
                    {it.partNo && <span className="text-sm text-[var(--muted)]">{it.partNo}</span>}
                    {it.tag !== "fit" && it.cars && <span className="min-w-0 truncate text-sm text-[var(--muted)]">({it.cars})</span>}
                    <span className="ml-auto shrink-0 pl-2 tabular-nums text-sm">{it.unitWon ? `${it.unitWon.toLocaleString("ko-KR")}원` : "단가 없음"}</span>
                  </button>
                </li>
              ))}
              {extra.length > 0 && <li className="border-t border-[var(--line)] px-3 pt-1 text-xs text-[var(--muted)]">비슷한 이름(같은 부품이면 고르세요)</li>}
              {extra.map((it) => (
                <li key={it.id} role="option" aria-selected={false}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)} className="flex w-full items-baseline gap-x-2 whitespace-nowrap px-3 py-1.5 text-left hover:bg-[var(--accent-soft)]">
                    <span className="min-w-0 truncate">{it.name}</span>
                    <span className={`text-sm ${TAG[it.tag].cls}`}>{TAG[it.tag].label}</span>
                    {it.partNo && <span className="text-sm text-[var(--muted)]">{it.partNo}</span>}
                    <span className="ml-auto shrink-0 pl-2 tabular-nums text-sm">{it.unitWon ? `${it.unitWon.toLocaleString("ko-KR")}원` : "단가 없음"}</span>
                  </button>
                </li>
              ))}
              {q.trim() && (
                <li>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={startNew} className="w-full px-3 py-1.5 text-left font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]">
                    + &apos;{q.trim()}&apos; 간편 등록(Enter)
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
        {(() => {
          // 표준 이름 권고(대표 2026-12-17 "견적 항목 입력 시에도"): 고른 품목이 아닌 새 이름일 때만, 막지 않음
          const t = q.trim();
          const to = t && !(chosen && t === chosen.name) ? fixWords(t, aliases.words) : "";
          if (!to || to === t) return null;
          return (
            <span className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-[var(--muted)]">표준 이름</span>
              <b>{to}</b>
              <button
                type="button"
                onClick={() => {
                  setQ(to);
                  if (adding) fillForm(null, to);
                  input.current?.focus();
                }}
                className="inline-flex h-7 items-center rounded-md border border-[var(--accent)] px-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
              >
                바꾸기
              </button>
            </span>
          );
        })()}
        <input type="hidden" name="stockItemId" value={value} />
        {ownName && <input type="hidden" name="name" value={chosen?.name ?? q.trim()} />}
        <p className="mt-1 text-xs text-[var(--muted)]">
          {car ? `수리 차 ${car}에 맞는 부품이 먼저 나옵니다. ` : ""}Enter로 첫 줄을 고르고, 한 번 더 Enter면 넣습니다. 없으면 이름을 치고 Enter로 바로 간편 등록합니다.
        </p>
        {chosen && (
          <p className="mt-1 text-xs">
            <b>{chosen.name}</b>
            {chosen.code && ` · ${chosen.code}`}
            {chosen.tag === "other" && <span className="ml-1 text-[var(--warn)]">· 이 차종에 맞는지 확인되지 않은 품목입니다({chosen.cars || "차종 미정"})</span>}
            {chosen.needsReview && <span className="ml-1 text-[var(--warn)]">· 보완 필요</span>}
          </p>
        )}
      </Shell>
      {chosen && !adding && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium">
            주문 업체
            {needSupplier && chosen.stockQty < 1 ? (
              <span className="ml-1 text-xs font-normal text-[var(--warn)]">쓸 재고 없음{chosen.heldQty ? `(다른 견적이 ${chosen.heldQty}개 잡아 둠)` : ""}: 자동 발주가 들어가니 꼭 고르세요</span>
            ) : (
              <span className="ml-1 text-xs font-normal text-[var(--muted)]">
                {chosen.stockQty > 0 ? `쓸 수 있는 재고 ${chosen.stockQty}개${chosen.heldQty ? `(다른 견적이 ${chosen.heldQty}개 잡아 둠)` : ""}. ` : ""}누르면 고름·단가도 그 업체 값으로{needSupplier ? ". 재고보다 많이 넣으면 꼭 고르세요" : ". 안 고르면 발주 때 공장장이 고릅니다"}
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {chosen.sups.map((x, i) => (
              <button
                key={x.id}
                type="button"
                aria-pressed={sup === x.id && !otherSup}
                onClick={() => {
                  setOtherSup(false);
                  pickSup(x.id, x.unitWon);
                }}
                className={`rounded-md border px-2.5 py-1 text-sm ${sup === x.id && !otherSup ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line-strong)] hover:bg-[var(--surface-2)]"}`}
              >
                {x.name}
                {x.unitWon ? <span className="ml-1 tabular-nums text-[var(--muted)]">{x.unitWon.toLocaleString("ko-KR")}원</span> : null}
                {x.lastOn && <span className="ml-1 text-xs text-[var(--muted)]">{i === 0 ? "지난번 " : ""}{x.lastOn.slice(5).replace("-", "/")}</span>}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={otherSup}
              onClick={() => {
                setOtherSup((o) => !o);
                setSup("");
              }}
              className={`rounded-md border border-dashed px-2.5 py-1 text-sm ${otherSup ? "border-[var(--accent)] font-semibold" : "border-[var(--line-strong)] text-[var(--muted)]"}`}
            >
              다른 업체
            </button>
          </div>
          {otherSup ? (
            <SupplierPicker suppliers={suppliers} defaultValue={sup || null} canCreate={canAddSupplier} helpKey="est.orderSupplier" name="orderSupplierId" placeholder="주문할 업체 이름(초성·일부 글자)" />
          ) : (
            <input type="hidden" name="orderSupplierId" value={sup} />
          )}
        </div>
      )}
      {warn && <p role="alert" className="rounded-md border border-[var(--danger)] px-3 py-2 text-sm text-[var(--danger)]">{warn}</p>}
      {adding && !value && (
        <div data-quick className="grid gap-3 rounded-md bg-[var(--surface-2)] p-3 md:grid-cols-2">
          <input type="hidden" name="newItem" value="1" />
          {similar.length > 0 && (
            <div role="note" className="flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--warn)] px-2.5 py-1.5 text-sm md:col-span-2">
              <span className="font-medium text-[var(--warn)]">이 품목 아닌가요?</span>
              {similar.map((it) => (
                <button key={it.id} type="button" onClick={() => pick(it)} className="rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 py-0.5 hover:bg-[var(--accent-soft)]">
                  {it.name}
                  <span className={`ml-1 text-xs ${TAG[it.tag].cls}`}>{TAG[it.tag].label}</span>
                </button>
              ))}
              <span className="text-xs text-[var(--muted)]">같은 부품이면 눌러서 고르고, 다른 부품이면 그대로 등록하세요.</span>
            </div>
          )}
          <p className="text-sm md:col-span-2">
            <b>&apos;{q.trim()}&apos;</b> 간편 등록: 차종{car ? `(${car})` : ""}·위치·전용은 저절로 들어가고, 공장장이 나중에 보완합니다.
            <button type="button" onClick={() => setAdding(false)} className="ml-2 text-xs text-[var(--muted)] underline">
              취소
            </button>
          </p>
          <NumberField help="est.newUnitWon" name="newUnitWon" required min={1} unit="원" defaultValue={null} />
          <RadioRow help="est.newVatMode" name="newVatMode" required defaultValue={defaults.vatMode} options={Object.entries(VAT_MODES).map(([v, label]) => ({ value: v, label }))} />
          <RadioRow help="est.newKind" name="newKind" required defaultValue="car_part" options={[{ value: "car_part", label: "차량 부품(이 차종)" }, { value: "part", label: "상비 부품(재고로 두는 것)" }]} />
          <div>
            <SelectField short help="est.newSource" name="newSource" required defaultValue="maker" options={Object.entries(sources).map(([v, label]) => ({ value: v, label }))} />
          </div>
          <div className="md:col-span-2">
            <SupplierPicker suppliers={suppliers} defaultValue={defaults.supplierId} canCreate={canAddSupplier} helpKey="est.newSupplier" />
          </div>
        </div>
      )}
    </div>
  );
}
