import { Plate } from "@/app/_plate";
// 작업 보드 태블릿 모양(대표 2026-12-11 "태블릿 형식으로 정돈"): 차마다 파츠를 한 줄씩, 작업은 칸으로 나눈 격자.
// 칸: 끝 = 초록+걸린 시간+작업자(이름은 글씨만), 작업 중 = 노랑+걸린 시간+작업자, 대기 = 옅은 파랑 바탕+파란 테두리(+기다린 시간, 대표 2026-12-16), 내가 시작할 수 있는 칸 = 조금 진한 파랑+굵은 테두리, 공정 없음 = 흐린 빈 칸.
// 열 제목: 작업 이름, 원활·주의·정체는 제목 바탕색만(입 모양 기호 없음, 대표 2026-12-12). 테크베이·일반 칸 구분 없음(모두 실선).
// 지금 진행 중인 보드는 body 로 받은 태블릿 규칙 표(tablet-screen PcBoard, 대표 2026-12-16)를 쓰고, 이 표는 공정 이력·합격한 차 보기만에 쓴다.
// 찾기 칸(board-find)이 tr[data-car]·[data-chip]을 보므로 차 하나 = 표 한 줄, 파츠 줄은 칸 안에서 같은 높이로 쌓는다.
import { lookNow } from "@/modules/repair/method-reg";
import Link from "@/app/_link";
import { partRows } from "@/modules/repair/parts-task";
import { chipAction, type BoardCar, type BoardCell } from "@/modules/repair/parts-board";
import { cellLevel, type JamLevel } from "@/modules/repair/board-jam";
import type { JamCfg } from "@/modules/repair/parts-task";
import { clockText } from "@/modules/repair/tablet-rules";
import { processLabel } from "@/modules/repair/work-rules";
import { circled } from "@/modules/repair/damage-text";
import { seoulDate } from "@/modules/platform/time";
import { boardAction } from "./actions";
import { ReopenHold } from "./reopen-hold";
import { SideButton } from "./board-report";

type Actor = Parameters<typeof chipAction>[0] & { id: string };

/** 공정 칸 진행 색 = 설정 › 견적 기준 › 수리 방법 › 그림 색·모양(차 그림 진행 색과 같은 값, 대표 2026-12-15). 끝 칸 바탕은 끝 색을 옅게 */
const doneSoft = () => `color-mix(in srgb, ${lookNow().progress.done} 16%, var(--surface))`;
/** 대기 칸 바탕 = 파랑을 옅게(대표 2026-12-16 "배경색을 파란색으로"). 내가 시작할 수 있는 칸은 조금 더 진하게 */
const waitSoft = (pct = 14) => `color-mix(in srgb, var(--accent) ${pct}%, var(--surface))`;
const LEVEL_COLOR: Record<JamLevel, string> = { ok: "#22a05a", warn: "#d99a1e", jam: "#e0534a" };
const LEVEL_BG: Record<JamLevel, string> = { ok: "rgb(22 163 74 / 0.10)", warn: "rgb(234 179 8 / 0.18)", jam: "rgb(220 38 38 / 0.13)" };
const LEVEL_WORD: Record<JamLevel, string> = { ok: "원활", warn: "주의", jam: "정체" };
const SHORT: Record<string, string> = { sheet: "판금", paint: "도장" };
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const dueText = (d: string | null) => {
  if (!d) return "약속 없음";
  const [y, m, dd] = d.split("-").map(Number);
  return `${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}(${WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]})`;
};

