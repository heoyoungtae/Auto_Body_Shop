"use client";
// 차량 칸: 차대번호를 적으면 제조사·연식을 채우고, 제조사를 고르면 그 회사 차종을 목록으로 보여 주고,
// 차종을 고르면 세대 목록(코드·생산 연도)과 이 공업사에서 쓴 트림·색상 코드를 추천한다.
// 차종·연식이 정해지면 세대를 고르고, 세대와 연식이 맞지 않으면 알려 준다(저장은 막지 않음).
// 비어 있는 칸만 채운다(사람이 적은 값은 건드리지 않음).
import { useEffect, useRef, useState } from "react";
import { COMMON_TRIMS, generationFor, generationsOf, genLabel, VEHICLE_OPTIONS, yearMismatch } from "@/modules/customer/generations";
import { decodeVin, MAKER_NAMES, MAKERS, makerOf } from "@/modules/customer/vehicles";
import { BODY_TYPES, bodyGuess, bodyName, type BodyWords } from "@/modules/repair/body-map";
import { CheckGroup, SelectField, TextField } from "../_input";
import { COATS, COLOR_KINDS, familyText, GLOSS } from "@/modules/customer/paint-info";
import type { ColorChoice } from "@/modules/customer/colors";
import { ORIGINS, originOf } from "@/modules/repair/partner-rate-rules";
import { josa } from "@/modules/platform/josa";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

export type VehicleValues = {
  plateNo?: string;
  vin?: string | null;
  maker?: string | null;
  model?: string | null;
  generation?: string | null;
  trim?: string | null;
  year?: number | null;
  colorCode?: string | null;
  colorName?: string | null;
  coat?: number | null;
  gloss?: string | null;
  colorKind?: string | null;
  origin?: string | null;
  options?: string[] | null;
  bodyType?: string | null;
};
export type VehicleHints = {
  colors: Record<string, string[]>;
  trims: Record<string, string[]>;
  /** 차형 낱말(설정 › 견적 기준) */
  bodyWords?: BodyWords;
  /** 색상 코드 표(설정 › 차량 색상 코드, 대표 2026-12-18): 코드를 고르면 색 이름·코트·광·색 종류를 불러온다 */
  colorTable?: ColorChoice[];
};

