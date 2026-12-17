"use client";
// 목록 조회줄(_list-bar.tsx)의 움직이는 조각: 기간 세트, 치는 대로 찾기, 인쇄·내려받기 아이콘(패널 제목 줄로 옮김).
// 대표 2026-12-08: 기간은 '시작일(요일) ~ 끝일(요일)', 기준 날짜·기간·거르기 단추를 한 덩어리(기간 세트)로, 찾기는 단추 없이 치는 즉시, 인쇄·내려받기는 제목 줄로.
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Link from "@/app/_link";

const DAYS = "일월화수목금토";
const dow = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? DAYS[new Date(`${v}T00:00:00Z`).getUTCDay()] : "");

/** 날짜 칸 하나: 2026. 01. 01.(목) — 달력 그림은 감추고 칸을 누르면 달력이 열린다 */
function DayInput({ name, label, value, onChange }: { name: string; label: string; value: string; onChange: (v: string) => void }) {
  const d = dow(value);
  // 보이는 글자는 '2026-12-07(월)'처럼 날짜에 요일을 바로 붙여 그리고, 달력 칸은 그 위에 투명하게 덮는다.
  // 브라우저 날짜 칸은 글꼴마다 폭이 달라 날짜와 요일 사이가 벌어졌다(대표 2026-12-09 "날짜(요일) 붙여라")
  return (
    <span className="relative inline-flex h-11 items-center px-2 text-sm max-sm:px-1 tabular-nums whitespace-nowrap focus-within:bg-[var(--surface-2)]">
      <span aria-hidden className={value ? "" : "text-[var(--muted)]"}>
        {/* 휴대폰은 폭이 좁아 연도 앞 두 자리를 뺀다(26-12-07(월)) */}
        {value ? (
          <>
            <span className="max-sm:hidden">{value.slice(0, 2)}</span>
            {value.slice(2)}({d})
          </>
        ) : (
          "년-월-일"
        )}
      </span>
      {/* data-assist="group": 조회줄 ? 도움말(② 기간 세트)이 이 칸들을 설명한다 */}
      <input
        data-assist="group"
        type="date"
        name={name}
        value={value}
        aria-label={label}
        title={`${label}(누르면 달력)`}
        onChange={(e) => onChange(e.currentTarget.value)}
        onClick={(e) => {
          // 마우스 화면은 앱 달력(_pickers.tsx)이 열린다. 여기서 브라우저 달력까지 열면 달력이 두 개 겹쳐 떴다(대표 2026-12-17 "달력이 이중?").
          // 손가락 화면(휴대폰·태블릿)은 앱 달력을 쓰지 않으므로 브라우저 달력을 연다.
          if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
          try {
            e.currentTarget.showPicker?.();
          } catch {}
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 [&::-webkit-calendar-picker-indicator]:hidden"
      />
    </span>
  );
}

const funnel = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
    <path d="M2 3h12l-4.5 5.5V13l-3 1.5V8.5z" />
  </svg>
);

/**
 * 기간 세트: [기준 날짜 ▾ | 시작일(요일) ~ 끝일(요일) | 거르기]. 예전 '이 날짜로 거르기'·'이 기간 보기' 두 단추를 거르기 하나로 합쳤다.
 * 기간 바로 고르기(이번 달 등)를 누르면 그 기간 날짜가 여기에 보인다(부르는 쪽이 key 로 다시 그림).
 */
export function PeriodSet({ action, hidden, dates, dateKey, from, to, custom }: {
  action: string;
  /** 지금 조건 중 기간·기준 날짜·쪽 번호를 뺀 나머지(상태·찾기 등) */
  hidden: [string, string][];
  dates: { key: string; label: string }[];
  dateKey: string;
  from: string | null;
  to: string | null;
  /** 지금 기간이 직접 고른 기간인지(세트 테두리 강조) */
  custom: boolean;
}) {
  const [a, setA] = useState(from ?? "");
  const [b, setB] = useState(to ?? "");
  const dateLabel = dates.find((d) => d.key === dateKey)?.label ?? "날짜";
  return (
    <form
      method="get"
      action={action}
      role="group"
      aria-label="기간"
      className={`inline-flex max-w-full items-stretch max-sm:basis-full overflow-hidden rounded-md border bg-[var(--surface)] shadow-[var(--shadow)] ${custom ? "border-[var(--accent)] ring-1 ring-[var(--accent)]" : "border-[var(--line-strong)]"}`}
    >
      {hidden.map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {/* 두 칸이 다 비면 '전체' 기간 */}
      <input type="hidden" name="p" value={a || b ? "custom" : "all"} />
      {dates.length > 1 ? (
        <select data-assist="group" name="dk" defaultValue={dateKey} aria-label="기준 날짜" title="기간을 어느 날짜로 거를지" className="h-11 min-w-0 shrink border-r border-[var(--line-strong)] bg-[var(--surface-2)] pr-0.5 pl-2 text-sm outline-none max-sm:max-w-[8.5rem]">
          {dates.map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </select>
      ) : (
        <span className="flex h-11 shrink-0 items-center border-r border-[var(--line-strong)] bg-[var(--surface-2)] px-2.5 text-sm max-sm:px-1.5">{dateLabel}</span>
      )}
      <span className="flex min-w-0 flex-1 items-center">
        <DayInput name="from" label="시작일" value={a} onChange={setA} />
        <span className="px-0.5 text-[var(--muted)]">~</span>
        <DayInput name="to" label="끝일" value={b} onChange={setB} />
      </span>
      <button type="submit" title="이 기간 거르기" aria-label="이 기간 거르기" className="ml-auto flex h-11 w-10 shrink-0 items-center justify-center border-l border-[var(--line-strong)] bg-[var(--surface-2)] hover:text-[var(--accent)]">
        {funnel}
      </button>
    </form>
  );
}

/** 찾기 칸: 단추 없이 치는 즉시 거른다(잠깐 멈추면 주소를 바꿈, 쪽은 처음으로) */
export function ListSearch({ base, rest, value, hint, title }: { base: string; /** 찾기·쪽 번호를 뺀 지금 조건(?…) */ rest: string; value: string; hint: string; title: string }) {
  const router = useRouter();
  const [s, setS] = useState(value);
  const [pending, start] = useTransition();
  const typed = useRef(false);
  const focused = useRef(false);
  // 뒤로 가기 등으로 주소의 찾기 글자가 바뀌면 칸도 따라감(치는 중에는 그대로)
  useEffect(() => {
    if (!focused.current) setS(value);
  }, [value]);
  useEffect(() => {
    if (!typed.current) return;
    const t = setTimeout(() => {
      const p = new URLSearchParams(rest.replace(/^\?/, ""));
      const v = s.trim();
      if (v) p.set("s", v);
      const qs = p.toString();
      start(() => router.replace(`${base}${qs ? `?${qs}` : ""}`, { scroll: false }));
    }, 300);
    return () => clearTimeout(t);
  }, [s, base, rest, router]);
  return (
    <label role="search" className="flex h-11 min-w-[min(18rem,100%)] flex-[1_1_18rem] items-center gap-2 rounded-md max-sm:min-w-0 max-sm:flex-[1_1_0] border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 shadow-[var(--shadow)] focus-within:border-[var(--accent)]">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className={`shrink-0 ${pending ? "animate-pulse text-[var(--accent)]" : "text-[var(--muted)]"}`}>
        <circle cx="7" cy="7" r="4.5" />
        <path d="M10.5 10.5 14 14" />
      </svg>
      <input
        type="search"
        value={s}
        placeholder={hint}
        aria-label={`${title} 찾기`}
        onFocus={() => (focused.current = true)}
        onBlur={() => (focused.current = false)}
        onChange={(e) => {
          typed.current = true;
          setS(e.currentTarget.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && s) {
            typed.current = true;
            setS("");
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
      />
    </label>
  );
}

const iconBtn = "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-[var(--line-strong)] bg-[var(--surface)] shadow-[var(--shadow)] hover:bg-[var(--surface-2)]";

/**
 * 인쇄·내려받기 아이콘. 패널(Card) 안에 있으면 그 패널 제목 줄 오른쪽 끝으로 옮겨 그린다(대표 2026-12-08 "인쇄·내려받기는 제목줄로").
 * 패널 밖 목록은 조회줄 바로 위 오른쪽 끝에 맞춘다(대표 2026-12-09 "조회줄 위 오른쪽 정렬"):
 * 화면 오른쪽 위 단추 밑(data-page-tools)에 두고, 조회줄이 옆 패널 때문에 좁으면 조회줄 오른쪽 끝까지 왼쪽으로 당긴다.
 * 화면 제목이 없는 곳만 조회줄 바로 위 줄(data-list-tools-above)에 둔다.
 */
export function ListTools({ csv }: { csv: string }) {
  const here = useRef<HTMLSpanElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const head = here.current?.closest("section")?.querySelector<HTMLElement>(":scope > .fold-head");
    if (!head) {
      const bar = here.current?.closest<HTMLElement>("[data-list-bar]");
      const above = bar?.previousElementSibling instanceof HTMLElement && bar.previousElementSibling.matches("[data-list-tools-above]") ? bar.previousElementSibling : null;
      const top = document.querySelector<HTMLElement>("main [data-page-tools]");
      // 화면 오른쪽 위 단추와 같은 줄(PC 는 단추 바로 왼쪽)에 두되, 조회줄이 옆 패널 때문에 좁으면(상담·예약) 조회줄 오른쪽 끝에 맞춘다(새 줄을 쓰지 않음)
      // 화면이 조회줄 바로 위 줄에 자리(data-list-tools-here, 입고·진단의 '입고 예정' 줄 오른쪽 끝)를 두었으면 PC 에서는 거기로(대표 2026-12-09 그림)
      const here2 = document.querySelector<HTMLElement>("main [data-list-tools-here]");
      const pick = () => {
        if (here2 && window.matchMedia("(min-width: 640px)").matches) return setSlot(here2);
        if (!top) return setSlot(above);
        top.style.cssText = "";
        const side = top.parentElement; // 단추 묶음 칸(빈 자리는 숨겨져 있어 그 부모로 잰다)
        const acts = side?.querySelector<HTMLElement>(":scope > .page-actions");
        const gap = bar && side ? side.getBoundingClientRect().right - bar.getBoundingClientRect().right : 0;
        if (gap > 4 && side && bar && window.matchMedia("(min-width: 640px)").matches) {
          // 단추가 조회줄 오른쪽 끝보다 바깥(옆 패널 위)에 있으면 같은 줄에 세운다: 단추 묶음이 두 줄이 되어 제목 위에 빈 줄이 생기지 않게(대표 2026-12-09)
          if (acts && acts.getBoundingClientRect().left >= bar.getBoundingClientRect().right + 8) top.style.cssText = `position:absolute;top:0;right:${gap}px`;
          else top.style.marginRight = `${gap}px`;
        }
        setSlot(top);
      };
      pick();
      window.addEventListener("resize", pick);
      return () => {
        window.removeEventListener("resize", pick);
        if (top) top.style.cssText = "";
      };
    }
    const el = document.createElement("span");
    // 패널 제목 줄에 다른 아이콘 묶음(data-head-actions)이 있으면 그 바로 뒤에 붙는다(사진 기록 ☰·▦)
    el.className = "no-print ml-auto flex gap-1.5 [[data-head-actions]~&]:ml-0";
    el.dataset.listTools = "";
    head.appendChild(el);
    setSlot(el);
    return () => {
      el.remove();
    };
  }, []);
  const tools = (
    <span className="no-print flex gap-1.5">
      <button type="button" onClick={() => window.print()} className={iconBtn} title="인쇄(지금 보이는 쪽)" aria-label="인쇄">
        <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
          <path d="M4 6V2h8v4M4 12H2.5V6.5h11V12H12" />
          <rect x="4" y="9.5" width="8" height="5" />
        </svg>
      </button>
      <a href={csv} className={iconBtn} title="내려받기: 지금 조건에 맞는 모든 줄(쪽 나눔 없이)을 엑셀에서 열리는 파일로" aria-label="엑셀로 내려받기">
        <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
          <path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M2.5 12.5v1.5h11v-1.5" />
        </svg>
      </a>
    </span>
  );
  return <span ref={here} className="contents">{slot ? createPortal(tools, slot) : tools}</span>;
}

/**
 * 쪽 넘김 윗줄(대표 2026-12-09 "페이지 이동 위에도 오른쪽에"): 목록 끝 쪽 넘김과 같은 것을 패널 제목 줄 오른쪽에 작게 한 번 더.
 * 인쇄·내려받기 아이콘이 같은 줄에 있으면 그 앞에 선다. 패널 밖 목록이면 그리지 않는다(끝의 쪽 넘김만).
 */
export function PagerTop({ prev, next, label }: { prev: string | null; next: string | null; label: string }) {
  const here = useRef<HTMLSpanElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const head = here.current?.closest("section")?.querySelector<HTMLElement>(":scope > .fold-head");
    if (!head) return;
    const el = document.createElement("span");
    el.className = "no-print ml-auto flex items-center gap-1.5 text-sm whitespace-nowrap";
    // data-head-actions: 뒤에 붙는 인쇄·내려받기 묶음이 ml-auto 를 따로 갖지 않고 바로 옆에 선다
    el.dataset.headActions = "";
    head.insertBefore(el, head.querySelector(":scope > [data-list-tools]"));
    setSlot(el);
    return () => {
      el.remove();
    };
  }, []);
  const arrow = (href: string | null, txt: string, title: string) =>
    href ? (
      <Link href={href} className={iconBtn} title={title} aria-label={title}>
        {txt}
      </Link>
    ) : (
      <span className={`${iconBtn} opacity-40`} aria-hidden>
        {txt}
      </span>
    );
  const tools = (
    <>
      {arrow(prev, "◀", "앞 쪽")}
      <span className="px-0.5">{label}</span>
      {arrow(next, "▶", "다음 쪽")}
    </>
  );
  return <span ref={here} className="contents">{slot ? createPortal(tools, slot) : null}</span>;
}
