// 목록 공통 조회줄(보고서 센터 2단계, 2026-12-08 정돈): 상태·기간 세트·기간 바로 고르기·찾기(치는 즉시), 건수·금액, 인쇄·내려받기(패널 제목 줄), 쪽 넘김.
// 목록 화면은 표 위에 <ListBar r={…} /> 를(상태 탭도 그 안에 그린다), 목록 끝에 <ListPager r={…} /> 를 둔다. 계산은 src/modules/listq/core.ts.
import Link from "@/app/_link";
import type { ReactNode } from "react";
import type { ListResult, Preset } from "@/modules/listq/core";
import { PRESETS } from "@/modules/listq/core";
import { HelpButton } from "./_help-drawer";
import { buttonClass } from "./_ui";
import { ListSearch, ListTools, PagerTop, PeriodSet } from "./_list-bar-parts";

const fmt = (v: number, unit?: string) => `${(unit === "원" || unit === "건" || unit === "개" || unit === "명" ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString("ko-KR")}${unit ?? ""}`;

/** 붙은 단추 줄(상태 묶음·기간 묶음). 휴대폰에서는 한 줄을 다 쓰고 단추가 고르게 늘어난다 */
// 휴대폰(대표 2026-12-09 "정돈"): ? 와 상태 묶음이 한 줄, 기간 세트 한 줄, 기간 바로 고르기 한 줄(줄바꿈 없이 고르게)
const segBox = "inline-flex max-w-full flex-wrap overflow-hidden rounded-md border border-[var(--line-strong)] bg-[var(--surface)] shadow-[var(--shadow)]";
const segItem = (on: boolean) =>
  `-mr-px -mb-px inline-flex h-11 items-center justify-center gap-1 whitespace-nowrap border-r border-b border-[var(--line-strong)] px-3 text-sm max-sm:flex-auto max-sm:px-1.5 ${on ? "bg-[var(--accent)] font-semibold text-[var(--accent-fg)]" : "hover:bg-[var(--surface-2)]"}`;

/**
 * 조회줄(대표 2026-12-08 정돈): ? · ① 상태 묶음 · ② 기간 세트(기준 날짜·시작일(요일) ~ 끝일(요일)·거르기) · ③ 기간 바로 고르기 · ④ 찾기(치는 즉시) · ⑤ 건수·금액.
 * ⑥ 인쇄·내려받기 아이콘은 패널 제목 줄 오른쪽 끝으로 옮겨 그린다(패널 밖이면 화면 오른쪽 위 단추 밑, 대표 2026-12-09). 자리가 모자라면 다음 줄로 흐르고, 찾기 칸이 남은 폭을 채운다.
 * 상태 탭(def.tabs)도 여기서 그리므로 화면에서 ListTabs 를 따로 두지 않는다.
 */
