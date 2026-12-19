import { Plate } from "@/app/_plate";
// 칸 일치 기록(대표 2026-12-14 "우리 앱이 정한 칸과 관제가 정한 칸의 일치 여부를 기록 관리하여 원인 파악과 개선에"). 읽기만.
// 일치 = 관제 작업과 짝, 앱만 = 우리 규칙 칸인데 관제에 없음(보라), 관제만 = 관제에만 있음(하늘색, 실제 작업 아님). 짝 의심·지운 칸 기록.
import { lookNow } from "@/modules/repair/method-reg";
import { PART_TASKS } from "@/modules/repair/parts-task";
import type { DroppedRow, MatchCar, MissingCar } from "@/modules/repair/parts-task-store";
import { SubmitButton } from "../../_submit";
import { restoreCellsAction } from "./actions";
import { processLabel } from "@/modules/repair/work-rules";
import { seoulDateTime } from "@/modules/platform/time";
import { Card } from "../../_ui";

const cellName = (s: string) => {
  const i = s.lastIndexOf(" ");
  return `${s.slice(0, i)} ${processLabel(s.slice(i + 1))}`;
};

export function MatchCard({ m, d, missing, canEdit }: { missing: MissingCar[]; canEdit: boolean; m: { days: number; cars: MatchCar[]; byProc: Record<string, { match: number; app: number; rsc: number; moved: number }>; pairs: { app: string; rsc: string; process: string; cars: number }[]; restat?: number }; d: { rows: DroppedRow[] } }) {
  const procs = PART_TASKS.filter((p) => m.byProc[p]);
  const sum = procs.reduce((a, p) => ({ match: a.match + m.byProc[p].match, app: a.app + m.byProc[p].app, rsc: a.rsc + m.byProc[p].rsc, moved: a.moved + (m.byProc[p].moved ?? 0) }), { match: 0, app: 0, rsc: 0, moved: 0 });
  const all = sum.match + sum.app + sum.rsc + sum.moved;
  const pct = (n: number) => (all ? `${Math.round((n / all) * 100)}%` : "-");
  const odd = m.cars.filter((c) => c.app.length || c.rsc.length || c.moved?.length);
  return (
    <Card id="rsc-match" title={`칸 일치 기록 (최근 ${m.days}일, 테크베이 차 ${m.cars.length}대)`} help={{ kind: "panel", id: "set.wbMatch" }}>
      <p className="text-sm">
        일치 <b>{sum.match}</b> ({pct(sum.match)}) · 파츠 어긋남 <b>{sum.moved}</b> ({pct(sum.moved)}) · <span style={{ color: lookNow().marks.app }}>◥</span> 앱만 <b>{sum.app}</b> ({pct(sum.app)}) · <span style={{ color: lookNow().marks.rsc }}>◥</span> 관제만 <b>{sum.rsc}</b> ({pct(sum.rsc)})
      </p>
      <p className="text-xs text-[var(--muted)]">지금 기준으로 다시 판정한 값입니다{m.restat ? ` · 칸에 저장된 구분과 다른 칸 ${m.restat}개(진행 중인 차는 '다시 맞추기'로 바로잡힘)` : ""}.</p>
      {procs.length > 0 && (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-[var(--muted)]">
              <th className="py-1 pr-2 font-medium">작업</th>
              <th className="py-1 pr-2 font-medium">일치</th>
              <th className="py-1 pr-2 font-medium">파츠 어긋남</th>
              <th className="py-1 pr-2 font-medium">앱만</th>
              <th className="py-1 font-medium">관제만</th>
            </tr>
          </thead>
          <tbody>
            {procs.map((p) => (
              <tr key={p} className="border-t border-[var(--line)] even:bg-[var(--zebra)]">
                <td className="py-1 pr-2">{processLabel(p)}</td>
                <td className="py-1 pr-2 tabular-nums">{m.byProc[p].match}</td>
                <td className="py-1 pr-2 tabular-nums">{m.byProc[p].moved ?? 0}</td>
                <td className="py-1 pr-2 tabular-nums">{m.byProc[p].app}</td>
                <td className="py-1 tabular-nums">{m.byProc[p].rsc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3 className="mt-4 text-sm font-semibold">짝 의심 (같은 작업을 우리와 관제가 다른 파츠로 적음)</h3>
      {m.pairs.length ? (
        <ul className="mt-1 space-y-0.5 text-sm">
          {m.pairs.slice(0, 30).map((p, i) => (
            <li key={i}>
              {processLabel(p.process)}: 우리 <b>{p.app}</b> ↔ 관제 <b>{p.rsc}</b> · {p.cars}대 <span className="text-[var(--muted)]">→ 위 '견적 줄 → 관제 파츠' 짝을 확인</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-[var(--muted)]">없습니다.</p>
      )}
      <h3 className="mt-4 text-sm font-semibold">어긋난 차 ({odd.length}대)</h3>
      {odd.length ? (
        <div className="mt-1 max-h-72 overflow-auto">
          <table className="w-full text-sm">
            <tbody>
              {odd.slice(0, 200).map((c) => (
                <tr key={c.docNo} className="border-t border-[var(--line)] align-top even:bg-[var(--zebra)]">
                  <td className="whitespace-nowrap py-1 pr-2"><Plate v={c.plate ?? c.docNo} /></td>
                  <td className="py-1 pr-2 text-[var(--muted)]">일치 {c.match}</td>
                  <td className="py-1 pr-2">{c.app.length ? `앱만: ${c.app.map(cellName).join(", ")}` : ""}</td>
                  <td className="py-1">
                    {[c.rsc.length ? `관제만: ${c.rsc.map(cellName).join(", ")}` : "", c.moved?.length ? `파츠 어긋남: ${c.moved.map((x) => { const [a, b] = x.split(" ← "); return `${cellName(a)} (우리 ${b})`; }).join(", ")}` : ""].filter(Boolean).join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-1 text-sm text-[var(--muted)]">없습니다.</p>
      )}
      <h3 className="mt-4 text-sm font-semibold">앱만 칸 다시 맞추기 (진행 중인 차 {missing.length}대)</h3>
      {missing.length ? (
        <>
          <ul className="mt-1 max-h-48 space-y-0.5 overflow-auto text-sm">
            {missing.map((c) => (
              <li key={c.woId}>
                <b><Plate v={c.plate ?? c.docNo} /></b>
                {c.cells.length > 0 && <> · 더함: {c.cells.map((x) => `${x.part} ${processLabel(x.process)}`).join(", ")}</>}
                {c.extra.length > 0 && <> · 뺌: {c.extra.map((x) => `${x.part} ${processLabel(x.process)}`).join(", ")}</>}
                {c.startedExtra.length > 0 && (
                  <span className="text-[var(--muted)]"> · 빠진 작업인데 시작해서 둠: {c.startedExtra.map((x) => `${x.part} ${processLabel(x.process)}(${x.why === "estimate" ? "견적 변경" : "설정 기준 변경"})`).join(", ")}</span>
                )}
              </li>
            ))}
          </ul>
          {canEdit && (missing.some((c) => c.cells.length) || missing.some((c) => c.extra.length)) && (
            <form action={restoreCellsAction} className="mt-2">
              <SubmitButton
                confirm={
                  missing.some((c) => c.extra.length)
                    ? `견적·설정 기준 변경으로 빠진 시작 전 앱만 칸 ${missing.reduce((a, c) => a + c.extra.length, 0)}칸을 빼고, 빠진 칸 ${missing.reduce((a, c) => a + c.cells.length, 0)}칸을 앱만으로 더할까요?`
                    : undefined
                }
              >
                다시 맞추기 (더함 {missing.reduce((a, c) => a + c.cells.length, 0)} · 뺌 {missing.reduce((a, c) => a + c.extra.length, 0)})
              </SubmitButton>
            </form>
          )}
        </>
      ) : (
        <p className="mt-1 text-sm text-[var(--muted)]">맞출 칸이 없습니다.</p>
      )}
      <h3 className="mt-4 text-sm font-semibold">관제에 없어 정리한 칸 ({d.rows.length})</h3>
      {d.rows.length ? (
        <div className="mt-1 max-h-72 overflow-auto">
          <table className="w-full text-sm">
            <tbody>
              {d.rows.slice(0, 300).map((x, i) => (
                <tr key={i} className="border-t border-[var(--line)] even:bg-[var(--zebra)]">
                  <td className="whitespace-nowrap py-1 pr-2 tabular-nums">{seoulDateTime(x.at).slice(5, 16)}</td>
                  <td className="whitespace-nowrap py-1 pr-2"><Plate v={x.plate ?? x.docNo} /></td>
                  <td className="whitespace-nowrap py-1 pr-2">
                    {x.part} {processLabel(x.process)}
                  </td>
                  <td className="py-1">{x.kept ? "앱만으로 남김" : "지움"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-1 text-sm text-[var(--muted)]">없습니다.</p>
      )}
    </Card>
  );
}
