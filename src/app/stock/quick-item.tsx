"use client";
// 새 품목 등록 하나(대표 2026-12-08 "견적이든 발주든 품목등록이든 다 맞게 들어가야"): 구분별로 같은 칸을 묻고,
// 같은 품번(4자 이상)·같은 이름의 품목이 있으면 새로 만들지 않고 그 품목을 쓴다(서버 quickPart·findPart).
// 발주서 '+ 새 품목 등록'은 옆 창으로 띄운다(업체 간이 등록 창과 같은 모양). 견적은 줄 아래에 펼친 칸(part-pick.tsx)으로 같은 값을 받는다.
import { useEffect, useMemo, useRef, useState } from "react";
import { AliasHint } from "../repairs/alias-hint";
import { DEFAULT_ALIASES } from "@/modules/repair/sub-alias";
import { similarItems, type SimilarCand } from "@/modules/purchase/similar-item";
import { useBackClose } from "@/app/_back-close";
import { createPortal } from "react-dom";
import { STOCK_KINDS, STOCK_UNITS, VAT_MODES } from "@/modules/purchase/rules";
import { NumberField, RadioRow, SelectField, TextField } from "../_input";
import { buttonClass, Card } from "../_ui";
import { SupplierPicker, type SupOpt } from "./supplier-picker";
import { quickItemAction } from "./actions";

export type QuickKind = "car_part" | "part" | "paint" | "consumable";
export type QuickItem = {
  id: string;
  name: string;
  partNo: string | null;
  spec: string | null;
  unit: string;
  unitWon: number;
  partCode: string | null;
  kind: string;
};

export function QuickItemDialog({
  kinds,
  initialName,
  initialPartNo,
  sources,
  suppliers,
  supplierId,
  canAddSupplier,
  roId,
  onClose,
  onDone,
  items = [],
  onPick,
}: {
  /** 등록된 품목(수리 건 발주면 이 차종·범용 표시). 이름이 비슷한 품목을 먼저 보인다(대표 2026-12-17) */
  items?: SimilarCand[];
  /** '이 품목 아닌가요?'에서 기존 품목을 고름 */
  onPick?: (id: string) => void;
  /** 고를 수 있는 구분(첫 값이 기본) */
  kinds: QuickKind[];
  initialName: string;
  initialPartNo?: string;
  /** 부품 코드 이름(법정 코드). 서버 모듈을 브라우저로 끌어오지 않게 화면에서 넘긴다 */
  sources: Record<string, string>;
  suppliers: SupOpt[];
  supplierId: string | null;
  canAddSupplier: boolean;
  /** 수리 건 발주: 차량 부품의 차종을 이 수리 건에서 */
  roId?: string | null;
  onClose: () => void;
  onDone: (item: QuickItem, existed: boolean) => void;
}) {
  const [kind, setKind] = useState<QuickKind>(kinds[0]);
  const [name, setName] = useState(initialName);
  const similar = useMemo(() => (onPick ? similarItems(name, items, DEFAULT_ALIASES.words) : []), [name, items, onPick]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLDivElement>(null);
  useBackClose(true, onClose); // 휴대폰 뒤로 단추 = 창 닫기
  useEffect(() => {
    first.current?.querySelector("input")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const isPart = kind === "car_part" || kind === "part";
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="새 품목 등록" className="h-full w-full max-w-md overflow-y-auto bg-[var(--bg)] p-3 shadow-xl">
        <Card title="새 품목 등록" help={{ kind: "panel", id: "stock.quickItem" }}>
          <form
            className="grid gap-3"
            onChange={(e) => {
              const t = e.target as unknown as HTMLInputElement;
              if (t.name === "kind" && t.checked) setKind(t.value as QuickKind);
              if (t.name === "name") setName(t.value);
            }}
            onSubmit={async (e) => {
              e.preventDefault();
              e.stopPropagation();
              setBusy(true);
              setError("");
              const fd = new FormData(e.currentTarget);
              if (roId) fd.set("roId", roId);
              const r = await quickItemAction(fd);
              setBusy(false);
              if (r.ok) onDone(r.item, r.existed);
              else setError(r.error);
            }}
          >
            {kinds.length > 1 ? (
              <RadioRow
                help="st.kind"
                name="kind"
                required
                defaultValue={kinds[0]}
                options={kinds.map((k) => ({
                  value: k,
                  label: STOCK_KINDS[k],
                }))}
              />
            ) : (
              <input type="hidden" name="kind" value={kinds[0]} />
            )}
            <div ref={first}>
              <TextField help="st.name" name="name" required defaultValue={initialName} />
              <AliasHint field="name" mode="text" aliases={DEFAULT_ALIASES} />
            </div>
            {similar.length > 0 && (
              <div role="note" className="flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--warn)] px-2.5 py-1.5 text-sm">
                <span className="font-medium text-[var(--warn)]">이 품목 아닌가요?</span>
                {similar.map((it) => (
                  <button key={it.id} type="button" onClick={() => onPick?.(it.id)} className="rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 py-0.5 hover:bg-[var(--accent-soft)]">
                    {it.name}
                    {it.tag && <span className="ml-1 text-xs text-[var(--muted)]">{it.tag === "fit" ? "이 차종" : "범용"}</span>}
                  </button>
                ))}
                <span className="text-xs text-[var(--muted)]">같은 부품이면 눌러서 넣고, 다른 부품이면 그대로 등록하세요.</span>
              </div>
            )}
            <TextField help="st.partNo" name="partNo" defaultValue={initialPartNo ?? ""} />
            {isPart ? (
              <SelectField
                short
                help="est.newSource"
                name="source"
                required
                defaultValue="maker"
                options={Object.entries(sources).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            ) : (
              <>
                <TextField help="st.spec" name="spec" />
                <SelectField help="st.unit" name="unit" required defaultValue="개" options={STOCK_UNITS.map((u) => ({ value: u, label: u }))} />
              </>
            )}
            <NumberField help="est.newUnitWon" name="unitWon" required min={1} unit="원" defaultValue={null} />
            <RadioRow
              help="est.newVatMode"
              name="vatMode"
              required
              defaultValue="excluded"
              options={Object.entries(VAT_MODES).map(([value, label]) => ({
                value,
                label,
              }))}
            />
            <SupplierPicker suppliers={suppliers} defaultValue={supplierId} canCreate={canAddSupplier} helpKey="est.newSupplier" />
            <p className="text-xs text-[var(--muted)]">
              {kind === "car_part" && roId ? "차종은 이 수리 건 차로 저절로 들어갑니다. " : ""}
              같은 품번이나 같은 이름의 품목이 이미 있으면 새로 만들지 않고 그 품목을 넣습니다. 나머지 칸(사진·성적서·안전 재고 등)은 재고 품목 화면에서 보완합니다.
            </p>
            {error && (
              <p role="alert" className="text-sm font-medium text-[var(--danger)]">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className={buttonClass()}>
                {busy ? "등록 중…" : "등록하고 넣기"}
              </button>
              <button type="button" onClick={onClose} className={buttonClass("secondary")}>
                닫기
              </button>
            </div>
            <p className="text-xs text-[var(--muted)]">
              공구·비품·설비는{" "}
              <a href="/fixtures" className="underline">
                비품·자산
              </a>
              에서, 외주 작업은{" "}
              <a href="/outsource" className="underline">
                외주
              </a>
              에서 등록합니다(재고 품목이 아님).
            </p>
          </form>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
