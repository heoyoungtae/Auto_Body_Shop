"use client";
// 접수 건 예상 견적 창(대표 2026-12-07 "접수 건 임시전표를 누르면 미리보기 견적"): 임시 번호를 누르면 화면 가운데 창, 바깥·Esc·× 로 닫는다.
// 내용(예상 견적 표)은 서버가 그려서 children 으로 넘긴다. 저장하지 않는다
import { useRef, type ReactNode } from "react";

export function PreviewDialog({ trigger, title, hint, children }: { trigger: ReactNode; title: string; hint: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} title={hint} className="cursor-pointer text-left text-[var(--accent)] hover:underline">
        {trigger}
      </button>
      <dialog
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="m-auto max-h-[90vh] w-[min(94vw,48rem)] overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0 text-sm text-[var(--text)] shadow-[var(--shadow)] backdrop:bg-black/50 open:flex open:flex-col"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2">
          <b className="truncate">예상 견적 · {title}</b>
          <button type="button" onClick={() => ref.current?.close()} aria-label="닫기" className="h-7 w-7 rounded-md text-lg leading-none hover:bg-[var(--surface-2)]">
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-4 py-3">{children}</div>
      </dialog>
    </>
  );
}
