"use client";
// 역량 표 칸 눌러 고치기(대표 2026-12-06 "제안대로 진행").
// 칸을 누르면 작은 창: 단계 단추(없음·1~4) → 미치는 영향이 바로 보이고, 근거는 관제 실적·지난 근거를 눌러 채우고, 날짜는 오늘. Enter로 저장.
// '여러 칸 고르기'로 여러 칸을 같은 단계·근거로 한 번에. 공장장 평가(대표 확인 대기)는 점선 칸, 대표가 그 칸에서 확인·되돌리기.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { levelImpact } from "@/modules/staff/competency-impact";
import { assessCellsAction, confirmAction } from "../actions";

export type GridHist = { id: number; on: string; level: number; note: string; by: string; state: "ok" | "wait" | "back" };
export type GridCell = {
  level: number;
  wait: { id: number; level: number; by: string } | null;
  hist: GridHist[];
  open: number;
  rsc: { n: number; redo: number; note: string } | null;
};
type SkillCol = { key: string; label: string; uses: string[]; inspect: boolean };
type Rules = { minSolo: number; mentor: number; inspector: number; boardSolo: boolean; rscAlertMin: number };

const LV_CLASS: Record<number, string> = {
  1: "bg-[var(--warn-soft)] text-[var(--warn)]",
  2: "bg-[var(--accent-soft)] text-[var(--accent)]",
  3: "bg-[var(--ok-soft)] text-[var(--ok)]",
  4: "bg-[var(--ok-soft)] text-[var(--ok)] ring-1 ring-[var(--ok)]/50",
};
const TONE: Record<string, string> = { up: "text-[var(--ok)]", down: "text-[var(--danger)]", same: "text-[var(--muted)]", info: "text-[var(--muted)]" };
const MARK: Record<string, string> = { up: "▲", down: "▼", same: "＝", info: "·" };

