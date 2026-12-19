"use client";
import { Plate } from "@/app/_plate";
// 입고 차량 현황 실시간 화면(대표 2026-12-05 "메뉴 누르면 실시간 현황", "공간도 활용 못하고 정렬도 안 맞고, 깔끔하게 다시 디자인"):
// 카드형은 가독성이 안 좋아 목록형(대표 2026-12-05). 차 한 대를 부위 수만큼 줄로 펼치고 차량·출고 약속·상태는 묶어
// 부위·위치·지금 작업·남은 순서 칸이 모든 차에서 위아래로 맞는다. 차마다 바탕을 번갈아 칠해 경계를 보인다.
// 위 거르기 줄을 누르면 그 차만 보인다. 상태 색은 TV 현황판과 같다(색만으로 구분하지 않게 글자도 함께).
import Link from "@/app/_link";
import { useEffect, useMemo, useState } from "react";
import type { ShopSheet, SheetRow } from "@/modules/dashboard/shop-sheet";
import { TV_LATE_COLOR, TV_STATES } from "@/modules/dashboard/tv-rules";
import { findIn, normalize } from "../../_menu-search";
import { BatchView } from "./batch-view";
import { FloorPlanView } from "./floor-view";

type Filter = "all" | "work" | "wait" | "hold" | "ready" | "today" | "late" | "techbay";

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const dayOf = (iso: string | null) => (iso ? md(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date(iso))) : "—");

/** 찾기 칸(대표 2026-12-05 "지연 옆에 자동 검색칸"): 차량번호·차종·꼬리표·상태·부위·위치·작업·작업자·남은 작업 글. 초성·한 글자 덜 친 것도 맞음 */
function textOf(r: SheetRow) {
  return normalize(
    [r.plate, r.model, ...r.tags, r.state, r.sub, r.note ?? "", ...r.remain, ...r.work.flatMap((w) => [w.part ?? "", w.loc ?? "", ...w.steps.flatMap((x) => [x.label, x.who ?? ""])])].join(" "),
  );
}
function hit(r: SheetRow, q: string) {
  const words = q.split(/\s+/).map(normalize).filter(Boolean);
  if (!words.length) return true;
  const t = textOf(r);
  return words.every((w) => findIn(t, w) >= 0);
}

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

/** 상태 옆 짧은 설명: 끝난/전체는 이미 옆에 있으니 빼고, 작업 중인데 부위마다 지금 작업이 보이면 같은 말이라 뺀다 */
function shortSub(r: SheetRow) {
  if (r.tone === "work" && r.work.some((w) => w.steps.some((x) => x.now))) return "";
  return r.sub.replace(/ · \d+\/\d+$/, "");
}

/** 차 한 대 = 부위 수만큼 줄(차량·출고 약속·상태 칸은 rowSpan 으로 묶음). 부위·위치·작업 순서 칸이 모든 차에서 위아래로 맞는다.
 * PC 정리정돈(대표 2026-12-15 "화면 정리정돈"): 묶은 칸을 한 줄로(번호·차종, 출고·입고, 상태·다음 작업) 줄여
 * 부위가 하나인 차는 한 줄 높이. 지금 작업과 남은 순서는 '작업 순서' 한 칸(지금 작업 딱지 › 남은 작업) */
