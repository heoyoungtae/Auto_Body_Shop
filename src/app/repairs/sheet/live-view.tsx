"use client";
// 입고 차량 현황 실시간 화면(대표 2026-12-05 "메뉴 누르면 실시간 현황을 볼 수 있게, 이 포맷은 인쇄를 눌렀을 때", "잘 꾸며 보세요"):
// 위 거르기 줄을 누르면 그 차만 보이고, 차량번호는 수리 건으로 바로 간다. 설정한 간격마다 저절로 새로 본다(관제도 그때 다시 읽음).
// 상태 색은 TV 현황판과 같다(색만으로 구분하지 않게 글자도 함께). 남은 작업은 부위마다 한 줄, 지금 하는 작업만 색 칩.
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

/** 부위 한 줄: 부위 이름 · 위치(작게) | 작업(지금 하는 작업만 색 칩). 바깥 grid 두 칸이라 작업이 차 안에서 줄 맞춤 */
function WorkLine({ w }: { w: SheetWork }) {
  return (
    <>
      {w.part ? (
        <span className="font-medium">
          {w.part}
          {w.loc && <span className="ml-1 text-xs font-normal text-[var(--muted)]">{w.loc}</span>}
        </span>
      ) : (
        <span />
      )}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      {w.steps.map((s, i) => (
        <span key={i} className="flex items-center gap-1.5">
          {i > 0 && (
            <span className="text-xs text-[var(--muted)]" aria-hidden>
              ›
            </span>
          )}
          {s.now ? (
            <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-xs font-semibold text-white">
              ▶ {s.label}
              {s.who ? ` · ${s.who}` : ""}
            </span>
          ) : (
            <span className="text-xs text-[var(--muted)]">{s.label}</span>
          )}
        </span>
      ))}
      </div>
    </>
  );
}

export function LiveView({ s }: { s: ShopSheet }) {
  const [f, setF] = useState<Filter>("all");
  const count = (x: Filter) => s.rows.filter((r) => pass(r, x, s.today)).length;
  const rows = useMemo(() => s.rows.filter((r) => pass(r, f, s.today)), [s.rows, f, s.today]);
  const tabs: { k: Filter; label: string; color?: string }[] = [
    { k: "all", label: "전체" },
    { k: "work", label: "작업 중", color: TV_STATES.work.color },
    { k: "wait", label: "작업 전", color: TV_STATES.wait.color },
    { k: "hold", label: "부품·외주 대기", color: TV_STATES.hold.color },
    { k: "ready", label: "검사·출고 대기", color: TV_STATES.ready.color },
    { k: "today", label: "오늘 출고" },
    { k: "late", label: "지연", color: TV_LATE_COLOR },
    ...(s.kpi.techbay ? [{ k: "techbay" as const, label: "테크베이" }] : []),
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

      <div className="overflow-x-auto rounded-lg border border-[var(--line)]">
        <table className="w-full min-w-[760px] border-collapse text-sm">
          <thead className="bg-[var(--surface-2)] text-xs text-[var(--muted)]">
            <tr>
              <th className="w-48 px-3 py-2 text-left font-medium">차량</th>
              <th className="w-28 px-3 py-2 text-left font-medium">출고 약속</th>
              <th className="w-44 px-3 py-2 text-left font-medium">상태</th>
              <th className="px-3 py-2 text-left font-medium">남은 작업</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-[var(--muted)]">
                  {s.rows.length ? "고른 조건에 맞는 차가 없습니다" : "입고 중인 차가 없습니다"}
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const st = r.tone ? TV_STATES[r.tone] : null;
              const late = r.late > 0;
              return (
                <tr
                  key={r.key}
                  className="border-t border-[var(--line)] align-top hover:bg-[var(--surface-2)]"
                  style={late ? { boxShadow: `inset 3px 0 0 ${TV_LATE_COLOR}` } : undefined}
                >
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      {r.ro ? (
                        <Link href={`/repairs/${r.ro}`} className="text-[15px] font-bold hover:text-[var(--accent)] hover:underline">
                          {r.plate}
                        </Link>
                      ) : (
                        <b className="text-[15px]">{r.plate}</b>
                      )}
                      {r.tags.map((t) => (
                        <span key={t} className="rounded border border-[var(--line)] px-1 text-[10px] leading-4 text-[var(--muted)]">
                          {t}
                        </span>
                      ))}
                    </div>
                    <div className="truncate text-xs text-[var(--muted)]" title={r.model}>
                      {r.model || "—"}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className={late ? "font-bold" : ""} style={late ? { color: TV_LATE_COLOR } : undefined}>
                      {r.due ? md(r.due) : "—"}
                      <span className="ml-1 text-xs font-semibold">{late ? `${r.late}일 지연` : r.dueWord}</span>
                    </div>
                    <div className="text-xs text-[var(--muted)]">입고 {dayOf(r.inAt)}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={st ? { background: st.color } : { border: "1px dashed var(--muted)" }}
                        aria-hidden
                      />
                      {r.state}
                      {r.total > 0 && (
                        <span className="text-xs font-normal tabular-nums text-[var(--muted)]">
                          {r.done}/{r.total}
                        </span>
                      )}
                    </div>
                    {r.sub && <div className="pl-4 text-xs text-[var(--muted)]">{r.sub}</div>}
                  </td>
                  <td className="px-3 py-2.5">
                    {r.work.length ? (
                      <div className={`grid items-center gap-y-1 ${r.work.some((w) => w.part) ? "grid-cols-[max-content_1fr] gap-x-3" : "grid-cols-[0_1fr]"}`}>
                        {r.work.map((w, j) => (
                          <WorkLine key={j} w={w} />
                        ))}
                      </div>
                    ) : (
                      <span className="text-[var(--muted)]">—</span>
                    )}
                    {r.note && <p className="mt-0.5 text-xs text-[var(--muted)]">{r.note}</p>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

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
