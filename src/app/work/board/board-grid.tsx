// 작업 보드 태블릿 모양(대표 2026-12-11 "태블릿 형식으로 정돈"): 차마다 파츠를 한 줄씩, 작업은 칸으로 나눈 격자.
// 칸: 끝 = 초록+✓+작업자, 작업 중 = 노랑+걸린 시간+작업자, 대기 = 흰 칸(+기다린 시간), 내가 시작할 수 있는 칸 = 파란 테두리, 공정 없음 = 흐린 빈 칸.
// 열 제목: 작업 이름 + 원활·주의·정체 입 모양(바탕색은 제목에만). 관제 차 칸은 점선(보기만).
// 찾기 칸(board-find)이 tr[data-car]·[data-chip]을 보므로 차 하나 = 표 한 줄, 파츠 줄은 칸 안에서 같은 높이로 쌓는다.
import Link from "next/link";
import { partOrder } from "@/modules/repair/parts-task";
import { chipAction, type BoardCar, type BoardCell } from "@/modules/repair/parts-board";
import { cellLevel, type JamLevel } from "@/modules/repair/board-jam";
import type { JamCfg } from "@/modules/repair/parts-task";
import { clockText, MOUTH_PATH } from "@/modules/repair/tablet-rules";
import { processLabel } from "@/modules/repair/work-rules";
import { boardAction } from "./actions";

type Actor = Parameters<typeof chipAction>[0] & { id: string };

const LEVEL_COLOR: Record<JamLevel, string> = { ok: "#22a05a", warn: "#d99a1e", jam: "#e0534a" };
const LEVEL_BG: Record<JamLevel, string> = { ok: "rgb(22 163 74 / 0.10)", warn: "rgb(234 179 8 / 0.18)", jam: "rgb(220 38 38 / 0.13)" };
const LEVEL_WORD: Record<JamLevel, string> = { ok: "원활", warn: "주의", jam: "정체" };
const PERSON = ["#f0b45a", "#6aa8ff", "#5fcf86", "#c79bff", "#f2837a", "#5fd3d3", "#ff9fc8"];
const NOW_BG = "#f0b45a";
const SHORT: Record<string, string> = { sheet: "판금", paint: "도장" };
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const dueText = (d: string | null) => {
  if (!d) return "약속 없음";
  const [y, m, dd] = d.split("-").map(Number);
  return `${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}(${WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]})`;
};

function Mouth({ level }: { level: JamLevel }) {
  return (
    <svg width={18} height={12} viewBox="0 0 18 12" aria-label={LEVEL_WORD[level]} role="img">
      <path d={MOUTH_PATH[level]} fill="none" stroke={LEVEL_COLOR[level]} strokeWidth={2.4} strokeLinecap="round" />
    </svg>
  );
}

