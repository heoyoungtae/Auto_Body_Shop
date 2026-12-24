"use client";
// 법령 근거 찾기 칸(대표 2026-12-24 "찾기칸이 있으면 좋겠다", "찾기는 모든 내용을 다 포함", "제목 오른쪽에"):
// 치는 대로 두 목록(앱 근거 법령·본문에서 이어진 법령)의 줄을 거른다. 법령 이름·줄임말에 더해, 받아 둔 조문(제목·본문)·그 조를 쓰는 앱 글·별표·서식 제목까지.
// 조문 목록은 처음 칠 때 한 번 받아 오고(/api/law-find), 맞은 조문은 그 법령 줄 아래에 바로 가는 링크로 보인다. 법제처에는 다시 묻지 않는다.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "@/app/_link";
import { lawViewHref } from "@/modules/law/cite";
import type { LawFindEntry } from "@/modules/law/store";
import { LAW_AREAS, type LawArea } from "@/modules/law/areas-names";

const norm = (s: string) => s.toLowerCase().replace(/[\s·ㆍ]/g, "");
const joLabel = (jo: string) => `제${jo.replace("의", "조의")}${jo.includes("의") ? "" : "조"}`;
type Hit = { href: string; label: string };
/** 조 차례로 늘어놓기(href 끝 #jo-14의2) */
const joSort = (href: string) => {
  const m = /#jo-(\d+)(?:의(\d+))?$/.exec(decodeURIComponent(href));
  return m ? Number(m[1]) * 100 + Number(m[2] ?? 0) : 1e9;
};

/** areaArts: 앱 근거 법령의 조문별 업무 분야(법령 → 조 → 분야). 분야 단추를 누르면 그 분야 조문만 법령 아래에 보인다 */
export function LawFind({ areaArts = {} }: { areaArts?: Record<string, Record<string, string[]>> }) {
  const [q, setQ] = useState("");
  const [area, setArea] = useState<LawArea | "">("");
  useEffect(() => {
    const v = sessionStorage.getItem("law-area") ?? "";
    if (v in LAW_AREAS) setArea(v as LawArea);
  }, []);
  const [shown, setShown] = useState<number | null>(null);
  const [hits, setHits] = useState<Map<HTMLElement, Hit[]>>(new Map());
  const index = useRef<Map<string, LawFindEntry & { normArts: string[]; normForms: string[] }> | null>(null);
  const [loaded, setLoaded] = useState(0);
  const load = () => {
    if (index.current) return;
    index.current = new Map();
    fetch("/api/law-find")
      .then((r) => r.json())
      .then((d: { laws: LawFindEntry[] }) => {
        for (const l of d.laws) index.current!.set(norm(l.law), { ...l, normArts: l.arts.map((a) => norm(`${a.title}\n${a.text}`)), normForms: l.forms.map((f) => norm(`${f.label} ${f.title}`)) });
        setLoaded((n) => n + 1);
      })
      .catch(() => (index.current = null));
  };
  useEffect(() => {
    const words = q.split(/\s+/).map(norm).filter(Boolean);
    let n = 0;
    const next = new Map<HTMLElement, Hit[]>();
    document.querySelectorAll<HTMLElement>("[data-law]").forEach((el) => {
      const name = el.dataset.law ?? "";
      const law = el.dataset.lawName ?? "";
      const inArea = !area || (el.dataset.lawAreas ?? "").split(" ").includes(area);
      // 분야를 고르면: 앱 근거 법령은 그 분야 조문만, 본문에서 이어진 법령은 법령 종류로
      const joMap = areaArts[law];
      const joOk = (jo: string) => !area || !joMap || (joMap[jo] ?? []).includes(area);
      const all = (s: string) => words.every((w) => s.includes(w));
      const byName = words.length > 0 && all(norm(name));
      const e = index.current?.get(norm(law));
      const found: Hit[] = [];
      const artHit = (jo: string, title: string) => ({ href: lawViewHref(law, jo), label: `${joLabel(jo)}${title ? `(${title})` : ""}` });
      if (inArea && words.length && e) {
        e.arts.forEach((a, i) => {
          if (joOk(a.jo) && (byName || all(e.normArts[i]))) found.push(artHit(a.jo, a.title));
        });
        if (!area)
          e.forms.forEach((f, i) => {
            if (all(e.normForms[i])) found.push({ href: lawViewHref(law), label: `${f.label} ${f.title}` });
          });
      }
      // 분야만 고르고 찾는 글이 없으면 그 분야 조문을 모두
      if (inArea && area && !words.length && joMap)
        for (const jo of Object.keys(joMap)) if (joOk(jo)) found.push(artHit(jo, e?.arts.find((a) => a.jo === jo)?.title ?? ""));
      const ok = inArea && (!words.length || found.length > 0 || (!area && byName) || (byName && !joMap));
      el.hidden = !ok;
      if (ok) n++;
      const slot = el.querySelector<HTMLElement>("[data-law-hits]");
      const showHits = area ? found.length > 0 : found.length > 0 && !byName;
      if (slot && showHits) next.set(slot, found.sort((a, b) => joSort(a.href) - joSort(b.href)));
    });
    document.querySelectorAll<HTMLElement>("[data-law-none]").forEach((el) => (el.hidden = !((words.length || area) && n === 0)));
    setShown(words.length || area ? n : null);
    setHits(next);
  }, [q, loaded, area, areaArts]);
  const pickArea = (a: LawArea | "") => {
    if (a) load();
    setArea(a);
    sessionStorage.setItem("law-area", a);
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs font-normal text-[var(--muted)]">
      <span role="group" aria-label="업무 분야" className="inline-flex flex-wrap gap-1">
        {([["", "전체"], ...Object.entries(LAW_AREAS)] as [LawArea | "", string][]).map(([k, label]) => (
          <button
            key={k || "all"}
            type="button"
            aria-pressed={area === k}
            onClick={() => pickArea(k)}
            className="min-h-8 rounded-full border border-[var(--line-strong)] px-2.5 text-xs text-[var(--text)] hover:bg-[var(--surface-2)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-fg)]"
          >
            {label}
          </button>
        ))}
      </span>
      <input
        type="search"
        value={q}
        onFocus={load}
        onChange={(e) => {
          load();
          setQ(e.target.value);
        }}
        placeholder="법령·조문·앱 글 찾기"
        aria-label="법령 찾기"
        title="치는 대로 바로 거릅니다. 법령 이름·줄임말(예: 기간제법), 받아 둔 조문 제목·본문, 그 조를 쓰는 앱 글, 별표·서식 제목 어디든 찾고, 맞은 조문은 법령 아래에 링크로 보입니다. 띄어 쓰면 낱말마다 모두 맞는 것만"
        className="h-8 w-64 max-w-full rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--text)]"
      />
      {shown !== null && <span>{shown}개</span>}
      {[...hits.entries()].map(([slot, list]) =>
        createPortal(
          <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
            {list.slice(0, area ? 40 : 8).map((h) => (
              <Link key={h.label} href={h.href} className="text-[var(--accent)]">
                {h.label}
              </Link>
            ))}
            {list.length > (area ? 40 : 8) && <span className="text-[var(--muted)]">외 {list.length - (area ? 40 : 8)}개</span>}
          </span>,
          slot,
        ),
      )}
    </span>
  );
}
