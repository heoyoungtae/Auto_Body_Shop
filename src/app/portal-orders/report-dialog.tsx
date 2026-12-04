"use client";
// 결과보고서 내용 팝업창(대표 2026-12-05 "팝업창을 띄우는 것이 낫지 않을까"): 칩을 누르면 화면 가운데 창, 바깥·Esc·× 로 닫는다
import { useRef, type ReactNode } from "react";
import type { ResultItem } from "@/modules/partner/techbay";

export function ReportDialog({ chip, title, items, url }: { chip: ReactNode; title: string; items: ResultItem[]; url: string | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} title="눌러서 결과보고서 내용 보기" className="cursor-pointer">
        {chip}
      </button>
      <dialog
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="m-auto w-[32rem] max-w-[92vw] rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0 text-sm text-[var(--text)] shadow-[var(--shadow)] backdrop:bg-black/50"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-3 py-2">
          <b>결과보고서 · {title}</b>
          <button type="button" onClick={() => ref.current?.close()} aria-label="닫기" className="h-7 w-7 rounded-md text-lg leading-none hover:bg-[var(--surface-2)]">
            ×
          </button>
        </div>
        <ul className="max-h-[70vh] divide-y divide-[var(--line)] overflow-y-auto px-3">
          {items.map((it, i) => (
            <li key={i} className="flex gap-3 py-2">
              <span className={`w-16 shrink-0 font-medium ${/부품|불가/.test(it.result) ? "text-[var(--warn)]" : it.result ? "text-[var(--ok)]" : "text-[var(--muted)]"}`}>{it.result || "결과 없음"}</span>
              <span className="min-w-0 flex-1">
                {it.type && <span className="text-[var(--muted)]">[{it.type}] </span>}
                {it.content || "-"}
                {it.memo && <span className="block text-xs text-[var(--muted)]">메모: {it.memo}</span>}
              </span>
              {it.photos > 0 && <span className="shrink-0 text-xs text-[var(--muted)]">사진 {it.photos}</span>}
            </li>
          ))}
        </ul>
        {url && (
          <div className="border-t border-[var(--line)] px-3 py-2 text-xs">
            <a href={url} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] hover:underline">
              상품화 앱에서 사진 보기 ↗
            </a>
          </div>
        )}
      </dialog>
    </>
  );
}
