"use client";
// 알림 목록(대표 2026-12-07 '진행'): 전체·안 읽음·읽음 거르기, ! 급함만, 분류, 찾기 칸(치는 대로·초성·영문 자판 오타),
// 날짜 묶음(줄에는 시각만), 줄 앞 ●/○ 로 한 건씩 읽음·안 읽음, 안 읽은 급한 알림은 맨 위.
import { type ReactNode, useEffect, useMemo, useState, useTransition } from "react";
import { findIn, normalize, qwertyToHangul } from "../_menu-search";
import { setReadAction } from "./actions";

export type NoticeItem = { id: string; title: string; link: boolean; read: boolean; at: string; kind: string; level: "urgent" | "normal" | "info" };
type Kind = { key: string; label: string };
type ReadFilter = "all" | "unread" | "read";

const PAGE = 100;
const DAY_FMT = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
const DAY_LABEL = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short" });
// formatToParts: month "12월", day "7", weekday "월"
const TIME_FMT = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" });
const dayKey = (d: Date) => DAY_FMT.format(d);

function dayTitle(key: string, sample: Date, now: Date) {
  const p = Object.fromEntries(DAY_LABEL.formatToParts(sample).map((x) => [x.type, x.value]));
  const label = `${p.month} ${p.day}일(${p.weekday})`;
  if (key === dayKey(now)) return `오늘 · ${label}`;
  if (key === dayKey(new Date(now.getTime() - 86_400_000))) return `어제 · ${label}`;
  return label;
}

/** 찾는 말이 맞는가: 띄어쓰기 무시, 초성(ㄱㅈ), 한글을 영문 자판으로 친 것(rjstjr) */
function matcher(q: string) {
  const a = normalize(q);
  if (!a) return null;
  const b = qwertyToHangul(q.replace(/\s+/g, ""));
  const nb = b ? normalize(b) : null;
  return (text: string) => {
    const t = normalize(text);
    return findIn(t, a) >= 0 || (!!nb && findIn(t, nb) >= 0);
  };
}

/** 찾은 글자 칠하기(그대로 들어 있을 때만) */
function Marked({ text, q }: { text: string; q: string }) {
  const w = q.trim();
  const i = w ? text.toLowerCase().indexOf(w.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-yellow-200 px-0 text-inherit dark:bg-yellow-700/60">{text.slice(i, i + w.length)}</mark>
      {text.slice(i + w.length)}
    </>
  );
}

// 분류 색(빨강 --series-8 은 '급함'과 헷갈려 쓰지 않음)
const SERIES = [1, 3, 2, 7, 6, 4, 5];
const seriesStyle = (i: number) => {
  const v = `var(--series-${SERIES[i % SERIES.length]})`;
  return { color: v, background: `color-mix(in srgb, ${v} 14%, transparent)` };
};