export function BoardGrid({
  cars,
  tasks,
  user,
  back,
  jam,
  now,
  jamCfg,
  reports,
}: {
  cars: BoardCar[];
  tasks: string[];
  user: Actor;
  back: string;
  jam: { byTask: Record<string, { level: JamLevel; cells: number; maxMin: number }>; wait: Map<string, number> } | null;
  now: Date;
  jamCfg: JamCfg;
  /** 결과보고서 요약(수리 건 id → 테크베이·요청 항목 수·미입력 수·사진 수) */
  reports: Map<string, { techbay: boolean; items: number; none: number; media: number }>;
}) {
  // 작업자 색(태블릿과 같은 차례): 이름 처음 나온 차례대로
  const names = [...new Set(cars.flatMap((c) => c.cells.map((x) => x.assigneeName).filter((n): n is string => !!n)))];
  const color = (n: string | null) => (n ? PERSON[names.indexOf(n) % PERSON.length] : "transparent");
  const all = cars.flatMap((c) => c.cells.map((x) => ({ x, a: chipAction(user, x, c.rsc) })));
  const count = {
    now: all.filter(({ x }) => x.startedAt && !x.endedAt).length,
    wait: all.filter(({ x }) => !x.startedAt && !x.endedAt).length,
    can: all.filter(({ x, a }) => a === "start" && !x.startedAt).length,
    done: all.filter(({ x }) => x.endedAt).length,
    mine: all.filter(({ x }) => x.assignee === user.id && x.startedAt && !x.endedAt).length,
  };
  return (
    <>
      {/* 현황 줄(태블릿 둘째 줄과 같음): 범례 대신 */}
      <div className="mb-2 flex flex-wrap items-center justify-end gap-x-5 gap-y-1 text-sm text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5"><Sq bg={NOW_BG} />작업 중 <b className="text-base" style={{ color: LEVEL_COLOR.warn }}>{count.now}</b></span>
        <span className="inline-flex items-center gap-1.5"><Sq border="var(--line-strong)" />대기 <b className="text-base text-[var(--text)]">{count.wait}</b></span>
        <span className="inline-flex items-center gap-1.5"><Sq border="var(--accent)" bg="var(--accent-soft)" />내가 시작할 수 있는 칸 <b className="text-base text-[var(--accent)]">{count.can}</b></span>
        <span className="inline-flex items-center gap-1.5"><Sq bg="var(--ok-soft)" border="var(--ok)" />끝 <b className="text-base" style={{ color: "var(--ok)" }}>{count.done}</b></span>
        <span>내가 하는 중 <b className="text-base" style={{ color: LEVEL_COLOR.warn }}>{count.mine}</b></span>
      </div>
      <div id="parts-board" className="overflow-x-auto">
        <table className="w-full min-w-[60rem] table-fixed border-separate border-spacing-0 text-sm">
          <colgroup>
            <col className="w-44" />
            <col className="w-24" />
            {tasks.map((t) => (
              <col key={t} />
            ))}
            <col className="w-36" />
          </colgroup>
          <thead>
            <tr className="text-left">
              <th className="sticky left-0 !z-20 bg-[var(--surface)] pb-1.5 text-xs font-medium text-[var(--muted)]">차량 · 출고</th>
              <th className="bg-[var(--surface)] pb-1.5 text-xs font-medium text-[var(--muted)]">파츠</th>
              {tasks.map((t) => {
                const j = jam?.byTask[t];
                return (
                  <th key={t} className="bg-[var(--surface)] px-[3px] pb-1.5">
                    <div
                      className="flex items-center justify-center gap-1.5 rounded-lg border px-1 py-1.5"
                      style={j ? { background: LEVEL_BG[j.level], borderColor: `${LEVEL_COLOR[j.level]}66` } : { borderColor: "var(--line)" }}
                      title={j ? `${LEVEL_WORD[j.level]} · 기다리는 칸 ${j.cells} · 가장 오래 ${clockText(j.maxMin)}(업무 시간만)` : undefined}
                    >
                      <span className="text-sm font-bold">{SHORT[t] ?? processLabel(t)}</span>
                      {j && <Mouth level={j.level} />}
                    </div>
                  </th>
                );
              })}
              <th className="bg-[var(--surface)]" />
            </tr>
          </thead>
          <tbody>
            {cars.map((c, i) => {
              const parts = [...new Set(c.cells.map((x) => x.part ?? "차 전체"))].sort((a, b) => partOrder(a) - partOrder(b));
              return (
                <tr
                  key={c.id}
                  id={`car-${c.id}`}
                  data-car={`${c.plateNo} ${c.model ?? ""} ${c.docNo} ${c.roNo} ${c.dueDate ?? ""}`}
                  data-odd={i % 2 ? "1" : "0"}
                  className="group align-top"
                >
                  <td className="sticky left-0 z-10 border-t border-[var(--line-strong)] bg-[var(--surface)] py-1.5 pr-2 group-data-[odd='1']:bg-[var(--surface-2)]">
                    <Link href={`/work/${c.id}`} className="block text-[17px] font-bold leading-tight text-[var(--accent)] hover:underline">
                      {c.plateNo}
                    </Link>
                    {c.model && <p className="truncate text-xs text-[var(--muted)]" title={c.model}>{c.model}</p>}
                    <p className={`text-xs ${c.late ? "font-semibold text-[var(--danger)]" : "text-[var(--muted)]"}`}>
                      출고 {dueText(c.dueDate)}
                      {c.late ? " 지남" : ""}
                      {c.rsc && <span className="ml-1 rounded border border-dashed border-[var(--line-strong)] px-1 text-[11px]">관제</span>}
                    </p>
                  </td>
                  <td className="border-t border-[var(--line-strong)] py-1.5 group-data-[odd='1']:bg-[var(--surface-2)]">
                    <div className="flex flex-col gap-1">
                      {parts.map((p) => (
                        <b key={p} className="flex h-9 items-center truncate text-[15px]">{p}</b>
                      ))}
                    </div>
                  </td>
                  {tasks.map((t) => (
                    <td key={t} className="border-t border-[var(--line-strong)] px-[3px] py-1.5 group-data-[odd='1']:bg-[var(--surface-2)]">
                      <div className="flex flex-col gap-1">
                        {parts.map((p) => {
                          const x = c.cells.find((y) => (y.part ?? "차 전체") === p && y.process === t);
                          return x ? (
                            <Cell key={p} car={c} c={x} part={p} act={chipAction(user, x, c.rsc)} back={back} wait={jam?.wait.get(x.id)} color={color} now={now} jamCfg={jamCfg} />
                          ) : (
                            <div key={p} className="h-9 rounded-lg border border-[var(--line)] opacity-60" aria-hidden />
                          );
                        })}
                      </div>
                    </td>
                  ))}
                  <td className="border-t border-[var(--line-strong)] py-1.5 pl-2 align-middle group-data-[odd='1']:bg-[var(--surface-2)]">
                    <SideButton rsc={c.rsc} r={reports.get(c.roId) ?? null} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p data-find-none hidden className="py-6 text-center text-sm text-[var(--muted)]">
          찾는 말에 맞는 차가 없습니다.
        </p>
      </div>
    </>
  );
}

/** 차 줄 오른쪽(태블릿과 같음): 테크베이 차 = 결과보고서(요 N건 · 미입력 N), 일반 고객 차 = 사진 */
function SideButton({ rsc, r }: { rsc: boolean; r: { techbay: boolean; items: number; none: number; media: number } | null }) {
  const techbay = r?.techbay ?? rsc;
  return (
    <button
      type="button"
      className="flex h-[60px] w-full flex-col items-center justify-center gap-0.5 rounded-xl border font-bold hover:brightness-95"
      style={techbay ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)", fontSize: 16 } : { background: "var(--surface-2)", borderColor: "var(--line-strong)", fontSize: 15 }}
      title={techbay ? "결과보고서 창(태블릿과 같은 창)" : "사진 창(태블릿과 같은 창)"}
    >
      {techbay ? (
        <>
          결과보고서
          <span className="text-[11px] font-medium text-[var(--muted)]">
            {r ? (
              <>
                요 {r.items}건 · 미입력 <b style={{ color: r.none ? "var(--warn)" : "var(--ok)" }}>{r.none}</b>
              </>
            ) : (
              "요청 줄 확인 전"
            )}
          </span>
        </>
      ) : (
        <>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
            <circle cx="12" cy="13" r="4" />
          </svg>
          <span className="text-[11px] font-medium text-[var(--muted)]">사진{r?.media ? ` ${r.media}` : ""}</span>
        </>
      )}
    </button>
  );
}

function Sq({ bg, border }: { bg?: string; border?: string }) {
  return <span className="inline-block size-3.5 rounded-[3px]" style={{ background: bg ?? "var(--surface)", border: `1.5px solid ${border ?? bg}` }} />;
}

function Cell({
  car,
  c,
  part,
  act,
  back,
  wait,
  color,
  now,
  jamCfg,
}: {
  car: BoardCar;
  c: BoardCell;
  part: string;
  act: "start" | "finish" | "none";
  back: string;
  wait?: number;
  color: (n: string | null) => string;
  now: Date;
  jamCfg: JamCfg;
}) {
  const who = c.endedAt && c.rscAuto ? "관제 완료" : c.assigneeName;
  const dash = car.rsc ? "dashed" : "solid";
  const style: React.CSSProperties = c.endedAt
    ? { background: "var(--ok-soft)", border: `1.5px ${dash} var(--ok)` }
    : c.startedAt
      ? { background: NOW_BG, color: "#2a1a00", border: `1.5px ${dash} ${NOW_BG}` }
      : act === "start"
        ? { background: "var(--accent-soft)", border: `2px ${dash} var(--accent)` }
        : { background: "var(--surface)", border: `1.5px ${dash} var(--line-strong)` };
  const big = c.endedAt ? "✓" : c.startedAt ? clockText((now.getTime() - c.startedAt.getTime()) / 60_000) : wait != null && wait >= 30 ? clockText(wait) : "";
  const bigColor = c.endedAt ? "var(--ok)" : c.startedAt ? "#2a1a00" : wait != null ? LEVEL_COLOR[cellLevel(wait, jamCfg)] : undefined;
  const label = `${part} ${processLabel(c.process)} ${who ?? ""}`;
  const body = (
    <>
      {big && <span className="text-[17px] font-extrabold leading-none tabular-nums" style={{ color: bigColor }}>{big}</span>}
      {who && (
        <span
          className="inline-block max-w-full truncate whitespace-nowrap rounded-full px-1.5 text-xs font-bold leading-[18px]"
          style={{ ...(c.startedAt && !c.endedAt ? { background: "#0f1115", color: "#fff" } : { background: "var(--surface)", color: "var(--text)" }), boxShadow: `0 0 0 2px ${color(c.assigneeName)}` }}
        >
          {who}
        </span>
      )}
    </>
  );
  const cls =
    "flex h-9 w-full min-w-0 items-center justify-center gap-2 overflow-hidden rounded-lg px-1 data-[hit='1']:ring-2 data-[hit='1']:ring-[var(--warn)] data-[hit='0']:opacity-40";
  if (act === "none")
    return (
      <div data-chip={label} className={cls} style={style} title={car.rsc ? "관제 차는 관제 값만 보여 줍니다" : undefined}>
        {body}
      </div>
    );
  return (
    <form action={boardAction}>
      <input type="hidden" name="intent" value={act} />
      <input type="hidden" name="woId" value={car.id} />
      <input type="hidden" name="process" value={c.process} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="cells" value={c.id} />
      <button type="submit" data-chip={label} className={`${cls} hover:brightness-95`} style={style} title={act === "start" ? `${part} ${processLabel(c.process)} 잡고 시작` : `${part} ${processLabel(c.process)} 끝`}>
        {body}
      </button>
    </form>
  );
}
