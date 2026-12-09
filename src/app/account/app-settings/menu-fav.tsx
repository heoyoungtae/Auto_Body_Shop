"use client";
// 앱 설정 › 내 설정 › ☆ 자주 쓰는 메뉴(대표 2026-12-05 "사용 빈도순으로", '진행하라'):
// 차례 방식(회사 처음 값·빈도순·내가 정한 차례), 📌 고정, ▲▼ 옮기기, ☆ 빼기, 열어 본 횟수 보기·처음부터.
import { askConfirm } from "../../_confirm";
import { useState, useTransition } from "react";
import { effectiveOrder, MENU_ORDERS, moveMenuFav, scoreNow, sortMenuFav, halfLabel, type MenuFav, type MenuOrder, type MenuRules, type MenuUse } from "@/modules/platform/menu-fav-rules";
import { clearMenuOpen, setMenuFav, setMenuFavPrefs } from "../../_menu-fav-action";
import { ALL_ENTRIES } from "../../_menu-search";

const label = (h: string) => ALL_ENTRIES.find((e) => e.href === h)?.label ?? h;
const group = (h: string) => ALL_ENTRIES.find((e) => e.href === h)?.group;

const btn = "inline-flex size-8 items-center justify-center rounded-md border border-[var(--line)] text-sm hover:bg-[var(--surface-2)] disabled:opacity-30 disabled:hover:bg-transparent";

export function MenuFavCard({ fav: saved, uses: savedUses, rules }: { fav: MenuFav; uses: MenuUse; rules: MenuRules }) {
  const [fav, setFav] = useState(saved);
  const [uses, setUses] = useState(savedUses);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const order = effectiveOrder(fav, rules);
  const now = new Date();
  const shown = sortMenuFav(fav, uses, rules, now);

  const run = (before: MenuFav, next: MenuFav, save: () => Promise<MenuFav>) => {
    setErr("");
    setFav(next);
    start(async () => {
      try {
        setFav(await save());
      } catch {
        setFav(before);
        setErr("저장하지 못했습니다. 다시 눌러 주세요");
      }
    });
  };
  const setOrder = (o: MenuOrder | null) => run(fav, { ...fav, order: o }, () => setMenuFavPrefs({ order: o }));
  const togglePin = (h: string) => {
    const pins = fav.pins.includes(h) ? fav.pins.filter((p) => p !== h) : [...fav.pins, h];
    run(fav, { ...fav, pins }, () => setMenuFavPrefs({ pins }));
  };
  const move = (i: number, dir: -1 | 1) => {
    const hrefs = moveMenuFav(shown, fav, order, i, dir);
    if (hrefs) run(fav, { ...fav, hrefs }, () => setMenuFav(hrefs));
  };
  const remove = (h: string) => {
    const hrefs = fav.hrefs.filter((x) => x !== h);
    run(fav, { ...fav, hrefs, pins: fav.pins.filter((p) => p !== h) }, () => setMenuFav(hrefs));
  };
  const reset = async () => {
    if (!(await confirmReset())) return;
    start(async () => {
      await clearMenuOpen();
      setUses({});
    });
  };

  return (
    <div className="space-y-3 text-sm">
      <div aria-label="차례 방식" className="flex flex-wrap gap-1">
        {([null, "freq", "manual"] as const).map((o) => (
          <button
            key={o ?? "co"}
            type="button"
            aria-pressed={fav.order === o}
            onClick={() => setOrder(o)}
            disabled={pending}
            className="min-h-10 rounded-md border border-[var(--line)] px-2.5 hover:bg-[var(--surface-2)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:font-semibold"
          >
            {o ? MENU_ORDERS[o] : `회사 처음 값(${MENU_ORDERS[rules.order]})`}
          </button>
        ))}
      </div>
      {shown.length ? (
        <ol className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
          {shown.map((h, i) => {
            const pin = fav.pins.includes(h);
            const u = uses[h];
            return (
              <li key={h} className="flex items-center gap-1.5 px-2 py-1">
                <span className="w-5 text-right text-xs text-[var(--muted)] tabular-nums">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">
                  {pin && <span aria-label="고정">📌 </span>}
                  <span className="font-medium">{label(h)}</span>
                  {group(h) && <span className="ml-1 text-xs text-[var(--muted)]">{group(h)}</span>}
                </span>
                <span className="shrink-0 text-xs text-[var(--muted)] tabular-nums" title={u ? `요즘 점수 ${scoreNow(u, now, rules.halfDays).toFixed(1)} · 마지막 ${u.at.slice(0, 10)}` : undefined}>
                  {u ? `${u.n}번` : "0번"}
                </span>
                <button type="button" className={btn} onClick={() => togglePin(h)} disabled={pending} aria-pressed={pin} title={pin ? "고정 풀기" : "맨 위에 고정"} aria-label={`${label(h)} ${pin ? "고정 풀기" : "고정"}`}>
                  {pin ? "📌" : "📍"}
                </button>
                <button type="button" className={btn} onClick={() => move(i, -1)} disabled={pending || !moveMenuFav(shown, fav, order, i, -1)} title="위로" aria-label={`${label(h)} 위로`}>
                  ▲
                </button>
                <button type="button" className={btn} onClick={() => move(i, 1)} disabled={pending || !moveMenuFav(shown, fav, order, i, 1)} title="아래로" aria-label={`${label(h)} 아래로`}>
                  ▼
                </button>
                <button type="button" className={btn} onClick={() => remove(h)} disabled={pending} title="☆ 빼기" aria-label={`${label(h)} ☆ 빼기`}>
                  ✕
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-[var(--muted)]">아직 ☆ 메뉴가 없습니다. 사이드 메뉴 이름 옆 ☆ 를 누르면 여기와 메뉴 찾기 칸에 나옵니다.</p>
      )}
      {err && <p className="text-xs text-[var(--danger)]">{err}</p>}
      <p className="text-xs text-[var(--muted)]">
        📌 고정한 메뉴는 늘 맨 위(▲▼로 차례)입니다.{" "}
        {order === "freq" ? `나머지는 요즘 많이 연 차례로 저절로 바뀝니다(요즘 점수: ${halfLabel(rules.halfDays)}, 회사 설정).` : "나머지는 ▲▼로 정한 차례 그대로입니다."} 횟수는 사이드 메뉴에 있는 화면을 열 때 내 계정에 셉니다.{" "}
        <button type="button" onClick={reset} disabled={pending} className="text-[var(--accent)] hover:underline">
          횟수 처음부터
        </button>
      </p>
    </div>
  );
}

function confirmReset() {
  return askConfirm("메뉴를 열어 본 횟수를 모두 지울까요? ☆ 메뉴와 📌 고정은 그대로입니다.", { ok: "지우기", danger: true });
}
