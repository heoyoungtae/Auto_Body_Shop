"use client";
// 매입처 찾기 칸: 이름·초성으로 찾아 고르고, 찾아도 없으면 '새 매입처 등록'으로 옆 창에서 바로 등록한다(화면을 떠나지 않음).
// 새 업체 창은 품목 폼 밖(body)에 그려서 폼 안에 폼이 생기지 않게 하고, 적던 품목 내용은 그대로 둔다.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SUPPLIER_KINDS } from "@/modules/purchase/rules";
import { normalize } from "../_menu-search";
import { bizKey, supHit } from "./supplier-match";

import type { FieldHelpKey } from "@/modules/help/fields";
import { PAY_TERMS } from "@/modules/money/rules";
import { ShowWhen } from "../consults/show-when";
import { CheckGroup, NumberField, RadioRow, Shell, TextField } from "../_input";
import { buttonClass, Card } from "../_ui";
import { quickSupplierAction } from "./actions";
import { josa } from "@/modules/platform/josa";

export type SupOpt = { id: string; name: string; status: string; /** 목록 오른쪽 작은 글씨(예: 보통 납기) */ tail?: string };

const STATUS: Record<string, string> = { candidate: "후보", proposed: "등록 제안" };
/** 품목 구분 → 업체 취급 분야 */
const KIND_TO_SUP: Record<string, string> = { paint: "paint", consumable: "consumable", part: "parts" };

