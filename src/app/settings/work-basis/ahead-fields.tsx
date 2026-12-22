// 설정 › 작업·검사 기준 › 파츠×작업 › 앞 공정 기준 칸(대표 2026-12-14 "화면 정리정돈도 함께").
// 위 = 남았을 때 어떻게 할지 세 칸, 아래 = 시작할 공정 × 먼저 끝나야 할 공정 표(고를 수 있는 아래 세모만).
import { PART_TASKS, type AheadCfg } from "@/modules/repair/parts-task";
import { processLabel } from "@/modules/repair/work-rules";
import { SelectField } from "../../_input";

const ROWS = PART_TASKS.slice(1); // 탈거는 앞 공정이 없어 줄을 두지 않음
const COLS = PART_TASKS.slice(0, -1); // 장착 뒤에 오는 공정은 없음

export function AheadFields({ ahead }: { ahead: AheadCfg }) {
  return (
    <div className="space-y-3">
      <input type="hidden" name="aheadForm" value="1" />
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          help="wb.aheadOn"
          name="aheadOn"
          defaultValue={ahead.on ? "1" : "0"}
          options={[
            { value: "1", label: "봄" },
            { value: "0", label: "안 봄(아무 칸이나 시작)" },
          ]}
        />
        <SelectField
          help="wb.aheadUnstarted"
          name="aheadUnstarted"
          defaultValue={ahead.unstarted}
          options={[
            { value: "block", label: "경고하고 막음" },
            { value: "warn", label: "알리고 시작" },
          ]}
        />
        <SelectField
          help="wb.aheadStarted"
          name="aheadStarted"
          defaultValue={ahead.started}
          options={[
            { value: "ask", label: "'대신 끝내고 시작' 물음" },
            { value: "block", label: "막음" },
            { value: "warn", label: "알리고 시작" },
          ]}
        />
        <SelectField
          help="wb.aheadBodyDetach"
          name="aheadBodyDetach"
          defaultValue={ahead.bodyDetach ? "1" : "0"}
          options={[
            { value: "0", label: "차체 탈거는 차체 판금·샌딩·도장의 앞 공정 아님" },
            { value: "1", label: "차체 탈거도 앞 공정" },
          ]}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="text-[var(--muted)]">
              <th rowSpan={2} className="py-1 pr-3 text-left align-bottom font-medium whitespace-nowrap">
                시작할 공정
              </th>
              <th colSpan={COLS.length} className="border-b border-[var(--line)] px-1 pb-1 text-center text-xs font-medium whitespace-nowrap">
                먼저 끝나야 할 공정
              </th>
            </tr>
            <tr className="text-[var(--muted)]">
              {COLS.map((t) => (
                <th key={t} className="min-w-11 px-1 py-1 text-center text-xs font-medium sm:min-w-14 sm:px-1.5 sm:text-sm whitespace-nowrap">
                  {processLabel(t)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((p) => (
              <tr key={p} className="border-t border-[var(--line)]">
                <td className="py-1 pr-3 font-medium whitespace-nowrap">{processLabel(p)}</td>
                {COLS.map((t) =>
                  PART_TASKS.indexOf(t) < PART_TASKS.indexOf(p) ? (
                    <td key={t} className="px-1 py-1 text-center sm:px-1.5">
                      <input
                        type="checkbox"
                        data-assist="grid"
                        name={`ahead_${p}`}
                        value={t}
                        defaultChecked={(ahead.need[p] ?? []).includes(t)}
                        aria-label={`${processLabel(p)} 시작 전에 ${processLabel(t)} 끝`}
                        className="h-[18px] w-[18px] align-middle"
                      />
                    </td>
                  ) : (
                    <td key={t} aria-hidden />
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
