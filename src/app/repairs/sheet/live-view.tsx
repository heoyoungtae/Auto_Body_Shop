"use client";
// 입고 차량 현황 실시간 화면(대표 2026-12-05 "메뉴 누르면 실시간 현황", "공간도 활용 못하고 정렬도 안 맞고, 깔끔하게 다시 디자인"):
// 차 한 대 = 카드 한 장, 화면 폭만큼 여러 줄로 채운다(넓은 화면 4~5장). 카드 안은 같은 자리에 같은 것:
// 머리(차량번호·차종 | 출고 약속), 상태 줄(상태·공정 수 | 입고일), 다음 작업, 남은 작업(부위 | 작업 | 위치 세 칸으로 줄 맞춤).
// 카드는 줄마다 높이를 맞춘다(벽돌 쌓기 안 함, data-no-pack).
// 위 거르기 줄을 누르면 그 차만 보인다. 상태 색은 TV 현황판과 같다(색만으로 구분하지 않게 글자도 함께).
import Link from "next/link";
import { useMemo, useState } from "react";
import type { ShopSheet, SheetRow, SheetWork } from "@/modules/dashboard/shop-sheet";
import { TV_LATE_COLOR, TV_STATES } from "@/modules/dashboard/tv-rules";

type Filter = "all" | "work" | "wait" | "hold" | "ready" | "today" | "late" | "techbay";

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const dayOf = (iso: string | null) => (iso ? md(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date(iso))) : "—");

function pass(r: SheetRow, f: Filter, today: string) {
  switch (f) {
    case "all":
      return true;
    case "today":
      return r.due === today;
    case "late":
      return r.late > 0;
    case "techbay":
      return r.tags.includes("테크베이");
    case "wait":
      return r.tone === "wait" || r.tone === "in" || r.tone === "est";
    case "ready":
      return r.tone === "ready" || r.tone === "qc";
    default:
      return r.tone === f;
  }
}

/** 부위 한 줄: [부위] [작업 › 작업] [위치]. 카드 안 grid 세 칸이라 부위·작업·위치가 줄마다 맞는다 */
function WorkLine({ w }: { w: SheetWork }) {
  return (
    <>
      <div className="max-w-[7rem] truncate font-medium" title={w.part ?? undefined}>
        {w.part ?? <span className="font-normal text-[var(--muted)]">공정</span>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
        {w.steps.map((s, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            {i > 0 && (
              <span className="text-[10px] text-[var(--muted)]" aria-hidden>
                ›
              </span>
            )}
            {s.now ? (
              <span className="rounded bg-[var(--accent)] px-1.5 text-xs font-semibold leading-5 text-white">
                {s.label}
                {s.who ? ` · ${s.who}` : ""}
              </span>
            ) : (
              <span className="text-xs leading-5 text-[var(--muted)]">{s.label}</span>
            )}
          </span>
        ))}
      </div>
      <div className="whitespace-nowrap text-right text-[11px] text-[var(--muted)]">{w.loc ?? ""}</div>
    </>
  );
}

function CarCard({ r, today, mixed }: { r: SheetRow; today: string; mixed: boolean }) {
  const st = r.tone ? TV_STATES[r.tone] : null;
  const late = r.late > 0;
  const dueToday = r.due === today;
  return (
    <article
      className="flex flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface)]"
      style={late ? { borderLeft: `4px solid ${TV_LATE_COLOR}` } : undefined}
    >
      <header className="flex items-start justify-between gap-2 border-b border-[var(--line)] px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {r.ro ? (
              <Link href={`/repairs/${r.ro}`} className="text-lg font-bold leading-6 hover:text-[var(--accent)] hover:underline">
                {r.plate}
              </Link>
            ) : (
              <b className="text-lg leading-6">{r.plate}</b>
            )}
            {mixed &&
              r.tags.map((t) => (
                <span key={t} className="rounded border border-[var(--line)] px-1 text-[10px] leading-4 text-[var(--muted)]">
                  {t}
                </span>
              ))}
          </div>
          <div className="truncate text-xs text-[var(--muted)]" title={r.model}>
            {r.model || "—"}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[11px] text-[var(--muted)]">출고 약속</div>
          <div className="text-sm font-bold leading-5 tabular-nums" style={late ? { color: TV_LATE_COLOR } : undefined}>
            {r.due ? md(r.due) : "—"}
            {late ? (
              <span className="ml-1 text-xs">{r.late}일 지연</span>
            ) : dueToday ? (
              <span className="ml-1 text-xs text-[var(--accent)]">오늘</span>
            ) : r.dueWord ? (
              <span className="ml-1 text-xs font-normal text-[var(--muted)]">{r.dueWord}</span>
            ) : null}
          </div>
        </div>
      </header>
      <div className="flex items-center justify-between gap-2 px-3 pt-2 text-sm">
        <span className="flex min-w-0 items-center gap-1.5 font-semibold">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={st ? { background: st.color } : { border: "1px dashed var(--muted)" }}
            aria-hidden
          />
          <span className="truncate">{r.state}</span>
          {r.total > 0 && (
            <span className="text-xs font-normal tabular-nums text-[var(--muted)]">
              {r.done}/{r.total}
            </span>
          )}
        </span>
        <span className="shrink-0 text-xs text-[var(--muted)]">입고 {dayOf(r.inAt)}</span>
      </div>
      {r.sub && <div className="truncate px-3 pl-7 text-xs text-[var(--muted)]">{r.sub}</div>}
      <div className="flex-1 px-3 pb-2.5 pt-2">
        {r.work.length ? (
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-t border-dashed border-[var(--line)] pt-2 text-sm">
            {r.work.map((w, j) => (
              <WorkLine key={j} w={w} />
            ))}
          </div>
        ) : (
          <p className="border-t border-dashed border-[var(--line)] pt-2 text-xs text-[var(--muted)]">{r.note ?? "남은 작업 없음"}</p>
        )}
        {r.work.length > 0 && r.note && <p className="mt-1 text-xs text-[var(--muted)]">{r.note}</p>}
      </div>
    </article>
  );
}