export function ListBar<R>({ r, unitLabel = "건", bare = false, badges, extra, tail }: { r: ListResult<R>; unitLabel?: string; /** 이미 있는 패널 안에 넣을 때(테두리 없이) */ bare?: boolean; /** 상태 탭 옆 빨간 숫자(탭 값 → 건수) */ badges?: Record<string, number>; /** 상태 묶음 바로 뒤에 둘 관련 거르기(업체 종류 등) */ extra?: ReactNode; /** 조회줄 아래 한 줄 더(상담·예약의 입고 예약 달력 등) */ tail?: ReactNode }) {
  const { def, lq } = r;
  const base = def.href.split("?")[0];
  const dt = def.dates.find((d) => d.key === lq.dateKey);
  const csv = `/lists/${def.key}/csv${r.qs()}`;
  const filtered = lq.from || lq.to || lq.s;
  const periodRest = [...new URLSearchParams(r.qs({ p: null, from: null, to: null, dk: null }).slice(1)).entries()];
  const shown = r.totals.filter((t) => !t.fileOnly);
  return (
    <>
    {/* 패널 밖 목록에서 조회줄이 화면 끝까지 가지 않을 때 인쇄·내려받기가 들어가는 자리(ListTools) */}
    {!bare && <div data-list-tools-above className="no-print mb-2 flex justify-end empty:hidden" />}
    <div className={bare ? "mb-3 border-b border-[var(--line)] pb-3" : "mb-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 shadow-[var(--shadow)]"} data-list-bar>
      <div className="no-print flex flex-wrap items-center gap-x-2.5 gap-y-2">
        {/* ? 는 맨 앞. 휴대폰에서는 상태 묶음과 같은 줄에, 상태 묶음이 없으면 찾기 줄 끝에 선다(혼자 한 줄 쓰지 않게) */}
        <span className={`flex ${def.tabs ? "" : "max-sm:order-last"}`}>
          <HelpButton topic={{ kind: "panel", id: "list.bar" }} name="조회" />
        </span>
        {def.tabs && <ListTabs r={r} inline badges={badges} />}
        {extra}
        {def.dates.length > 0 && (
          <>
            <PeriodSet key={`${lq.preset}|${lq.from}|${lq.to}|${lq.dateKey}`} action={base} hidden={periodRest} dates={def.dates.map((d) => ({ key: d.key, label: d.label }))} dateKey={lq.dateKey} from={lq.from} to={lq.to} custom={lq.preset === "custom"} />
            <nav aria-label="기간 바로 고르기" className={`${segBox} max-sm:basis-full max-sm:flex-nowrap`}>
              {(Object.keys(PRESETS) as Preset[])
                .filter((k) => k !== "custom")
                .map((k) => (
                  <Link key={k} href={`${base}${r.qs({ p: k === (def.preset ?? "all") ? null : k, from: null, to: null })}`} className={segItem(k === lq.preset)} aria-current={k === lq.preset ? "true" : undefined}>
                    {PRESETS[k]}
                  </Link>
                ))}
            </nav>
          </>
        )}
        <ListSearch base={base} rest={r.qs({ s: null })} value={lq.s} hint={def.searchHint ?? "번호·이름·차량번호·업체 일부"} title={def.title} />
        <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-sm whitespace-nowrap">
          <span>
            <b>{r.count.toLocaleString("ko-KR")}</b>
            {unitLabel}
            {filtered && r.count !== r.loaded ? <span className="text-xs text-[var(--muted)]"> (거르기 전 {r.loaded.toLocaleString("ko-KR")}{unitLabel})</span> : null}
          </span>
          {shown.map((t) => (
            <span key={t.label}>
              <span className="text-[var(--muted)]">{t.label}</span> <b className="tabular-nums">{fmt(t.value, t.unit)}</b>
            </span>
          ))}
        </span>
        <ListTools csv={csv} />
      </div>
      {tail && <div className="no-print mt-2">{tail}</div>}
      {/* 인쇄할 때는 조건만 한 줄로 */}
      <p className="hidden text-sm print:block">
        {r.count.toLocaleString("ko-KR")}
        {unitLabel} · {lq.from || lq.to ? `${dt?.label ?? "날짜"} ${lq.from ?? "처음"} ~ ${lq.to ?? "끝"}` : "기간 전체"}
        {lq.s ? ` · 찾기 '${lq.s}'` : ""}
      </p>
    </div>
    </>
  );
}

/** 쪽 넘김(50줄씩) */
export function ListPager<R>({ r }: { r: ListResult<R> }) {
  if (r.pages <= 1) return null;
  const base = r.def.href.split("?")[0];
  const p = r.lq.page;
  const href = (n: number) => `${base}${r.qs({ pg: n === 1 ? null : n })}`;
  return (
    <>
    <PagerTop prev={p > 1 ? href(p - 1) : null} next={p < r.pages ? href(p + 1) : null} label={`${p} / ${r.pages}쪽`} />
    <nav aria-label="쪽 넘김" className="no-print mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
      {p > 1 && (
        <Link href={href(p - 1)} className={buttonClass("secondary")}>
          ◀ 앞 쪽
        </Link>
      )}
      <span>
        {p} / {r.pages}쪽 ({(p - 1) * 50 + 1}~{Math.min(p * 50, r.count)}번째)
      </span>
      {p < r.pages && (
        <Link href={href(p + 1)} className={buttonClass("secondary")}>
          다음 쪽 ▶
        </Link>
      )}
    </nav>
    </>
  );
}

/** 상태 탭 단추(기간·찾기 조건은 그대로, 쪽은 처음으로) */
export function ListTabs<R>({ r, inline = false, badges }: { r: ListResult<R>; /** 조회줄 안에서 그릴 때(ListBar 가 부름). 밖에서 부르면 아무것도 그리지 않는다(조회줄이 그림) */ inline?: boolean; badges?: Record<string, number> }) {
  if (!inline) return null;
  const t = r.def.tabs;
  if (!t) return null;
  const base = r.def.href.split("?")[0];
  const cur = r.qs().includes(`${t.param}=`) ? new URLSearchParams(r.qs().slice(1)).get(t.param) : t.options[0]?.v;
  return (
    <nav aria-label="상태" className={`no-print ${segBox} max-sm:min-w-0 max-sm:flex-1`}>
      {t.options.map((o, i) => (
        <Link key={o.v} href={`${base}${r.qs({ [t.param]: i === 0 ? null : o.v })}`} className={segItem(o.v === cur)} aria-current={o.v === cur ? "true" : undefined}>
          {o.label}
          {badges?.[o.v] ? <span className="rounded-full bg-[var(--danger)] px-1.5 text-xs text-white">{badges[o.v]}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
