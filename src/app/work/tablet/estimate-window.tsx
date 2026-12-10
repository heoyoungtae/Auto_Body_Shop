"use client";
// 차량번호 → 견적 항목 창(대표 2026-12-10): 차 그림(수리 방법 색)은 우리 앱 견적과 같게, 항목별 번호·부위·견적 줄, 테크베이 요청 문장.
// 금액·공정·지금 작업은 보이지 않는다. 머리에 색상 코드·이름·코트·광·색 종류. 가로 화면은 그림 왼쪽·항목 오른쪽, 세로는 그림 위·항목 아래.
// 창 높이는 내용에 맞추고, × 또는 창 밖을 누르면 닫힘
import { useEffect, useState } from "react";
import type { TabletEstimate } from "@/modules/repair/tablet-estimate";
import { partName } from "@/modules/repair/rules";
import { CarMap } from "../../repairs/car-map";
import { damageFills, damagePins, MethodLegend, methodColor } from "../../repairs/damage-map";
import { estimateLoadAction } from "./actions";

export function EstimateWindow({ roId, plate, onClose }: { roId: string; plate: string; onClose: () => void }) {
  const [est, setEst] = useState<TabletEstimate | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [part, setPart] = useState<string | null>(null);
  useEffect(() => {
    void estimateLoadAction(roId).then((r) => (r.ok ? setEst(r.est) : setErr(r.error)));
  }, [roId]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const groups = est
    ? [
        ...est.damages.map((d) => ({ d, lines: est.lines.filter((l) => l.damageId === d.id) })),
        ...(est.lines.some((l) => !l.damageId || !est.damages.some((d) => d.id === l.damageId)) ? [{ d: null, lines: est.lines.filter((l) => !l.damageId || !est.damages.some((d) => d.id === l.damageId)) }] : []),
      ]
    : [];
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-2 md:p-4" onClick={onClose}>
      <div className="flex max-h-full w-full max-w-6xl flex-col rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${plate} 견적 항목`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--line)] px-4 py-3">
          <b className="text-xl">{plate}</b>
          {est?.model && <span>{est.model}</span>}
          {est && (
            <span className="rounded-md border border-[var(--line-strong)] px-2 text-sm">
              색상 <b>{est.colorCode || "코드 없음"}</b>
              {est.paint ? ` · ${est.paint}` : ""}
            </span>
          )}
          <button type="button" onClick={onClose} className="ml-auto grid size-11 place-items-center rounded-lg border border-[var(--line)] text-2xl" aria-label="닫기">
            ×
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-3">
          {!est && <p className="py-8 text-center text-[var(--muted)]">{err ?? "불러오는 중…"}</p>}
          {est && !est.lines.length && <p className="py-8 text-center text-[var(--muted)]">견적이 아직 없습니다</p>}
          {est && est.lines.length > 0 && (
            <div className="flex flex-col gap-3 landscape:flex-row">
              <div className="landscape:w-1/2">
                <CarMap plain car={est.car} fills={damageFills(est.damages)} pins={damagePins(est.damages)} highlight={part ? [part] : []} onPick={(p) => setPart((cur) => (cur === p ? null : p))} canPick={(p) => est.damages.some((d) => d.part === p)} label="견적 부위" />
                <MethodLegend noSeverity />
              </div>
              <div className="space-y-2 landscape:w-1/2">
                {groups.map((g) => (
                  <section key={g.d?.id ?? "etc"} className={`rounded-xl border-2 p-2 ${g.d && part === g.d.part ? "border-[var(--accent)]" : "border-[var(--line)]"}`} onClick={() => g.d && setPart(g.d.part)}>
                    <b className="flex items-center gap-1.5">
                      {g.d && <span className="size-3 rounded-sm" style={{ background: methodColor(g.d.method) }} />}
                      {g.d ? `${g.d.seq}. ${partName(g.d.part)}${g.d.subPart ? ` ${g.d.subPart}` : ""}` : "기타"}
                    </b>
                    <ul className="mt-1 space-y-0.5 text-sm">
                      {g.lines.map((l, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="w-10 shrink-0 text-[var(--muted)]">{l.no}</span>
                          <span>{l.name}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
                {est.reqs.length > 0 && (
                  <section className="rounded-xl border border-[var(--line)] p-2 text-sm">
                    <b>요청 문장</b>
                    <ul className="mt-1 space-y-0.5">
                      {est.reqs.map((r) => (
                        <li key={r.no}>
                          <span className="mr-1 text-[var(--accent)]">요{r.no}</span>
                          {r.text}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