export function SupplierPicker({
  suppliers,
  defaultValue,
  canCreate,
  helpKey = "st.supplierId",
  newName,
  newBizNo,
  submitOnPick = false,
  name = "supplierId",
  placeholder = "매입처 이름(일부 글자·초성, (주) 빼고)",
  required = false,
  from,
  emptyLabel = "업체 미정(비워 두기)",
}: {
  /** 숨은 칸 이름(한 폼에 업체 칸이 둘이면 다르게) */
  name?: string;
  placeholder?: string;
  suppliers: SupOpt[];
  defaultValue?: string | null;
  canCreate: boolean;
  helpKey?: FieldHelpKey;
  /** 반드시 골라야 하는 칸(빈 채로 보내면 막음) */
  required?: boolean;
  /** 앞 전표에서 불러온 값이면 그 출처 */
  from?: string;
  /** '업체 미정(비워 두기)' 줄 이름. 빈 값이면 그 줄을 빼지 않고 이 이름으로 */
  emptyLabel?: string;
  /** 새 업체 창에 미리 넣을 상호·사업자번호(견적서에서 읽은 값) */
  newName?: string | null;
  newBizNo?: string | null;
  /** 고르면 바로 폼을 보낸다(견적서 확인 화면: 업체가 바뀌면 다시 판정) */
  submitOnPick?: boolean;
}) {
  const id = useId();
  const [list, setList] = useState(suppliers);
  const [value, setValue] = useState(defaultValue ?? "");
  const chosen = list.find((s) => s.id === value) ?? null;
  const [q, setQ] = useState(chosen?.name ?? "");
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const inputEl = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState(-1);
  // 목록은 화면 고정 위치로 띄운다: 넓은 화면의 칸 상자(.fld, 넘침 감춤)에 잘려 목록이 안 보이던 것(대표 2026-12-08 "업체 이름이 자동으로 안 뜬다")
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean; max: number } | null>(null);
  const place = useCallback(() => {
    const r = inputEl.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const up = below < 180 && above > below;
    setPos({ left: r.left, top: up ? r.top - 2 : r.bottom + 2, width: r.width, up, max: Math.min(320, Math.max(120, up ? above : below)) });
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  // 폼 도우미가 값을 되살리면(서버 오류로 돌아옴) 숨은 칸 값으로 맞춘다
  useEffect(() => {
    const form = hidden.current?.form;
    if (!form) return;
    const sync = () => {
      const snap = (form as HTMLFormElement & { assistSnap?: Record<string, string[]> }).assistSnap;
      const v = snap?.[name]?.[0];
      if (v != null) {
        setValue(v);
        setQ(list.find((s) => s.id === v)?.name ?? "");
      }
    };
    form.addEventListener("assist:restored", sync);
    return () => form.removeEventListener("assist:restored", sync);
  }, [list, name]);

  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const hits = useMemo(() => {
    const n = normalize(q);
    if (!n || (chosen && q === chosen.name)) return list;
    // 이름 앞이 맞는 업체 먼저
    return list
      .map((s) => ({ s, r: supHit(s.name, q) }))
      .filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r)
      .map((x) => x.s);
  }, [q, list, chosen]);
  // 목록을 누르지 않고 칸을 떠나도, 친 말에 맞는 업체가 하나뿐이면 그 업체로 고른다(대표 2026-12-08)
  const settle = () => {
    if (value || !q.trim()) return;
    const exact = list.filter((s) => bizKey(s.name) === (bizKey(q) || normalize(q)));
    const one = exact.length === 1 ? exact[0] : hits.length === 1 ? hits[0] : null;
    if (one) pick(one);
  };

  const pick = (s: SupOpt | null) => {
    setValue(s?.id ?? "");
    setQ(s?.name ?? "");
    setOpen(false);
    setAt(-1);
    hidden.current?.form?.dispatchEvent(new Event("input", { bubbles: true }));
    // 숨은 칸 값이 바뀐 뒤 change 를 알린다(발주 줄 단가가 고른 업체 단가표를 따라감)
    setTimeout(() => hidden.current?.dispatchEvent(new Event("change", { bubbles: true })), 0);
    if (submitOnPick) setTimeout(() => hidden.current?.form?.requestSubmit(), 0);
  };

  const kindNow = () => {
    const form = hidden.current?.form;
    const k = form ? new FormData(form).get("kind") : null;
    return KIND_TO_SUP[String(k ?? "")] ?? "";
  };

  return (
    <div ref={box} className="relative">
      <Shell id={id} helpKey={helpKey} required={required} from={from}>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <input
              ref={inputEl}
              id={id}
              type="search"
              role="combobox"
              aria-expanded={open}
              aria-controls={`${id}-list`}
              autoComplete="off"
              value={q}
              placeholder={placeholder}
              onFocus={() => setOpen(true)}
              onBlur={settle}
              onChange={(e) => {
                setQ(e.currentTarget.value);
                setOpen(true);
                setAt(-1);
                // 고른 뒤 이름을 고치면 고른 것을 푼다(다른 업체로 잘못 남지 않게)
                if (!e.currentTarget.value || (chosen && e.currentTarget.value !== chosen.name)) setValue("");
              }}
              onKeyDown={(e) => {
                // 한글을 치는 중 Enter(글자 조합 끝내기)는 건너뛴다
                if (e.nativeEvent.isComposing) return;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setOpen(true);
                  const d = e.key === "ArrowDown" ? 1 : -1;
                  if (hits.length) setAt((i) => (i < 0 ? (d > 0 ? 0 : hits.length - 1) : (i + d + hits.length) % hits.length));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const h = hits[at] ?? hits[0];
                  if (h) pick(h);
                } else if (e.key === "Escape") setOpen(false);
              }}
              className="block h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-base shadow-[var(--shadow)] outline-none focus:border-[var(--accent)] focus:ring-3 focus:ring-[var(--accent)]/15"
            />
          {open && pos && createPortal(
            <ul
              ref={pop}
              id={`${id}-list`}
              role="listbox"
              style={{ position: "fixed", left: pos.left, width: pos.width, maxHeight: pos.max, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
              className="z-[60] overflow-auto rounded-md border border-[var(--line-strong)] bg-[var(--surface)] text-base shadow-lg"
            >
              {!required && <li>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(null)} className="w-full px-3 py-1.5 text-left text-[var(--muted)] hover:bg-[var(--surface-2)]">
                  {emptyLabel}
                </button>
              </li>}
              {hits.map((s, i) => (
                <li key={s.id} role="option" aria-selected={s.id === value}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)} onMouseEnter={() => setAt(i)} className={`flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--accent-soft)] ${s.id === value ? "font-semibold" : ""} ${i === at ? "bg-[var(--accent-soft)]" : ""}`}>
                    <span className="min-w-0 truncate">{s.name}</span>
                    {s.tail != null ? (
                      s.tail && <span className="ml-auto shrink-0 pl-2 text-sm text-[var(--muted)]">{s.tail}</span>
                    ) : (
                      STATUS[s.status] && <span className="text-sm text-[var(--muted)]">({STATUS[s.status]})</span>
                    )}
                  </button>
                </li>
              ))}
              {!hits.length && (
                <li className="px-3 py-1.5 text-[var(--muted)]">
                  &apos;{q}&apos; 매입처가 없습니다.
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setAdding(true);
                      }}
                      className="ml-1 font-medium text-[var(--accent)]"
                    >
                      새 매입처 등록
                    </button>
                  )}
                </li>
              )}
            </ul>,
            document.body,
          )}
          </div>
        </div>
        <input ref={hidden} type="hidden" name={name} value={value} />
        {/* 반드시 고르는 칸: 빈 채로 보내지 않게(숨은 칸은 브라우저가 검사하지 않음) */}
        {required && <input data-assist="group" tabIndex={-1} aria-hidden required value={value} onChange={() => {}} onFocus={() => document.getElementById(id)?.focus()} className="pointer-events-none absolute h-px w-px opacity-0" />}
        {notice && <p className="mt-1 text-xs text-[var(--ok)]">{notice}</p>}
        {/* 찾아도 안 나올 때만 '새 매입처 등록'(대표 2026-12-08, 새 품목 등록과 같은 방식). 늘 보이던 '+ 새 업체' 단추는 뺐다 */}
        {!value && !q && !open && newName && canCreate && (
          <p className="mt-1 text-xs">
            <button type="button" onClick={() => setAdding(true)} className="font-medium text-[var(--accent)] underline">
              &apos;{newName}&apos; 새 매입처 등록
            </button>
          </p>
        )}
        {!value && q && !open && (
          <p className="mt-1 text-xs text-[var(--warn)]">
            {hits.length ? (required ? "목록에서 매입처를 골라야 저장됩니다." : "목록에서 매입처를 고르지 않아 비어 있게 저장됩니다.") : `'${q}' 매입처가 없습니다.`}
            {!hits.length && canCreate && (
              <button type="button" onClick={() => setAdding(true)} className="ml-1 font-medium text-[var(--accent)] underline">
                새 매입처 등록
              </button>
            )}
          </p>
        )}
      </Shell>
      {adding && (
        <QuickSupplier
          initialName={chosen ? "" : q || newName || ""}
          initialBizNo={newBizNo ?? ""}
          kind={kindNow()}
          onClose={() => setAdding(false)}
          onDone={(s) => {
            const opt = { id: s.id, name: s.name, status: "candidate" };
            setList((l) => [...l, opt].sort((a, b) => a.name.localeCompare(b.name, "ko")));
            pick(opt);
            setAdding(false);
            setNotice(`${s.name}${josa(s.name, "을")} 후보 매입처로 등록하고 골랐습니다. 정식 발주 전에 협력업체 화면에서 등록 평가를 하세요.`);
          }}
        />
      )}
    </div>
  );
}