export function NoticeList({ items: initial, kinds, max, tools }: { items: NoticeItem[]; kinds: Kind[]; max: number; /** ✓✓(모두 읽음)·⚙ — 휴대폰에서 줄을 하나 아끼려고 거르기 줄 끝에 둔다 */ tools: ReactNode }) {
  const [items, setItems] = useState(initial);
  // ✓✓(모두 읽음)·다른 창에서 바뀐 뒤 서버가 새 목록을 주면 그것으로
  useEffect(() => setItems(initial), [initial]);
  const unreadAll = items.filter((n) => !n.read).length;
  const [rf, setRf] = useState<ReadFilter>(unreadAll ? "unread" : "all");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [kind, setKind] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [, start] = useTransition();
  const now = useMemo(() => new Date(), []);

  const kindIdx = useMemo(() => new Map(kinds.map((k, i) => [k.key, i])), [kinds]);
  const kindLabel = (k: string) => kinds.find((x) => x.key === k)?.label ?? "기타";
  const hit = useMemo(() => matcher(q), [q]);

  // 읽음 거르기·찾기만 적용한 것(분류 옆 숫자는 여기서 셈)
  const base = items.filter((n) => (rf === "all" || (rf === "unread" ? !n.read : n.read)) && (!urgentOnly || n.level === "urgent") && (!hit || hit(`${n.title} ${kindLabel(n.kind)}`)));
  const list = kind ? base.filter((n) => n.kind === kind) : base;
  const urgentUnread = items.filter((n) => n.level === "urgent" && !n.read).length;
  const kindCount = (k: string) => base.filter((n) => n.kind === k && !n.read).length;
  const usedKinds = kinds.filter((k) => items.some((n) => n.kind === k.key));

  // 안 읽은 급한 알림은 맨 위에 따로, 나머지는 날짜 묶음
  const pinned = list.filter((n) => n.level === "urgent" && !n.read);
  const rest = list.filter((n) => !(n.level === "urgent" && !n.read)).slice(0, shown);
  const days: { key: string; title: string; rows: NoticeItem[] }[] = [];
  for (const n of rest) {
    const d = new Date(n.at);
    const k = dayKey(d);
    const last = days.at(-1);
    if (last?.key === k) last.rows.push(n);
    else days.push({ key: k, title: dayTitle(k, d, now), rows: [n] });
  }
  const restTotal = list.length - pinned.length;

  const toggle = (n: NoticeItem) => {
    setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read: !n.read } : x)));
    start(() => setReadAction(n.id, !n.read));
  };
  const opened = (n: NoticeItem) => setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read: true } : x)));

  const seg = (k: ReadFilter, label: string) => (
    <button type="button" onClick={() => { setRf(k); setShown(PAGE); }} aria-pressed={rf === k} className={`h-9 px-3 text-sm ${rf === k ? "bg-[var(--accent)] font-semibold text-[var(--accent-fg)]" : "hover:bg-[var(--surface-2)]"}`}>
      {label}
    </button>
  );

  const row = (n: NoticeItem) => {
    const i = kindIdx.get(n.kind) ?? 7;
    // 안 읽음 = 채운 점(급함 빨강, 그 밖 파랑), 읽음 = 빈 동그라미. 참고는 점이 아니라 ⓘ·흐린 글로만 가른다
    // (대표 12-07: 참고의 회색 점이 읽음처럼 보여 '안 읽음' 거르기가 안 되는 줄 앎)
    const dot = n.read ? "border-[1.5px] border-[var(--line-strong)]" : n.level === "urgent" ? "bg-[var(--danger)]" : "bg-[var(--accent)]";
    const text = <Marked text={n.title} q={q} />;
    return (
      <li key={n.id} className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5 sm:flex-nowrap ${n.level === "urgent" && !n.read ? "bg-[var(--danger-soft)]" : ""}`}>
        <button type="button" onClick={() => toggle(n)} className="inline-flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-[var(--surface-2)]" title={n.read ? "안 읽음으로" : "읽음으로"} aria-label={n.read ? "안 읽음으로 표시" : "읽음으로 표시"}>
          <span className={`block size-2.5 rounded-full ${dot}`} />
        </button>
        {n.level === "urgent" && <span className="shrink-0 rounded bg-[var(--danger)] px-1.5 text-xs leading-5 font-bold text-white">! 급함</span>}
        <span className="shrink-0 rounded px-1.5 text-xs leading-5" style={seriesStyle(i)}>
          {kindLabel(n.kind)}
        </span>
        <span className="ml-auto shrink-0 text-xs tabular-nums text-[var(--muted)] sm:order-last">{TIME_FMT.format(new Date(n.at))}</span>
        <span className={`min-w-0 basis-full pl-10 text-sm sm:basis-auto sm:flex-1 sm:truncate sm:pl-0 ${n.read ? "text-[var(--muted)]" : n.level === "info" ? "text-[var(--muted)]" : "font-semibold"}`} title={n.title}>
          {n.level === "info" && <span aria-label="참고">ⓘ </span>}
          {n.link ? (
            // 미리 읽기로 읽음이 되지 않게 <a>(Link 아님)
            <a href={`/notifications/go/${n.id}`} onClick={() => opened(n)} className="hover:underline">
              {text}
            </a>
          ) : (
            text
          )}
        </span>
      </li>
    );
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-md border border-[var(--line-strong)]" role="group" aria-label="읽음 거르기">
          {seg("all", "전체")}
          {seg("unread", `안 읽음${unreadAll ? ` ${unreadAll}` : ""}`)}
          {seg("read", "읽음")}
        </div>
        <button
          type="button"
          onClick={() => setUrgentOnly((v) => !v)}
          aria-pressed={urgentOnly}
          title="급한 알림만 보기"
          className={`h-9 rounded-md border px-2.5 text-sm font-bold ${urgentOnly ? "border-[var(--danger)] bg-[var(--danger)] text-white" : "border-[var(--danger)]/50 text-[var(--danger)] hover:bg-[var(--danger-soft)]"}`}
        >
          ! 급함{urgentUnread ? ` ${urgentUnread}` : ""}
        </button>
        <label className="flex h-9 min-w-40 flex-1 items-center gap-1.5 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 sm:max-w-md">
          <span aria-hidden className="text-[var(--muted)]">🔍</span>
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder="찾기(번호·차량번호·낱말·초성)" aria-label="알림 찾기" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          {q && <span className="shrink-0 text-xs text-[var(--muted)]">{list.length}건</span>}
        </label>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 max-sm:order-2">{tools}</div>
      </div>
      {usedKinds.length > 1 && (
        <div className="mb-1 flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap" role="group" aria-label="분류">
          {[{ key: "", label: "전체" }, ...usedKinds].map((k) => {
            const on = (kind ?? "") === k.key;
            const n = k.key ? kindCount(k.key) : base.filter((x) => !x.read).length;
            return (
              <button
                key={k.key || "all"}
                type="button"
                onClick={() => { setKind(k.key || null); setShown(PAGE); }}
                aria-pressed={on}
                className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[13px] whitespace-nowrap ${on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-bold text-[var(--accent)]" : "border-[var(--line)] hover:bg-[var(--surface-2)]"}`}
              >
                {k.label}
                {n > 0 && <b className="ml-1 text-[var(--danger)]">{n}</b>}
              </button>
            );
          })}
        </div>
      )}
      {list.length === 0 && (
        <p className="rounded-md border border-dashed border-[var(--line-strong)] px-3 py-4 text-center text-sm text-[var(--muted)]">
          {q ? "찾는 말에 맞는 알림이 없습니다." : rf === "unread" ? "안 읽은 알림이 없습니다." : "맞는 알림이 없습니다."}{" "}
          {(rf !== "all" || kind || urgentOnly || q) && (
            <button type="button" className="text-[var(--accent)] underline" onClick={() => { setRf("all"); setKind(null); setUrgentOnly(false); setQ(""); }}>
              모두 보기
            </button>
          )}
        </p>
      )}
      {pinned.length > 0 && (
        <section aria-label="안 읽은 급한 알림">
          <h2 className="mt-2 rounded-md bg-[var(--danger-soft)] px-2 py-0.5 text-xs font-extrabold text-[var(--danger)]">! 급한 알림 {pinned.length}</h2>
          <ul className="divide-y divide-[var(--line)]">
            {pinned.map(row)}
          </ul>
        </section>
      )}
      {days.map((d) => (
        <section key={d.key} aria-label={d.title}>
          <h2 className="mt-2 rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-xs font-extrabold text-[var(--muted)]">{d.title}</h2>
          <ul className="divide-y divide-[var(--line)]">
            {d.rows.map(row)}
          </ul>
        </section>
      ))}
      {restTotal > shown && (
        <button type="button" onClick={() => setShown((s) => s + PAGE)} className="mt-2 w-full rounded-md border border-[var(--line)] py-2 text-sm hover:bg-[var(--surface-2)]">
          더 보기 ({restTotal - shown}건 더)
        </button>
      )}
      {items.length >= max && <p className="mt-2 text-xs text-[var(--muted)]">최근 {max}건까지 보입니다. 그보다 오래된 알림은 ✓✓(모두 읽음)으로 정리됩니다.</p>}
    </div>
  );
}
