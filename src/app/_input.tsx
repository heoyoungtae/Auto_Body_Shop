"use client";
// 입력도우미 부품. 모든 입력 칸은 이 부품으로 만들고 help 키(src/modules/help/fields.ts)를 꼭 넘긴다.
// 칸마다: 이름·필수 표시, ? 자세히, 한 줄 안내·예시, 한글 오류 안내, 불러온 값의 출처 표시.
// 값은 브라우저 폼이 그대로 보낸다(제어하지 않음). 그래야 서버 오류로 돌아왔을 때 _assist.tsx 가 값을 되살릴 수 있다.
import { appPick, PICK_KINDS, pickText, type PickKind } from "./_pick-props";
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { FIELD_HELP, type FieldHelpKey } from "@/modules/help/fields";
import { HelpButton, useFieldHelpOff } from "./_help-drawer";
import { addDaysIso, dayLabel, koMoney, seoulToday } from "./_format";
import { applyShape, fieldTraits, numberWidth, selectWidth, textareaRows } from "./_field-traits";
import { SubmitButton } from "./_submit";
import { SuggestInput } from "./_suggest";
import { josa } from "@/modules/platform/josa";

const inputBox =
  "block w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-base shadow-[var(--shadow)] outline-none transition-colors focus:border-[var(--accent)] focus:ring-3 focus:ring-[var(--accent)]/15 aria-[invalid=true]:border-[var(--danger)]";

type El = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** 브라우저 기본(영문·짧은) 검사 문구를 칸 이름을 넣은 한글 안내로 바꾼다 */
function koMessage(el: El, label: string, formatMsg?: string): string {
  const v = el.validity;
  if (v.valueMissing) return el instanceof HTMLSelectElement ? `'${label}'${josa(label, "을")} 골라 주세요` : `'${label}'${josa(label, "을")} 적어 주세요`;
  if (v.patternMismatch) return formatMsg ?? `'${label}' 형식을 확인해 주세요`;
  if (v.typeMismatch) return `'${label}' 형식을 확인해 주세요`;
  if (v.tooShort) return `'${label}'${josa(label, "은")} ${(el as HTMLInputElement).minLength}자 이상이어야 합니다`;
  if (v.tooLong) return `'${label}'${josa(label, "은")} ${(el as HTMLInputElement).maxLength}자까지입니다`;
  if (v.rangeUnderflow) return `'${label}'${josa(label, "은")} ${(el as HTMLInputElement).min} 이상이어야 합니다`;
  if (v.rangeOverflow) return `'${label}'${josa(label, "은")} ${(el as HTMLInputElement).max} 이하여야 합니다`;
  if (v.badInput) return `'${label}'에 올바른 값을 넣어 주세요`;
  return el.validationMessage;
}

/** 칸의 한글 오류 상태. 제출 시 invalid 이벤트에서 채우고, 고치면 지운다 */
function useKoValidity(label: string, formatMsg?: string, extra?: (el: El) => string | null) {
  const [error, setError] = useState<string | null>(null);
  const check = (el: El) => {
    el.setCustomValidity("");
    const custom = extra?.(el) ?? null;
    if (custom) el.setCustomValidity(custom);
    return custom ?? (el.validity.valid ? null : koMessage(el, label, formatMsg));
  };
  return {
    error,
    onInvalid: (e: React.FormEvent<El>) => {
      const el = e.currentTarget;
      const msg = check(el) ?? koMessage(el, label, formatMsg);
      el.setCustomValidity(msg);
      setError(msg);
    },
    /** 입력할 때마다: 이미 오류가 보이는 칸만 다시 검사해 바로 풀어 준다 */
    revalidate: (el: El) => {
      const msg = check(el);
      if (error) setError(msg);
    },
  };
}

export function Shell({
  id,
  helpKey,
  label,
  required,
  error,
  from,
  aside,
  fit,
  noHelp,
  children,
}: {
  /** 칸 ?를 빼고 패널 제목 ? 하나로 설명한다(대표 2026-12-23 "제목 ?과 통합") */
  noHelp?: boolean;
  /** 칸 폭이 정해져 있음(번호·금액·날짜·고르기 등) — 넓은 화면에서 필요한 폭만 쓰고 옆 칸과 한 줄에 놓인다(휴대폰은 두 개씩 한 줄) */
  fit?: boolean;
  id: string;
  helpKey: FieldHelpKey;
  label?: string;
  required?: boolean;
  error?: string | null;
  from?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const h = FIELD_HELP[helpKey];
  const name = label ?? h.label;
  const off = useFieldHelpOff();
  return (
    // 칸 하나 = 이름 칸(.fld-label) + 입력 칸(.fld-body). 넓은 화면에서는 globals.css 의 .fld 규칙으로
    // 이름은 왼쪽 회색 칸, 입력은 오른쪽 칸인 '양식 표' 모양이 되고, 휴대폰에서는 같은 상자 위쪽에 작은 이름 띠가 온다(대표 지시 2026-11-12 "짜임새", 2026-12-12 "촘촘히").
    <div className="fld group/field text-sm" data-help={helpKey} data-fit={fit ? "" : undefined}>
      <div className="fld-label flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <label htmlFor={id} className="font-medium">
          {name}
        </label>
        {/* 비워도 되는 칸은 표시하지 않는다(화면이 덜 복잡하게). 꼭 적을 칸만 '필수' */}
        {required && <span aria-label="필수" className="text-xs font-semibold text-[var(--danger)]">*</span>}
        {!noHelp && !off && <HelpButton topic={{ kind: "field", id: helpKey, label }} name={name} />}
      </div>
      <div className="fld-body relative min-w-0">
        {children}
        {from && <p className="mt-1 text-xs text-[var(--accent)]">↳ {from}에서 불러옴</p>}
        {error ? (
          <p id={`${id}-msg`} role="alert" className="mt-1 text-xs font-medium text-[var(--danger)]">
            {error}
          </p>
        ) : (
          ("hint" in h || "example" in h) && (
            // 한 줄 안내는 그 칸을 누르고 있을 때만 칸 아래에 떠서 보인다(늘 펼치면 화면이 길어짐). 자리를 차지하지 않게 띄운다:
            // 자리를 차지하면 다른 단추를 누르는 순간 안내가 접히며 단추가 위로 밀려 첫 클릭이 헛돈다(2026-12-02 견적 '넣기'). 화면 읽기 프로그램은 늘 읽는다(aria-describedby)
            <p id={`${id}-msg`} className="pointer-events-none absolute left-0 top-full z-20 mt-1 hidden max-w-full rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--muted)] shadow group-focus-within/field:block">
              {"hint" in h && h.hint}
              {"example" in h && h.example && <span className="ml-1">(예: {h.example})</span>}
            </p>
          )
        )}
        {aside}
      </div>
    </div>
  );
}

type Common = { help: FieldHelpKey; name: string; label?: string; required?: boolean; from?: string };

/** 한 줄 글자 칸. suggestions 를 주면 칸을 누를 때 고를 목록이 뜬다(앞선 전표 번호 등) */
export function TextField({
  help,
  name,
  label,
  required,
  from,
  suggestions,
  lower,
  clearable,
  noHelp,
  ...rest
}: Common & Omit<ComponentProps<"input">, "name" | "required"> & { noHelp?: boolean; suggestions?: { value: string; label?: string }[]; lower?: boolean; /** 오른쪽 × 단추: 비우고 바로 조회(조회 칸, 대표 2026-12-05) */ clearable?: boolean }) {
  const id = useId();
  const [hasVal, setHasVal] = useState(!!String(rest.defaultValue ?? rest.value ?? ""));
  const h = FIELD_HELP[help];
  const fmt = "format" in h ? h.format : undefined;
  const v = useKoValidity(label ?? h.label, fmt?.message);
  // 칸 성격(폭·키패드·형식)은 help 키로 정한다. 화면에서 직접 준 속성이 이긴다
  const t = fieldTraits(help, h, rest.type);
  // 날짜·달·시각 칸은 앱 자체 칸(대표 2026-12-24 "모든 화면의 날짜 칸은 앱 것으로 사용한다")
  const pick = rest.type && PICK_KINDS.has(rest.type) ? appPick(rest.type as PickKind) : null;
  const prev = useRef(String(rest.defaultValue ?? rest.value ?? ""));
  const suggestOpts = (suggestions ?? []).map((s) => ({ value: s.value, meta: s.label && s.label !== s.value ? [s.label] : [] }));
  return (
    <Shell fit={!!t.maxWidth} id={id} helpKey={help} label={label} required={required} error={v.error} from={from} noHelp={noHelp}>
      <SuggestInput
        options={suggestOpts}
        id={id}
        name={name}
        required={required}
        {...t.attrs}
        placeholder={"example" in h ? h.example : pick?.placeholder}
        pattern={pick?.pattern ?? fmt?.pattern}
        maxLength={pick?.maxLength ?? ("maxLength" in h ? h.maxLength : undefined)}
        aria-invalid={!!v.error}
        aria-describedby={`${id}-msg`}
        {...rest}
        {...(pick ? { type: pick.type, "data-pick": pick["data-pick"], inputMode: pick.inputMode, autoComplete: pick.autoComplete, title: rest.title ?? pick.title, ...(rest.defaultValue !== undefined ? { defaultValue: pickText(pick["data-pick"], rest.defaultValue as string) } : {}) } : {})}
        onInvalid={v.onInvalid}
        onInput={(e) => {
          const el = e.currentTarget;
          const ne = e.nativeEvent as InputEvent;
          // 한글 조합 중에는 값을 건드리지 않는다(글자가 깨짐)
          const shape = lower ? "lower" : t.shape;
          if (shape && !ne.isComposing) applyShape(el, shape, ne.inputType ?? "", prev.current);
          prev.current = el.value;
          if (clearable) setHasVal(!!el.value);
          v.revalidate(el);
        }}
        style={t.maxWidth ? { width: t.maxWidth, maxWidth: "100%" } : undefined}
        className={`h-11 ${inputBox}${clearable ? " pr-9" : ""}`}
      />
      {clearable && hasVal && (
        <button
          type="button"
          aria-label="지우기"
          title="지우기"
          onClick={(e) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (!el) return;
            el.value = "";
            prev.current = "";
            setHasVal(false);
            const f = el.form;
            if (f) f.requestSubmit();
            else el.focus();
            e.currentTarget.blur();
          }}
          className="absolute right-1.5 top-[22px] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-base text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
        >
          ×
        </button>
      )}
    </Shell>
  );
}

