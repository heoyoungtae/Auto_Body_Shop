"use client";
// 차량 칸: 차대번호를 적으면 제조사·연식을 채우고, 제조사를 고르면 그 회사 차종을 목록으로 보여 주고,
// 차종을 고르면 세대 목록(코드·생산 연도)과 이 공업사에서 쓴 트림·색상 코드를 추천한다.
// 제조사·차종·세대·부분변경 목록은 차종 표(설정 › 차종)에서 온다(대표 2026-12-20, 코드에 박힌 목록을 쓰지 않음).
// 적은 글로 차종 표의 어느 줄에 이어질지 바로 보여 주고, 부분변경은 직접 고를 수도 있다(고르면 사람이 고른 짝).
// 차종·연식이 정해지면 세대를 고르고, 세대와 연식이 맞지 않으면 알려 준다(저장은 막지 않음).
// 비어 있는 칸만 채운다(사람이 적은 값은 건드리지 않음).
import { useEffect, useRef, useState } from "react";
import { COMMON_TRIMS, VEHICLE_OPTIONS } from "@/modules/customer/generations";
import { decodeVin } from "@/modules/customer/vehicles";
import { findMaker, FUELS, fuelText, inYears, matchCar, MATCH_WHY, norm, powerText, yearsText, type CarMatch } from "@/modules/customer/model-rules";
import type { ChoiceTable } from "@/modules/customer/models";
import { BODY_TYPES, bodyGuess, bodyName, isModelBody, modelBodyFor, modelBodyText, type BodyWords, type SharedBody } from "@/modules/repair/body-map";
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
  fuel?: string | null;
  /** 차종 표 짝(사람이 고른 짝이면 modelPick) */
  flId?: string | null;
  modelPick?: boolean | null;
  srcName?: string | null;
};
export type VehicleHints = {
  colors: Record<string, string[]>;
  trims: Record<string, string[]>;
  /** 차형 낱말(설정 › 견적 기준) */
  bodyWords?: BodyWords;
  sharedBody?: SharedBody;
  /** 색상 코드 표(설정 › 차량 색상 코드, 대표 2026-12-18): 코드를 고르면 색 이름·코트·광·색 종류를 불러온다 */
  colorTable?: ColorChoice[];
  /** 차종 표(설정 › 차종): 제조사·차종·세대·부분변경 목록과 짝짓기 */
  models?: ChoiceTable;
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

type CarNow = { maker: string; model: string; gen: string; year: string; fuel: string };
/** 지금 적은 글로 차종 표 짝짓기(서버 짝짓기와 같은 규칙, model-rules.ts) */
function matchNow(t: ChoiceTable | undefined, c: CarNow, srcName?: string | null): CarMatch | null {
  if (!t || !c.model.trim()) return null;
  return matchCar({ maker: c.maker, model: c.model, generation: c.gen, year: Number(c.year) || null, fuel: c.fuel, srcName }, t);
}
/** 차종 줄 이름(쏘렌토 MQ4 4세대 · 2020~) */
const modelRowText = (m: ChoiceTable["models"][number]) => [m.name, m.gen, m.genName].filter(Boolean).join(" ") + (yearsText(m) ? ` · ${yearsText(m)}` : "");
const flText = (f: ChoiceTable["fls"][number]) => [f.name, yearsText(f), f.power ? powerText(f.power) : null].filter(Boolean).join(" · ");

export function VehicleFields({ v, from, hints = { colors: {}, trims: {} } }: { v?: VehicleValues; from?: string; hints?: VehicleHints }) {
  const box = useRef<HTMLDivElement>(null);
  const T = hints.models;
  const [maker, setMaker] = useState(v?.maker ?? "");
  const [model, setModel] = useState(v?.model ?? "");
  const [gen, setGen] = useState(v?.generation ?? "");
  const [year, setYear] = useState(v?.year ? String(v.year) : "");
  const [fuel, setFuel] = useState(fuelText(v?.fuel));
  const [flPick, setFlPick] = useState(v?.modelPick && v.flId ? v.flId : "");
  const [note, setNote] = useState<string | null>(null);
  const [code, setCode] = useState(v?.colorCode ?? "");
  const tag = (x: unknown) => (x ? from : undefined);
  // 상품화 앱 차 이름은 차종 글을 고치지 않았을 때만 짝짓기에 쓴다(서버도 같은 값으로 짝짓는다)
  const src = model === (v?.model ?? "") ? v?.srcName : null;

  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    const read = () =>
      setTimeout(() => {
        setMaker(val(form, "maker"));
        setModel(val(form, "model"));
        setGen(val(form, "generation"));
        setYear(val(form, "year"));
        setFuel(val(form, "fuel"));
        setFlPick(val(form, "flId"));
      }, 0);
    form.addEventListener("assist:restored", read);
    return () => form.removeEventListener("assist:restored", read);
  }, []);

  /** 차종 표로 세대가 하나로 정해졌고 세대 칸이 비었으면 그 세대를 채운다 */
  const pickGen = (form: HTMLFormElement) => {
    const r = matchNow(T, { maker: val(form, "maker"), model: val(form, "model"), gen: "", year: val(form, "year"), fuel: val(form, "fuel") }, src);
    const m = r?.modelId ? T?.models.find((x) => x.id === r.modelId) : undefined;
    if (m?.gen && setField(form, "generation", m.gen)) {
      setGen(m.gen);
      return m.gen;
    }
    return null;
  };

  const onChange = (e: React.FormEvent<HTMLDivElement>) => {
    const t = e.target as unknown as HTMLInputElement;
    const form = t.form;
    if (!form) return;
    if (t.name === "maker") setMaker(t.value);
    if (t.name === "fuel") setFuel(t.value);
    if (t.name === "flId") setFlPick(t.value);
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
      // 차종 표에서 이 이름의 제조사가 하나면 비어 있는 제조사 칸을 채운다
      const r = matchNow(T, { maker: val(form, "maker"), model: t.value, gen: "", year: val(form, "year"), fuel: val(form, "fuel") }, null);
      const mk = r?.modelId ? T?.makers.find((k) => k.id === T.models.find((x) => x.id === r.modelId)?.makerId) : undefined;
      if (mk && setField(form, "maker", mk.name)) setMaker(mk.name);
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

  // 차종 표 목록: 고른 제조사의 차종 이름(없으면 모든 제조사), 이 차종의 세대 줄, 이은 세대의 부분변경 줄
  const mk = T ? findMaker(maker, T.makers) : undefined;
  const makerOpts = T
    ? [...T.makers].sort((a, b) => (a.origin === b.origin ? 0 : a.origin === "dom" ? -1 : 1)).map((m) => ({ value: m.name, label: m.name }))
    : [];
  if (maker && !makerOpts.some((o) => o.value === maker)) makerOpts.push({ value: maker, label: mk ? `${maker}(${mk.name})` : maker });
  const nameRows = T ? T.models.filter((m) => !mk || m.makerId === mk.id) : [];
  const models = [...new Map(nameRows.map((m) => [m.name, { value: m.name, label: mk ? undefined : T?.makers.find((k) => k.id === m.makerId)?.name }])).values()];
  const auto = matchNow(T, { maker, model, gen, year, fuel }, src);
  const autoModel = auto?.modelId ? T?.models.find((m) => m.id === auto.modelId) : undefined;
  const picked = flPick ? T?.fls.find((f) => f.id === flPick) : undefined;
  const curModel = picked ? T?.models.find((m) => m.id === picked.modelId) : autoModel;
  const sameName = curModel ? (T?.models ?? []).filter((m) => m.makerId === curModel.makerId && m.name === curModel.name) : nameRows.filter((m) => norm(model).startsWith(norm(m.name)) && norm(m.name).length > 1);
  const gens = sameName.filter((m) => m.gen);
  const genRow = gen ? sameName.find((m) => norm(m.gen) === norm(gen)) : undefined;
  const warn = genRow && Number(year) && !inYears(genRow, Number(year)) ? `${genRow.name} ${genRow.gen}${josa(genRow.gen ?? "", "은")} ${yearsText(genRow)} 생산입니다(연식 ${year}). 세대나 연식을 확인해 주세요` : null;
  // 세대를 못 정했으면 후보 세대들의 부분변경을 모두 보여 준다(연식에 맞는 것만). 하나를 고르면 세대도 정해진다
  const flRows = curModel
    ? (T?.fls ?? []).filter((f) => f.modelId === curModel.id)
    : (T?.fls ?? []).filter((f) => sameName.some((m) => m.id === f.modelId) && (!Number(year) || inYears(f, Number(year))));
  const genOf = (f: ChoiceTable["fls"][number]) => (curModel ? "" : (T?.models.find((m) => m.id === f.modelId)?.gen ?? ""));
  const autoFl = auto?.modelId && auto.flId ? T?.fls.find((f) => f.id === auto.flId) : undefined;
  const curFl = picked ?? autoFl;
  const curMaker = curModel ? T?.makers.find((k) => k.id === curModel.makerId) : undefined;
  const rowOrigin = curModel ? (curModel.origin ?? curMaker?.origin ?? null) : null;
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
        <SelectField help="veh.maker" name="maker" defaultValue={v?.maker ?? ""} placeholder="고르기" options={[...makerOpts, { value: "기타", label: "기타(표에 없음)" }]} from={tag(v?.maker)} />
        <TextField help="veh.model" name="model" defaultValue={v?.model ?? undefined} from={tag(v?.model)} suggestions={models} autoComplete="off" />
        <TextField
          help="veh.generation"
          name="generation"
          defaultValue={v?.generation ?? undefined}
          from={tag(v?.generation)}
          suggestions={gens.map((x) => ({ value: x.gen!, label: [x.genName, yearsText(x)].filter(Boolean).join(" · ") }))}
          autoComplete="off"
        />
      </div>
      {T && (
        <>
          <input type="hidden" name="modelShown" value="1" />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <SelectField help="veh.fuel" name="fuel" defaultValue={fuelText(v?.fuel)} placeholder="모름" options={[...FUELS, ...(fuel && !(FUELS as readonly string[]).includes(fuel) ? [fuel] : [])].map((f) => ({ value: f, label: f }))} from={tag(v?.fuel)} />
            <div className="xl:col-span-2">
              <SelectField
                key={curModel?.id ?? "none"}
                help="veh.fl"
                name="flId"
                defaultValue={picked && flRows.some((f) => f.id === picked.id) ? picked.id : ""}
                placeholder={autoFl ? `앱이 고름: ${flText(autoFl)}` : flRows.length ? "앱이 못 고름 — 골라 주세요" : curModel ? "이 차종은 부분변경 줄 없음" : model.trim() ? "차종 표에 맞는 줄 없음" : "차종을 먼저 적어 주세요"}
                options={flRows.map((f) => ({ value: f.id, label: [genOf(f), flText(f)].filter(Boolean).join(" · ") }))}
              />
            </div>
          </div>
          <ModelLine model={model} auto={auto} curModel={curModel} curFl={curFl} picked={!!picked} maker={curMaker?.name} origin={rowOrigin} shared={hints.sharedBody} />
        </>
      )}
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
          placeholder={curModel?.bodyType && isModelBody(curModel.bodyType) ? `차종 표대로(${modelBodyText(curModel.bodyType, hints.sharedBody)})` : `제조사·차종 이름으로 짐작(${BODY_TYPES[modelBodyFor(null, bodyName({ maker, model }), hints.bodyWords, hints.sharedBody) ?? bodyGuess(bodyName({ maker, model }), hints.bodyWords) ?? "sedan"]}${bodyGuess(bodyName({ maker, model }), hints.bodyWords) ? "" : " — 모름"})`}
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
        <SelectField help="veh.origin" name="origin" defaultValue={v?.origin ?? ""} placeholder={rowOrigin === "dom" || rowOrigin === "imp" ? `차종 표대로(${ORIGINS[rowOrigin]})` : `제조사로 짐작${maker ? `(${originOf(maker) ? ORIGINS[originOf(maker)!] : "모름"})` : ""}`} options={opts(ORIGINS)} from={tag(v?.origin)} />
      </div>
      <input type="hidden" name="optionsShown" value="1" />
      <CheckGroup help="veh.options" name="options" options={Object.entries(VEHICLE_OPTIONS).map(([value, label]) => ({ value, label }))} defaultChecked={v?.options ?? []} />
    </div>
  );
}

