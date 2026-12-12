"use client";
// 차량번호 → 견적 항목 창(대표 2026-12-10, 시안 8번 그대로): 차 그림(수리 방법 색)은 우리 앱 견적과 같게, 항목별 번호·요N·부위·방법·견적 줄, 테크베이 요청 문장.
// 금액·공정·지금 작업은 보이지 않는다. 머리에 색상 코드·이름·코트·광·색 종류. 가로 화면은 그림 왼쪽·항목 오른쪽, 세로는 그림 위·항목 아래.
// 창 높이는 내용에 맞추고, × 또는 창 밖을 누르면 닫힘. 항목을 누르면 그림의 그 부위가 깜빡임
import { useEffect, useState } from "react";
import { useBackClose } from "@/app/_back-close";
import type { TabletEstimate } from "@/modules/repair/tablet-estimate";
import { partName } from "@/modules/repair/rules";
import { shortModel } from "@/modules/repair/tablet-rules";
import { methodChoices, methodName, methodRenamed, type BaseMethod } from "@/modules/repair/method-reg";
import { reqTag } from "@/modules/repair/item-link";
import { CarMap } from "../../repairs/car-map";
import { damageFills, damagePins, methodColor } from "../../repairs/damage-map";
import { estimateLoadAction } from "./actions";

const SHORT: Record<BaseMethod, string> = {
  partial: "부분 판금+도장",
  paint: "도장만",
  replace: "교환+도장",
  detach: "탈부착",
  outsource: "외주 진단 후 결정",
  none: "수리 안 함",
};
/** 기본 방법은 짧은 이름, 설정에서 이름을 고쳤거나 더한 방법은 그 이름 */
const shortOf = (m: string) => (m in SHORT && !methodRenamed(m) ? SHORT[m as BaseMethod] : methodName(m));

