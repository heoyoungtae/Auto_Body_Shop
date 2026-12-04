"use client";
// 결과보고서 내용 팝업창(대표 2026-12-05 "팝업창을 띄우는 것이 낫지 않을까"): 칩을 누르면 화면 가운데 창, 바깥·Esc·× 로 닫는다. 사진도 창 안에서
import { useRef, useState, type ReactNode } from "react";
import type { ResultItem } from "@/modules/partner/techbay";

/** 사진은 우리 서버(/api/techbay-media)를 거쳐 창 안에서 본다(대표 2026-12-05 "앱 링크로 보면 안 되는데"). 작은 그림을 누르면 크게 */
export function ReportDialog({ chip, title, items, orderId }: { chip: ReactNode; title: string; items: ResultItem[]; orderId: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [big, setBig] = useState<{ src: string; video: boolean } | null>(null);
  const isVideo = (u: string) => /video_url|\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);
  const src = (i: number, p: number) => `/api/techbay-media/${orderId}/${i}/${p}`;
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} title="눌러서 결과보고서 내용 보기" className="cursor-pointer">
        {chip}
      </button>
      <dialog
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) {
            setBig(null);
            ref.current?.close();
          }
        }}
        className="m-auto w-[40rem] max-w-[94vw] rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0 text-sm text-[var(--text)] shadow-[var(--shadow)] backdrop:bg-black/50"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-3 py-2">
          <b>결과보고서 · {title}</b>
          <button type="button" onClick={() => { setBig(null); ref.current?.close(); }} aria-label="닫기" className="h-7 w-7 rounded-md text-lg leading-none hover:bg-[var(--surface-2)]">
            ×
          </button>
        </div>
        {big && (
          <button type="button" onClick={() => setBig(null)} title="눌러서 목록으로" className="block w-full bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {big.video ? (
              <video src={big.src} controls autoPlay className="mx-auto max-h-[70vh]" onClick={(e) => e.stopPropagation()} />
            ) : (
              <img src={big.src} alt="결과 사진 크게" className="mx-auto max-h-[70vh] object-contain" />
            )}
          </button>
        )}
        <ul className={`max-h-[70vh] divide-y divide-[var(--line)] overflow-y-auto px-3 ${big ? "hidden" : ""}`}>
          {items.map((it, i) => (
            <li key={i} className="flex gap-3 py-2">
              <span className={`w-16 shrink-0 font-medium ${/부품|불가/.test(it.result) ? "text-[var(--warn)]" : it.result ? "text-[var(--ok)]" : "text-[var(--muted)]"}`}>{it.result || "결과 없음"}</span>
              <span className="min-w-0 flex-1">
                {it.type && <span className="text-[var(--muted)]">[{it.type}] </span>}
                {it.content || "-"}
                {it.memo && <span className="block text-xs text-[var(--muted)]">메모: {it.memo}</span>}
              </span>
              {it.photos > 0 && !it.urls?.length && <span className="shrink-0 text-xs text-[var(--muted)]">사진 {it.photos}(못 읽음)</span>}
              {it.urls && it.urls.length > 0 && (
                <span className="flex max-w-[11rem] shrink-0 flex-wrap justify-end gap-1">
                  {it.urls.map((u, p) => (
                    <button key={p} type="button" onClick={() => setBig({ src: src(i, p), video: isVideo(u) })} title="크게 보기" className="h-12 w-12 overflow-hidden rounded border border-[var(--line)]">
                      {isVideo(u) ? (
                        <span className="flex h-full w-full items-center justify-center text-lg">▶</span>
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={src(i, p)} alt={`결과 사진 ${p + 1}`} loading="lazy" className="h-full w-full object-cover" />
                      )}
                    </button>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      </dialog>
    </>
  );
}