function CarRows({ r, today, mixed, odd }: { r: SheetRow; today: string; mixed: boolean; odd: boolean }) {
  const st = r.tone ? TV_STATES[r.tone] : null;
  const late = r.late > 0;
  const dueToday = r.due === today;
  const n = Math.max(1, r.work.length);
  const sub = shortSub(r);
  const bg = odd ? "bg-[var(--zebra)]" : "";
  const td = "px-3 py-[3px] align-top leading-[22px]";
  const head = (
    <>
      <td rowSpan={n} className={`${td} max-w-0`} style={late ? { boxShadow: `inset 3px 0 0 ${TV_LATE_COLOR}` } : undefined}>
        <div className="flex items-baseline gap-1.5 whitespace-nowrap">
          {r.ro ? (
            <Link href={`/repairs/${r.ro}`} className="shrink-0 font-bold hover:text-[var(--accent)] hover:underline">
              <Plate v={r.plate} />
            </Link>
          ) : (
            <b className="shrink-0"><Plate v={r.plate} /></b>
          )}
          {mixed &&
            r.tags.map((t) => (
              <span key={t} className="shrink-0 rounded border border-[var(--line)] px-1 text-[10px] leading-4 text-[var(--muted)]">
                {t}
              </span>
            ))}
          <span className="min-w-0 truncate text-[13px] text-[var(--muted)]">{r.model}</span>
        </div>
      </td>
      <td rowSpan={n} className={`${td} whitespace-nowrap`}>
        <span className="font-semibold tabular-nums" style={late ? { color: TV_LATE_COLOR } : undefined}>
          {r.due ? md(r.due) : "—"}
          {late ? (
            <span className="ml-1 text-xs">{r.late}일 지연</span>
          ) : dueToday ? (
            <span className="ml-1 text-xs text-[var(--accent)]">오늘</span>
          ) : r.dueWord ? (
            <span className="ml-1 text-xs font-normal text-[var(--muted)]">{r.dueWord}</span>
          ) : null}
        </span>
        <span className="ml-2 text-[13px] tabular-nums text-[var(--muted)]">입고 {dayOf(r.inAt)}</span>
      </td>
      <td rowSpan={n} className={`${td} max-w-0`}>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={st ? { background: st.color } : { border: "1px dashed var(--muted)" }}
            aria-hidden
          />
          <b className="shrink-0 font-semibold">{r.state}</b>
          {r.total > 0 && (
            <span className="shrink-0 text-[13px] tabular-nums text-[var(--muted)]">
              {r.done}/{r.total}
            </span>
          )}
          {sub && (
            <span className="min-w-0 truncate text-[13px] text-[var(--muted)]">· {sub}</span>
          )}
        </div>
      </td>
    </>
  );
  if (!r.work.length)
    return (
      <tr className={`border-t border-[var(--line)] ${bg}`}>
        {head}
        <td colSpan={3} className={`${td} text-[13px] text-[var(--muted)]`}>
          {r.note ?? "남은 작업 없음"}
        </td>
      </tr>
    );
  return (
    <>
      {r.work.map((w, j) => {
        const now = w.steps.find((x) => x.now);
        const rest = w.steps.filter((x) => !x.now);
        return (
          <tr key={j} className={`${j === 0 ? "border-t border-[var(--line)]" : ""} ${bg}`}>
            {j === 0 && head}
            <td className={`${td} whitespace-nowrap font-medium`}>{w.part ?? <span className="font-normal text-[var(--muted)]">공정</span>}</td>
            <td className={`${td} whitespace-nowrap text-[13px] text-[var(--muted)]`}>{w.loc ?? ""}</td>
            <td className={`${td} text-[13px] text-[var(--muted)]`}>
              {now && (
                <span className="mr-1.5 rounded bg-[var(--accent)] px-1.5 py-px text-xs font-semibold text-white">
                  {now.label}
                  {now.who ? ` · ${now.who}` : ""}
                </span>
              )}
              {rest.length > 0 && (now ? "› " : "") + rest.map((x) => x.label).join(" › ")}
              {j === r.work.length - 1 && r.note && <span className="ml-2">{r.note}</span>}
            </td>
          </tr>
        );
      })}
    </>
  );
}

/** 휴대폰(640px 아래) 차 한 대 = 촘촘한 카드(대표 2026-12-13 '화면 개선'). 넓은 표를 휴대폰에서 가로로 밀면
 * 묶은 칸(rowSpan) 아래 빈 자리가 길게 남아 차 한 대가 화면 하나를 차지했다.
 * 1줄: 차량번호·꼬리표·차종 ··· 출고 약속, 2줄: 상태·끝난/전체·다음 작업, 그 아래 부위마다 한 줄(부위·위치·지금 작업·남은 순서) */