/** 값이 있어도 바꾼다(색상 코드를 바꾸면 그 코드의 색 값을 불러옴) */
function putField(form: HTMLFormElement, name: string, value: string) {
  const el = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
  if (!el || el.value === value) return;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** 색상 코드 표에서 이 제조사·코드 줄 찾기(제조사가 비었거나 맞는 줄이 없으면 코드만 같은 줄이 하나일 때) */
export function colorRowOf(table: ColorChoice[] | undefined, maker: string, code: string) {
  const c = code.trim().toUpperCase();
  if (!c || !table) return null;
  const same = table.filter((x) => x.code === c);
  return same.find((x) => (x.maker ?? "") === maker.trim()) ?? (same.length === 1 && (!maker.trim() || !same[0].maker) ? same[0] : null);
}

function setField(form: HTMLFormElement, name: string, value: string) {
  const el = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
  if (!el || el.value) return false;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}
const val = (form: HTMLFormElement, name: string) => ((form.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "").trim();

export function VehicleFields({ v, from, hints = { colors: {}, trims: {} } }: { v?: VehicleValues; from?: string; hints?: VehicleHints }) {
  const box = useRef<HTMLDivElement>(null);
  const [maker, setMaker] = useState(v?.maker ?? "");
  const [model, setModel] = useState(v?.model ?? "");
  const [gen, setGen] = useState(v?.generation ?? "");
  const [year, setYear] = useState(v?.year ? String(v.year) : "");
  const [note, setNote] = useState<string | null>(null);
  const [code, setCode] = useState(v?.colorCode ?? "");
  const tag = (x: unknown) => (x ? from : undefined);

  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    const read = () =>
      setTimeout(() => {
        setMaker(val(form, "maker"));
        setModel(val(form, "model"));
        setGen(val(form, "generation"));
        setYear(val(form, "year"));
      }, 0);
    form.addEventListener("assist:restored", read);
    return () => form.removeEventListener("assist:restored", read);
  }, []);

  /** 차종·연식이 정해졌고 세대 칸이 비었으면 세대를 고른다 */
  const pickGen = (form: HTMLFormElement) => {
    const x = generationFor(val(form, "model"), Number(val(form, "year")) || null);
    if (x && setField(form, "generation", x.code)) {
      setGen(x.code);
      return x.code;
    }
    return null;
  };

  const onChange = (e: React.FormEvent<HTMLDivElement>) => {
    const t = e.target as unknown as HTMLInputElement;
    const form = t.form;
    if (!form) return;
    if (t.name === "maker") setMaker(t.value);
    if (t.name === "colorCode") {
      setCode(t.value);
      // 표에 있는 코드면 그 색 값을 불러온다(다른 차와 함께 쓰는 값)
      const row = colorRowOf(hints.colorTable, val(form, "maker"), t.value);
      if (row) {
        putField(form, "colorName", row.name ?? "");
        putField(form, "coat", row.coat ? String(row.coat) : "");
        putField(form, "gloss", row.gloss ?? "");
        putField(form, "colorKind", row.kind ?? "");
      }
    }
    if (t.name === "generation") setGen(t.value.trim());
    if (t.name === "year") {
      setYear(t.value);
      pickGen(form);
    }
    if (t.name === "model") {
      setModel(t.value);
      const m = makerOf(t.value);
      if (m && setField(form, "maker", m)) setMaker(m);
      pickGen(form);
    }
    if (t.name === "vin") {
      const d = decodeVin(t.value);
      if (!d) return setNote(t.value.trim().length >= 17 ? "차대번호 형식이 맞지 않습니다(영문·숫자 17자리, I·O·Q 없음)" : null);
      const filled: string[] = [];
      if (d.maker && setField(form, "maker", d.maker)) {
        setMaker(d.maker);
        filled.push(`제조사 ${d.maker}`);
      }
      if (d.year && setField(form, "year", String(d.year))) {
        setYear(String(d.year));
        filled.push(`연식 ${d.year}`);
      }
      const g = pickGen(form);
      if (g) filled.push(`세대 ${g}`);
      setNote(filled.length ? `차대번호에서 ${filled.join(", ")}${josa(filled.join(", "), "을")} 채웠습니다` : d.year ? `차대번호 연식: ${d.year}` : null);
    }
  };

  const models = (maker && MAKERS[maker]) || MAKER_NAMES.flatMap((k) => MAKERS[k]);
  const gens = generationsOf(model);
  const warn = yearMismatch(model, gen, Number(year) || null);
  const own = hints.trims[model] ?? [];
  const common = (COMMON_TRIMS[maker] ?? []).filter((t) => !own.includes(t));
  const trimList = [...own.map((t) => ({ value: t, label: `${model}에서 쓴 트림` })), ...common.map((t) => ({ value: t, label: `${maker} 흔한 트림(모델마다 다를 수 있음)` }))];
  // 색상 코드 추천: 이 차종에서 쓴 코드 먼저, 그다음 같은 제조사 코드(표의 색 이름을 함께)
  const table = hints.colorTable ?? [];
  const used = hints.colors[model] ?? [];
  const mine = table.filter((c) => !maker || !c.maker || c.maker === maker);
  const colorList = [
    ...used.map((c) => ({ value: c, label: [table.find((x) => x.code === c && (!maker || x.maker === maker))?.name, `${model}에서 쓴 코드`].filter(Boolean).join(" · ") })),
    ...mine.filter((c) => !used.includes(c.code)).map((c) => ({ value: c.code, label: [c.name, c.models.length ? `차종 ${c.models.length}` : null].filter(Boolean).join(" · ") })),
  ];
  const row = colorRowOf(table, maker, code);

  return (
    <div ref={box} onInput={onChange} onChange={onChange} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <TextField help="veh.plate" name="plateNo" defaultValue={v?.plateNo} from={tag(v?.plateNo)} autoComplete="off" />
        <div className="xl:col-span-2">
          <TextField help="veh.vin" name="vin" defaultValue={v?.vin ?? undefined} from={tag(v?.vin)} autoComplete="off" />
          {note && <p className="mt-1 text-xs text-[var(--accent)]">{note}</p>}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <SelectField help="veh.maker" name="maker" defaultValue={v?.maker ?? ""} placeholder="고르기" options={MAKER_NAMES.map((m) => ({ value: m, label: m }))} from={tag(v?.maker)} />
        <TextField help="veh.model" name="model" defaultValue={v?.model ?? undefined} from={tag(v?.model)} suggestions={models.map((m) => ({ value: m }))} autoComplete="off" />
        <TextField
          help="veh.generation"
          name="generation"
          defaultValue={v?.generation ?? undefined}
          from={tag(v?.generation)}
          suggestions={gens.map((x) => ({ value: x.code, label: genLabel(x) }))}
          autoComplete="off"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div>
          <TextField help="veh.year" name="year" inputMode="numeric" maxLength={4} defaultValue={v?.year ? String(v.year) : undefined} from={tag(v?.year)} />
          {warn && <p className="mt-1 text-xs text-[var(--warn)]">⚠ {warn}</p>}
        </div>
        <TextField help="veh.trim" name="trim" defaultValue={v?.trim ?? undefined} from={tag(v?.trim)} suggestions={trimList} autoComplete="off" />
        <div>
          <TextField help="veh.color" name="colorCode" defaultValue={v?.colorCode ?? undefined} from={tag(v?.colorCode)} suggestions={colorList} autoComplete="off" />
          {code.trim() && (
            <p className="mt-1 text-xs text-[var(--muted)]">
              {row ? `색상 코드 표에서 불러옴${row.family ? ` · ${familyText(row.family)}` : ""}` : "표에 없는 코드: 저장하면 색상 코드 표에 새로 더합니다"}
            </p>
          )}
        </div>
        <SelectField
          help="veh.body"
          name="bodyType"
          defaultValue={v?.bodyType ?? ""}
          from={tag(v?.bodyType)}
          placeholder={`제조사·차종 이름으로 짐작(${BODY_TYPES[bodyGuess(bodyName({ maker, model }), hints.bodyWords) ?? "sedan"]}${bodyGuess(bodyName({ maker, model }), hints.bodyWords) ? "" : " — 모름"})`}
          options={Object.entries(BODY_TYPES).map(([value, label]) => ({ value, label }))}
        />
      </div>
      {/* 도장 정보·국산/수입(대표 2026-12-04): 테크베이 차는 관제 차량 정보에서 채워진다 */}
      <input type="hidden" name="paintShown" value="1" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <TextField help="veh.colorName" name="colorName" defaultValue={v?.colorName ?? undefined} from={tag(v?.colorName)} autoComplete="off" />
        <SelectField help="veh.coat" name="coat" defaultValue={v?.coat ? String(v.coat) : ""} placeholder="모름" options={opts(COATS)} from={tag(v?.coat)} />
        <SelectField help="veh.gloss" name="gloss" defaultValue={v?.gloss ?? ""} placeholder="모름" options={opts(GLOSS)} from={tag(v?.gloss)} />
        <SelectField help="veh.colorKind" name="colorKind" defaultValue={v?.colorKind ?? ""} placeholder="모름" options={opts(COLOR_KINDS)} from={tag(v?.colorKind)} />
        <SelectField help="veh.origin" name="origin" defaultValue={v?.origin ?? ""} placeholder={`제조사로 짐작${maker ? `(${originOf(maker) ? ORIGINS[originOf(maker)!] : "모름"})` : ""}`} options={opts(ORIGINS)} from={tag(v?.origin)} />
      </div>
      <input type="hidden" name="optionsShown" value="1" />
      <CheckGroup help="veh.options" name="options" options={Object.entries(VEHICLE_OPTIONS).map(([value, label]) => ({ value, label }))} defaultChecked={v?.options ?? []} />
    </div>
  );
}