/** 여러 줄 칸: 글자 수, 자주 쓰는 문구 넣기 */
export function TextAreaField({ help, name, label, required, from, defaultValue, rows }: Common & { defaultValue?: string; rows?: number }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const ref = useRef<HTMLTextAreaElement>(null);
  const max = "maxLength" in h ? h.maxLength : undefined;
  const [count, setCount] = useState(String(defaultValue ?? "").length);
  const v = useKoValidity(label ?? h.label);
  useResync(ref, () => setCount(ref.current?.value.length ?? 0));
  const insert = (t: string) => {
    const el = ref.current;
    if (!el) return;
    const at = el.selectionStart ?? el.value.length;
    const before = el.value.slice(0, at);
    const glue = before && !before.endsWith("\n") ? "\n" : "";
    el.value = before + glue + t + el.value.slice(el.selectionEnd ?? at);
    const caret = (before + glue + t).length;
    el.focus();
    el.setSelectionRange(caret, caret);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const templates = "templates" in h ? h.templates : undefined;
  // 글자 수 상한으로 처음 높이를 정하고, 적는 만큼 늘어난다(최대 24줄쯤)
  const lines = rows ?? textareaRows(max);
  return (
    <Shell
      id={id}
      helpKey={help}
      label={label}
      required={required}
      error={v.error}
      from={from}
      aside={
        max ? (
          <p className={`mt-0.5 text-right text-xs ${count > max * 0.9 ? "text-[var(--warn)]" : "text-[var(--muted)]"}`}>
            {count.toLocaleString("ko-KR")} / {max.toLocaleString("ko-KR")}자
          </p>
        ) : null
      }
    >
      {templates && (
        <div className="mb-1.5 flex flex-wrap gap-1" aria-label="문구 넣기">
          <span className="self-center text-xs text-[var(--muted)]">문구 넣기:</span>
          {templates.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => insert(t)}
              className="min-h-8 rounded-full border border-[var(--line-strong)] px-2.5 text-xs hover:bg-[var(--surface-2)]"
            >
              {t.split("\n")[0].replace(/[:：]\s*$/, "").slice(0, 24) || t.slice(0, 24)}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        id={id}
        name={name}
        required={required}
        defaultValue={defaultValue}
        rows={lines}
        maxLength={max}
        autoComplete="off"
        placeholder={"example" in h ? `예: ${h.example}` : undefined}
        aria-invalid={!!v.error}
        aria-describedby={`${id}-msg`}
        onInvalid={v.onInvalid}
        onInput={(e) => {
          setCount(e.currentTarget.value.length);
          v.revalidate(e.currentTarget);
        }}
        style={{ minHeight: `${lines * 1.5 + 1.1}em` }}
        className={`max-h-[36em] resize-y py-2 leading-6 [field-sizing:content] ${inputBox}`}
      />
    </Shell>
  );
}

/**
 * 숫자 칸: 쉼표를 넣어 보여 주고, 단위·범위·지금 값·제안값과 비교하고, 금액이면 한글로 읽어 준다.
 * 보이는 칸은 이름이 없고, 쉼표 뺀 숫자를 같은 name 의 숨은 칸이 보낸다.
 */
export function NumberField({
  help,
  name,
  label,
  required,
  from,
  defaultValue,
  unit,
  min,
  max,
  current,
  suggested,
  placeholder,
}: Common & { defaultValue?: number | null; unit?: string; min?: number; max?: number; current?: number; suggested?: number; /** 빈 칸 안내 글. 주면 도움말 예시 대신 이것을 보인다(예시 숫자가 진짜 값처럼 보일 때) */ placeholder?: string }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const shown = useRef<HTMLInputElement>(null);
  const raw = useRef<HTMLInputElement>(null);
  const [num, setNum] = useState<number | null>(defaultValue ?? null);
  const name_ = label ?? h.label;
  const rangeMsg = (n: number | null) => {
    if (n == null) return null;
    if (min != null && n < min) return `'${name_}'${josa(name_, "은")} ${min.toLocaleString("ko-KR")} 이상이어야 합니다`;
    if (max != null && n > max) return `'${name_}'${josa(name_, "은")} ${max.toLocaleString("ko-KR")} 이하여야 합니다`;
    return null;
  };
  const v = useKoValidity(name_, "숫자만 적어 주세요", (el) => rangeMsg(parse(el.value)));
  useResync(shown, (kind) => {
    // 되살릴 때는 숨은 칸에 들어간 값을, 폼을 비울 때는 처음 값을 쓴다
    const n = kind === "restored" ? parse(raw.current?.value ?? "") : (defaultValue ?? null);
    if (shown.current) shown.current.value = n == null ? "" : n.toLocaleString("ko-KR");
    setNum(n);
  });
  const money = unit?.includes("원");
  const live = rangeMsg(num);
  const width = numberWidth({ unit, max });
  return (
    <Shell
      fit
      id={id}
      helpKey={help}
      label={label}
      required={required}
      error={v.error}
      from={from}
      aside={
        <div className="mt-1 space-y-0.5 text-xs">
          {(min != null || max != null) && (
            <p className="text-[var(--muted)]">
              범위: {min != null ? min.toLocaleString("ko-KR") : "0"} ~ {max != null ? max.toLocaleString("ko-KR") : "제한 없음"}
            </p>
          )}
          {(current != null || suggested != null) && (
            <p className="text-[var(--muted)]">
              {current != null && <>지금 {current.toLocaleString("ko-KR")}</>}
              {current != null && suggested != null && " · "}
              {suggested != null && <>표준서 제안 {suggested.toLocaleString("ko-KR")}</>}
              {num != null && current != null && num !== current && (
                <b className="ml-1 text-[var(--fg)]">
                  → {num > current ? "+" : ""}
                  {(num - current).toLocaleString("ko-KR")}
                  {current !== 0 && ` (${num > current ? "+" : ""}${Math.round(((num - current) / current) * 100)}%)`}
                </b>
              )}
              {num != null && current != null && num === current && <b className="ml-1 text-[var(--warn)]">지금 값과 같음</b>}
            </p>
          )}
          {money && num != null && num > 0 && <p className="text-[var(--muted)]">읽기: {koMoney(num)}</p>}
          {live && !v.error && <p className="text-[var(--warn)]">{live}</p>}
        </div>
      }
    >
      <div className="flex items-center gap-2">
        <input
          ref={shown}
          id={id}
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="next"
          required={required}
          defaultValue={defaultValue == null ? "" : defaultValue.toLocaleString("ko-KR")}
          pattern="[0-9,\s]*"
          placeholder={placeholder ?? ("example" in h ? h.example : undefined)}
          aria-invalid={!!v.error}
          aria-describedby={`${id}-msg`}
          onInvalid={v.onInvalid}
          onInput={(e) => {
            const el = e.currentTarget;
            const digits = el.value.replace(/[^\d]/g, "");
            const n = digits === "" ? null : Number(digits);
            const fromEnd = el.value.length - (el.selectionStart ?? el.value.length);
            el.value = n == null ? "" : n.toLocaleString("ko-KR");
            const caret = Math.max(0, el.value.length - fromEnd);
            el.setSelectionRange(caret, caret);
            setNum(n);
            v.revalidate(el);
          }}
          style={{ width, maxWidth: "100%" }}
          className={`h-11 text-right tabular-nums ${inputBox}`}
        />
        {unit && <span className="shrink-0 text-sm text-[var(--muted)]">{unit}</span>}
      </div>
      {/* 숨은 칸은 브라우저가 value 를 속성으로 다뤄서, 상태로 묶어 두어야 다시 그려도 값이 지워지지 않는다 */}
      <input ref={raw} type="hidden" name={name} value={num == null ? "" : String(num)} data-raw-for={id} />
    </Shell>
  );
}

const parse = (s: string) => {
  const d = s.replace(/[^\d]/g, "");
  return d === "" ? null : Number(d);
};

/** 날짜 칸: 빠른 선택 단추, 요일·며칠 뒤 표시 */
export function DateField({ help, name, label, required, from, defaultValue, min, quick = ["today", "tomorrow", "week", "nextMonth"], plain, inlineDay }: Common & { defaultValue?: string; min?: string; quick?: ("today" | "tomorrow" | "week" | "nextMonth")[]; /** 요일 줄 없이 칸만(제목에 이미 날짜·요일이 있는 한 줄 조회용) */ plain?: boolean; /** 요일을 날짜 칸 안에 보이고 빠른 단추·아래 설명 줄은 뺀다(대표 2026-12-08 발주서 요청 납기) */ inlineDay?: boolean }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const ref = useRef<HTMLInputElement>(null);
  const [val, setVal] = useState(defaultValue ?? "");
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(seoulToday()), []);
  const v = useKoValidity(label ?? h.label, undefined, (el) => (min && el.value && el.value < min ? `'${label ?? h.label}'${josa(label ?? h.label, "은")} ${min}부터 고를 수 있습니다` : null));
  useResync(ref, () => setVal(ref.current?.value ?? ""));
  const set = (d: string) => {
    const el = ref.current;
    if (!el) return;
    el.value = d;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const chips = today
    ? {
        today: ["오늘", today],
        tomorrow: ["내일", addDaysIso(today, 1)],
        week: ["1주 뒤", addDaysIso(today, 7)],
        nextMonth: ["다음 달 1일", `${nextMonthFirst(today)}`],
      }
    : null;
  return (
    <Shell fit id={id} helpKey={help} label={label} required={required} error={v.error} from={from} aside={val && today && !plain && !inlineDay ? <p className="mt-0.5 text-xs text-[var(--muted)]">{dayLabel(val, today)}</p> : null}>
      <span className="relative inline-block max-w-full">
      <input
        ref={ref}
        id={id}
        {...appPick("date")}
        name={name}
        required={required}
        defaultValue={defaultValue}
        min={min}
        aria-invalid={!!v.error}
        aria-describedby={`${id}-msg`}
        onInvalid={v.onInvalid}
        onInput={(e) => {
          setVal(e.currentTarget.value);
          v.revalidate(e.currentTarget);
        }}
        onChange={(e) => {
          setVal(e.currentTarget.value);
          v.revalidate(e.currentTarget);
        }}
        style={{ width: inlineDay ? "13em" : "11em", maxWidth: "100%" }}
        className={`h-11 ${inputBox}`}
      />
      {inlineDay && /^\d{4}-\d{2}-\d{2}$/.test(val) && (
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-base">
          ({"일월화수목금토"[new Date(`${val}T00:00:00Z`).getUTCDay()]})
        </span>
      )}
      </span>
      {chips && !inlineDay && quick.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {quick.map((q) => (
            <button key={q} type="button" onClick={() => set(chips[q][1])} className="min-h-8 rounded-full border border-[var(--line-strong)] px-2.5 text-xs hover:bg-[var(--surface-2)]">
              {chips[q][0]}
            </button>
          ))}
        </div>
      )}
    </Shell>
  );
}

/** 기간 한 칸: 시작일 ~ 끝일(조회 줄, 대표 2026-12-05 "기간 시작일 ~ 끝일로 줄이고") */
export function DateRangeField({ help, fromName, toName, from, to }: { help: FieldHelpKey; fromName: string; toName: string; from?: string; to?: string }) {
  const id = useId();
  const h = FIELD_HELP[help];
  return (
    <Shell fit id={id} helpKey={help}>
      <span className="flex items-center gap-1">
        <input id={id} {...appPick("date")} name={fromName} defaultValue={from} aria-label={`${h.label} 시작일`} style={{ width: "8.8em" }} className={`h-11 ${inputBox}`} />
        <span className="text-[var(--muted)]">~</span>
        <input {...appPick("date")} name={toName} defaultValue={to} aria-label={`${h.label} 끝일`} style={{ width: "8.8em" }} className={`h-11 ${inputBox}`} />
      </span>
    </Shell>
  );
}

const nextMonthFirst = (iso: string) => {
  const [y, m] = iso.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

/** 비밀번호 칸: 보기 단추, Caps Lock 경고, (새 비밀번호면) 규칙 확인, (확인 칸이면) 일치 확인 */
export function PasswordField({ help, name, label, required, rules, matchName, autoComplete }: Common & { rules?: boolean; matchName?: string; autoComplete?: string }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const [show, setShow] = useState(false);
  const [val, setVal] = useState("");
  const [caps, setCaps] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  // 규칙은 칸의 지금 값으로 검사한다(state 는 한 박자 늦어 마지막 글자를 놓친다)
  const rulesOf = (x: string) => [
    { ok: x.length >= 8, text: "8자 이상" },
    { ok: /[a-zA-Z]/.test(x), text: "영문 포함" },
    { ok: /\d/.test(x), text: "숫자 포함" },
  ];
  const checks = rulesOf(val);
  const other = () => (matchName ? (ref.current?.form?.elements.namedItem(matchName) as HTMLInputElement | null)?.value ?? "" : "");
  const v = useKoValidity(label ?? h.label, undefined, (el) => {
    if (rules && el.value && rulesOf(el.value).some((c) => !c.ok)) return "8자 이상, 영문과 숫자를 함께 넣어 주세요";
    if (matchName && el.value && el.value !== other()) return "위에 적은 새 비밀번호와 다릅니다";
    return null;
  });
  return (
    <Shell
      fit
      id={id}
      helpKey={help}
      label={label}
      required={required}
      error={v.error}
      aside={
        <>
          {caps && <p className="mt-0.5 text-xs font-medium text-[var(--warn)]">Caps Lock 이 켜져 있습니다</p>}
          {rules && (
            <ul className="mt-1 flex flex-wrap gap-x-3 text-xs" aria-label="비밀번호 규칙">
              {checks.map((c) => (
                <li key={c.text} className={c.ok ? "text-[var(--ok)]" : "text-[var(--muted)]"}>
                  {c.ok ? "✓" : "○"} {c.text}
                </li>
              ))}
            </ul>
          )}
          {matchName && val && <p className={`mt-0.5 text-xs ${val === other() ? "text-[var(--ok)]" : "text-[var(--warn)]"}`}>{val === other() ? "✓ 일치합니다" : "아직 다릅니다"}</p>}
        </>
      }
    >
      <div className="relative max-w-[20em]">
        <input
          ref={ref}
          id={id}
          name={name}
          type={show ? "text" : "password"}
          required={required}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={!!v.error}
          aria-describedby={`${id}-msg`}
          onInvalid={v.onInvalid}
          onKeyUp={(e) => setCaps(e.getModifierState?.("CapsLock") ?? false)}
          onInput={(e) => {
            setVal(e.currentTarget.value);
            v.revalidate(e.currentTarget);
          }}
          className={`h-11 pr-16 ${inputBox}`}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-pressed={show}
          className="absolute inset-y-1 right-1 rounded px-2 text-xs text-[var(--muted)] hover:bg-[var(--surface-2)]"
        >
          {show ? "숨기기" : "보기"}
        </button>
      </div>
    </Shell>
  );
}

/** 고르기 칸 */
/**
 * 부품 코드 짧게 보이기(대표 2026-12-08 "기호만 표시하고 드롭다운이 필요할 때만 내용"): 닫혀 있을 때는 A·B·C·D·F
 * (A 두 가지는 'A 순정'·'A OEM'), 펼친 목록과 마우스를 올렸을 때는 전체 이름.
 */
export function codeShort(label: string) {
  if (/^A 신품 – 제작사/.test(label)) return "A 순정";
  if (/^A 신품 – 부품업체/.test(label)) return "A OEM";
  return label.split(/[ (]/)[0];
}

/**
 * 닫혀 있을 때 짧은 이름만 보이는 고르기 칸. 진짜 <select>를 투명 글씨로 덮어 두어 펼친 목록·필수 확인·키보드는 브라우저 그대로다.
 * value 를 주면 제어, 아니면 defaultValue 로 시작해 바뀔 때마다(스크립트로 바꾼 change 포함) 따라간다.
 */
export function ShortSelect({ options, placeholder, value, defaultValue, className = "", onChange, ...rest }: Omit<ComponentProps<"select">, "value" | "defaultValue" | "children"> & { options: { value: string; label: string }[]; placeholder?: string; value?: string; defaultValue?: string }) {
  const ref = useRef<HTMLSelectElement>(null);
  const [own, setOwn] = useState(defaultValue ?? "");
  useEffect(() => {
    const el = ref.current;
    if (!el || value !== undefined) return;
    const sync = () => setOwn(el.value);
    sync();
    const onReset = () => setTimeout(sync);
    el.form?.addEventListener("reset", onReset);
    return () => el.form?.removeEventListener("reset", onReset);
  }, [value]);
  const cur = value ?? own;
  const full = options.find((o) => o.value === cur)?.label;
  const shown = full ? codeShort(full) : (placeholder ?? "");
  return (
    <span className="relative inline-block max-w-full align-top" title={full ?? placeholder}>
      <select
        ref={ref}
        {...rest}
        {...(value !== undefined ? { value } : { defaultValue: defaultValue ?? "" })}
        onChange={(e) => {
          if (value === undefined) setOwn(e.currentTarget.value);
          onChange?.(e);
        }}
        style={{ width: selectWidth([placeholder ?? "", ...options.map((o) => codeShort(o.label))]) }}
        className={`pr-7 text-transparent ${className}`}
      >
        {placeholder != null && (
          <option value="" className="text-[var(--fg)]">
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value} className="text-[var(--fg)]">
            {o.label}
          </option>
        ))}
      </select>
      <span aria-hidden className={`pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 pr-7 ${full ? "font-medium" : "text-[var(--muted)]"}`}>
        {shown}
      </span>
      {/* 투명 글씨라 브라우저 화살표도 안 보여 따로 그린다 */}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-[var(--muted)]">
        ▼
      </span>
    </span>
  );
}

export function SelectField({ help, name, label, required, from, defaultValue, options, placeholder, short }: Common & { defaultValue?: string; options: { value: string; label: string }[]; placeholder?: string; /** 닫혀 있을 때 부품 코드처럼 짧게(ShortSelect) */ short?: boolean }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const v = useKoValidity(label ?? h.label);
  if (short)
    return (
      <Shell fit id={id} helpKey={help} label={label} required={required} error={v.error} from={from}>
        <ShortSelect
          id={id}
          name={name}
          required={required}
          defaultValue={defaultValue}
          placeholder={placeholder}
          options={options}
          aria-invalid={!!v.error}
          aria-describedby={`${id}-msg`}
          onInvalid={v.onInvalid}
          onChange={(e) => v.revalidate(e.currentTarget)}
          className={`h-11 ${inputBox}`}
        />
      </Shell>
    );
  return (
    <Shell fit id={id} helpKey={help} label={label} required={required} error={v.error} from={from}>
      <select
        id={id}
        name={name}
        required={required}
        defaultValue={defaultValue ?? ""}
        aria-invalid={!!v.error}
        aria-describedby={`${id}-msg`}
        onInvalid={v.onInvalid}
        onChange={(e) => v.revalidate(e.currentTarget)}
        style={{ maxWidth: "100%", width: selectWidth([...(placeholder != null ? [placeholder] : []), ...options.map((o) => o.label)]) }}
        className={`h-11 pr-8 ${inputBox}`}
      >
        {placeholder != null && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Shell>
  );
}

/**
 * 표 안에 쓰는 작은 고르기 칸(제목 줄 없이 칸 + ? 도움말). 표 칸이 크게 늘지 않게(대표 '공간 낭비' 싫어함).
 * 예: 견적 표 '구분' 칸에서 항목 구분 바로 고치기
 */
export function MiniSelect({ help, name, required, defaultValue, options, placeholder }: { help: FieldHelpKey; name: string; required?: boolean; defaultValue?: string; options: { value: string; label: string }[]; placeholder?: string }) {
  const h = FIELD_HELP[help];
  const off = useFieldHelpOff();
  return (
    <span className="inline-flex items-center gap-1" data-help={help}>
      <select name={name} required={required} defaultValue={defaultValue ?? ""} aria-label={h.label} title={h.label} className={`h-9 pr-7 text-sm ${inputBox}`}>
        {placeholder != null && (
          <option value="" disabled={required}>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {!off && <HelpButton topic={{ kind: "field", id: help, label: h.label }} name={name} />}
    </span>
  );
}

/** 여러 개 고르기(체크 상자). 큰 누름 영역 */
/** allLabel: 간소화 '모두 이상 없음'(simple.check_all). 누르면 모두 체크되고, 문제 있는 줄만 끈다 */
export function CheckGroup({ help, name, options, defaultChecked = [], label, allLabel }: { help: FieldHelpKey; name: string; options: { value: string; label: string }[]; defaultChecked?: string[]; label?: string; allLabel?: string }) {
  const id = useId();
  return (
    <Shell fit id={id} helpKey={help} label={label}>
      {allLabel && options.length > 1 && (
        <button
          type="button"
          className="mb-1.5 min-h-10 rounded-md border border-[var(--ok)] bg-[var(--ok-soft)] px-3 text-sm font-medium text-[var(--ok)]"
          onClick={() => {
            const g = document.getElementById(id);
            g?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`).forEach((c) => {
              c.checked = true;
              c.dispatchEvent(new Event("change", { bubbles: true }));
            });
          }}
        >
          ✓ {allLabel}
        </button>
      )}
      <div id={id} role="group" className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label key={o.value} className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--line)] px-2.5 has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)]">
            <input type="checkbox" name={name} value={o.value} defaultChecked={defaultChecked.includes(o.value)} className="size-4" /> {o.label}
          </label>
        ))}
      </div>
    </Shell>
  );
}

/**
 * '모두'가 맨 앞에 있는 여러 개 고르기(대표 2026-12-08 "모두이면 모두가 체크되어 있어야 맞는 것 아닌가?").
 * 저장값이 비어 있으면 '모두'(나중에 새 항목이 생겨도 포함). '모두'를 켜면 모든 칸이 체크된 모양, 칸 하나를 끄면 고른 것만 남는다.
 * 보낼 때 '모두'면 `${name}__all=1`을 함께 보낸다(서버는 allPicked 로 읽음).
 */
export function AllCheckGroup({ help, name, label, options, defaultChecked = [], allText = "모두" }: { help: FieldHelpKey; name: string; label?: string; options: { value: string; label: string }[]; defaultChecked?: string[]; allText?: string }) {
  const id = useId();
  const [all, setAll] = useState(defaultChecked.length === 0);
  const [picked, setPicked] = useState<string[]>(defaultChecked.length ? defaultChecked : options.map((o) => o.value));
  const box = "flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--line)] px-2.5 has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)]";
  return (
    <Shell fit id={id} helpKey={help} label={label}>
      <div id={id} role="group" className="flex flex-wrap gap-1.5">
        <label className={`${box} font-medium`}>
          <input
            type="checkbox"
            name={`${name}__all`}
            value="1"
            checked={all}
            onChange={(e) => {
              setAll(e.target.checked);
              setPicked(e.target.checked ? options.map((o) => o.value) : []);
            }}
            className="size-4"
          />{" "}
          {allText}
        </label>
        {options.map((o) => (
          <label key={o.value} className={box}>
            <input
              type="checkbox"
              name={name}
              value={o.value}
              checked={picked.includes(o.value)}
              onChange={(e) => {
                const next = e.target.checked ? [...picked, o.value] : picked.filter((v) => v !== o.value);
                setPicked(next);
                setAll(options.every((x) => next.includes(x.value)));
              }}
              className="size-4"
            />{" "}
            {o.label}
          </label>
        ))}
      </div>
    </Shell>
  );
}

/** 하나 고르기(큰 단추 모양 라디오). 점검표 ○△×- 처럼 휴대폰에서 한 번에 누르는 칸 */
export function RadioRow({
  help,
  name,
  label,
  required,
  from,
  options,
  defaultValue,
}: Common & { options: { value: string; label: string; tone?: "ok" | "warn" | "danger" }[]; defaultValue?: string }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const v = useKoValidity(label ?? h.label);
  const tone = { ok: "has-[:checked]:border-[var(--ok)] has-[:checked]:bg-[var(--ok-soft)]", warn: "has-[:checked]:border-[var(--warn)] has-[:checked]:bg-[var(--warn-soft)]", danger: "has-[:checked]:border-[var(--danger)] has-[:checked]:bg-[var(--danger-soft)]" };
  return (
    <Shell fit id={id} helpKey={help} label={label} required={required} error={v.error} from={from}>
      <div id={id} role="radiogroup" aria-describedby={`${id}-msg`} className="flex flex-wrap gap-1">
        {options.map((o) => (
          <label key={o.value} className={`flex min-h-11 min-w-12 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--line)] px-2.5 has-[:checked]:font-semibold ${o.tone ? tone[o.tone] : "has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)]"}`}>
            <input type="radio" name={name} value={o.value} required={required} defaultChecked={defaultValue === o.value} onInvalid={v.onInvalid} onChange={(e) => v.revalidate(e.currentTarget)} className="size-4" /> {o.label}
          </label>
        ))}
      </div>
    </Shell>
  );
}

/** 금액이 붙은 고르기 목록(견적 승인 등). 고른 것의 합계를 바로 보여 준다 */
export function AmountChecklist({
  help,
  name,
  options,
  defaultChecked,
  totalLabel = "고른 금액",
}: {
  help: FieldHelpKey;
  name: string;
  options: { value: string; label: string; sub?: string; amount: number }[];
  defaultChecked?: string[];
  totalLabel?: string;
}) {
  const id = useId();
  const [on, setOn] = useState<string[]>(defaultChecked ?? options.map((o) => o.value));
  const sum = options.filter((o) => on.includes(o.value)).reduce((s, o) => s + o.amount, 0);
  const all = on.length === options.length;
  const allRef = useRef<HTMLInputElement>(null);
  useResync(allRef, (kind) => {
    const form = allRef.current?.form;
    if (!form) return;
    if (kind === "reset") return setOn(defaultChecked ?? options.map((o) => o.value));
    setOn([...form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].filter((i) => i.checked).map((i) => i.value));
  });
  return (
    <Shell id={id} helpKey={help}>
      <div id={id} role="group" className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
        <label className="flex min-h-10 cursor-pointer items-center gap-2 bg-[var(--surface-2,transparent)] px-3 py-2 text-xs text-[var(--muted)]">
          <input ref={allRef} type="checkbox" checked={all} onChange={() => setOn(all ? [] : options.map((o) => o.value))} className="size-4" /> 모두 {all ? "빼기" : "고르기"}
        </label>
        {options.map((o) => (
          <label key={o.value} className="flex min-h-12 cursor-pointer items-start gap-2 px-3 py-2 has-[:checked]:bg-[var(--accent-soft)]">
            <input
              type="checkbox"
              name={name}
              value={o.value}
              checked={on.includes(o.value)}
              onChange={(e) => setOn((p) => (e.target.checked ? [...p, o.value] : p.filter((x) => x !== o.value)))}
              className="mt-0.5 size-4 shrink-0"
            />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{o.label}</span>
              {o.sub && <span className="block text-xs text-[var(--muted)]">{o.sub}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{o.amount.toLocaleString("ko-KR")}원</span>
          </label>
        ))}
        <div className="flex items-center justify-between px-3 py-2 font-semibold">
          <span>
            {totalLabel} ({on.length}/{options.length})
          </span>
          <span className="tabular-nums">
            {sum.toLocaleString("ko-KR")}원<span className="block text-right text-xs font-normal text-[var(--muted)]">{koMoney(sum)}</span>
          </span>
        </div>
      </div>
    </Shell>
  );
}

/** 폼이 reset 되거나 _assist.tsx 가 값을 되살렸을 때 화면 상태를 다시 맞춘다 */
function useResync(ref: React.RefObject<HTMLElement | null>, sync: (kind: "reset" | "restored") => void) {
  const fn = useRef(sync);
  fn.current = sync;
  useEffect(() => {
    const form = (ref.current as HTMLInputElement | null)?.form;
    if (!form) return;
    const onReset = () => setTimeout(() => fn.current("reset"), 0);
    const onRestored = () => setTimeout(() => fn.current("restored"), 0);
    form.addEventListener("reset", onReset);
    form.addEventListener("assist:restored", onRestored);
    return () => {
      form.removeEventListener("reset", onReset);
      form.removeEventListener("assist:restored", onRestored);
    };
  }, [ref]);
}

// ── 주소 찾기(카카오 다음 우편번호 서비스) ──
// 무료·키 없음. 단추를 누를 때만 스크립트를 불러오고, 찾기 창은 칸 아래에 펼친다(팝업 차단 걱정 없음).
type DaumAddr = { zonecode: string; roadAddress: string; jibunAddress: string; autoJibunAddress?: string; bname: string; buildingName: string; apartment: "Y" | "N"; userSelectedType: "R" | "J" };
type DaumPostcode = new (o: { oncomplete: (d: DaumAddr) => void; width?: string; height?: string }) => { embed: (el: HTMLElement, o?: { autoClose?: boolean }) => void };
const POSTCODE_SRC = "https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";
let postcodeLoading: Promise<DaumPostcode> | null = null;
function loadPostcode(): Promise<DaumPostcode> {
  const w = window as unknown as { daum?: { Postcode?: DaumPostcode } };
  if (w.daum?.Postcode) return Promise.resolve(w.daum.Postcode);
  postcodeLoading ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = POSTCODE_SRC;
    s.async = true;
    s.onload = () => (w.daum?.Postcode ? ok(w.daum.Postcode) : fail(new Error("no postcode")));
    s.onerror = () => {
      postcodeLoading = null;
      fail(new Error("load failed"));
    };
    document.head.appendChild(s);
  });
  return postcodeLoading;
}

/** 고른 결과를 서류에 쓰는 도로명 주소 한 줄로: 도로명 + (법정동, 건물명) */
export function daumRoadLine(d: DaumAddr): string {
  if (d.userSelectedType === "J") return d.jibunAddress || d.autoJibunAddress || d.roadAddress;
  const extra = [/[동로가]$/.test(d.bname) ? d.bname : "", d.buildingName && d.apartment === "Y" ? d.buildingName : ""].filter(Boolean).join(", ");
  return `${d.roadAddress}${extra ? ` (${extra})` : ""}`;
}

/**
 * 우편번호·주소·상세주소 세 칸(대표 지시 2026-11-12).
 * 우편번호 옆 작은 '찾기' 단추로만 우편번호·주소를 채운다(두 칸은 직접 못 침, 누르면 찾기 창이 열림).
 * 상세주소는 우편번호가 채워진 뒤에만 적을 수 있다. 찾기 창을 못 불러오면(인터넷 끊김) 두 칸을 직접 적게 풀어 준다.
 */
export function AddressField({
  help,
  names = { zip: "zip", address: "address", detail: "addressDetail" },
  defaults = {},
  required,
  from,
}: {
  help: { zip: FieldHelpKey; address: FieldHelpKey; detail: FieldHelpKey };
  names?: { zip: string; address: string; detail: string };
  defaults?: { zip?: string; address?: string; detail?: string };
  required?: boolean;
  from?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const zipId = useId();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [hasZip, setHasZip] = useState(!!defaults.zip);
  const zh = FIELD_HELP[help.zip];
  const zipFmt = "format" in zh ? zh.format : undefined;
  const zv = useKoValidity(zh.label, zipFmt?.message);
  const field = (n: string) => root.current?.querySelector<HTMLInputElement>(`input[name="${n}"]`) ?? null;
  const put = (n: string, v: string) => {
    const el = field(n);
    if (!el) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  // 서버 오류로 돌아와 값이 되살려지거나 양식을 비우면 우편번호 유무를 다시 본다
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const sync = () => setHasZip(!!field(names.zip)?.value.trim());
    el.addEventListener("input", sync);
    const form = el.closest("form");
    const later = () => setTimeout(sync, 0);
    form?.addEventListener("assist:restored", later);
    form?.addEventListener("reset", later);
    return () => {
      el.removeEventListener("input", sync);
      form?.removeEventListener("assist:restored", later);
      form?.removeEventListener("reset", later);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) {
      setMsg(null);
      return;
    }
    let alive = true;
    setMsg("주소 찾기 창을 여는 중…");
    loadPostcode()
      .then((Postcode) => {
        if (!alive || !box.current) return;
        setMsg(null);
        box.current.innerHTML = "";
        new Postcode({
          width: "100%",
          height: "100%",
          oncomplete: (d) => {
            put(names.zip, d.zonecode);
            put(names.address, daumRoadLine(d));
            setHasZip(true);
            setOpen(false);
            setTimeout(() => field(names.detail)?.focus(), 0);
          },
        }).embed(box.current, { autoClose: false });
      })
      .catch(() => {
        if (!alive) return;
        setOpen(false);
        setManual(true);
        setMsg("주소 찾기 창을 불러오지 못했습니다(인터넷 연결 확인). 이번에는 우편번호와 주소를 직접 적어 주세요.");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const locked = !manual;
  // 잠긴 칸을 누르면 찾기 창을 연다(직접 칠 수 없다는 것을 바로 알게)
  const openOnClick = locked ? { onClick: () => setOpen(true), title: "'찾기'로 채웁니다" } : {};
  return (
    <div ref={root} className="space-y-3" data-assist-address>
      <Shell fit id={zipId} helpKey={help.zip} required={required} error={zv.error} from={from}>
        <div className="flex items-center gap-2">
          <input
            id={zipId}
            name={names.zip}
            required={required}
            readOnly={locked}
            defaultValue={defaults.zip}
            inputMode="numeric"
            placeholder={locked ? "찾기로 채움" : "example" in zh ? zh.example : undefined}
            pattern={zipFmt?.pattern}
            maxLength={5}
            aria-invalid={!!zv.error}
            aria-describedby={`${zipId}-msg`}
            onInvalid={zv.onInvalid}
            onInput={(e) => zv.revalidate(e.currentTarget)}
            {...openOnClick}
            style={{ width: "8.5rem" }}
            className={`h-11 ${inputBox} ${locked ? "cursor-pointer !bg-[var(--surface-2)]" : ""}`}
          />
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="h-11 shrink-0 rounded-md border border-[var(--accent)] px-3 text-sm font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            aria-expanded={open}
          >
            {open ? "닫기" : "찾기"}
          </button>
        </div>
      </Shell>
      {(open || msg) && (
        <div className="rounded-md border border-[var(--line-strong)] bg-[var(--surface)]">
          {msg && <p className="px-3 py-2 text-sm text-[var(--muted)]">{msg}</p>}
          {open && <div ref={box} className="h-[440px] w-full" />}
        </div>
      )}
      <TextField help={help.address} name={names.address} required={required} from={from} defaultValue={defaults.address} readOnly={locked} placeholder={locked ? "우편번호 '찾기'로 채워집니다" : undefined} {...openOnClick} />
      <TextField help={help.detail} name={names.detail} from={from} defaultValue={defaults.detail} disabled={!hasZip && !manual} placeholder={!hasZip && !manual ? "우편번호를 찾은 뒤 적습니다" : undefined} />
    </div>
  );
}

/**
 * 부위 여러 개 고르기(차 부위 전용, 대표 2026-12-04 "규칙 더하기 정돈"): 가운데 부위는 작은 칩 한 줄,
 * 좌우가 있는 부위는 이름 한 번 + 운전석·조수석 칸을 나란히 두어 촘촘하게. 이름이 잘리지 않는다
 */
export function PartPairPick({
  help,
  name,
  center,
  pairs,
  defaultChecked = [],
}: {
  help: FieldHelpKey;
  name: string;
  center: { value: string; label: string }[];
  pairs: { label: string; l: string; r: string }[];
  defaultChecked?: string[];
}) {
  const id = useId();
  const chip =
    "flex min-h-9 cursor-pointer items-center gap-1 rounded-md border border-[var(--line)] px-2 whitespace-nowrap has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)] has-[:checked]:font-medium";
  const box = (v: string) => <input type="checkbox" name={name} value={v} defaultChecked={defaultChecked.includes(v)} className="size-4" />;
  return (
    <Shell id={id} helpKey={help}>
      <div id={id} role="group" className="space-y-1.5">
        <div className="flex flex-wrap gap-1">
          {center.map((o) => (
            <label key={o.value} className={chip}>
              {box(o.value)} {o.label}
            </label>
          ))}
        </div>
        <div className="grid gap-1 [grid-template-columns:repeat(auto-fill,minmax(15.5rem,1fr))]">
          {pairs.map((p) => (
            <div key={p.l} className="flex items-center gap-1">
              <span className="min-w-[6.5rem] flex-1 whitespace-nowrap">{p.label}</span>
              <label className={chip}>
                {box(p.l)} 운전석
              </label>
              <label className={chip}>
                {box(p.r)} 조수석
              </label>
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}

/**
 * 파츠×작업 칸 고르기(대표 2026-12-06): 처음엔 아무것도 고르지 않고, 칸마다 상태(○ 안 함 / ▶ 누구 언제~)를 보인다.
 * 안 한 칸을 고르면 [시작]만, 작업 중인 칸을 고르면 [끝]만 켜진다(끝은 시작한 칸만: 시간이 바로 잡히게).
 * 한 번에 한 쪽만 고른다: 한쪽을 고르면 다른 쪽 칸은 흐려져 고를 수 없다. '모두'는 고른 쪽(없으면 작업 중 → 안 함)을 모두
 */
export function CellPick({
  help,
  name,
  options,
  allLabel = "모두",
  startValue,
  endValue,
  between,
}: {
  help: FieldHelpKey;
  name: string;
  options: { value: string; label: string; doing: boolean; sub?: string; title?: string }[];
  allLabel?: string;
  /** name="intent" 로 보낼 값 */
  startValue: string;
  endValue: string;
  /** 칸과 단추 사이(끝낼 때 자주 검사 등) */
  between?: ReactNode;
}) {
  const id = useId();
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (v: string, on: boolean) => setPicked((xs) => (on ? [...new Set([...xs, v])] : xs.filter((x) => x !== v)));
  const sel = options.filter((o) => picked.includes(o.value));
  /** 지금 고르는 쪽: 'doing'=작업 중(끝), 'todo'=안 함(시작), null=아직 안 고름 */
  const side = sel.length ? (sel[0].doing ? "doing" : "todo") : null;
  const nStart = side === "todo" ? sel.length : 0;
  const nEnd = side === "doing" ? sel.length : 0;
  const allSide = side ?? (options.some((o) => o.doing) ? "doing" : "todo");
  const allOf = options.filter((o) => (allSide === "doing") === o.doing);
  return (
    <Shell id={id} helpKey={help}>
      <div id={id} role="group" className="flex flex-wrap items-center gap-1.5">
        {options.map((o) => {
          const off = side != null && (side === "doing") !== o.doing;
          return (
          <label
            key={o.value}
            title={off ? (o.doing ? "작업 중인 칸은 안 한 칸과 함께 고르지 않습니다" : "안 한 칸은 작업 중인 칸과 함께 고르지 않습니다") : o.title}
            className={`flex min-h-11 items-center gap-1.5 rounded-md border px-2.5 has-[:checked]:ring-2 has-[:checked]:ring-[var(--accent)] ${off ? "cursor-not-allowed opacity-40" : "cursor-pointer"} ${o.doing ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}
          >
            <input type="checkbox" name={name} value={o.value} checked={picked.includes(o.value)} disabled={off} onChange={(e) => toggle(o.value, e.currentTarget.checked)} className="size-4" />
            <span aria-hidden className={o.doing ? "text-[var(--accent)]" : "text-[var(--muted)]"}>{o.doing ? "▶" : "○"}</span>
            <span className="font-medium">{o.label}</span>
            <span className={`text-xs ${o.doing ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>{o.sub ?? (o.doing ? "작업 중" : "안 함")}</span>
          </label>
          );
        })}
        {allOf.length > 1 && (
          <button type="button" className="min-h-11 px-2 text-sm text-[var(--accent)] underline-offset-2 hover:underline" onClick={() => setPicked(sel.length === allOf.length ? [] : allOf.map((o) => o.value))}>
            {sel.length === allOf.length ? "모두 풀기" : `${allLabel}(${allSide === "doing" ? "작업 중" : "안 함"})`}
          </button>
        )}
      </div>
      {between && <div className="mt-2 space-y-2">{between}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <SubmitButton variant="secondary" name="intent" value={startValue} noValidate disabled={!nStart}>
          ▶ 시작{nStart ? ` (${nStart})` : ""}
        </SubmitButton>
        <SubmitButton name="intent" value={endValue} disabled={!nEnd}>
          ■ 끝{nEnd ? ` (${nEnd})` : ""}
        </SubmitButton>
      </div>
    </Shell>
  );
}

// ── 한 줄 머리 칸(대표 2026-12-10 견적 머리 "촘촘하게 정리 정돈"): '이름 [값] 출처 딱지'를 한 줄에 이어 놓는다.
// 칸마다 ? 를 달지 않고 패널 제목의 ? 하나에 칸 설명을 모은다(부르는 쪽 패널 도움말). 한 줄 안내는 칸을 누르면 뜬다(title).
export type InlineSrc = { kind: "rsc" | "vehicle" | "ro" | "guess" | "manual"; title: string };
const SRC_LOOK: Record<InlineSrc["kind"], [string, string]> = {
  rsc: ["관제", "bg-[var(--ok-soft)] text-[var(--ok)]"],
  vehicle: ["차량", "bg-[var(--accent-soft)] text-[var(--accent)]"],
  ro: ["RO", "bg-[var(--accent-soft)] text-[var(--accent)]"],
  guess: ["짐작", "bg-[var(--warn-soft)] text-[var(--warn)]"],
  manual: ["직접", "bg-[var(--surface-2)] text-[var(--muted)]"],
};

/** 값이 어디서 왔는지 작은 딱지. 마우스를 올리면 자세한 글 */
export function SrcTag({ src }: { src?: InlineSrc | null }) {
  if (!src) return null;
  const [t, c] = SRC_LOOK[src.kind];
  return (
    <span title={src.title} aria-label={`${t}: ${src.title}`} className={`shrink-0 cursor-help rounded px-1.5 py-0.5 text-xs ${c}`}>
      {t}
    </span>
  );
}

/** 묶음 상자(FieldGroup) 안 칸: 다른 칸(.fld) 입력과 같은 높이·글자 */
const bigBox = "h-11 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-base outline-none focus:border-[var(--accent)] focus:ring-3 focus:ring-[var(--accent)]/15";
const inlineBox = "rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm outline-none focus:border-[var(--accent)] focus:ring-3 focus:ring-[var(--accent)]/15";

function InlineShell({ id, help, label, src, grow, required, labelClass = "", children }: { id: string; help: FieldHelpKey; label?: string; src?: InlineSrc | null; grow?: boolean; required?: boolean; /** 이름 폭 맞추기 등(예: 휴대폰에서 여러 줄 칸 가지런히) */ labelClass?: string; children: ReactNode }) {
  const h = FIELD_HELP[help];
  return (
    <div data-help={help} className={`flex min-w-0 items-center gap-1.5 text-sm ${grow ? "min-w-[16rem] flex-1" : "flex-wrap"}`}>
      <label htmlFor={id} className={`shrink-0 whitespace-nowrap text-[var(--muted)] ${labelClass}`} title={"hint" in h ? h.hint : undefined}>
        {label ?? h.label}
        {required && <span aria-label="필수" className="text-[var(--danger)]">*</span>}
      </label>
      {children}
      <SrcTag src={src} />
    </div>
  );
}

/** 한 줄 고르기 칸. before: 칸 앞에 붙는 보기 글(예: 도장 칸의 색 코드·이름). grow 면 남은 폭을 다 쓰고, onPick 으로 고른 값을 바로 받는다 */
export function InlineSelect({ help, name, label, defaultValue, options, src, before, required, grow, placeholder, onPick, labelClass }: { help: FieldHelpKey; name: string; label?: string; defaultValue?: string; options: { value: string; label: string }[]; src?: InlineSrc | null; before?: ReactNode; required?: boolean; grow?: boolean; /** 맨 앞 빈 값 줄 글(예: '자재 고르기') */ placeholder?: string; onPick?: (v: string) => void; labelClass?: string }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const ref = useRef<HTMLSelectElement>(null);
  useResync(ref, () => onPick?.(ref.current?.value ?? ""));
  return (
    <InlineShell id={id} help={help} label={label} src={src} required={required} grow={grow} labelClass={labelClass}>
      {before}
      <select ref={ref} id={id} name={name} required={required} defaultValue={defaultValue ?? ""} onChange={(e) => onPick?.(e.currentTarget.value)} title={"hint" in h ? h.hint : undefined} className={`h-9 pr-7 ${grow ? "min-w-0 flex-1" : "w-auto"} ${inlineBox}`}>
        {placeholder != null && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </InlineShell>
  );
}

/** 한 줄 숫자 칸: 칸 뒤에 단위, after 에 칸 옆 알림(예: 남은 양보다 많음). onValue 로 치는 값을 바로 받는다 */
export function InlineNumber({ help, name, label, required, min, max, defaultValue, unit, after, onValue, labelClass, width = "w-16" }: { help: FieldHelpKey; name: string; label?: string; required?: boolean; min?: number; max?: number; defaultValue?: number; unit?: string; after?: ReactNode; onValue?: (n: number | null) => void; labelClass?: string; /** 칸 폭 클래스(주행거리처럼 긴 수) */ width?: string }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const ref = useRef<HTMLInputElement>(null);
  const read = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? null : Number(v));
  useResync(ref, () => onValue?.(read(ref.current?.value ?? "")));
  return (
    <InlineShell id={id} help={help} label={label} required={required} labelClass={labelClass}>
      <input ref={ref} id={id} type="number" inputMode="numeric" name={name} required={required} min={min} max={max} defaultValue={defaultValue} onInput={(e) => onValue?.(read(e.currentTarget.value))} title={"hint" in h ? h.hint : undefined} className={`h-9 ${width} text-right tabular-nums ${inlineBox}`} />
      {unit}
      {after}
    </InlineShell>
  );
}

/** 한 줄 날짜 칸: 요일을 칸 안에(빠른 단추 없음, 대표 2026-12-10 "출고예정 요일 날짜칸으로 내일/1주는 없애고") */
export function InlineDate({ help, name, label, defaultValue, max, src, required, labelClass, big }: { big?: boolean; help: FieldHelpKey; name: string; label?: string; defaultValue?: string; max?: string; src?: InlineSrc | null; required?: boolean; labelClass?: string }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const ref = useRef<HTMLInputElement>(null);
  const [val, setVal] = useState(defaultValue ?? "");
  useResync(ref, () => setVal(ref.current?.value ?? ""));
  const day = /^\d{4}-\d{2}-\d{2}$/.test(val) ? "일월화수목금토"[new Date(`${val}T00:00:00Z`).getUTCDay()] : null;
  return (
    <InlineShell id={id} help={help} label={label} src={src} required={required} labelClass={labelClass}>
      <span className="relative inline-block">
        <input
          ref={ref}
          id={id}
          {...appPick("date")}
          name={name}
          required={required}
          defaultValue={defaultValue}
          max={max}
          onInput={(e) => setVal(e.currentTarget.value)}
          onChange={(e) => setVal(e.currentTarget.value)}
          style={{ width: day ? "11.5em" : "9.5em" }}
          className={big ? bigBox : `h-9 ${inlineBox}`}
        />
        {day && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm">
            ({day})
          </span>
        )}
      </span>
    </InlineShell>
  );
}

/** 한 줄 글자 칸(이름은 칸 앞 흐린 글). width: 칸 폭 클래스, grow 면 남은 폭을 다 쓴다 */
/** 한 줄 여러 개 고르기(체크 단추 줄, 이름은 칸 앞 흐린 글). 예: 연장근무 지시 직원 여럿 */
export function InlineChecks({ help, name, label, options, defaultChecked = [], required, labelClass }: { help: FieldHelpKey; name: string; label?: string; options: { value: string; label: string }[]; defaultChecked?: string[]; required?: boolean; labelClass?: string }) {
  const id = useId();
  return (
    <InlineShell id={id} help={help} label={label} required={required} labelClass={labelClass}>
      <span id={id} role="group" className="flex flex-wrap gap-1">
        {options.map((o) => (
          <label key={o.value} className="flex h-9 cursor-pointer items-center gap-1 rounded-md border border-[var(--line)] px-2 text-sm has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)]">
            <input type="checkbox" name={name} value={o.value} defaultChecked={defaultChecked.includes(o.value)} className="size-4" /> {o.label}
          </label>
        ))}
      </span>
    </InlineShell>
  );
}

export function InlineText({ help, name, label, required, placeholder, width = "w-36", grow, labelClass, defaultValue, inputMode, suggestions, big }: { /** 묶음 상자 안(다른 칸과 같은 크기) */ big?: boolean; help: FieldHelpKey; name: string; label?: string; required?: boolean; placeholder?: string; width?: string; grow?: boolean; labelClass?: string; defaultValue?: string; inputMode?: ComponentProps<"input">["inputMode"]; /** 누르면 고를 수 있는 말(칸 바로 아래 목록) */ suggestions?: { value: string; label?: string }[] }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const max = "maxLength" in h ? h.maxLength : undefined;
  const fmt = "format" in h ? h.format : undefined;
  const props = { id, name, required, maxLength: max, autoComplete: "off", placeholder: placeholder ?? ("example" in h ? h.example : undefined), defaultValue, inputMode, pattern: fmt?.pattern, title: fmt?.message ?? ("hint" in h ? h.hint : undefined), className: `${grow ? "min-w-0 flex-1" : width} ${big ? bigBox : `h-9 ${inlineBox}`}` };
  return (
    <InlineShell id={id} help={help} label={label} required={required} labelClass={labelClass} grow={grow}>
      {suggestions ? <SuggestInput {...props} options={suggestions} /> : <input {...props} />}
    </InlineShell>
  );
}

/** 여러 칸을 이름 하나로 묶은 한 줄 상자(비상연락처 이름·관계·번호, 자격증 이름·번호·취득일). 모양은 다른 칸(.fld)과 같은 '이름 | 입력' 상자 */
export function FieldGroup({ label, required, children, bodyClass = "flex flex-wrap items-center gap-x-4 gap-y-2" }: { label: string; required?: boolean; children: ReactNode; /** 안쪽 칸 배치(자격증처럼 열 맞춤이 필요할 때 grid) */ bodyClass?: string }) {
  return (
    <div className="fld fld-group text-sm">
      <div className="fld-label flex items-center gap-1.5">
        <span className="font-medium">{label}</span>
        {required && <span aria-label="필수" className="text-xs font-semibold text-[var(--danger)]">*</span>}
      </div>
      <div className={`fld-body ${bodyClass}`}>{children}</div>
    </div>
  );
}

/** 한 줄 달 칸(YYYY-MM): 누르면 달력(달 고르기)이 뜬다. 대표 2026-12-23 "달력이 나오지도 않네" */
export function InlineMonth({ help, name, label, required, defaultValue, labelClass, min, max, onValue }: { help: FieldHelpKey; name: string; label?: string; required?: boolean; defaultValue?: string; labelClass?: string; /** 고를 수 있는 처음·끝 달(YYYY-MM) */ min?: string; max?: string; onValue?: (v: string) => void }) {
  const id = useId();
  const h = FIELD_HELP[help];
  return (
    <InlineShell id={id} help={help} label={label} required={required} labelClass={labelClass}>
      {/* 앱 자체 달 칸(대표 2026-12-23 "내장 브라우저 기능은 안쓴다"): 브라우저 달 칸(type=month)은 글자가 브라우저 언어를 따르고 달력도 브라우저 것이 겹쳐 떠서,
          글자 칸에 2026-12 로 보이고 누르면 앱 달력(_pickers.tsx, data-pick)만 뜬다. 직접 쳐도 된다 */}
      <input
        id={id}
        name={name}
        {...appPick("month")}
        placeholder={"example" in h ? h.example : "2026-12"}
        required={required}
        defaultValue={defaultValue}
        min={min}
        max={max}
        onChange={(e) => onValue?.(e.currentTarget.value)}
        className={`h-9 w-[6.5rem] cursor-pointer tabular-nums ${inlineBox}`}
      />
    </InlineShell>
  );
}

/** 한 줄 금액 칸: 치는 대로 천 단위 쉼표. compare 를 주면 칸 옆에 그 금액과 같음·차이를 바로 보인다(받은 청구서 대조) */
export function InlineAmount({ help, name, label, required, placeholder, compare, onValue, labelClass, defaultValue, narrow }: { help: FieldHelpKey; name: string; label?: string; required?: boolean; placeholder?: string; compare?: number; onValue?: (n: number | null) => void; labelClass?: string; /** 처음 금액(예: 청구서 남은 금액) */ defaultValue?: number; /** 천만 원 안팎 금액: 칸을 숫자 폭에 맞춰 좁게 */ narrow?: boolean }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const ref = useRef<HTMLInputElement>(null);
  const [val, setVal] = useState(defaultValue != null ? defaultValue.toLocaleString("ko-KR") : "");
  const set = (raw: string) => {
    const d = raw.replace(/[^\d]/g, "");
    setVal(d ? Number(d).toLocaleString("ko-KR") : "");
    onValue?.(d ? Number(d) : null);
  };
  useResync(ref, () => set(ref.current?.value ?? ""));
  const n = val ? Number(val.replace(/[^\d]/g, "")) : null;
  const diff = n != null && compare != null ? n - compare : 0;
  return (
    <InlineShell id={id} help={help} label={label} required={required} labelClass={labelClass}>
      <input ref={ref} id={id} name={name} required={required} inputMode="numeric" autoComplete="off" value={val} onChange={(e) => set(e.target.value)} placeholder={placeholder} title={"hint" in h ? h.hint : undefined} className={`h-9 text-right tabular-nums ${narrow ? "w-28" : "w-28 sm:w-36"} ${inlineBox}`} />
      원
      {n != null && compare != null && (diff === 0 ? <span className="text-xs text-[var(--ok)]">✓ 고른 금액과 같음</span> : <span className="text-xs font-medium text-[var(--warn)]">차이 {diff > 0 ? "+" : "−"}{Math.abs(diff).toLocaleString("ko-KR")}원</span>)}
    </InlineShell>
  );
}

/** 한 줄 메모 칸: 적는 만큼 아래로 늘어나고, 문구 넣기는 ✎▾ 하나(누르면 목록). 남은 폭을 다 쓴다. after: 칸 뒤(저장 단추 등) */
export function InlineMemo({ help, name, label, defaultValue, after }: { help: FieldHelpKey; name: string; label?: string; defaultValue?: string; after?: ReactNode }) {
  const id = useId();
  const h = FIELD_HELP[help];
  const ref = useRef<HTMLTextAreaElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const max = "maxLength" in h ? h.maxLength : undefined;
  const templates = "templates" in h ? h.templates : undefined;
  const insert = (t: string) => {
    const el = ref.current;
    if (!el) return;
    const before = el.value.trimEnd();
    el.value = before ? `${before}\n${t}` : t;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    menu.current?.removeAttribute("open");
  };
  return (
    <InlineShell id={id} help={help} label={label} grow>
      <textarea
        ref={ref}
        id={id}
        name={name}
        rows={1}
        defaultValue={defaultValue}
        maxLength={max}
        autoComplete="off"
        placeholder={`${h.label}${max ? ` (${max}자)` : ""}`}
        className={`max-h-[12em] min-h-9 min-w-0 flex-1 resize-none py-1.5 leading-5 [field-sizing:content] ${inlineBox}`}
      />
      {templates && (
        <details ref={menu} className="relative shrink-0">
          <summary title="문구 넣기" aria-label="문구 넣기" className="flex h-9 w-10 cursor-pointer list-none items-center justify-center rounded-md border border-[var(--line-strong)] bg-[var(--surface)] text-sm hover:bg-[var(--surface-2)] [&::-webkit-details-marker]:hidden">
            ✎▾
          </summary>
          <div className="absolute right-0 top-full z-30 mt-1 w-max max-w-[20rem] rounded-md border border-[var(--line)] bg-[var(--surface)] py-1 shadow-[var(--shadow-lg)]">
            {templates.map((t) => (
              <button key={t} type="button" onClick={() => insert(t)} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-[var(--surface-2)]">
                {t}
              </button>
            ))}
          </div>
        </details>
      )}
      {after}
    </InlineShell>
  );
}

/** 이름표 없이 칸만(대표 2026-12-10 '화면 정리 정돈'): 칸 안 흐린 글이 이름(예). 단추와 한 줄에 둘 때 */
export function BareText({ help, name, required, disabled, className = "" }: { help: FieldHelpKey; name: string; required?: boolean; disabled?: boolean; className?: string }) {
  const h = FIELD_HELP[help];
  const max = "maxLength" in h ? h.maxLength : undefined;
  const ex = "example" in h ? h.example : undefined;
  return (
    <input
      name={name}
      required={required}
      disabled={disabled}
      maxLength={max}
      autoComplete="off"
      aria-label={h.label}
      title={"hint" in h ? h.hint : undefined}
      placeholder={ex ? `${h.label}(${ex})` : h.label}
      className={`h-9 min-w-0 flex-1 disabled:opacity-50 ${inlineBox} ${className}`}
    />
  );
}

/** 이름표 없이 숫자 칸만(표 안에 칸을 둘 때, 대표 2026-12-11 동기화 시간). 이름은 표 머리·aria-label 로 */
export function BareNumber({ help, name, label, min, max, required, defaultValue, unit, className = "" }: { help: FieldHelpKey; name: string; label?: string; min?: number; max?: number; required?: boolean; defaultValue?: number; unit?: string; className?: string }) {
  const h = FIELD_HELP[help];
  return (
    <label className="inline-flex items-center gap-1" data-help={help}>
      <input
        type="number"
        inputMode="numeric"
        name={name}
        min={min}
        max={max}
        required={required}
        defaultValue={defaultValue}
        aria-label={label ?? h.label}
        title={"hint" in h ? h.hint : undefined}
        className={`h-8 w-16 text-right tabular-nums ${inlineBox} ${className}`}
      />
      {unit}
    </label>
  );
}

/** 작은 둥근 단추로 하나 고르기(이름표 없이 한 줄, 대표 2026-12-10 '화면 정리 정돈'). 끝에 덧붙일 칸(after)을 같은 줄에 둔다 */
export function ChipRadio({ help, name, options, required, onPick, after, defaultValue }: { help: FieldHelpKey; name: string; options: (string | { value: string; label: string })[]; required?: boolean; onPick?: (v: string) => void; after?: ReactNode; defaultValue?: string }) {
  const h = FIELD_HELP[help];
  return (
    <div role="radiogroup" aria-label={h.label} title={"hint" in h ? h.hint : undefined} data-help={help} className="flex flex-wrap items-center gap-1.5">
      {options.map((x) => {
        const o = typeof x === "string" ? { value: x, label: x } : x;
        return (
          <label key={o.value} className="cursor-pointer whitespace-nowrap rounded-full border border-[var(--line-strong)] px-2.5 py-0.5 text-sm has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)] has-[:checked]:font-semibold has-[:checked]:text-[var(--accent)]">
            <input type="radio" name={name} value={o.value} required={required} defaultChecked={defaultValue === o.value} className="sr-only" onChange={() => onPick?.(o.value)} />
            {o.label}
          </label>
        );
      })}
      {after}
    </div>
  );
}

/**
 * 작은 둥근 단추로 여럿 고르기(대표 2026-12-10 부품대기 출고 '기다리는 부품'). 단추마다 흐린 딱지(도착 12-12 등)를 붙이고,
 * 못 고르는 것(이미 입고됨)은 흐리게 막는다
 */
export function ChipCheck({ help, name, options }: { help: FieldHelpKey; name: string; options: { value: string; label: string; tag?: string; checked?: boolean; disabled?: boolean }[] }) {
  const h = FIELD_HELP[help];
  return (
    <div role="group" aria-label={h.label} title={"hint" in h ? h.hint : undefined} data-help={help} className="flex flex-wrap items-center gap-1.5">
      {options.map((o) => (
        <label key={o.value} className={`whitespace-nowrap rounded-full border border-[var(--line-strong)] px-2.5 py-0.5 text-sm has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)] has-[:checked]:font-semibold has-[:checked]:text-[var(--accent)] ${o.disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer"}`}>
          <input type="checkbox" name={name} value={o.value} defaultChecked={o.checked} disabled={o.disabled} className="sr-only" />
          {o.label}
          {o.tag && <span className="ml-1 text-xs font-normal text-[var(--muted)]">{o.tag}</span>}
        </label>
      ))}
    </div>
  );
}

/** 이름표 없는 글자 칸 + 칸 바로 아래 고를 목록(대표 2026-12-10 '가져간 사람·구역': 업체 이름·배치도 구역) */
export function BareSuggest({ help, name, options, defaultValue, className = "" }: { help: FieldHelpKey; name: string; options: string[]; defaultValue?: string; className?: string }) {
  const h = FIELD_HELP[help];
  const ex = "example" in h ? h.example : undefined;
  return (
    <SuggestInput
      name={name}
      defaultValue={defaultValue}
      options={options.map((value) => ({ value }))}
      maxLength={"maxLength" in h ? h.maxLength : undefined}
      autoComplete="off"
      aria-label={h.label}
      title={"hint" in h ? h.hint : undefined}
      placeholder={ex ? `${h.label}(${ex})` : h.label}
      className={`h-9 min-w-0 flex-1 ${inlineBox} ${className}`}
    />
  );
}