/** 적은 글이 차종 표 어느 줄에 이어지는지 한 줄로(저장하면 이렇게 이어짐) */
function ModelLine({ model, auto, curModel, curFl, picked, maker, origin, shared }: { shared?: SharedBody; model: string; auto: CarMatch | null; curModel?: ChoiceTable["models"][number]; curFl?: ChoiceTable["fls"][number]; picked: boolean; maker?: string; origin: string | null }) {
  if (!model.trim() && !picked) return null;
  if (!curModel)
    return (
      <p className="text-xs text-[var(--warn)]" data-model-line>
        ⚠ 차종 표에서 못 찾음{auto && auto.modelId === null ? `(${MATCH_WHY[auto.why]})` : ""}. 저장하면 설정 › 차종 &apos;짝 확인&apos;에 올라갑니다
      </p>
    );
  return (
    <p className="text-xs text-[var(--muted)]" data-model-line>
      차종 표: <b className="text-[var(--fg)]">{[maker, curModel.name, curModel.gen].filter(Boolean).join(" ")}</b>
      {curModel.genName ? ` (${curModel.genName}${yearsText(curModel) ? `, ${yearsText(curModel)}` : ""})` : yearsText(curModel) ? ` (${yearsText(curModel)})` : ""}
      {curFl ? (
        <>
          {" › "}
          <b className="text-[var(--fg)]">{curFl.name}</b> {curFl.power ? `· ${powerText(curFl.power)}` : ""}
        </>
      ) : (
        " › 부분변경 모름"
      )}
      {curModel.bodyType && isModelBody(curModel.bodyType) ? ` · ${modelBodyText(curModel.bodyType, shared)}` : ""}
      {origin === "dom" || origin === "imp" ? ` · ${ORIGINS[origin]}` : ""}
      {picked ? " · 직접 고름" : ""}
    </p>
  );
}