export function LiveView({ s }: { s: ShopSheet }) {
  const [f, setF] = useState<Filter>("all");
  const count = (x: Filter) => s.rows.filter((r) => pass(r, x, s.today)).length;
  const rows = useMemo(() => s.rows.filter((r) => pass(r, f, s.today)), [s.rows, f, s.today]);
  // 모두 테크베이면 카드마다 꼬리표를 달 필요 없다
  const mixed = s.kpi.techbay > 0 && s.kpi.techbay < s.rows.length;
  const tabs: { k: Filter; label: string; color?: string }[] = [
    { k: "all", label: "전체" },
    { k: "work", label: "작업 중", color: TV_STATES.work.color },
    { k: "wait", label: "작업 전", color: TV_STATES.wait.color },
    { k: "hold", label: "부품·외주 대기", color: TV_STATES.hold.color },
    { k: "ready", label: "검사·출고 대기", color: TV_STATES.ready.color },
    { k: "today", label: "오늘 출고" },
    { k: "late", label: "지연", color: TV_LATE_COLOR },
    ...(mixed ? [{ k: "techbay" as const, label: "테크베이" }] : []),
  ];
  return (
    <div>
      <div role="tablist" className="mb-3 flex flex-wrap gap-1.5">
        {tabs.map((t) => {
          const n = count(t.k);
          const on = f === t.k;
          return (
            <button
              key={t.k}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setF(on ? "all" : t.k)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm ${on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)] hover:bg-[var(--surface-2)]"} ${n === 0 && !on ? "text-[var(--muted)]" : ""}`}
            >
              {t.color && <span className="h-2 w-2 rounded-full" style={{ background: t.color }} aria-hidden />}
              {t.label}
              <b className={`tabular-nums ${t.k === "late" && n > 0 ? "text-[var(--danger)]" : ""}`}>{n}</b>
            </button>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-[var(--line)] px-3 py-8 text-center text-sm text-[var(--muted)]">
          {s.rows.length ? "고른 조건에 맞는 차가 없습니다" : "입고 중인 차가 없습니다"}
        </p>
      ) : (
        <div data-no-pack className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(19rem,1fr))]">
          {rows.map((r) => (
            <CarCard key={r.key} r={r} today={s.today} mixed={mixed} />
          ))}
        </div>
      )}

      {s.incoming.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-semibold">입고 예정</span>
          {s.incoming.map((x, i) => (
            <span key={i}>
              <span className="text-[var(--muted)]">{x.when}</span> {x.plate}
              <span className="text-[var(--muted)]">
                {x.model ? ` ${x.model}` : ""}
                {x.kind === "업체 주문" ? " (업체)" : ""}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
