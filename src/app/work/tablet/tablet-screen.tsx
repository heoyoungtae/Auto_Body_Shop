"use client";
// 작업장 태블릿 화면(대표 2026-12-10 시안 그대로): 이름 줄 · 현황 줄 · 공정 열 제목(원활·주의·정체 입 모양) · 차마다 한 줄 칸.
// 칸 누르기: 대기 → (장소 고르기, 작업마다 기본 구역이 골라져 있음) 시작 → 끝. 작업 중 칸을 길게 누르면 대기로 되돌림.
// 손 안 대면(설정 분) 이름이 풀린다. 전체 화면이 기본(설정에서 끌 수 있음).
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { JamLevel } from "@/modules/repair/board-jam";
import { clockText, MOUTH_PATH, needsPlace, type TabletCount } from "@/modules/repair/tablet-rules";
import type { PageHelpKey } from "@/modules/help/pages";
import { HelpButton } from "../../_help-drawer";
import { PasswordField } from "../../_input";
import { pickWorkerAction, tapAction } from "./actions";
import { ReportWindow } from "./report-window";
import { EstimateWindow } from "./estimate-window";

export type TCell = {
  id: string;
  process: string;
  state: "done" | "now" | "wait";
  locked: boolean;
  rsc: boolean;
  who: string | null;
  place: string | null;
  placeId: string | null;
  mins: number | null;
  waitMin: number | null;
  tap: "start" | "finish" | "none";
  undo: boolean;
};
export type TCar = { id: string; roId: string; plate: string; model: string | null; due: string | null; late: boolean; rsc: boolean; rows: { part: string; cells: (TCell | null)[] }[] };
type Worker = { id: string; name: string; skills: string[]; inToday: boolean };
type Place = { id: string; name: string };

const LEVEL_COLOR: Record<JamLevel, string> = { ok: "var(--ok)", warn: "var(--warn)", jam: "var(--danger)" };
const LEVEL_BG: Record<JamLevel, string> = { ok: "rgb(22 163 74 / 0.12)", warn: "rgb(234 179 8 / 0.18)", jam: "rgb(220 38 38 / 0.16)" };
const LEVEL_WORD: Record<JamLevel, string> = { ok: "원활", warn: "주의", jam: "정체" };

function Mouth({ level, size = 18 }: { level: JamLevel; size?: number }) {
  return (
    <svg width={size} height={(size * 2) / 3} viewBox="0 0 18 12" aria-label={LEVEL_WORD[level]} role="img">
      <path d={MOUTH_PATH[level]} fill="none" stroke={LEVEL_COLOR[level]} strokeWidth={2.4} strokeLinecap="round" />
    </svg>
  );
}

function useClock() {
  const [t, setT] = useState("");
  useEffect(() => {
    const f = () => setT(new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()));
    f();
    const i = setInterval(f, 15_000);
    return () => clearInterval(i);
  }, []);
  return t;
}

type BIP = Event & { prompt: () => Promise<void> };

