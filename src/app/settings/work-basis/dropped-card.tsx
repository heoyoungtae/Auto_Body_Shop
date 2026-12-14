// 관제가 지운 칸 보고서(읽기만, 대표 2026-12-14 "정확도와 신뢰도 검증은 되었나?"). 관제 따라가기가 지운 우리 칸과 앱만으로 남긴 칸.
import { PART_TASKS } from "@/modules/repair/parts-task";
import type { DroppedRow } from "@/modules/repair/parts-task-store";
import { processLabel } from "@/modules/repair/work-rules";
import { seoulDateTime } from "@/modules/platform/time";
import { Card } from "../../_ui";

export function DroppedCard({ r }: { r: { days: number; rows: DroppedRow[]; byProc: Record<string, { all: number; named: number }>; kept: number } }) {
  const drops = r.rows.filter((x) => !x.kept);
  const named = drops.filter((x) => x.lines.length).length;
  const procs = PART_TASKS.filter((p) => r.byProc[p]);
  return (
    <Card id="rsc-dropped" title={`관제가 지운 칸 (최근 ${r.days}일)`} help={{ kind: "panel", id: "set.wbDropped" }}>
      <p className="text-sm">
        지운 칸 <b>{drops.length}</b> · 그중 견적에 이름이 적힌 칸 <b>{named}</b> · 앱만으로 남긴 칸 <b>{r.kept}</b>
      </p>
      {procs.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          {procs.map((p) => (
            <span key={p} className="rounded-md border border-[var(--line)] px-2 py-0.5">
              {processLabel(p)} {r.byProc[p].all}
              {r.byProc[p].named > 0 && <span className="text-[var(--muted)]"> (이름 {r.byProc[p].named})</span>}
            </span>
          ))}
        </div>
      )}
      {r.rows.length > 0 ? (
        <div className="mt-3 max-h-96 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[var(--muted)]">
                <th className="py-1 pr-2 font-medium">때</th>
                <th className="py-1 pr-2 font-medium">차</th>
                <th className="py-1 pr-2 font-medium">칸</th>
                <th className="py-1 pr-2 font-medium">처리</th>
                <th className="py-1 font-medium">견적에 적힌 줄</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.slice(0, 300).map((x, i) => (
                <tr key={i} className="border-t border-[var(--line)] even:bg-[var(--zebra)]">
                  <td className="whitespace-nowrap py-1 pr-2 tabular-nums">{seoulDateTime(x.at).slice(5, 16)}</td>
                  <td className="whitespace-nowrap py-1 pr-2">{x.plate ?? x.docNo}</td>
                  <td className="whitespace-nowrap py-1 pr-2">
                    {x.part} {processLabel(x.process)}
                  </td>
                  <td className="whitespace-nowrap py-1 pr-2">{x.kept ? "앱만으로 남김" : "지움"}</td>
                  <td className="py-1 text-[var(--muted)]">{x.lines.join(", ") || "없음(규칙이 넣은 칸)"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-2 text-sm text-[var(--muted)]">이 기간에 관제가 지운 칸이 없습니다.</p>
      )}
    </Card>
  );
}