function QuickSupplier({ initialName, initialBizNo = "", kind, onClose, onDone }: { initialName: string; initialBizNo?: string; kind: string; onClose: () => void; onDone: (s: { id: string; name: string }) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => {
    first.current?.querySelector("input")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="새 매입처 간이 등록" className="h-full w-full max-w-md overflow-y-auto bg-[var(--bg)] p-3 shadow-xl">
        <Card title="새 매입처 간이 등록" help={{ kind: "panel", id: "stock.quickSupplier" }}>
          <form
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              const r = await quickSupplierAction(new FormData(e.currentTarget));
              setBusy(false);
              if (r.ok) onDone(r);
              else setError(r.error);
            }}
          >
            <div ref={first}>
              <TextField help="sup.name" name="name" required defaultValue={initialName} />
            </div>
            <CheckGroup help="sup.kinds" name="kinds" defaultChecked={kind ? [kind] : []} options={Object.entries(SUPPLIER_KINDS).map(([value, label]) => ({ value, label }))} />
            <TextField help="sup.items" name="items" />
            <TextField help="sup.contactName" name="contactName" />
            <TextField help="sup.phone" name="phone" type="tel" />
            <TextField help="sup.bizNo" name="bizNo" inputMode="numeric" defaultValue={initialBizNo} />
            <ShowWhen field="payTerm" initial="next_end" cases={{ next_day: <NumberField help="sup.payDay" name="payDay" unit="일" min={1} max={31} required defaultValue={10} /> }}>
              <RadioRow help="sup.payTerm" name="payTerm" required defaultValue="next_end" options={Object.entries(PAY_TERMS).map(([value, label]) => ({ value, label }))} />
            </ShowWhen>
            <p className="text-xs text-[var(--muted)]">입금 계좌·서류는 저장한 뒤 협력업체 화면에서 넣습니다.</p>
            {error && (
              <p role="alert" className="text-sm font-medium text-[var(--danger)]">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className={buttonClass()}>
                {busy ? "등록 중…" : "등록하고 고르기"}
              </button>
              <button type="button" onClick={onClose} className={buttonClass("secondary")}>
                닫기
              </button>
            </div>
          </form>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
