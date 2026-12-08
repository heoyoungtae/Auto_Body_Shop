"use client";
// 주 거래 업체 찾기 칸: 이름·초성으로 찾아 고르고, 없으면 '+ 새 업체'로 옆 창에서 바로 등록한다(화면을 떠나지 않음).
// 새 업체 창은 품목 폼 밖(body)에 그려서 폼 안에 폼이 생기지 않게 하고, 적던 품목 내용은 그대로 둔다.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SUPPLIER_KINDS } from "@/modules/purchase/rules";
import { findIn, normalize } from "../_menu-search";
import { PAY_TERMS } from "@/modules/money/rules";
import { ShowWhen } from "../consults/show-when";
import { CheckGroup, NumberField, RadioRow, Shell, TextField } from "../_input";
import { buttonClass, Card } from "../_ui";
import { quickSupplierAction } from "./actions";

export type SupOpt = { id: string; name: string; status: string; /** 목록 오른쪽 작은 글씨(예: 보통 납기) */ tail?: string };
/** 업체 목록 오른쪽에 붙일 말: 등록 상태·긴급 사용·보통 납기(협력업체에 적은 '발주하고 며칠 뒤 오는지', 0일=당일) */
export function supTail(s: { status: string; leadDays?: number | null; emergencyOn?: unknown }, statusLabel: Record<string, string>) {
  return [s.status === "registered" ? "" : `${statusLabel[s.status] ?? s.status}${s.emergencyOn ? "·긴급 사용함" : ""}`, s.leadDays == null ? "" : s.leadDays === 0 ? "납기 당일" : `납기 ${s.leadDays}일`].filter(Boolean).join(" · ");
}

const STATUS: Record<string, string> = { candidate: "후보", proposed: "등록 제안" };
/** 상호 앞뒤의 회사 형태((주)·㈜·주식회사 등)는 빼고 찾는다(대표 2026-12-08: '동아상사'로 '(주)동아상사'가 찾아져야 함) */
const CORP = /\(주\)|\(유\)|\(합\)|\(사\)|\(재\)|㈜|주식회사|유한회사|합자회사|합명회사/g;
export const bizKey = (s: string) => normalize(s.replace(CORP, ""));
/** 업체 이름이 찾는 말에 맞는지: 회사 형태를 뺀 이름·원래 이름 둘 다 본다. 앞이 맞으면 0, 가운데 맞으면 1, 안 맞으면 -1 */
export function supHit(name: string, q: string) {
  const k = bizKey(q) || normalize(q);
  if (!k) return 0;
  const i = Math.max(-1, findIn(bizKey(name), k));
  const j = findIn(normalize(name), normalize(q));
  if (i === 0 || j === 0) return 0;
  return i > 0 || j > 0 ? 1 : -1;
}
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
  placeholder = "업체 이름(초성 가능)",
}: {
  /** 숨은 칸 이름(한 폼에 업체 칸이 둘이면 다르게) */
  name?: string;
  placeholder?: string;
  suppliers: SupOpt[];
  defaultValue?: string | null;
  canCreate: boolean;
  helpKey?: "st.supplierId" | "qt.supplierId" | "est.newSupplier" | "est.orderSupplier" | "po.supplierId";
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
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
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
      <Shell id={id} helpKey={helpKey}>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <input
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
                // 고른 뒤 이름을 고치면 고른 것을 푼다(다른 업체로 잘못 남지 않게)
                if (!e.currentTarget.value || (chosen && e.currentTarget.value !== chosen.name)) setValue("");
              }}
              onKeyDown={(e) => {
                // 한글을 치는 중 Enter(글자 조합 끝내기)는 건너뛴다
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (hits[0]) pick(hits[0]);
                } else if (e.key === "Escape") setOpen(false);
              }}
              className="block h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-base shadow-[var(--shadow)] outline-none focus:border-[var(--accent)] focus:ring-3 focus:ring-[var(--accent)]/15"
            />
          {open && (
            <ul id={`${id}-list`} role="listbox" className="absolute inset-x-0 top-full z-30 mt-0.5 max-h-64 overflow-auto rounded-md border border-[var(--line-strong)] bg-[var(--surface)] text-base shadow-lg">
              <li>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(null)} className="w-full px-3 py-1.5 text-left text-[var(--muted)] hover:bg-[var(--surface-2)]">
                  업체 미정(비워 두기)
                </button>
              </li>
              {hits.map((s) => (
                <li key={s.id} role="option" aria-selected={s.id === value}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)} className={`flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--accent-soft)] ${s.id === value ? "font-semibold" : ""}`}>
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
                  '{q}' 업체가 없습니다.
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setAdding(true);
                      }}
                      className="ml-1 font-medium text-[var(--accent)]"
                    >
                      새 업체로 등록
                    </button>
                  )}
                </li>
              )}
            </ul>
          )}
          </div>
          {canCreate && (
            <button type="button" onClick={() => setAdding(true)} className={buttonClass("secondary")}>
              + 새 업체
            </button>
          )}
        </div>
        <input ref={hidden} type="hidden" name={name} value={value} />
        {notice && <p className="mt-1 text-xs text-[var(--ok)]">{notice}</p>}
        {!value && q && !open && <p className="mt-1 text-xs text-[var(--warn)]">목록에서 업체를 고르지 않아 비어 있게 저장됩니다.</p>}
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
            setNotice(`${s.name}을(를) 후보 업체로 등록하고 골랐습니다. 정식 발주 전에 협력업체 화면에서 등록 평가를 하세요.`);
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
      <div role="dialog" aria-modal="true" aria-label="새 업체 간이 등록" className="h-full w-full max-w-md overflow-y-auto bg-[var(--bg)] p-3 shadow-xl">
        <Card title="새 업체 간이 등록" help={{ kind: "panel", id: "stock.quickSupplier" }}>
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
