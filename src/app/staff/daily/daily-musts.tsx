// 일용근로자 꼭 할 일 목록(대표 2026-12-23): 반드시·해당하면·선택으로 나누고, 어기면 받는 불이익을 같이 보인다
import type { DailyMust, MustLevel, MustState } from "@/modules/staff/daily-rules";

const LEVEL: Record<MustLevel, { label: string; cls: string }> = {
  must: { label: "반드시", cls: "text-[var(--danger)]" },
  if: { label: "해당하면 반드시", cls: "text-[var(--warn)]" },
  opt: { label: "선택", cls: "text-[var(--muted)]" },
};
const STATE: Record<MustState, { label: string; cls: string }> = {
  done: { label: "끝남", cls: "bg-[var(--ok-soft)] text-[var(--ok)]" },
  todo: { label: "할 일", cls: "bg-[var(--warn-soft)] text-[var(--warn)]" },
  late: { label: "빠짐", cls: "bg-[var(--danger-soft)] text-[var(--danger)]" },
  each: { label: "할 때마다", cls: "bg-[var(--surface-2)] text-[var(--muted)]" },
  na: { label: "해당 없음", cls: "bg-[var(--surface-2)] text-[var(--muted)]" },
};

type Item = Omit<DailyMust, "state" | "detail"> & Partial<Pick<DailyMust, "state" | "detail">>;

export function MustList({ items, actions }: { items: Item[]; actions?: Partial<Record<string, React.ReactNode>> }) {
  return (
    <div className="space-y-3">
      {(Object.keys(LEVEL) as MustLevel[]).map((lv) => {
        const xs = items.filter((x) => x.level === lv);
        if (!xs.length) return null;
        return (
          <div key={lv}>
            <p className={`text-sm font-semibold ${LEVEL[lv].cls}`}>{LEVEL[lv].label}</p>
            <ul className="mt-1 divide-y divide-[var(--line)]">
              {xs.map((x) => (
                <li key={x.key} className={`flex flex-wrap items-start gap-x-3 gap-y-1 py-1.5 text-sm ${x.state === "na" ? "opacity-60" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p>
                      <b>{x.title}</b> <span className="text-[var(--muted)]">· {x.when}</span>
                    </p>
                    {x.detail && <p className="text-[var(--muted)]">{x.detail}</p>}
                    <p className="text-xs text-[var(--muted)]">
                      {x.law}
                      {x.penalty !== "없음" && (
                        <>
                          {" "}
                          · <span className={lv === "opt" ? "" : "text-[var(--danger)]"}>어기면 {x.penalty}</span>
                        </>
                      )}
                    </p>
                  </div>
                  {x.state && <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${STATE[x.state].cls}`}>{STATE[x.state].label}</span>}
                  {actions?.[x.key]}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