export function CompetencyGrid({
  people,
  skills,
  levels,
  cells,
  rules,
  canAssess,
  owner,
  today,
  recentNotes,
  focus,
}: {
  people: { id: string; name: string }[];
  skills: SkillCol[];
  levels: Record<string, { label: string; can: string }>;
  cells: Record<string, GridCell>;
  rules: Rules;
  canAssess: boolean;
  owner: boolean;
  today: string;
  recentNotes: string[];
  focus: { u: string; s: string } | null;
}) {
  const [multi, setMulti] = useState(false);
  const [showRsc, setShowRsc] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [hl, setHl] = useState<string | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [level, setLevel] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [on, setOn] = useState(today);
  const boxRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const nameOf = (uid: string) => people.find((p) => p.id === uid)?.name ?? "";
  const skillOfKey = (k: string) => skills.find((s) => s.key === k);
  const pendingN = Object.values(cells).filter((c) => c.wait).length;
  const odd = (c: GridCell | undefined) => !!c?.rsc && rules.rscAlertMin > 0 && c.rsc.n >= rules.rscAlertMin && c.level < rules.minSolo;

  // 막히는 곳(대표 2026-12-06 "막히는 부분을 알 수 있게"): 작업별 혼자 맡을 사람 수, 최종 검사 인원, 기준 미달로 맡은 작업, 확인 대기, 관제 어긋남
  const used = skills.filter((s) => s.uses.length);
  const soloN = (sk: string, need: number) => people.filter((p) => (cells[`${p.id}|${sk}`]?.level ?? 0) >= need).length;
  const shortOpen = Object.entries(cells).reduce((a, [k, c]) => {
    const s = skillOfKey(k.split("|")[1]);
    return a + (s?.uses.length && c.level < rules.minSolo ? c.open : 0);
  }, 0);
  const oddN = Object.values(cells).filter(odd).length;
  const inspectCol = skills.find((s) => s.inspect);

  const place = (el: HTMLElement) => {
    const box = boxRef.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!box) return;
    const w = Math.min(360, box.width);
    setPos({ left: Math.max(0, Math.min(r.left - box.left - 20, box.width - w)), top: r.bottom - box.top + 6 });
  };
  const openCell = (k: string, el: HTMLElement | null) => {
    const c = cells[k];
    setOpen(k);
    setLevel(c?.level ?? 0);
    setNote(c?.rsc?.note ?? "");
    setOn(today);
    if (el) place(el);
  };
  // 알림 링크(?u=직원&s=직무)로 들어오면 그 칸을 연다
  useEffect(() => {
    if (!focus) return;
    const k = `${focus.u}|${focus.s || skills[0]?.key}`;
    const el = document.querySelector<HTMLElement>(`[data-cell="${CSS.escape(k)}"]`);
    if (el && cells[k]) {
      openCell(k, el);
      el.scrollIntoView({ block: "center" });
    }
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const click = (k: string, el: HTMLElement) => {
    if (multi) {
      if (!canAssess) return;
      const next = sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k];
      setSel(next);
      if (next.length) {
        setOpen("__multi");
        if (level == null) setLevel(cells[k]?.level ?? 0);
        place(el);
      } else setOpen(null);
      return;
    }
    if (open === k) setOpen(null);
    else openCell(k, el);
  };

  const targets = open === "__multi" ? sel : open ? [open] : [];
  const impacts = useMemo(() => {
    if (level == null) return [];
    return targets.map((k) => {
      const [uid, sk] = k.split("|");
      const s = skillOfKey(sk);
      const c = cells[k];
      return {
        k,
        who: `${nameOf(uid)} · ${s?.label ?? sk}`,
        list: s
          ? levelImpact({ skill: s.label, uses: s.uses, inspect: s.inspect, from: c?.level ?? 0, to: level, minSolo: rules.minSolo, mentorLevel: rules.mentor, inspectorLevel: rules.inspector, boardSolo: rules.boardSolo, openSteps: c?.open ?? 0, needsConfirm: !owner })
          : [],
      };
    });
  }, [level, open, sel.join(",")]);

  const cur = open && open !== "__multi" ? cells[open] : null;
  const chips = [...new Set([...(targets.length === 1 && cells[targets[0]]?.rsc ? [cells[targets[0]].rsc!.note] : []), ...(cur?.hist[0]?.note ? [cur.hist[0].note] : []), ...recentNotes])].slice(0, 5);

  return (
    <div ref={boxRef} className="relative">
      <div className="mb-2 flex flex-wrap items-center gap-1 text-xs" aria-label="막히는 곳">
        <span className="font-semibold text-[var(--muted)]" title="작업마다 혼자 맡을 수 있는 사람 수입니다. 0명이면 아무도 혼자 못 맡고, 1명이면 그 사람이 쉬는 날 막힙니다">
          혼자 맡을 사람
        </span>
        {used.map((s) => {
          const n = soloN(s.key, rules.minSolo);
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setHl(hl === s.key ? null : s.key)}
              aria-pressed={hl === s.key}
              title={`${s.uses.join("·")} 작업을 혼자 맡을 수 있는 사람(${rules.minSolo}단계 이상) ${n}명`}
              className={`rounded-full border px-2 py-0.5 aria-pressed:ring-2 aria-pressed:ring-[var(--accent)] ${n === 0 ? "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]" : n === 1 ? "border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]" : "border-[var(--line)] text-[var(--muted)]"}`}
            >
              {s.label} {n}
            </button>
          );
        })}
        {inspectCol && (
          <button
            type="button"
            onClick={() => setHl(hl === inspectCol.key ? null : inspectCol.key)}
            aria-pressed={hl === inspectCol.key}
            title={`최종 검사를 시작할 수 있는 사람('${inspectCol.label}' ${rules.inspector}단계 이상)`}
            className={`rounded-full border px-2 py-0.5 aria-pressed:ring-2 aria-pressed:ring-[var(--accent)] ${soloN(inspectCol.key, rules.inspector) === 0 ? "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]" : soloN(inspectCol.key, rules.inspector) === 1 ? "border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]" : "border-[var(--line)] text-[var(--muted)]"}`}
          >
            최종 검사 {soloN(inspectCol.key, rules.inspector)}
          </button>
        )}
        {shortOpen > 0 && (
          <span className="rounded-full border border-[var(--warn)] px-2 py-0.5 text-[var(--warn)]" title="역량이 혼자 맡는 단계에 못 미친 채 맡아 아직 안 끝난 작업 수(막지는 않음)">
            기준 미달로 맡은 작업 {shortOpen}
          </span>
        )}
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
        <button type="button" onClick={() => setShowRsc(!showRsc)} aria-pressed={showRsc} className="rounded-md border border-[var(--line-strong)] px-2 py-1 aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-fg)]" title="칸 아래에 최근 30일 관제 기록으로 해낸 건수를 작게 보여 줍니다">
          관제 실적
        </button>
        {canAssess && (
          <button
            type="button"
            onClick={() => {
              setMulti(!multi);
              setSel([]);
              setOpen(null);
            }}
            aria-pressed={multi}
            className="rounded-md border border-[var(--line-strong)] px-2 py-1 aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-fg)]"
            title="여러 칸을 눌러 고른 뒤 같은 단계·근거로 한 번에 저장합니다"
          >
            여러 칸 고르기{multi && sel.length ? ` ${sel.length}` : ""}
          </button>
        )}
        <span className="flex-1" />
        {pendingN > 0 && <span className="text-[var(--warn)]">대표 확인 대기 {pendingN}칸(점선)</span>}
        {oddN > 0 && <span className="text-[var(--warn)]">관제 실적과 어긋남 {oddN}칸(!)</span>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-[var(--muted)]">
            <tr>
              <th className="py-1 pr-2 text-left whitespace-nowrap">이름</th>
              {skills.map((s) => {
                const out = !s.uses.length && !s.inspect;
                return (
                  <th key={s.key} className={`px-1 py-1 text-center font-medium whitespace-nowrap ${out ? "opacity-60" : ""} ${hl === s.key ? "rounded-t-md bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`} title={out ? "작업 배정에 쓰지 않는 직무(기록만)" : `쓰는 곳: ${[...s.uses, ...(s.inspect ? ["최종 검사"] : [])].join(", ")}`}>
                    {s.label}
                    {out && <span className="block text-[10px] font-normal">배정 밖</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {people.map((p) => (
              <tr key={p.id}>
                <td className="sticky left-0 bg-[var(--surface)] py-1 pr-2 font-medium whitespace-nowrap">{p.name}</td>
                {skills.map((s) => {
                  const k = `${p.id}|${s.key}`;
                  const c = cells[k];
                  const lv = c?.level ?? 0;
                  const picked = sel.includes(k) || open === k;
                  return (
                    <td key={s.key} className={`px-1 py-0.5 text-center ${hl === s.key ? "bg-[var(--accent-soft)]" : ""}`}>
                      <button
                        type="button"
                        data-cell={k}
                        onClick={(e) => click(k, e.currentTarget)}
                        className={`relative inline-flex min-h-8 min-w-9 flex-col items-center justify-center rounded-md px-1 ${picked ? "ring-2 ring-[var(--accent)]" : "hover:bg-[var(--surface-2)]"}`}
                        title={`${p.name} · ${s.label}: ${lv ? `${lv}단계 ${levels[String(lv)]?.label ?? ""} — ${levels[String(lv)]?.can ?? ""}` : "평가 없음"}${c?.wait ? ` · 대표 확인 대기 ${c.wait.level}단계(${c.wait.by})` : ""}${odd(c) ? ` · 관제 기록 ${c!.rsc!.n}건인데 단독 기준 미만` : ""}`}
                      >
                        {c?.wait ? (
                          <span className={`rounded px-1.5 text-xs font-semibold outline-1 outline-offset-1 outline-dashed outline-[var(--warn)] ${LV_CLASS[c.wait.level] ?? "text-[var(--muted)]"}`}>{c.wait.level || "·"}?</span>
                        ) : lv ? (
                          <span className={`rounded px-1.5 text-xs font-semibold ${LV_CLASS[lv]}`}>{lv}</span>
                        ) : (
                          <span className="text-[var(--muted)]">·</span>
                        )}
                        {odd(c) && <span className="absolute -top-1 -right-0.5 text-[10px] font-bold text-[var(--warn)]">!</span>}
                        {showRsc && c?.rsc && <span className="text-[10px] leading-none text-[var(--muted)]">{c.rsc.n}건</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[var(--muted)]">
        {Object.entries(levels).map(([n, l]) => (
          <span key={n}>
            <span className={`rounded px-1 font-semibold ${LV_CLASS[Number(n)]}`}>{n}</span> {l.label}
          </span>
        ))}
        <span>· 없음</span>
        <span>
          <span className="text-[var(--warn)]">!</span> 관제 실적과 어긋남
        </span>
      </p>

      {open && targets.length > 0 && (
        <div className="absolute z-20 w-[min(360px,100%)] rounded-lg border border-[var(--accent)] bg-[var(--surface)] p-3 text-sm shadow-[var(--shadow)]" style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="역량 고치기">
          <div className="mb-2 flex items-start gap-2">
            <b className="flex-1">{targets.length === 1 ? impacts[0]?.who : `${targets.length}칸 한 번에`}</b>
            <button type="button" onClick={() => setOpen(null)} aria-label="닫기" className="text-[var(--muted)]">
              ✕
            </button>
          </div>
          {owner && cur?.wait && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-md border border-dashed border-[var(--warn)] p-2 text-xs">
              <span className="flex-1">
                {cur.wait.by} 평가 {cur.wait.level ? `${cur.wait.level}단계` : "없음"} 확인 대기
              </span>
              <form action={confirmAction}>
                <input type="hidden" name="id" value={cur.wait.id} />
                <input type="hidden" name="ok" value="1" />
                <button className="rounded-md bg-[var(--accent)] px-2 py-1 text-[var(--accent-fg)]">확인</button>
              </form>
              <form action={confirmAction}>
                <input type="hidden" name="id" value={cur.wait.id} />
                <input type="hidden" name="ok" value="0" />
                <button className="rounded-md border border-[var(--danger)]/50 px-2 py-1 text-[var(--danger)]">되돌리기</button>
              </form>
            </div>
          )}
          {canAssess ? (
            <form action={assessCellsAction}>
              {targets.map((k) => (
                <input key={k} type="hidden" name="cells" value={k} />
              ))}
              <input type="hidden" name="level" value={level ?? ""} />
              <div className="mb-2 grid grid-cols-5 gap-1" role="radiogroup" aria-label="단계">
                {[0, 1, 2, 3, 4].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={level === n}
                    onClick={() => {
                      setLevel(n);
                      noteRef.current?.focus();
                    }}
                    title={n ? `${levels[String(n)]?.label}: ${levels[String(n)]?.can}` : "평가 없음(취소)"}
                    className="rounded-md border border-[var(--line-strong)] py-1.5 text-sm aria-checked:border-[var(--ok)] aria-checked:bg-[var(--ok-soft)] aria-checked:font-bold aria-checked:text-[var(--ok)]"
                  >
                    {n || "없음"}
                  </button>
                ))}
              </div>
              {impacts.some((x) => x.list.length) && (
                <ul className="mb-2 space-y-0.5 rounded-md bg-[var(--surface-2)] p-2 text-xs" aria-label="미치는 영향">
                  {impacts.slice(0, 4).map((x) => (
                    <Fragment key={x.k}>
                      {targets.length > 1 && <li className="pt-0.5 font-semibold">{x.who}</li>}
                      {x.list.map((m, i) => (
                        <li key={i} className={`flex gap-1 ${TONE[m.tone]}`}>
                          <span aria-hidden>{MARK[m.tone]}</span>
                          <span>{m.text}</span>
                        </li>
                      ))}
                    </Fragment>
                  ))}
                  {impacts.length > 4 && <li className="text-[var(--muted)]">… {impacts.length - 4}칸 더</li>}
                </ul>
              )}
              <input
                ref={noteRef}
                data-assist="group"
                name="note"
                required
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="근거(무엇을 보고 정했는지)"
                aria-label="근거"
                className="mb-1.5 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm"
              />
              {chips.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1">
                  {chips.map((c) => (
                    <button key={c} type="button" onClick={() => setNote(c)} className="max-w-full truncate rounded-full border border-[var(--line-strong)] px-2 py-0.5 text-xs text-[var(--muted)] hover:border-[var(--accent)]">
                      {c}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <input type="date" data-assist="group" name="assessedOn" value={on} max={today} onChange={(e) => setOn(e.target.value)} aria-label="평가일" className="h-9 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm" />
                {on !== today && (
                  <button type="button" onClick={() => setOn(today)} className="text-xs text-[var(--accent)]">
                    오늘
                  </button>
                )}
                <span className="flex-1" />
                <button disabled={level == null} className="h-9 rounded-md bg-[var(--accent)] px-3 text-sm font-medium text-[var(--accent-fg)] disabled:opacity-50">
                  저장
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-[var(--muted)]">역량 평가는 공장장·대표가 합니다.</p>
          )}
          {cur && cur.hist.length > 0 && (
            <div className="mt-2 border-t border-[var(--line)] pt-1.5 text-xs text-[var(--muted)]">
              <div className="mb-0.5 font-semibold">이 칸 이력</div>
              <ul className="space-y-0.5">
                {cur.hist.map((h) => (
                  <li key={h.id} className={h.state === "back" ? "line-through" : ""}>
                    {h.on.slice(5)} · {h.level ? `${h.level}단계` : "없음"} · {h.note} · {h.by}
                    {h.state === "wait" ? " (확인 대기)" : h.state === "back" ? " (되돌림)" : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