export function TabletScreen(p: {
  help: PageHelpKey;
  cars: TCar[];
  tasks: { key: string; label: string; level: JamLevel | null }[];
  workers: Worker[];
  worker: string | null;
  places: Place[];
  zones: Record<string, string>;
  counts: TabletCount;
  idleMin: number;
  pinAsk: boolean;
  fullscreen: boolean;
  notice: string | null;
  error: string | null;
}) {
  const router = useRouter();
  const clock = useClock();
  const [pick, setPick] = useState<{ car: TCar; cell: TCell; part: string } | null>(null);
  const [pinFor, setPinFor] = useState<Worker | null>(null);
  const [report, setReport] = useState<TCar | null>(null);
  const [est, setEst] = useState<TCar | null>(null);
  const [gear, setGear] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(p.error ? { ok: false, text: p.error } : p.notice ? { ok: true, text: p.notice } : null);
  const formRef = useRef<HTMLFormElement>(null);
  const clearRef = useRef<HTMLFormElement>(null);
  const fields = useRef<{ intent: string; woId: string; cellId: string; workplaceId: string }>({ intent: "", woId: "", cellId: "", workplaceId: "" });
  const [, force] = useState(0);
  const [installEvt, setInstallEvt] = useState<BIP | null>(null);
  const [standalone, setStandalone] = useState(false);
  const open = !!(pick || pinFor || gear) || !!report || !!est;

  // 안내 글은 몇 초 뒤 사라짐, 주소의 ?notice 도 지움
  useEffect(() => {
    if (!msg) return;
    if (location.search) history.replaceState(null, "", location.pathname + location.hash);
    const t = setTimeout(() => setMsg(null), msg.ok ? 3500 : 8000);
    return () => clearTimeout(t);
  }, [msg]);

  // 30초마다 새 값(창이 열려 있으면 기다림)
  useEffect(() => {
    if (open) return;
    const i = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(i);
  }, [open, router]);

  // 손 안 대면 이름 풀림(설정 분)
  useEffect(() => {
    if (!p.worker) return;
    let t = setTimeout(() => clearRef.current?.requestSubmit(), p.idleMin * 60_000);
    const poke = () => {
      clearTimeout(t);
      t = setTimeout(() => clearRef.current?.requestSubmit(), p.idleMin * 60_000);
    };
    window.addEventListener("pointerdown", poke);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", poke);
    };
  }, [p.worker, p.idleMin]);

  // 전체 화면이 기본(대표 2026-12-10). 브라우저는 사람이 누를 때만 전체 화면을 허락하므로 첫 누름 때 들어간다
  useEffect(() => {
    const sa = matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
    setStandalone(sa);
    const onBip = (e: Event) => {
      e.preventDefault();
      setInstallEvt(e as BIP);
    };
    window.addEventListener("beforeinstallprompt", onBip);
    if (!p.fullscreen || sa) return () => window.removeEventListener("beforeinstallprompt", onBip);
    const go = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    };
    window.addEventListener("pointerdown", go);
    return () => {
      window.removeEventListener("pointerdown", go);
      window.removeEventListener("beforeinstallprompt", onBip);
    };
  }, [p.fullscreen]);

  const submit = (intent: string, car: TCar, cell: TCell, workplaceId = "") => {
    fields.current = { intent, woId: car.id, cellId: cell.id, workplaceId };
    force((n) => n + 1);
    requestAnimationFrame(() => formRef.current?.requestSubmit());
  };

  const onTap = (car: TCar, cell: TCell, part: string) => {
    if (!p.worker) {
      setMsg({ ok: false, text: "맨 위에서 내 이름을 먼저 누르세요" });
      return;
    }
    if (cell.rsc && cell.locked) {
      setMsg({ ok: false, text: "테크베이 차는 관제에서 누릅니다(관제 보내기가 켜진 작업자만 여기서 누름)" });
      return;
    }
    if (cell.tap === "none") {
      if (cell.locked) setMsg({ ok: false, text: "역량표에서 아직 혼자 맡지 않는 작업입니다" });
      return;
    }
    if (cell.tap === "start" && needsPlace(cell.process) && p.places.length) setPick({ car, cell, part });
    else submit(cell.tap, car, cell);
  };

  const me = p.workers.find((w) => w.id === p.worker) ?? null;
  const inToday = p.workers.filter((w) => w.inToday).length;
  const shown = p.workers.filter((w) => w.inToday || w.id === p.worker);
  const names = shown.length ? shown : p.workers;
  const cols = `minmax(4.5rem,7rem) repeat(${p.tasks.length}, minmax(0,1fr))`;

  return (
    <div className="fixed inset-0 z-[80] flex flex-col overflow-hidden bg-[var(--bg)] text-[var(--fg)] select-none">
      <form ref={formRef} action={tapAction} className="hidden">
        <input type="hidden" name="intent" value={fields.current.intent} />
        <input type="hidden" name="woId" value={fields.current.woId} />
        <input type="hidden" name="cellId" value={fields.current.cellId} />
        <input type="hidden" name="workplaceId" value={fields.current.workplaceId} />
      </form>
      <form ref={clearRef} action={pickWorkerAction} className="hidden">
        <input type="hidden" name="worker" value="" />
      </form>

      {/* 이름 줄: 동그라미 없이 '이름(역량 공정)' */}
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-[var(--line)] bg-[var(--surface)] px-3 py-2">
        <span className="w-10 shrink-0 text-xs leading-tight text-[var(--muted)]">
          출근
          <br />
          {inToday}명
        </span>
        {names.map((w) => (
          <form key={w.id} action={pickWorkerAction} className="shrink-0">
            <input type="hidden" name="worker" value={w.id === p.worker ? "" : w.id} />
            <button
              type={p.pinAsk && w.id !== p.worker ? "button" : "submit"}
              onClick={p.pinAsk && w.id !== p.worker ? () => setPinFor(w) : undefined}
              className={`h-12 whitespace-nowrap rounded-full border px-4 text-lg font-semibold ${w.id === p.worker ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--line)] bg-[var(--surface-2)]"} ${w.inToday ? "" : "opacity-60"}`}
            >
              {w.name}
              {w.skills.length > 0 && <span className="text-sm font-normal opacity-75">({w.skills.join("·")})</span>}
            </button>
          </form>
        ))}
        <div className="flex-1" />
        <span className="shrink-0 text-2xl font-bold tabular-nums">{clock}</span>
        <HelpButton topic={{ kind: "page", id: p.help }} name="작업장 태블릿" />
        <button type="button" onClick={() => setGear(true)} className="grid size-11 shrink-0 place-items-center rounded-lg border border-[var(--line)] bg-[var(--surface-2)] text-xl" aria-label="앱 설정">
          ⚙
        </button>
      </div>

      {/* 현황 줄(범례 대신) */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 px-3 py-2 text-sm text-[var(--muted)]">
        <span>
          작업 중 <b className="text-lg text-[var(--warn)]">{p.counts.now}</b>
        </span>
        <span>
          대기 <b className="text-lg text-[var(--fg)]">{p.counts.wait}</b>
        </span>
        {me && (
          <span>
            내가 시작할 수 있는 칸 <b className="text-lg text-[var(--accent)]">{p.counts.canStart}</b>
          </span>
        )}
        <span>
          끝 <b className="text-lg text-[var(--ok)]">{p.counts.done}</b>
        </span>
        {me && (
          <span>
            내가 하는 중 <b className="text-lg text-[var(--warn)]">{p.counts.mineNow}</b> · 오늘 끝낸 칸 <b className="text-lg text-[var(--ok)]">{p.counts.mineToday}</b>
          </span>
        )}
        {!me && <span className="font-semibold text-[var(--accent)]">맨 위에서 내 이름을 누르세요</span>}
      </div>
      {msg && (
        <p role="status" className={`mx-3 mb-2 shrink-0 rounded-md border px-3 py-2 text-sm ${msg.ok ? "border-[var(--ok)]" : "border-[var(--danger)] text-[var(--danger)]"}`}>
          {msg.text}
        </p>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto px-3 pb-6">
        {p.cars.length === 0 && <p className="py-10 text-center text-[var(--muted)]">진행 중인 파츠×작업 지시서가 없습니다</p>}
        {p.cars.map((car, i) => (
          <section key={car.id} id={`car-${car.id}`} className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2 md:flex-row md:items-center">
            <div className="flex shrink-0 items-center gap-2 md:w-32 md:flex-col md:items-center md:gap-0.5 md:text-center">
              <button type="button" onClick={() => setEst(car)} className="text-xl font-bold underline decoration-dotted underline-offset-4" title="견적 항목 보기(금액 없음)">
                {car.plate}
              </button>
              <span className="text-xs text-[var(--muted)]">{car.model}</span>
              <span className={`text-xs ${car.late ? "font-semibold text-[var(--danger)]" : "text-[var(--muted)]"}`}>출고 {car.due ?? "약속 없음"}</span>
              <button
                type="button"
                disabled={!me}
                onClick={() => setReport(car)}
                className="ml-auto min-h-10 rounded-lg border-2 border-[var(--accent)] px-3 text-sm font-semibold text-[var(--accent)] disabled:opacity-40 md:ml-0 md:mt-1"
                title={me ? "항목별 결과·사진·특이사항" : "맨 위에서 이름을 먼저 고르세요"}
              >
                결과보고서
              </button>
            </div>
            <div className="min-w-0 flex-1">
              <div className="grid items-center gap-1.5" style={{ gridTemplateColumns: cols }}>
                {/* 열 제목: 태블릿은 첫 차에만, 휴대폰(좁은 화면)은 차마다 */}
                <div className={i === 0 ? "contents" : "contents md:hidden"}>
                    <span />
                    {p.tasks.map((t) => (
                      <span
                        key={t.key}
                        className="flex items-center justify-center gap-1 rounded-md border py-1 text-sm font-semibold"
                        style={t.level ? { background: LEVEL_BG[t.level], borderColor: LEVEL_COLOR[t.level] } : { borderColor: "var(--line)" }}
                      >
                        {t.label}
                        {t.level && <Mouth level={t.level} size={16} />}
                      </span>
                    ))}
                </div>
                {car.rows.map((r) => (
                  <Row key={r.part} car={car} part={r.part} cells={r.cells} onTap={onTap} onUndo={(c) => submit("unstart", car, c)} />
                ))}
              </div>
            </div>
          </section>
        ))}
      </div>

      {est && <EstimateWindow roId={est.roId} plate={est.plate} onClose={() => setEst(null)} />}
      {report && <ReportWindow roId={report.roId} plate={report.plate} onClose={() => setReport(null)} />}
      {pick && (
        <Dialog title="어디서 하나요?" onClose={() => setPick(null)}>
          <p className="mb-3 text-sm text-[var(--muted)]">
            {pick.car.plate} · {pick.part} · {p.tasks.find((t) => t.key === pick.cell.process)?.label} 시작 · {me?.name}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[...p.places]
              .sort((a, b) => Number(b.id === (p.zones[pick.cell.process] ?? pick.cell.placeId)) - Number(a.id === (p.zones[pick.cell.process] ?? pick.cell.placeId)))
              .map((pl) => {
                const def = pl.id === (p.zones[pick.cell.process] ?? pick.cell.placeId);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      const { car, cell } = pick;
                      setPick(null);
                      submit("start", car, cell, pl.id);
                    }}
                    className={`flex h-20 flex-col items-center justify-center rounded-xl border-2 text-lg font-bold ${def ? "border-[var(--accent)] bg-[var(--accent-soft,rgb(59_130_246/0.12))]" : "border-[var(--line)] bg-[var(--surface-2)]"}`}
                  >
                    {pl.name}
                    {def && <span className="text-xs font-normal text-[var(--muted)]">기본 구역</span>}
                  </button>
                );
              })}
          </div>
        </Dialog>
      )}

      {pinFor && (
        <Dialog title={`${pinFor.name} PIN`} onClose={() => setPinFor(null)}>
          <form action={pickWorkerAction} className="flex gap-2">
            <input type="hidden" name="worker" value={pinFor.id} />
            <div className="flex-1">
              <PasswordField help="lock.pin" name="pin" label="PIN" required autoComplete="off" />
            </div>
            <button className="h-12 self-end rounded-lg bg-[var(--accent)] px-5 font-bold text-white">확인</button>
          </form>
        </Dialog>
      )}

      {gear && (
        <Dialog title="⚙ 앱 설정" onClose={() => setGear(false)}>
          <div className="mb-3 flex items-center gap-3 rounded-xl border-2 border-[var(--accent)] p-3">
            <div className="flex-1">
              <b className="text-lg">홈 화면에 설치</b>
              <p className="text-sm text-[var(--muted)]">홈 화면 아이콘으로 열고, 주소창·상태 줄 없이 전체 화면 · {standalone ? "설치됨 ✓" : "아직 설치 안 됨"}</p>
            </div>
            {!standalone &&
              (installEvt ? (
                <button type="button" onClick={() => installEvt.prompt().then(() => setInstallEvt(null))} className="h-12 rounded-lg bg-[var(--accent)] px-5 font-bold text-white">
                  설치
                </button>
              ) : (
                <span className="max-w-56 text-xs text-[var(--muted)]">크롬 메뉴(⋮) › &apos;홈 화면에 추가&apos;, 아이패드는 공유 › &apos;홈 화면에 추가&apos;</span>
              ))}
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <a href="/account/app-settings" className="rounded-lg border border-[var(--line)] px-4 py-3 font-semibold">
              화면·글자 크기·알림 소리(이 기기)
            </a>
            <a href="/settings/tablet" className="rounded-lg border border-[var(--line)] px-4 py-3 font-semibold">
              작업장 태블릿 설정(대표)
            </a>
            <button type="button" onClick={() => document.exitFullscreen?.().catch(() => {})} className="rounded-lg border border-[var(--line)] px-4 py-3 font-semibold">
              전체 화면 나가기
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Row({ car, part, cells, onTap, onUndo }: { car: TCar; part: string; cells: (TCell | null)[]; onTap: (car: TCar, c: TCell, part: string) => void; onUndo: (c: TCell) => void }) {
  return (
    <>
      <b className="truncate text-base">{part}</b>
      {cells.map((c, i) => (c ? <Cell key={c.id} car={car} part={part} c={c} onTap={onTap} onUndo={onUndo} /> : <span key={i} className="h-12 rounded-lg border border-[var(--line)] opacity-50" aria-hidden />))}
    </>
  );
}

function Cell({ car, part, c, onTap, onUndo }: { car: TCar; part: string; c: TCell; onTap: (car: TCar, c: TCell, part: string) => void; onUndo: (c: TCell) => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const long = useRef(false);
  const down = () => {
    long.current = false;
    if (!c.undo) return;
    timer.current = setTimeout(() => {
      long.current = true;
      onUndo(c);
    }, 700);
  };
  const up = () => {
    if (timer.current) clearTimeout(timer.current);
  };
  const cls =
    c.state === "done"
      ? "bg-[var(--ok)] text-white border-[var(--ok)]"
      : c.state === "now"
        ? "bg-[var(--warn)] text-black border-[var(--warn)]"
        : c.tap === "start"
          ? "border-[var(--accent)] bg-[rgb(59_130_246/0.14)]"
          : "border-[var(--line-strong)]";
  return (
    <button
      type="button"
      onPointerDown={down}
      onPointerUp={up}
      onPointerLeave={up}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (long.current) return;
        onTap(car, c, part);
      }}
      className={`relative flex h-12 min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-lg border-2 px-1 ${cls} ${c.locked ? "opacity-45" : ""} ${c.rsc ? "border-dashed" : ""}`}
      title={c.locked ? "누를 수 없는 칸" : c.undo ? "길게 누르면 대기로 되돌림" : undefined}
    >
      {c.locked && <span className="absolute left-1 top-0 text-[10px]">🔒</span>}
      {c.state === "done" && <b className="text-xl leading-none">✓</b>}
      {c.state === "now" && c.mins != null && <b className="text-lg leading-none tabular-nums">{clockText(c.mins)}</b>}
      {c.state === "wait" && c.waitMin != null && c.waitMin >= 30 && <span className="text-xs tabular-nums text-[var(--accent)]">{clockText(c.waitMin)}</span>}
      {c.state !== "wait" && c.who && (
        <span className="flex min-w-0 flex-col items-start leading-tight">
          <span className="truncate rounded-full bg-black/70 px-1.5 text-[11px] font-semibold text-white">{c.who}</span>
          {c.place && <span className="hidden truncate text-[10px] md:block">{c.place}</span>}
        </span>
      )}
    </button>
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  // 닫기 단추 없이 ×, 창 밖을 눌러도 닫힘(대표 2026-12-10)
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className="w-full max-w-3xl rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="mb-2 flex items-center">
          <b className="flex-1 text-xl">{title}</b>
          <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-lg border border-[var(--line)] text-2xl" aria-label="닫기">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