export function EstimateWindow({ roId, plate, phone = false, onClose }: { roId: string; plate: string; phone?: boolean; onClose: () => void }) {
  const [est, setEst] = useState<TabletEstimate | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [part, setPart] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    void estimateLoadAction(roId, phone).then((r) => (r.ok ? setEst(r.est) : setErr(r.error)));
  }, [roId, phone]);
  useBackClose(true, onClose); // 휴대폰 뒤로 단추 = 창 닫기
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const known = new Set(est?.damages.map((d) => d.id) ?? []);
  const rest = est ? est.lines.filter((l) => !l.damageId || !known.has(l.damageId)) : [];
  const flash = (p: string) => {
    setPart(p);
    setTick((t) => t + 1);
  };
  const head = est && (
    <>
      색상 코드 <b>{est.colorCode || "없음"}</b>
      {est.paint ? ` · ${est.paint}` : ""}
    </>
  );
  const map = (phoneLegend: boolean) =>
    est && (
      <>
        <CarMap
          key={tick}
          plain
          car={est.car}
          fills={damageFills(est.damages)}
          pins={damagePins(est.damages)}
          highlight={part ? [part] : []}
          onPick={(p) => flash(p)}
          canPick={(p) => est.damages.some((d) => d.part === p)}
          label="견적 부위"
        />
        <div className={`flex flex-wrap text-xs text-[var(--muted)] ${phoneLegend ? "gap-x-2.5 gap-y-1" : "gap-x-3.5 gap-y-1.5"}`}>
          {methodChoices().map((m) => (
            <span key={m.key}>
              <i className="mr-1 inline-block size-3 rounded-[3px] align-[-2px]" style={{ background: m.color }} />
              {shortOf(m.key)}
            </span>
          ))}
        </div>
      </>
    );
  // 요N 칸은 업체(테크베이) 요청 번호가 있는 차만(일반 고객 차는 번호 바로 옆에 부위)
  const tags = !!est?.damages.some((d) => reqTag(d.reqNos));
  const cols = tags ? "grid-cols-[28px_40px_1fr]" : "grid-cols-[28px_1fr]";
  const list = est && (
    <>
      <div className="text-xs text-[var(--muted)]">견적 항목 · 누르면 그림의 그 부위가 깜빡임</div>
      {est.damages.map((d) => {
        const lines = est.lines.filter((l) => l.damageId === d.id);
        const tag = reqTag(d.reqNos);
        const c = methodColor(d.method);
        return (
          <button
            type="button"
            key={d.id}
            onClick={() => flash(d.part)}
            className={`grid w-full ${cols} items-start gap-2 border-b border-[var(--line)] py-2.5 text-left ${part === d.part ? "bg-[var(--accent-soft)]" : ""}`}
          >
            <span className="grid size-[26px] place-items-center rounded-full border-2 border-white font-extrabold text-white" style={{ background: c }}>
              {d.seq}
            </span>
            {tags && <span>{tag && <span className="mt-0.5 inline-block rounded-full border border-[var(--line-strong)] px-1.5 text-xs text-[#e6e8eb]">{tag}</span>}</span>}
            <span>
              <span className="block">
                <b className={phone ? "text-[15px]" : "text-[17px]"}>
                  {partName(d.part)}
                  {d.subPart ? ` ${d.subPart}` : ""}
                </b>{" "}
                <span className={`font-bold ${phone ? "text-[13px]" : "text-sm"}`} style={{ color: c }}>
                  {shortOf(d.method)}
                </span>
              </span>
              {lines.map((l, i) => (
                <span key={i} className={`block leading-normal ${phone ? "text-[13px]" : "text-sm"}`}>
                  <span className="tabular-nums text-[var(--muted)]">{l.no}</span> {l.name}
                </span>
              ))}
            </span>
          </button>
        );
      })}
      {rest.length > 0 && (
        <div className={`grid ${cols} items-start gap-2 border-b border-[var(--line)] py-2.5`}>
          <span className="grid size-[26px] place-items-center rounded-full border-2 border-white bg-[#8a949b] text-xs font-extrabold text-white">기</span>
          {tags && <span />}
          <span>
            <b className={`block ${phone ? "text-[15px]" : "text-[17px]"}`}>기타</b>
            {rest.map((l, i) => (
              <span key={i} className={`block leading-normal ${phone ? "text-[13px]" : "text-sm"}`}>
                <span className="tabular-nums text-[var(--muted)]">{l.no}</span> {l.name}
              </span>
            ))}
          </span>
        </div>
      )}
      {est.reqs.length > 0 && (
        <div className="py-2.5 text-sm">
          <span className="text-xs text-[var(--muted)]">테크베이 요청 문장</span>
          <br />
          {est.reqs.map((r) => `요${r.no} ${r.text}`).join(" / ")}
        </div>
      )}
    </>
  );
  // 휴대폰(시안 5번): 창 대신 화면 하나 — ‹ 견적 항목 차량번호 차종, 색상 코드 줄, 차 그림 위·항목 아래
  if (phone)
    return (
      <div className="fixed inset-0 z-[90] flex flex-col bg-[var(--bg)]" style={{ rowGap: 0 }} role="dialog" aria-label={`${plate} 견적 항목`}>
        <style>{`.tb-est .cm-hi{animation:tbBlink .45s ease-in-out 4 alternate}@keyframes tbBlink{from{opacity:1}to{opacity:.15}}`}</style>
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--line)] px-3.5" style={{ background: "#0b0d10" }}>
          <button type="button" onClick={onClose} className="text-[22px] leading-none" aria-label="뒤로">
            ‹
          </button>
          <b className="shrink-0 text-base">견적 항목</b>
          <span className="min-w-0 truncate text-xs text-[var(--muted)]">
            {plate}
            {est?.model ? ` ${shortModel(est.model)}` : ""}
          </span>
        </div>
        <div className="tb-est min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5 pb-8">
          {est && <div className="text-[13px]">{head}</div>}
          {!est && <p className="py-8 text-center text-[var(--muted)]">{err ?? "불러오는 중…"}</p>}
          {est && !est.lines.length && <p className="py-8 text-center text-[var(--muted)]">견적이 아직 없습니다</p>}
          {est && est.lines.length > 0 && (
            <>
              {map(true)}
              <div className="pt-1">{list}</div>
            </>
          )}
        </div>
      </div>
    );
  return (
    <>
      <div className={`fixed inset-x-0 bottom-0 z-[90] bg-black/80 ${phone ? "top-0" : "top-16"}`} onClick={onClose} />
      <div className={`pointer-events-none fixed z-[91] flex items-center ${phone ? "inset-2" : "inset-x-3 bottom-3 top-[72px]"}`}>
        <div
          className="pointer-events-auto flex max-h-full w-full flex-col gap-2 overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-3"
          role="dialog"
          aria-label={`${plate} 견적 항목`}
        >
          <style>{`.tb-est .cm-hi{animation:tbBlink .45s ease-in-out 4 alternate}@keyframes tbBlink{from{opacity:1}to{opacity:.15}}`}</style>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-[22px] font-extrabold">
              {plate}
              {est?.model ? ` · ${est.model}` : ""}
            </span>
            {est && <span className="text-base">{head}</span>}
            <button type="button" onClick={onClose} className="ml-auto grid size-12 place-items-center rounded-[10px] border border-[var(--line-strong)] text-2xl" aria-label="닫기">
              ×
            </button>
          </div>
          {!est && <p className="py-8 text-center text-[var(--muted)]">{err ?? "불러오는 중…"}</p>}
          {est && !est.lines.length && <p className="py-8 text-center text-[var(--muted)]">견적이 아직 없습니다</p>}
          {est && est.lines.length > 0 && (
            <div className="flex min-h-0 flex-col items-start gap-4 overflow-y-auto landscape:flex-row landscape:overflow-hidden">
              <div className="tb-est flex w-full min-w-0 flex-col gap-1.5 landscape:w-auto landscape:flex-[1.7]">{map(false)}</div>
              <div className="w-full min-w-0 self-stretch border-t border-[var(--line)] landscape:flex-1 landscape:overflow-auto landscape:border-l landscape:border-t-0 landscape:pl-4">{list}</div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