function CarCard({ r, today, mixed, odd }: { r: SheetRow; today: string; mixed: boolean; odd: boolean }) {
  const st = r.tone ? TV_STATES[r.tone] : null;
  const late = r.late > 0;
  const dueToday = r.due === today;
  return (
    <li
      className={`border-t border-[var(--line)] px-2.5 py-1.5 first:border-t-0 ${odd ? "bg-[var(--zebra)]" : ""}`}
      style={late ? { boxShadow: `inset 3px 0 0 ${TV_LATE_COLOR}` } : undefined}
    >
      <div className="flex items-baseline gap-1.5">
        {r.ro ? (
          <Link href={`/repairs/${r.ro}`} className="shrink-0 text-[15px] font-bold hover:text-[var(--accent)] hover:underline">
            <Plate v={r.plate} />
          </Link>
        ) : (
          <b className="shrink-0 text-[15px]"><Plate v={r.plate} /></b>
        )}
        {mixed &&
          r.tags.map((t) => (
            <span key={t} className="shrink-0 rounded border border-[var(--line)] px-1 text-[10px] leading-4 text-[var(--muted)]">
              {t}
            </span>
          ))}
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted)]">{r.model}</span>
        <span className="shrink-0 whitespace-nowrap text-[13px] font-semibold tabular-nums" style={late ? { color: TV_LATE_COLOR } : undefined}>
          {r.due ? md(r.due) : "—"}
          {late ? (
            <span className="ml-1 text-xs">{r.late}일 지연</span>
          ) : dueToday ? (
            <span className="ml-1 text-xs text-[var(--accent)]">오늘</span>
          ) : r.dueWord ? (
            <span className="ml-1 text-xs font-normal text-[var(--muted)]">{r.dueWord}</span>
          ) : null}
        </span>
      </div>
      <div className="flex items-center gap-1.5 text-[13px]">
        <span className="h-2 w-2 shrink-0 rounded-full" style={st ? { background: st.color } : { border: "1px dashed var(--muted)" }} aria-hidden />
        <b className="shrink-0 font-semibold">{r.state}</b>
        {r.total > 0 && <span className="shrink-0 text-xs tabular-nums text-[var(--muted)]">{r.done}/{r.total}</span>}
        {r.sub && <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted)]">{r.sub}</span>}
        <span className="ml-auto shrink-0 text-[11px] text-[var(--muted)]">입고 {dayOf(r.inAt)}</span>
      </div>
      {r.work.length > 0 && (
        <div className="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs leading-5">
          {r.work.map((w, j) => {
            const now = w.steps.find((x) => x.now);
            const rest = w.steps.filter((x) => !x.now);
            return (
              <div key={j} className="contents">
                <span className="whitespace-nowrap font-medium">
                  {w.part ?? <span className="font-normal text-[var(--muted)]">공정</span>}
                  {w.loc && <span className="ml-1 font-normal text-[var(--muted)]">{w.loc}</span>}
                </span>
                <span className="min-w-0 truncate text-[var(--muted)]">
                  {now && (
                    <span className="mr-1 rounded bg-[var(--accent)] px-1 py-px font-semibold text-white">
                      {now.label}
                      {now.who ? ` · ${now.who}` : ""}
                    </span>
                  )}
                  {rest.map((x) => x.label).join(" › ")}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {r.note && <div className="text-xs text-[var(--muted)]">{r.note}</div>}
      {!r.work.length && !r.note && <div className="text-xs text-[var(--muted)]">남은 작업 없음</div>}
    </li>
  );
}

type View = "list" | "plan" | "work";
const VIEW_KEY = "shopSheet.view";

export function LiveView({ s, initialView, canMove = false, canEdit = false }: { s: ShopSheet; initialView?: View; canMove?: boolean; canEdit?: boolean }) {
  const [f, setF] = useState<Filter>("all");
  const [q, setQ] = useState("");
  // 목록 | 배치도(대표 2026-12-05). 주소 ?v=plan 이 먼저, 없으면 마지막으로 고른 보기를 기억
  const [view, setView] = useState<View>(initialView ?? "list");
  useEffect(() => {
    if (initialView) return;
    const v = window.localStorage.getItem(VIEW_KEY);
    if (v === "plan" || v === "list" || v === "work") setView(v);
  }, [initialView]);
  const pick = (v: View) => {
    setView(v);
    window.localStorage.setItem(VIEW_KEY, v);
  };
  const plan = view === "plan" && !!s.floor;
  const work = view === "work" && !!s.batch;
  const count = (x: Filter) => s.rows.filter((r) => pass(r, x, s.today)).length;
  const rows = useMemo(() => s.rows.filter((r) => pass(r, f, s.today) && hit(r, q)), [s.rows, f, s.today, q]);
  // 모두 테크베이면 카드마다 꼬리표를 달 필요 없다
  // (관제에만 있는 차도 테크베이이므로 줄 수로 센다. 예전엔 우리 앱 입고 차만 세어 모두 테크베이여도 꼬리표가 붙었다)
  const tb = s.rows.filter((r) => r.tags.includes("테크베이")).length;
  const mixed = tb > 0 && tb < s.rows.length;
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
      <div className="mb-3 flex flex-wrap items-start gap-1.5 max-sm:mb-2">
      <div role="tablist" className="flex flex-wrap gap-1.5 max-sm:-mx-2 max-sm:w-[calc(100%+1rem)] max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-2 max-sm:[scrollbar-width:none]">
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
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm max-sm:gap-1 max-sm:px-2.5 max-sm:text-[13px] ${on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)] hover:bg-[var(--surface-2)]"} ${n === 0 && !on ? "text-[var(--muted)]" : ""}`}
            >
              {t.color && <span className="h-2 w-2 rounded-full" style={{ background: t.color }} aria-hidden />}
              {t.label}
              <b className={`tabular-nums ${t.k === "late" && n > 0 ? "text-[var(--danger)]" : ""}`}>{n}</b>
            </button>
          );
        })}
      </div>
        <label className="relative inline-flex h-8 items-center max-sm:min-w-0 max-sm:flex-1">
          <span className="sr-only">찾기</span>
          <span aria-hidden className="pointer-events-none absolute left-2.5 text-xs text-[var(--muted)]">⌕</span>
          <input
            type="search"
            enterKeyHint="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQ("");
            }}
            placeholder="차량번호·차종·부위·작업자"
            title="치는 대로 거릅니다(초성 가능, 띄어 쓰면 모두 맞는 차). 숫자 단추와 함께 걸립니다. Esc 로 지움"
            className="h-8 w-60 rounded-full [&::-webkit-search-cancel-button]:appearance-none border border-[var(--line)] bg-transparent pl-7 pr-7 text-sm outline-none focus:border-[var(--accent)] max-sm:w-full"
          />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="찾기 지우기" className="absolute right-2 text-sm text-[var(--muted)] hover:text-[var(--fg)]">
              ×
            </button>
          )}
        </label>
        {q && <span className="inline-flex h-8 items-center text-xs text-[var(--muted)]">{rows.length}대</span>}
        {(s.floor || s.batch) && (
          <div className="ml-auto inline-flex h-8 shrink-0 overflow-hidden rounded-md border border-[var(--line)] text-sm" role="group" aria-label="보기">
            {(
              [
                ["list", "☰", "목록"],
                ["work", "▤", "작업별"],
                ["plan", "▦", "배치도"],
              ] as const
            )
              .filter(([k]) => (k === "plan" ? !!s.floor : k === "work" ? !!s.batch : true))
              .map(([k, icon, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={view === k}
                title={label}
                onClick={() => pick(k)}
                className={`inline-flex items-center gap-1 px-2.5 ${view === k ? "bg-[var(--accent)] font-semibold text-white" : "hover:bg-[var(--surface-2)]"}`}
              >
                <span aria-hidden>{icon}</span>
                <span className="max-sm:hidden">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {plan ? (
        <FloorPlanView floor={s.floor!} keys={new Set(rows.map((r) => r.key))} canMove={canMove} canEdit={canEdit} />
      ) : work ? (
        <BatchView b={s.batch!} at={s.at} keys={new Set(rows.map((r) => r.key))} />
      ) : (
      <>
      <ul className="overflow-hidden rounded-lg border border-[var(--line)] sm:hidden">
        {rows.length === 0 ? (
          <li className="px-3 py-6 text-center text-sm text-[var(--muted)]">
            {s.rows.length ? (q ? `'${q}'에 맞는 차가 없습니다` : "고른 조건에 맞는 차가 없습니다") : "입고 중인 차가 없습니다"}
          </li>
        ) : (
          rows.map((r, i) => <CarCard key={r.key} r={r} today={s.today} mixed={mixed} odd={i % 2 === 1} />)
        )}
      </ul>
      <div className="overflow-x-auto rounded-lg border border-[var(--line)] max-sm:hidden">
        <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
          <thead className="bg-[var(--surface-2)] text-xs text-[var(--muted)]">
            <tr>
              <th className="w-56 px-3 py-2 text-left font-medium">차량</th>
              <th className="w-40 px-3 py-2 text-left font-medium">출고 약속 · 입고</th>
              <th className="w-64 px-3 py-2 text-left font-medium">상태 · 다음 작업</th>
              <th className="w-28 px-3 py-2 text-left font-medium">부위</th>
              <th className="w-32 px-3 py-2 text-left font-medium">위치</th>
              <th className="px-3 py-2 text-left font-medium">작업 순서 (지금 작업 › 남은 작업)</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-[var(--muted)]">
                  {s.rows.length ? (q ? `'${q}'에 맞는 차가 없습니다` : "고른 조건에 맞는 차가 없습니다") : "입고 중인 차가 없습니다"}
                </td>
              </tr>
            ) : (
              rows.map((r, i) => <CarRows key={r.key} r={r} today={s.today} mixed={mixed} odd={i % 2 === 1} />)
            )}
          </tbody>
        </table>
      </div>
      </>
      )}

      {s.incoming.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-semibold">입고 예정</span>
          {s.incoming.map((x, i) => (
            <span key={i}>
              <span className="text-[var(--muted)]">{x.when}</span> <Plate v={x.plate} />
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