export function BoardGrid({
  cars,
  tasks,
  user,
  back,
  jam,
  now,
  jamCfg,
  reports,
  nobody,
  boss = false,
  today,
  past = false,
  find,
  single = false,
  body,
  counts,
}: {
  cars: BoardCar[];
  tasks: string[];
  user: Actor;
  back: string;
  jam: { byTask: Record<string, { level: JamLevel; cells: number; maxMin: number }>; wait: Map<string, number> } | null;
  now: Date;
  jamCfg: JamCfg;
  /** 결과보고서 요약(수리 건 id → 테크베이·요청 항목 수·미입력 수·사진 수) */
  reports: Map<string, { techbay: boolean; items: number; none: number; media: number; done?: boolean }>;
  /** 혼자 맡을 수 있는 사람이 없는 작업(막히는 곳, 대표 2026-12-06) */
  nobody: string[];
  /** 공장장·대표: 끝난 칸 길게 눌러 되돌리기 */
  boss?: boolean;
  /** 오늘 현황(대표 2026-12-12): 입고·출고(수리 건)·지연·작업 중(작업 보드 차) 대수 */
  today?: { in: number; out: number; ready?: number; late: number; working: number };
  /** 지난 차량 공정(대표 2026-12-13): 보기만, 현황 줄 없음, 출고 대신 끝난 날 */
  past?: boolean;
  /** 지금 보드 찾기 칸(대표 2026-12-13: 오늘 차량과 진행 공정 사이) */
  find?: React.ReactNode;
  /** 공정 관리 화면의 차 한 대(대표 2026-12-15): 차량 칸 없이 파츠 줄×작업 칸만 */
  single?: boolean;
  /** 현황 줄 아래 표 대신 넣을 것(태블릿 규칙 표, 대표 2026-12-16) */
  body?: React.ReactNode;
  /** 칸 현황을 태블릿 규칙으로 센 값(대기 중 본인 = 내가 시작할 수 있는 칸) */
  counts?: { now: number; wait: number; done: number; mineNow: number; mineWait: number; mineDone: number };
}) {
  const all = cars.flatMap((c) => c.cells.map((x) => ({ x, a: chipAction(user, x, c.rsc) })));
  const count = counts ?? {
    now: all.filter(({ x }) => x.startedAt && !x.endedAt).length,
    wait: all.filter(({ x }) => !x.startedAt && !x.endedAt).length,
    done: all.filter(({ x }) => x.endedAt).length,
    mineNow: all.filter(({ x }) => x.assignee === user.id && x.startedAt && !x.endedAt).length,
    mineWait: all.filter(({ x, a }) => a === "start" && !x.startedAt).length,
    mineDone: all.filter(({ x }) => x.assignee === user.id && x.endedAt).length,
  };
  // 오늘 현황 배지(휴대폰 맨 위 출고 배지와 같은 색): 0이면 테두리만
  const flow = today
    ? [
        { label: "입고", n: today.in, bg: "#2f6fdb", fg: "#fff", say: "오늘 들어온 수리 건" },
        // 출고 대기/완료(대표 2026-12-13): 합격하고 아직 안 나간 차 / 오늘 출고 끝낸 차
        { label: "출고", n: (today.ready ?? 0) + today.out, show: `${today.ready ?? 0}+${today.out}`, bg: "#1e7a4a", fg: "#fff", say: `출고 대기 ${today.ready ?? 0}대 · 오늘 출고 완료` },
        { label: "지연", n: today.late, bg: "#c8372d", fg: "#fff", say: "출고일 지난 진행 중 차" },
        { label: "작업 중", n: today.working, bg: lookNow().progress.doing, fg: "#2a1a00", say: "공정이 아직 안 끝난 차 전체" },
      ]
    : [];
  return (
    <>
      {/* 현황 줄(태블릿 둘째 줄과 같은 모양, 대표 2026-12-12): 왼쪽 오늘 현황(대수), 오른쪽 칸 현황. 지난 차량엔 없음 */}
      {!past && (
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {flow.length > 0 && (
          <>
            <span className="text-sm font-semibold text-[var(--muted)]">오늘 차량</span>
            {flow.map((f) => (
              <span
                key={f.label}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-bold tabular-nums"
                style={f.n ? { background: f.bg, color: f.fg, borderColor: f.bg } : { borderColor: "var(--line-strong)", color: "var(--muted)" }}
                title={`${f.say} ${f.n}대`}
              >
                {f.label} <span className="text-[17px]">{"show" in f ? f.show : f.n}</span>
              </span>
            ))}
          </>
        )}
        <div className="flex-1" />
        {find}
        <div className="flex-1" />
        {/* 칸 현황(대표 2026-12-13): 작업 중·대기 중·작업 끝 = 본인/전체 칸 수. 대기 중 본인 = 내가 시작할 수 있는 칸 */}
        <div className="flex flex-wrap items-center gap-x-[18px] text-sm text-[var(--muted)]" title="본인/전체 칸 수">
          <span className="font-semibold">진행 공정</span>
          <MineAll sq={<Sq bg={lookNow().progress.doing} />} label="작업 중" mine={count.mineNow} all={count.now} color={LEVEL_COLOR.warn} />
          <MineAll sq={<Sq bg={waitSoft()} border="var(--accent)" />} label="대기 중" mine={count.mineWait} all={count.wait} color="var(--accent)" />
          <MineAll sq={<Sq bg={doneSoft()} border={lookNow().progress.done} />} label="작업 끝" mine={count.mineDone} all={count.done} color="var(--ok)" />
        </div>
      </div>
      )}
      {body ?? (
      <div id={past ? "past-board" : "parts-board"} className="overflow-x-auto">
        <table className={`w-full ${single ? "min-w-[44rem]" : "min-w-[60rem]"} table-fixed border-separate border-spacing-0 text-sm`}>
          <colgroup>
            {!single && <col className="w-44" />}
            <col className="w-[170px]" />
            {tasks.map((t) => (
              <col key={t} />
            ))}
            <col className="w-36" />
          </colgroup>
          <thead>
            <tr className="text-left">
              {!single && <th className="sticky left-0 !z-20 bg-[var(--surface)] pb-1.5 text-xs font-medium text-[var(--muted)]">{past ? "차량 · 공정 끝 · 출고" : "차량 · 출고"}</th>}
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
                    </div>
                    {nobody.includes(t) && (
                      <Link
                        href="/staff/competency"
                        className="mt-0.5 block text-center text-[10px] font-normal text-[var(--danger)] hover:underline"
                        title="역량표에서 이 작업을 혼자 맡을 수 있는 사람이 없습니다. 잡으면 공장장에게 알림이 갑니다"
                      >
                        맡을 사람 없음
                      </Link>
                    )}
                  </th>
                );
              })}
              <th className="bg-[var(--surface)]" />
            </tr>
          </thead>
          <tbody>
            {cars.map((c, i) => {
              // 같은 이름 파츠가 여럿이면 관제처럼 '기타 부품 #1·#2'로 줄을 나누고 맡은 요청 글을 붙인다(대표 2026-12-11·12)
              const parts = partRows(c.cells);
              return (
                <tr
                  key={c.id}
                  id={`car-${c.id}`}
                  data-car={`${c.plateNo} ${c.model ?? ""} ${c.docNo} ${c.roNo} ${c.dueDate ?? ""}`}
                  data-odd={i % 2 ? "1" : "0"}
                  className="group align-top"
                >
                  {!single && (
                  <td className="sticky left-0 z-10 border-t border-[var(--line-strong)] bg-[var(--surface)] py-1.5 pr-2 group-data-[odd='1']:bg-[var(--surface-2)]">
                    {/* 차량번호 = 그 차 공정 관리(차 그림·공정 진행·특이 사항, 대표 2026-12-15) */}
                    <Link href={`/work/${c.id}`} title="이 차 공정 관리(차 그림·공정 진행·특이 사항)" className="block text-[17px] font-bold leading-tight text-[var(--accent)] hover:underline">
                      <Plate v={c.plateNo} />
                    </Link>
                    {c.model && <p className="truncate text-xs text-[var(--muted)]" title={c.model}>{c.model}</p>}
                    {past ? (
                      <>
                        <p className="text-xs text-[var(--muted)]">공정 끝 {c.doneAt ? dueText(seoulDate(c.doneAt)) : "-"}</p>
                        {/* 출고 처리했으면 출고일, 아니면 지금 상태(출고 대기 등, 대표 2026-12-13) */}
                        <p className={`text-xs ${c.outAt ? "text-[var(--muted)]" : "font-semibold text-[var(--ok)]"}`}>
                          {c.outAt ? `출고 ${dueText(seoulDate(c.outAt))}` : c.roStatus === "ready" ? "출고 대기" : c.roStatus === "cancelled" ? "취소" : c.roStatus === "delivered" ? "출고" : "출고 전"}
                        </p>
                      </>
                    ) : (
                    <p className={`text-xs ${c.late ? "font-semibold text-[var(--danger)]" : "text-[var(--muted)]"}`}>
                      출고 {dueText(c.dueDate)}
                      {c.late ? " 지남" : ""}
                      {c.rsc && <span className="ml-1 rounded border border-dashed border-[var(--line-strong)] px-1 text-[11px]">관제</span>}
                    </p>
                    )}
                    {/* 칸은 다 끝났고 합격을 기다림: 테크베이 차 = 상품화 완료, 일반 차 = 최종 검사(대표 2026-12-13) */}
                    {c.checkWait && (
                      <p className="mt-0.5 inline-block rounded px-1.5 text-[11px] font-semibold" style={{ background: "var(--ok-soft)", color: "var(--ok)" }}>
                        {reports.get(c.roId)?.techbay ? "상품화 완료 대기" : "최종 검사 대기"}
                      </p>
                    )}
                  </td>
                  )}
                  <td className="border-t border-[var(--line-strong)] py-1.5 group-data-[odd='1']:bg-[var(--surface-2)]">
                    <div className="flex flex-col gap-1">
                      {parts.map((p, pi) => (
                        <b key={p.key} className="flex h-9 min-w-0 flex-col justify-center text-[15px] leading-tight">
                          {/* 파츠 이름 앞 원숫자 = 이 차 안 줄 차례(태블릿·휴대폰과 같게, 대표 2026-12-12) */}
                          <span className="truncate"><span className="text-xs font-semibold">{circled(pi + 1)}</span> {p.name}</span>
                          {/* 같은 이름 파츠가 여럿이면 그 파츠가 맡은 요청 글(관제 order_item_ids, 대표 2026-12-12) */}
                          {p.tag && <span className="truncate text-[11px] font-normal text-[var(--muted)]">{p.tag}</span>}
                        </b>
                      ))}
                    </div>
                  </td>
                  {tasks.map((t) => (
                    <td key={t} className="border-t border-[var(--line-strong)] px-[3px] py-1.5 group-data-[odd='1']:bg-[var(--surface-2)]">
                      <div className="flex flex-col gap-1">
                        {parts.map((p) => {
                          const x = p.cells.find((y) => y.process === t);
                          return x ? (
                            <Cell key={p.key} car={c} c={x} part={p.name} act={past ? "none" : chipAction(user, x, c.rsc)} reopen={!past && (boss || x.assignee === user.id)} back={back} wait={jam?.wait.get(x.id)} now={now} jamCfg={jamCfg} />
                          ) : (
                            <div key={p.key} className="h-9 rounded-lg border border-[var(--line-strong)] opacity-80" aria-hidden />
                          );
                        })}
                      </div>
                    </td>
                  ))}
                  <td className="border-t border-[var(--line-strong)] py-1.5 pl-2 align-middle group-data-[odd='1']:bg-[var(--surface-2)]">
                    <SideButton roId={c.roId} plate={c.plateNo} rsc={c.rsc} r={reports.get(c.roId) ?? null} />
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
      )}
    </>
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
  now,
  jamCfg,
  reopen = false,
}: {
  car: BoardCar;
  c: BoardCell;
  part: string;
  act: "start" | "finish" | "none";
  back: string;
  wait?: number;
  now: Date;
  jamCfg: JamCfg;
  /** 공장장·대표·그 칸 작업자: 끝난 칸 길게 눌러 되돌리기 */
  reopen?: boolean;
}) {
  const who = c.endedAt && c.rscAuto ? "관제 완료" : c.assigneeName;
  // 테크베이 차와 일반 차 칸 구분 없음(태블릿과 같게, 대표 2026-12-16): 모두 실선
  const dash = "solid";
  const style: React.CSSProperties = c.endedAt
    ? { background: doneSoft(), border: `1.5px ${dash} ${lookNow().progress.done}` }
    : c.startedAt
      ? { background: lookNow().progress.doing, color: "#2a1a00", border: `1.5px ${dash} ${lookNow().progress.doing}` }
      : act === "start"
        ? { background: waitSoft(26), border: `2px ${dash} var(--accent)` }
        : { background: waitSoft(), border: `1.5px ${dash} var(--accent)` };
  // 끝난 칸도 걸린 시간(시작→끝, 태블릿과 같게, 대표 2026-12-12 "체크가 아니라 작업시간"). 시작 없이 끝난 칸(부품 도착 등)은 ✓
  const big = c.endedAt ? (c.startedAt ? clockText(Math.max(0, (c.endedAt.getTime() - c.startedAt.getTime()) / 60_000)) : "✓") : c.startedAt ? clockText((now.getTime() - c.startedAt.getTime()) / 60_000) : wait != null && wait >= 30 ? clockText(wait) : "";
  const bigColor = c.endedAt ? "var(--ok)" : c.startedAt ? "#2a1a00" : wait != null ? LEVEL_COLOR[cellLevel(wait, jamCfg)] : undefined;
  const label = `${part} ${processLabel(c.process)} ${who ?? ""}`;
  const body = (
    <>
      {/* 앱만·관제만 모두 오른쪽 위 모서리 삼각형, 색으로 가름(설정 › 수리 방법 › 그림 색·모양, 대표 2026-12-15) */}
      {(c.mark === "app" || c.mark === "rsc") && <span aria-label={c.mark === "app" ? "앱만" : "관제만"} className="pointer-events-none absolute right-0 top-0 size-0" style={{ borderTop: `14px solid ${lookNow().marks[c.mark]}`, borderLeft: "14px solid transparent" }} />}
      {big && <span className="text-[17px] font-extrabold leading-none tabular-nums" style={{ color: bigColor }}>{big}</span>}
      {/* 이름은 타원 없이 글씨만(대표 2026-12-11 "타원이 가독성 떨어짐") */}
      {who && <span className="min-w-0 truncate text-sm font-semibold">{who}</span>}
    </>
  );
  const cls =
    "relative flex h-9 w-full min-w-0 items-center justify-center gap-2 overflow-hidden rounded-lg px-1 data-[hit='1']:ring-2 data-[hit='1']:ring-[var(--warn)] data-[hit='0']:opacity-40";
  // 공장장·대표·끝낸 작업자 본인: 끝난 칸 길게 눌러 끝 되돌리기(대표 2026-12-13). 관제 차는 관제가 원본이라 뺌
  if (reopen && c.endedAt && !car.rsc)
    return (
      <ReopenHold woId={car.id} cellId={c.id} what={`${part} ${processLabel(c.process)}`} back={back} className={cls} style={style} chip={label}>
        {body}
      </ReopenHold>
    );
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

/** 현황 한 칸: '작업 중 본인/전체'(대표 2026-12-13). 본인 숫자는 크게 색으로, 전체는 '/' 뒤 */
function MineAll({ sq, label, mine, all, color }: { sq: React.ReactNode; label: string; mine: number; all: number; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums" aria-label={`${label} 본인 ${mine}칸 / 전체 ${all}칸`}>
      {sq}
      {label} <b className="text-[17px]" style={{ color }}>{mine}</b>
      <span className="text-[var(--text)]">/ <b className="text-[17px]">{all}</b></span>
    </span>
  );
}
