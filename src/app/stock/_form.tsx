// 재고 품목 칸(새로 등록·고치기 같이 씀)
import Link from "@/app/_link";
import { EXP_CATEGORIES } from "@/modules/money/rules";
import { FIT_SCOPE_HINT, FIT_SCOPES, PART_SOURCES, type FitScope } from "@/modules/purchase/car-part";
import { itemExpCategory, PACK_UNITS, shownUnitWon, STOCK_KINDS, STOCK_UNITS, TRACK_HINT, TRACK_MODES, VAT_MODES, isVatMode, type TrackMode, type VatMode } from "@/modules/purchase/rules";
import { NumberField, RadioRow, SelectField, TextField } from "../_input";
import { AliasHint } from "../repairs/alias-hint";
import { DEFAULT_ALIASES, type Aliases } from "@/modules/repair/sub-alias";
import { KindLinksCategory, PackPreview, TrackHint, VatPreview } from "./item-assist";
import { SupplierPicker, type SupOpt } from "./supplier-picker";

type I = {
  name: string;
  kind: string;
  spec: string | null;
  unit: string;
  location: string | null;
  safetyQty: number;
  unitWon: number;
  vatMode: string;
  packAmount: number | null;
  packUnit: string | null;
  expCategory: string | null;
  chemicalId: string | null;
  expiryTracked: boolean;
  supplierId: string | null;
  trackMode: string;
  buyUnit: string | null;
  buyQty: number | null;
  partNo: string | null;
  source: string | null;
  fitScope: string | null;
};

export function ItemFields({
  i,
  suppliers,
  chemicals,
  canAddSupplier,
  canAddChemical,
  vatModeDefault = "excluded",
  track,
  aliases = DEFAULT_ALIASES,
}: {
  /** 다른 말 → 표준 말 표: 이름이 표준 이름과 다르면 권고(대표 2026-12-17) */
  aliases?: Aliases;
  /** 관리 방식 추천 기준(정책값) */
  track: { low: number; high: number; restockPaint?: boolean; restockConsumable?: boolean };
  i?: I;
  suppliers: SupOpt[];
  chemicals: { id: string; name: string; maker: string | null; hasMsds: string | null }[];
  canAddSupplier: boolean;
  canAddChemical: boolean;
  /** 새 등록: 직전에 등록한 품목의 방식 */
  vatModeDefault?: VatMode;
}) {
  const mode: VatMode = i && isVatMode(i.vatMode) ? i.vatMode : vatModeDefault;
  return (
    <>
      <TextField help="st.name" name="name" required defaultValue={i?.name} />
      <AliasHint field="name" mode="text" aliases={aliases} />
      <RadioRow help="st.kind" name="kind" required defaultValue={i?.kind} options={Object.entries(STOCK_KINDS).map(([value, label]) => ({ value, label }))} />
      <TextField help="st.spec" name="spec" defaultValue={i?.spec ?? ""} />
      <TextField help="st.partNo" name="partNo" defaultValue={i?.partNo ?? ""} />
      <SelectField short help="st.source" name="source" defaultValue={i?.source ?? ""} placeholder="부품 아님" options={Object.entries(PART_SOURCES).map(([value, label]) => ({ value, label }))} />
      <RadioRow help="st.fitScope" name="fitScope" defaultValue={i?.fitScope ?? ""} options={[{ value: "", label: "부품 아님" }, ...Object.entries(FIT_SCOPES).map(([value, label]) => ({ value, label: `${label}(${FIT_SCOPE_HINT[value as FitScope]})` }))]} />
      <SelectField help="st.unit" name="unit" required defaultValue={i?.unit ?? "개"} options={STOCK_UNITS.map((u) => ({ value: u, label: u }))} />
      <SelectField help="st.buyUnit" name="buyUnit" defaultValue={i?.buyUnit ?? ""} placeholder="묶음 아님(재고 단위로 삼)" options={STOCK_UNITS.map((u) => ({ value: u, label: u }))} />
      <NumberField help="st.buyQty" name="buyQty" min={2} max={100000} defaultValue={i?.buyQty ?? null} />
      <PackPreview />
      <NumberField help="st.packAmount" name="packAmount" min={1} defaultValue={i?.packAmount ?? null} />
      <SelectField help="st.packUnit" name="packUnit" defaultValue={i?.packUnit ?? ""} placeholder="단위" options={PACK_UNITS.map((u) => ({ value: u, label: u }))} />
      <TextField help="st.location" name="location" defaultValue={i?.location ?? ""} />
      <NumberField help="st.safetyQty" name="safetyQty" required min={0} defaultValue={i?.safetyQty ?? 0} />
      <NumberField help="st.unitWon" name="unitWon" min={0} unit="원" defaultValue={i ? shownUnitWon(i.unitWon, mode) : null} />
      <RadioRow help="st.vatMode" name="vatMode" required defaultValue={mode} options={Object.entries(VAT_MODES).map(([value, label]) => ({ value, label }))} />
      <VatPreview />
      <SelectField
        help="st.expCategory"
        name="expCategory"
        required
        defaultValue={i ? itemExpCategory(i) : ""}
        placeholder="구분을 고르면 저절로 들어감"
        options={Object.entries(EXP_CATEGORIES)
          .filter(([k]) => ["paint", "consumable", "parts", "equipment", "repair", "welfare", "other"].includes(k))
          .map(([value, label]) => ({ value, label }))}
      />
      <KindLinksCategory />
      <RadioRow help="st.trackMode" name="trackMode" defaultValue={i?.trackMode} options={Object.entries(TRACK_MODES).map(([value, label]) => ({ value, label: `${label}(${TRACK_HINT[value as TrackMode]})` }))} />
      <TrackHint low={track.low} high={track.high} restockPaint={track.restockPaint} restockConsumable={track.restockConsumable} />
      <RadioRow help="st.expiryTracked" name="expiryTracked" required defaultValue={i ? (i.expiryTracked ? "1" : "0") : undefined} options={[
        { value: "1", label: "관리함(도료·퍼티·경화제)" },
        { value: "0", label: "안 함" },
      ]} />
      <div>
        <SelectField
          help="st.chemicalId"
          name="chemicalId"
          defaultValue={i?.chemicalId ?? ""}
          placeholder="연결 안 함(화학물질 아님)"
          options={chemicals.map((c) => ({ value: c.id, label: `${c.name}${c.maker ? ` · ${c.maker}` : ""}${c.hasMsds ? "" : " (MSDS 없음)"}` }))}
        />
        <p className="mt-1 text-xs text-[var(--muted)]">
          목록에 없으면{" "}
          {canAddChemical ? (
            <Link href="/chemicals/new" target="_blank" className="text-[var(--accent)]">
              화학물질 등록(새 창)
            </Link>
          ) : (
            "안전환경 담당·대표에게 화학물질 등록을 요청"
          )}{" "}
          한 뒤 고릅니다.
        </p>
      </div>
      <div className="md:col-span-2">
        <SupplierPicker suppliers={suppliers} defaultValue={i?.supplierId} canCreate={canAddSupplier} />
      </div>
    </>
  );
}
