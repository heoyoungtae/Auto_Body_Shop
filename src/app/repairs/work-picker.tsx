"use client";
// 진단 줄 '할 작업' 체크(대표 2026-12-12 수리 방법 → 작업 체크 조합). 탈부착·판금·교환·도장(한판)·부분 도장을 골라 잇고,
// 외주 진단·수리 안 함은 작업과 섞지 않는 결정이다. 아무것도 안 고르면 기준표 제안대로 저장한다.
// 견적이 생긴 뒤에는 견적 줄이 기준이라, 견적에서 줄을 더하거나 지우면 여기 체크가 저절로 따라간다.
import { useId, useState } from "react";
import type { roDamage } from "@/db/schema";
import { methodChoices, methodName, workDefsNow } from "@/modules/repair/method-reg";
import { TECHBAY_METHOD_REASON } from "@/modules/repair/rules";
import { decisionOf, pieColors, type Work, worksFromMethod, worksOf } from "@/modules/repair/works";
import { smallPartOf } from "@/modules/repair/estimate-rules";
import { Shell } from "../_input";
import { PinPie } from "./car-map";

type Damage = typeof roDamage.$inferSelect;
const LABEL: Partial<Record<Work, string>> = { paint: "도장(한판)" };

export function WorkPicker({ d }: { d?: Damage }) {
  const id = useId();
  const defs = workDefsNow();
  const dec0 = d ? decisionOf(d) : null;
  const [works, setWorks] = useState<Work[]>(d && !dec0 ? worksOf(d, !!smallPartOf(d.subPart)) : []);
  const [dec, setDec] = useState<string>(dec0 ?? "");
  const decisions = methodChoices(dec0 ?? undefined).filter((m) => m.key === "outsource" || m.key === "none");
  const toggle = (w: Work, on: boolean) => {
    setDec("");
    setWorks((cur) => {
      let next = on ? [...cur, w] : cur.filter((x) => x !== w);
      // 도장(한판)과 부분 도장은 둘 중 하나
      if (on && w === "paint") next = next.filter((x) => x !== "spot");
      if (on && w === "spot") next = next.filter((x) => x !== "paint");
      return next;
    });
  };
  return (
    <Shell id={id} helpKey="dmg.works">
      <input type="hidden" name="worksField" value="1" />
      <input type="hidden" name="decision" value={dec} />
      <div id={id} role="group" className="flex flex-wrap items-center gap-1.5">
        {defs
          .filter((w) => w.on || works.includes(w.key))
          .map((w) => {
            const on = works.includes(w.key);
            return (
              <label key={w.key} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 ${on ? "font-bold text-white" : "font-medium"}`} style={on ? { borderColor: w.color, background: w.color } : { borderColor: "var(--line-strong)" }}>
                <input data-assist="group" type="checkbox" name="works" value={w.key} checked={on} onChange={(e) => toggle(w.key, e.target.checked)} className="size-4" />
                {LABEL[w.key] && w.name === "도장" ? LABEL[w.key] : w.name}
              </label>
            );
          })}
        {decisions.length > 0 && <span className="mx-1 text-[var(--muted)]">|</span>}
        {decisions.map((m) => (
          <label key={m.key} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 ${dec === m.key ? "border-[var(--accent)] bg-[var(--accent-soft)] font-bold" : "border-[var(--line-strong)]"}`}>
            {/* 결정은 둘 중 하나(동그라미). 다시 누르면 풀린다 */}
            <input
              data-assist="group"
              type="radio"
              name={`${id}-dec`}
              checked={dec === m.key}
              onChange={() => {}}
              onClick={() => {
                const next = dec === m.key ? "" : m.key;
                setDec(next);
                if (next) setWorks([]);
              }}
              className="size-4"
            />
            {m.name}
          </label>
        ))}
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-[var(--muted)]">딱지</dt>
        <dd className="flex flex-wrap items-center gap-2">
          {dec ? (
            <b>{methodName(dec)}</b>
          ) : works.length ? (
            <>
              <svg width={34} height={34} viewBox="-15 -15 30 30" aria-hidden className="shrink-0">
                <PinPie id={`${id}-pie`} shape={works.length === 1 && works[0] === "spot" ? "diamond" : "circle"} colors={pieColors(works, defs)} text={d ? String(d.seq) : ""} />
              </svg>
              <b>
                {works.map((w, i) => (
                  <span key={w}>
                    {i > 0 && "·"}
                    <span style={{ color: defs.find((x) => x.key === w)?.color }}>{defs.find((x) => x.key === w)?.name ?? w}</span>
                  </span>
                ))}
              </b>
            </>
          ) : (
            <span className="text-[var(--muted)]">아무것도 고르지 않으면 기준표 제안대로 저장합니다</span>
          )}
          {d?.works && d.works.length > 0 && JSON.stringify(worksOf(d)) !== JSON.stringify(worksFromMethod(d, !!smallPartOf(d.subPart))) && <span className="text-xs text-[var(--muted)]">견적 줄에 따라 저절로 맞춰진 작업이 있음</span>}
        </dd>
        {d && (
          <>
            <dt className="text-[var(--muted)]">기준표 제안</dt>
            <dd className="text-[var(--muted)]">
              {methodName(d.suggested)}
              {d.methodReason === TECHBAY_METHOD_REASON && " — 테크베이 요청대로"}
            </dd>
          </>
        )}
      </dl>
      <p className="mt-1 text-xs text-[var(--muted)]">도장(한판)과 부분 도장은 둘 중 하나만. 외주 진단·수리 안 함을 고르면 작업 체크는 비워집니다.</p>
    </Shell>
  );
}
