"use client";
import { Plate } from "@/app/_plate";
// 차량번호 → 견적 항목 창(대표 2026-12-10, 시안 8번 그대로): 차 그림(수리 방법 색)은 우리 앱 견적과 같게, 항목별 번호·요N·부위·방법·견적 줄, 테크베이 요청 문장.
// 금액·공정·지금 작업은 보이지 않는다. 머리에 색상 코드·이름·코트·광·색 종류. 가로 화면은 그림 왼쪽·항목 오른쪽, 세로는 그림 위·항목 아래.
// 창 높이는 내용에 맞추고, × 또는 창 밖을 누르면 닫힘. 항목을 누르면 그림의 그 부위가 깜빡임
import { useEffect, useState } from "react";
import { useBackClose } from "@/app/_back-close";
import type { TabletEstimate } from "@/modules/repair/tablet-estimate";
import { partName } from "@/modules/repair/rules";
import { shortModel } from "@/modules/repair/tablet-rules";
import { reqTag } from "@/modules/repair/item-link";
import { CarMap } from "../../repairs/car-map";
import { damageFills, damagePins, DamageNo, MethodLegend, WorksText } from "../../repairs/damage-map";
import { estimateLoadAction } from "./actions";


/** 그림(수리 방법 색)·견적 항목·테크베이 요청 문장. 항목을 누르면 그림의 그 부위가 깜빡임. 공정 관리 화면도 이것을 씀(대표 2026-12-15 "이미지 스타일은 이 그림처럼") */
export function EstimateBody({ est, phone = false, layout }: { est: TabletEstimate; phone?: boolean; layout: "phone" | "window" | "inline" }) {
  const [part, setPart] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const known = new Set(est.damages.map((d) => d.id));
  const rest = est.lines.filter((l) => !l.damageId || !known.has(l.damageId));
  const flash = (p: string) => {
    setPart(p);
    setTick((t) => t + 1);
  };
  const map = (
    <>
      <CarMap
        key={tick}
        plain
        car={est.car}
        fills={damageFills(est.damages, false, false, est.subs)}
        pins={damagePins(est.damages, est.subs)}
        highlight={part ? [part] : []}
        onPick={(p) => flash(p)}
        canPick={(p) => est.damages.some((d) => d.part === p)}
        label="견적 부위"
      />
      <MethodLegend noSeverity />
    </>
  );
  // 요N 칸은 업체(테크베이) 요청 번호가 있는 차만(일반 고객 차는 번호 바로 옆에 부위)
  const tags = est.damages.some((d) => reqTag(d.reqNos));
  const cols = tags ? "grid-cols-[28px_40px_1fr]" : "grid-cols-[28px_1fr]";
  const list = (
    <>
      <div className="text-xs text-[var(--muted)]">견적 항목 · 누르면 그림의 그 부위가 깜빡임</div>
      {est.damages.map((d) => {
        const lines = est.lines.filter((l) => l.damageId === d.id);
        const tag = reqTag(d.reqNos);
        return (
          <button
            type="button"
            key={d.id}
            onClick={() => flash(d.part)}
            className={`grid w-full ${cols} items-start gap-2 border-b border-[var(--line)] py-2.5 text-left ${part === d.part ? "bg-[var(--accent-soft)]" : ""}`}
          >
            <DamageNo d={d} seq={d.seq} size={30} sub={est.subs?.[d.id]} />
            {tags && <span>{tag && <span className="mt-0.5 inline-block rounded-full border border-[var(--line-strong)] px-1.5 text-xs text-[#e6e8eb]">{tag}</span>}</span>}
            <span>
              <span className="block">
                <b className={phone ? "text-[15px]" : "text-[17px]"}>
                  {partName(d.part)}
                  {d.subPart ? ` ${d.subPart}` : ""}
                </b>{" "}
                <WorksText d={d} sub={est.subs?.[d.id]} className={`font-bold ${phone ? "text-[13px]" : "text-sm"}`} />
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
  const blink = <style>{`.tb-est .cm-hi{animation:tbBlink .45s ease-in-out 4 alternate}@keyframes tbBlink{from{opacity:1}to{opacity:.15}}`}</style>;
  if (!est.lines.length) return <p className="py-8 text-center text-[var(--muted)]">견적이 아직 없습니다</p>;
  if (layout === "phone")
    return (
      <>
        {blink}
        <div className="tb-est">{map}</div>
        <div className="pt-1">{list}</div>
      </>
    );
  // 창: 가로 화면은 그림 왼쪽·항목 오른쪽. 공정 관리 화면(inline): 넓으면 그림 왼쪽·항목 오른쪽
  const row = layout === "window" ? "landscape:flex-row landscape:overflow-hidden" : "lg:flex-row";
  const side = layout === "window" ? "landscape:w-auto landscape:flex-[1.7]" : "lg:w-auto lg:flex-[1.7]";
  const right = layout === "window" ? "landscape:flex-1 landscape:overflow-auto landscape:border-l landscape:border-t-0 landscape:pl-4" : "lg:flex-1 lg:border-l lg:border-t-0 lg:pl-4";
  return (
    <div className={`flex min-h-0 flex-col items-start gap-4 ${layout === "window" ? "overflow-y-auto" : ""} ${row}`}>
      {blink}
      <div className={`tb-est flex w-full min-w-0 flex-col gap-1.5 ${side}`}>{map}</div>
      <div className={`w-full min-w-0 self-stretch border-t border-[var(--line)] ${right}`}>{list}</div>
    </div>
  );
}

/** 머리 한 줄: 색상 코드·도장 정보 */
export function EstimateHead({ est }: { est: TabletEstimate }) {
  return (
    <>
      색상 코드 <b>{est.colorCode || "없음"}</b>
      {est.paint ? ` · ${est.paint}` : ""}
    </>
  );
}

export function EstimateWindow({ roId, plate, phone = false, onClose }: { roId: string; plate: string; phone?: boolean; onClose: () => void }) {
  const [est, setEst] = useState<TabletEstimate | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void estimateLoadAction(roId, phone).then((r) => (r.ok ? setEst(r.est) : setErr(r.error)));
  }, [roId, phone]);
  useBackClose(true, onClose); // 휴대폰 뒤로 단추 = 창 닫기
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const head = est && <EstimateHead est={est} />;
  // 휴대폰(시안 5번): 창 대신 화면 하나 — ‹ 견적 항목 차량번호 차종, 색상 코드 줄, 차 그림 위·항목 아래
  if (phone)
    return (
      <div className="fixed inset-0 z-[90] flex flex-col bg-[var(--bg)]" style={{ rowGap: 0 }} role="dialog" aria-label={`${plate} 견적 항목`}>
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--line)] px-3.5" style={{ background: "#0b0d10" }}>
          <button type="button" onClick={onClose} className="text-[22px] leading-none" aria-label="뒤로">
            ‹
          </button>
          <b className="shrink-0 text-base">견적 항목</b>
          <span className="min-w-0 truncate text-xs text-[var(--muted)]">
            <Plate v={plate} />
            {est?.model ? ` ${shortModel(est.model)}` : ""}
          </span>
        </div>
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5 pb-8">
          {est && <div className="text-[13px]">{head}</div>}
          {!est && <p className="py-8 text-center text-[var(--muted)]">{err ?? "불러오는 중…"}</p>}
          {est && <EstimateBody est={est} phone layout="phone" />}
        </div>
      </div>
    );
  return (
    <>
      <div className="fixed inset-x-0 bottom-0 top-16 z-[90] bg-black/80" onClick={onClose} />
      <div className="pointer-events-none fixed inset-x-3 bottom-3 top-[72px] z-[91] flex items-center">
        <div
          className="pointer-events-auto flex max-h-full w-full flex-col gap-2 overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-3"
          role="dialog"
          aria-label={`${plate} 견적 항목`}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-[22px] font-extrabold">
              <Plate v={plate} />
              {est?.model ? ` · ${est.model}` : ""}
            </span>
            {est && <span className="text-base">{head}</span>}
            <button type="button" onClick={onClose} className="ml-auto grid size-12 place-items-center rounded-[10px] border border-[var(--line-strong)] text-2xl" aria-label="닫기">
              ×
            </button>
          </div>
          {!est && <p className="py-8 text-center text-[var(--muted)]">{err ?? "불러오는 중…"}</p>}
          {est && <EstimateBody est={est} layout="window" />}
        </div>
      </div>
    </>
  );
}
