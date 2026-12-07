"use client";
// 견적 줄 항목 구분 다시 분류 표(대표 2026-12-03). 줄마다 구분을 고르고, '규칙대로 맞추기'로 제안을 한꺼번에 채워 미리 본 뒤 저장한다.
// 금액은 바뀌지 않는다. 부품 줄은 바꾸지 않는다.
import { useMemo, useState } from "react";
import { HelpButton } from "../_help-drawer";

export type RecatRowEst = {
  id: string;
  title: string;
  sub?: string;
  lines: { id: string; name: string; won: number; approved: boolean | null; category: string; suggested: string; locked: boolean; learned?: { n: number; hit: number; fixed: boolean } }[];
};

const won = (n: number) => n.toLocaleString("ko-KR");
const box = "h-9 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15";

export function RecategorizeRows({ ests, labels, options, auto = false }: { ests: RecatRowEst[]; labels: Record<string, string>; options: { value: string; label: string }[]; auto?: boolean }) {
  const all = useMemo(() => ests.flatMap((e) => e.lines), [ests]);
  const start = (useRule: boolean) => Object.fromEntries(all.map((l) => [l.id, useRule && !l.locked ? l.suggested : l.category]));
  const [pick, setPick] = useState<Record<string, string>>(() => start(auto));
  const changed = all.filter((l) => pick[l.id] !== l.category);
  const differs = all.filter((l) => !l.locked && l.suggested !== l.category);
  const changedWon = changed.reduce((t, l) => t + l.won, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" className="rounded-md border border-[var(--accent)] px-3 py-1.5 font-medium text-[var(--accent)] hover:bg-[var(--accent)]/10 disabled:opacity-50" disabled={!differs.length} onClick={() => setPick(start(true))}>
          규칙대로 모두 맞추기 ({differs.length}줄)
        </button>
        <button type="button" className="rounded-md border border-[var(--line-strong)] px-3 py-1.5 hover:bg-[var(--line)]/40 disabled:opacity-50" disabled={!changed.length} onClick={() => setPick(start(false))}>
          처음대로
        </button>
        <span className={changed.length ? "font-semibold text-[var(--warn,#b45309)]" : "text-[var(--muted)]"}>
          {changed.length ? `바뀔 줄 ${changed.length}개 · ${won(changedWon)}원 (금액은 그대로, 구분만)` : "바뀐 줄이 없습니다"}
        </span>
      </div>
      {ests.map((e) => (
        <div key={e.id} className="rounded-md border border-[var(--line)]">
          <div className="flex flex-wrap items-baseline gap-x-2 border-b border-[var(--line)] bg-[var(--line)]/20 px-3 py-1.5 text-sm">
            <b>{e.title}</b>
            {e.sub && <span className="text-xs text-[var(--muted)]">{e.sub}</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="py-1.5 pl-3 pr-2 font-medium">항목</th>
                  <th className="py-1.5 pr-2 text-right font-medium">공급가액</th>
                  <th className="py-1.5 pr-2 font-medium">지금</th>
                  <th className="py-1.5 pr-2 font-medium">
                    <span className="inline-flex items-center gap-1">
                      고칠 구분
                      <HelpButton topic={{ kind: "field", id: "est.recategory" }} name="고칠 구분" />
                    </span>
                  </th>
                  <th className="py-1.5 pr-3 font-medium">규칙 제안</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {e.lines.map((l, i) => {
                  const ch = pick[l.id] !== l.category;
                  return (
                    <tr key={l.id} className={ch ? "bg-[var(--accent)]/10" : l.approved === false ? "text-[var(--muted)]" : ""}>
                      <td className="py-1 pl-3 pr-2">
                        <input type="hidden" name="ln" value={l.id} />
                        {l.name}
                        {l.approved === false && <span className="ml-1 text-xs">(승인 안 함)</span>}
                      </td>
                      <td className="py-1 pr-2 text-right tabular-nums">{won(l.won)}</td>
                      <td className="py-1 pr-2 whitespace-nowrap">{labels[l.category] ?? l.category}</td>
                      <td className="py-1 pr-2">
                        {l.locked ? (
                          <>
                            <input type="hidden" name={`cat_${l.id}`} value={l.category} />
                            <span className="text-xs text-[var(--muted)]">부품 줄은 그대로</span>
                          </>
                        ) : (
                          <select data-assist="grid" aria-label={`${e.title} ${i + 1}번째 줄 구분`} name={`cat_${l.id}`} value={pick[l.id]} className={box} onChange={(ev) => setPick((p) => ({ ...p, [l.id]: ev.target.value }))}>
                            {options.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="py-1 pr-3 whitespace-nowrap text-xs">
                        {l.locked || l.suggested === l.category ? (
                          <span className="text-[var(--muted)]">맞음</span>
                        ) : (
                          <button type="button" className="text-[var(--accent)] underline-offset-2 hover:underline" onClick={() => setPick((p) => ({ ...p, [l.id]: l.suggested }))}>
                            → {labels[l.suggested]}
                          </button>
                        )}
                        {l.learned && (
                          <span className="ml-1 text-[var(--muted)]" title="규칙이 아니라 직원이 같은 줄을 고친 기록으로 배운 답(설정 › 배운 것)">
                            배운 답 · {l.learned.fixed ? "고정" : `${l.learned.n}번 중 ${l.learned.hit}번`}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
