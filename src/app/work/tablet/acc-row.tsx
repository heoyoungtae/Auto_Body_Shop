"use client";
// 결과보고서 '교환/판금'(대표 2026-12-14, 테크베이 요청): 상품화 앱과 같은 15곳을 우리 차 그림에 동그라미로.
// 처음 값은 진단 줄 작업 체크에서(교환 = X, 판금 = W, 도장만·탈부착만은 없음). 부위를 누르면 아래에 교환·판금·없음 단추.
// 저장 단추와 같이 저장되어 상품화 앱 결과보고서의 교환/판금 칸으로 간다(선택 칸이라 비어도 막지 않음).
import { useState } from "react";
import { ACC_COLOR, ACC_LABEL, ACC_PARTS, ACC_REPAIRS, ACC_SIGN, accDiff, accDiffText, accSame, accToggle, type AccMark, type AccRepair } from "@/modules/repair/accident-repairs";
import { AccCar } from "./acc-car";
import type { BodyType } from "@/modules/repair/body-map";

const FROM_LABEL = { saved: "저장한 값", suggest: "진단에서 채움", none: "" } as const;

/** sp = 상품화 앱 지금 값, done = 상품화 완료(우리 앱에서 더 못 보냄) */
export function AccRow({ list, from, suggested, sp, done, off, locked, small, body, color, onChange }: { list: AccMark[]; from: keyof typeof FROM_LABEL; suggested: AccMark[]; sp: AccMark[]; done: boolean; off?: boolean; locked: boolean; small?: boolean; body?: BodyType; color?: string; onChange: (l: AccMark[]) => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const markOf = (sp: string) => list.find((m) => m.part === sp)?.repair ?? null;
  const picked = ACC_PARTS.find((p) => p.sp === pick);
  const changed = from === "suggest" ? !accSame(list, suggested) : false;
  const count = (r: AccRepair) => list.filter((m) => m.repair === r).length;
  // 상품화 앱과 다른 부위(대표 2026-12-14 "잘못되어 있으면 확인하고 수정할 수 있게 경고")
  // 상품화 앱에 아무 표시도 없으면 다르다고 알리지 않는다(대표 2026-12-14)
  const diff = sp.length ? accDiff(list, sp) : [];
  return (
    <section className={`rounded-xl ${small ? "p-2.5" : "p-3"} ${off ? "opacity-45" : ""}`} style={{ border: "1px solid var(--line)" }} aria-label="교환/판금" aria-disabled={off || undefined}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <b className="text-base">교환/판금</b>
        <span className="text-xs text-[var(--muted)]">(선택)</span>
        {off ? (
          <span className="text-sm text-[var(--muted)]">해당 없음(판금/도색 요청이 없는 주문)</span>
        ) : list.length > 0 ? (
          <span className="text-sm">
            {ACC_REPAIRS.filter(count).map((r) => (
              <span key={r} className="mr-2 inline-flex items-center gap-1">
                <Sign r={r} /> {ACC_LABEL[r]} {count(r)}
              </span>
            ))}
          </span>
        ) : (
          <span className="text-sm text-[var(--muted)]">체크 없음</span>
        )}
        <span className="flex-1" />
        {from !== "none" && (
          <span className="rounded-full border border-[var(--line)] px-2 py-0.5 text-xs text-[var(--muted)]">
            {changed ? "진단에서 채운 뒤 고침" : FROM_LABEL[from]}
          </span>
        )}
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <AccCar marks={list} picked={pick} locked={locked} onPick={setPick} body={body} color={color} diff={new Set(diff.map((d) => d.part))} />
      </div>
      {diff.length > 0 && (
        <p className="mt-2 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "#f76b15", background: "color-mix(in srgb, #f76b15 10%, transparent)" }} role="alert">
          ⚠ 상품화 앱과 다릅니다(점선): {accDiffText(diff)}.{" "}
          {done ? "상품화 완료된 차라 우리 앱에서 보낼 수 없습니다. 상품화 앱에서 확인해 고쳐 주세요." : "맞는지 확인하고 저장하면 상품화 앱을 우리 값으로 고칩니다."}
        </p>
      )}
      {picked && !locked && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--line-strong)] bg-[var(--surface-2)] px-3 py-2" role="radiogroup" aria-label={`${picked.label} 교환/판금`}>
          <b className="mr-1">{picked.label}</b>
          {ACC_REPAIRS.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={markOf(picked.sp) === r} onClick={() => onChange(accToggle(list, picked.sp, r))} className="inline-flex h-11 items-center gap-1.5 rounded-lg border px-3 text-base" style={markOf(picked.sp) === r ? { borderColor: ACC_COLOR[r], background: "var(--surface)", fontWeight: 700 } : { borderColor: "var(--line-strong)" }}>
              <Sign r={r} /> {ACC_LABEL[r]}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={!markOf(picked.sp)} onClick={() => onChange(accToggle(list, picked.sp, null))} className="h-11 rounded-lg border px-3 text-base" style={!markOf(picked.sp) ? { borderColor: "var(--accent)", fontWeight: 700 } : { borderColor: "var(--line-strong)" }}>
            없음
          </button>
          <span className="flex-1" />
          <button type="button" onClick={() => setPick(null)} className="grid size-11 place-items-center rounded-lg border border-[var(--line)] text-xl" aria-label="닫기">
            ×
          </button>
        </div>
      )}
    </section>
  );
}

function Sign({ r }: { r: AccRepair }) {
  return (
    <span className="inline-grid size-5 place-items-center rounded-full text-[11px] font-extrabold text-white" style={{ background: ACC_COLOR[r] }}>
      {ACC_SIGN[r]}
    </span>
  );
}
