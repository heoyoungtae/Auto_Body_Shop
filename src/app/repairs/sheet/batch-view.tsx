import { Plate } from "@/app/_plate";
// 입고 차량 현황 '작업별 보기'(대표 2026-12-05 작업별 보기 더하기): 남은 작업을 다음 할 작업 칸별로 모아 아침에 그날 묶어 할 일을 본다.
// 칸 안 차례는 출고 약속 순(지연 먼저)이고, 같은 색은 ①② 표시만 붙는다(줄을 옮기지 않음). 실시간 화면(▤작업별)과 인쇄 2쪽이 같은 내용.
// 손님 이름·연락처·금액은 싣지 않는다.
import Link from "@/app/_link";
import { HelpButton } from "@/app/_help-drawer";
import type { BatchItem, ShopBatch } from "@/modules/dashboard/shop-batch";
import { circled } from "@/modules/repair/damage-text";

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
function waited(since: string | null, at: string) {
  if (!since) return null;
  const h = (new Date(at).getTime() - new Date(since).getTime()) / 3_600_000;
  if (!Number.isFinite(h) || h < 0) return null;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))}분째` : `${Math.round(h)}시간째`;
}
/** 칸 너비(%): #·차량·부위·작업·견적 범위·출고 약속·마지막 칸 = 조색/도장 표 기준 */
const COLS = [5, 13, 20, 25, 17, 20];
const hours = (m: number) => (m < 60 ? `${m}분` : `${Math.round((m / 60) * 10) / 10}시간`);

function dueText(x: BatchItem) {
  if (!x.due) return "약속 없음";
  if (x.late > 0) return `${md(x.due)} ⚠${x.late}일 지연`;
  return x.today ? `${md(x.due)} 오늘` : md(x.due);
}

/** 한 줄 끝 메모: 같은 색·색·발주 상태·기다린 시간·작업자 */
function extra(x: BatchItem, lane: string, at: string, soon = false) {
  const out: string[] = [];
  if (x.now && !soon) out.push(`지금 하는 중${x.who ? `(${x.who})` : ""}`);
  if (lane === "parts") {
    const w = waited(x.since, at);
    if (w) out.push(w);
    if (x.po) out.push(x.po);
  }
  if (lane === "paint" && x.color) out.push(x.color);
  return out.join(" · ");
}

export function BatchView({ b, at, keys, print = false }: { b: ShopBatch; at: string; keys?: Set<string>; print?: boolean }) {
  const show = (x: BatchItem) => !keys || keys.has(x.key);
  const lanes = b.lanes.map((l) => ({ ...l, ready: l.ready.filter(show), soon: l.soon.filter(show) })).filter((l) => l.ready.length || l.soon.length);
  const mismatch = b.mismatch.filter((m) => !keys || keys.has(m.key));
  const td = print ? "border border-black px-1 py-0.5 align-top" : "px-3 py-1 align-top";
  const th = print ? "whitespace-nowrap border border-black bg-[#e5e5e5] px-1 py-0.5 text-left font-bold text-black" : "px-3 py-1.5 text-left font-medium";
  const muted = print ? "text-[#444]" : "text-[var(--muted)]";
  const lateColor = print ? "" : "text-[var(--danger)]";
  if (!lanes.length && !mismatch.length)
    return <p className={`py-6 text-center ${muted}`}>남은 작업이 없습니다</p>;
  const row = (x: BatchItem, lane: string, soon: boolean, i: number) => (
    <tr key={`${x.key}-${x.part ?? ""}-${i}-${soon ? "s" : "r"}`} className={`${print ? "" : "border-t border-[var(--line)]"} ${soon ? (print ? "text-[#555]" : "text-[var(--muted)]") : ""} ${x.late > 0 && !soon ? "font-semibold" : ""}`}>
      <td className={`${td} text-center tabular-nums`}>{x.no}</td>
      <td className={`${td} truncate`}>
        {!print && x.ro ? (
          <Link href={`/repairs/${x.ro}`} className="font-bold hover:text-[var(--accent)] hover:underline">
            <Plate v={x.plate} />
          </Link>
        ) : (
          <b><Plate v={x.plate} /></b>
        )}
      </td>
      <td className={`${td} break-keep`}>
        {x.same ? <b className="mr-1" title="같은 색 코드·코트">{circled(x.same)}</b> : null}
        {x.part ?? (lane === "parts" ? "" : x.task)}
        {soon && <span className={`ml-1 text-[11px] ${muted}`}>(앞 작업 {x.task}{x.now ? " 하는 중" : " 남음"})</span>}
      </td>
      <td className={`${td} ${print ? "text-[11px]" : "text-xs"}`}>{x.scope.join(" · ") || <span className={muted}>—</span>}</td>
      <td className={`${td} break-keep tabular-nums ${x.late > 0 ? lateColor : ""}`}>{dueText(x)}</td>
      <td className={`${td} ${print ? "text-[11px]" : "text-xs"} ${muted}`}>
        {extra(x, lane, at, soon)}
        {lane !== "parts" && x.next.length > 0 && <span>{extra(x, lane, at, soon) ? " · " : ""}다음 {x.next.join(" › ")}</span>}
      </td>
    </tr>
  );
  return (
    <div className={print ? "space-y-1.5" : "space-y-3"}>
      {lanes.map((l) => (
        <section key={l.key} className={print ? "" : "overflow-x-auto rounded-lg border border-[var(--line)]"}>
          <h3 className={print ? "mt-1 flex flex-wrap items-baseline gap-x-2 text-[14px] font-black" : "flex flex-wrap items-baseline gap-x-2 bg-[var(--surface-2)] px-3 py-1.5 text-sm font-bold"}>
            <span>{l.label}</span>
            <span className={`font-normal ${print ? "text-[12px]" : "text-xs"} ${muted}`}>
              지금 {l.ready.length}
              {l.soon.length ? ` · 곧 준비 ${l.soon.length}` : ""}
              {l.key === "paint" && b.paintCars > 0 ? ` · 도장할 차 ${b.paintCars}대, 대략 ${hours(b.paintMinutes)}(한 번 ${b.paintMin}분 기준)` : ""}
              {l.hint ? ` — ${l.hint}` : ""}
            </span>
          </h3>
          {/* 모든 패널이 같은 칸 너비(대표 2026-12-05 "조색/도장을 기준으로 맞추면"): 패널이 달라도 열이 위아래로 맞는다 */}
          <table className={`w-full table-fixed border-collapse ${print ? "text-[12px]" : "min-w-[760px] text-sm"}`}>
            <colgroup>
              {COLS.map((w, i) => (
                <col key={i} style={{ width: `${w}%` }} />
              ))}
            </colgroup>
            <thead className={print ? "" : `text-xs ${muted}`}>
              <tr className={print ? "bg-[#e5e5e5] text-black" : ""}>
                <th className={`${th} text-center`}>#</th>
                <th className={th}>차량</th>
                <th className={th}>{l.key === "parts" ? "부위" : "부위·작업"}</th>
                <th className={th}>견적 범위</th>
                <th className={th}>출고 약속</th>
                <th className={th}>{l.key === "parts" ? "기다림·발주" : l.key === "paint" ? "색·다음" : "다음"}</th>
              </tr>
            </thead>
            <tbody>
              {l.ready.map((x, i) => row(x, l.key, false, i))}
              {l.soon.length > 0 && (
                <tr>
                  <td colSpan={6} className={`${td} ${print ? "text-[11px] font-bold" : `text-xs font-semibold ${muted}`}`}>
                    곧 준비(바로 앞 작업 중)
                  </td>
                </tr>
              )}
              {l.soon.map((x, i) => row(x, l.key, true, i))}
            </tbody>
          </table>
        </section>
      ))}
      {mismatch.length > 0 && (
        <section className={print ? "" : "rounded-lg border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2"}>
          <h3 className={print ? "mt-1 text-[13px] font-black" : "text-sm font-bold"}>견적과 관제가 어긋난 줄 {mismatch.length} <span className={`font-normal ${print ? "text-[11px]" : "text-xs"} ${muted}`}>— 알림만(막지 않음)</span>{!print && (
              <>
                {" "}
                <HelpButton topic={{ kind: "panel", id: "sheet.batchMismatch" }} name="어긋난 줄 해결" />
              </>
            )}</h3>
          <ul className={print ? "text-[11px]" : "mt-1 text-xs"}>
            {mismatch.map((m, i) => (
              <li key={i}>
                #{m.no} <Plate v={m.plate} />: {m.text}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className={`${print ? "text-[10px]" : "text-xs"} ${muted}`}>
        칸 안 차례는 출고 약속 순(지연 먼저)입니다. ①② 는 색 코드·코트가 같은 차(색 이름만 같으면 붙이지 않음)로, 함께 칠할 수 있는지 볼 때 씁니다. # 는 1쪽 표 번호입니다.
      </p>
    </div>
  );
}
