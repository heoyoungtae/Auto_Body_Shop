"use client";
// 입고 차량 현황 실시간 화면(대표 2026-12-05 "메뉴 누르면 실시간 현황을 볼 수 있게, 이 포맷은 인쇄를 눌렀을 때"):
// 위 숫자 상자를 누르면 그 차만 거르고, 줄은 수리 건으로 바로 간다. 설정한 간격마다 저절로 새로 본다(관제도 그때 다시 읽음).
// 상태 색은 TV 현황판과 같다(색만으로 구분하지 않게 글자도 함께).
import Link from "next/link";
import { useMemo, useState } from "react";
import type { ShopSheet, SheetRow } from "@/modules/dashboard/shop-sheet";
import { TV_LATE_COLOR, TV_STATES } from "@/modules/dashboard/tv-rules";

type Filter = "all" | "work" | "wait" | "hold" | "ready" | "today" | "late" | "techbay";

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const dayOf = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date(iso));
  return md(d);
};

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

/** 남은 작업 한 줄: ▶ 뒤 작업(지금 하는 작업)을 굵게 */
function Remain({ text }: { text: string }) {
  const i = text.indexOf("▶");
  if (i < 0) return <>{text}</>;
  const rest = text.slice(i + 1);
  const j = rest.indexOf(" · ");
  const now = j < 0 ? rest : rest.slice(0, j);
  return (
    <>
      {text.slice(0, i)}
      <b className="text-[var(--accent)]">▶{now}</b>
      {j < 0 ? "" : rest.slice(j)}
    </>
  );
}

export function LiveView({ s }: { s: ShopSheet }) {
  const [f, setF] = useState<Filter>("all");
  const count = (x: Filter) => s.rows.filter((r) => pass(r, x, s.today)).length;
  const rows = useMemo(() => s.rows.filter((r) => pass(r, f, s.today)), [s.rows, f, s.today]);
  const tiles: { k: Filter; label: string; color?: string }[] = [
    { k: "all", label: "입고 중" },
    { k: "work", label: "작업 중", color: TV_STATES.work.color },
    { k: "wait", label: "작업 전", color: TV_STATES.wait.color },
    { k: "hold", label: "부품·외주 대기", color: TV_STATES.hold.color },
    { k: "ready", label: "검사·출고 대기", color: TV_STATES.ready.color },
    { k: "today", label: "오늘 출고 약속" },
    { k: "late", label: "지연", color: TV_LATE_COLOR },
    ...(s.kpi.techbay ? [{ k: "techbay" as const, label: "테크베이" }] : []),
  ];
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {tiles.map((t) => {
          const n = count(t.k);
          const on = f === t.k;
          return (
            <button
              key={t.k}
              type="button"
              onClick={() => setF(on && t.k !== "all" ? "all" : t.k)}
              aria-pressed={on}
              className={`flex min-w-[92px] items-center gap-2 rounded-md border px-3 py-1.5 text-left ${on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"} ${n === 0 && t.k !== "all" ? "opacity-60" : ""}`}
            >
              {t.color && <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: t.color }} aria-hidden />}
              <span className="text-xs text-[var(--muted)]">{t.label}</span>
              <b className={`text-lg leading-none ${t.k === "late" && n > 0 ? "text-[var(--danger)]" : ""}`}>{n}</b>
            </button>
          );
        })}
      </div>

      <div className="overflow-x-auto rounded-md border border-[var(--line)]">
        <table className="w-full min-w-[820px] border-collapse text-sm">
          <thead className="sticky top-0 bg-[var(--surface-2)] text-xs text-[var(--muted)]">
            <tr>
              <th className="w-8 px-2 py-1.5 text-center font-semibold">#</th>
              <th className="w-44 px-2 py-1.5 text-left font-semibold">차량</th>
              <th className="w-14 px-2 py-1.5 text-left font-semibold">입고</th>
              <th className="w-24 px-2 py-1.5 text-left font-semibold">출고 약속</th>
              <th className="w-40 px-2 py-1.5 text-left font-semibold">상태</th>
              <th className="px-2 py-1.5 text-left font-semibold">남은 작업</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-2 py-6 text-center text-[var(--muted)]">
                  {s.rows.length ? "고른 조건에 맞는 차가 없습니다" : "입고 중인 차가 없습니다"}
                </td>
              </tr>
            )}
            {rows.map((r, i) => {
              const st = r.tone ? TV_STATES[r.tone] : null;
              return (
                <tr
                  key={r.key}
                  className="border-t border-[var(--line)] align-top hover:bg-[var(--surface-2)]"
                  style={r.late > 0 ? { boxShadow: `inset 3px 0 0 ${TV_LATE_COLOR}` } : undefined}
                >
                  <td className="px-2 py-1.5 text-center text-[var(--muted)]">{i + 1}</td>
                  <td className="px-2 py-1.5">
                    {r.ro ? (
                      <Link href={`/repairs/${r.ro}`} className="text-base font-bold hover:underline">
                        {r.plate}
                      </Link>
                    ) : (
                      <b className="text-base">{r.plate}</b>
                    )}
                    <div className="text-xs text-[var(--muted)]">
                      {r.model || "—"}
                      {r.tags.length ? ` · ${r.tags.join("·")}` : ""}
                    </div>
                  </td>
                  <td className="px-2 py-1.5">{dayOf(r.inAt)}</td>
                  <td className="px-2 py-1.5">
                    {r.due ? md(r.due) : "—"}
                    {r.late > 0 ? (
                      <div className="text-xs font-bold" style={{ color: TV_LATE_COLOR }}>
                        ⚠ {r.late}일 지연
                      </div>
                    ) : r.due ? (
                      <div className="text-xs text-[var(--muted)]">{r.dueWord}</div>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5">
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-bold"
                      style={st ? { background: st.color, color: st.fg } : { border: "1px dashed var(--line)" }}
                    >
                      {st?.icon ? <span aria-hidden>{st.icon}</span> : null}
                      {r.state}
                    </span>
                    {r.total > 0 && (
                      <div className="mt-1 flex items-center gap-1.5" title={`공정 ${r.done}/${r.total} 끝남`}>
                        <span className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--surface-2)]">
                          <span className="block h-full bg-[var(--ok)]" style={{ width: `${(r.done / r.total) * 100}%` }} />
                        </span>
                        <span className="text-[11px] text-[var(--muted)]">
                          {r.done}/{r.total}
                        </span>
                      </div>
                    )}
                    {r.sub && <div className="mt-0.5 text-xs text-[var(--muted)]">{r.sub}</div>}
                  </td>
                  <td className="px-2 py-1.5">
                    {r.remain.length ? (
                      <ul className="space-y-0.5">
                        {r.remain.map((x, j) => (
                          <li key={j}>
                            <Remain text={x} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-[var(--muted)]">—</span>
                    )}
                    {r.note && <p className="text-xs text-[var(--muted)]">{r.note}</p>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {s.incoming.length > 0 && (
        <p className="mt-3 text-sm">
          <b>입고 예정</b>{" "}
          {s.incoming.map((x, i) => (
            <span key={i} className="text-[var(--muted)]">
              {i > 0 ? " · " : ""}
              {x.when} <span className="text-[var(--fg)]">{x.plate}</span>
              {x.model ? ` ${x.model}` : ""}
              {x.kind === "업체 주문" ? "(업체)" : ""}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
