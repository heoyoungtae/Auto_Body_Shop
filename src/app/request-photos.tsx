"use client";
// 상품화 작업 요청서의 요청 사진(대표 2026-12-16): 요청 줄마다 작은 사진, 누르면 창에서 크게(휠·두 손가락 확대, ◀ ▶).
// 사진 아래 검은 띠의 글(위치·손상·크기·개수)은 상품화가 사진에 박아 보낸 것이라 그대로 보인다.
import { useEffect, useRef, useState } from "react";
import { PhotoViewer, type Shot } from "./_photo-viewer";
import type { ReqPhotoGroup } from "@/modules/partner/techbay-req-photos";

export function RequestPhotos({
  groups,
  reqNos,
}: {
  groups: ReqPhotoGroup[];
  /** 요청 줄 번호(요N), groups 와 같은 차례. 없으면 안 붙임 */ reqNos?: (
    | number
    | null
  )[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(0);
  const label = (g: number) =>
    [reqNos?.[g] ? `요${reqNos[g]}` : "", groups[g].content]
      .filter(Boolean)
      .join(" ");
  const shots: Shot[] = groups.flatMap((g, gi) =>
    g.shots.map((s, i) => ({
      src: `/api/files/${s.path}`,
      video: s.video,
      label: `${label(gi)}${g.shots.length > 1 ? ` · ${i + 1}/${g.shots.length}` : ""}`,
    })),
  );
  const starts: number[] = [];
  groups.reduce((acc, g, i) => ((starts[i] = acc), acc + g.shots.length), 0);
  const open = (i: number) => {
    setAt(i);
    ref.current?.showModal();
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!ref.current?.open) return;
      if (e.key === "ArrowRight") setAt((b) => (b + 1) % shots.length);
      if (e.key === "ArrowLeft")
        setAt((b) => (b - 1 + shots.length) % shots.length);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [shots.length]);
  if (!groups.length) return null;
  return (
    <>
      <ul className="space-y-1.5 text-sm">
        {groups.map((g, gi) => (
          <li key={gi} className="flex flex-wrap items-center gap-1.5">
            <span
              className="min-w-0 basis-full truncate sm:basis-auto sm:max-w-[45%]"
              title={label(gi)}
            >
              {label(gi)}
            </span>
            {g.shots.map((s, i) => (
              <button
                key={s.path}
                type="button"
                onClick={() => open(starts[gi] + i)}
                title="눌러서 크게 보기"
                className="relative size-14 shrink-0 overflow-hidden rounded border border-[var(--line)]"
              >
                {s.video ? (
                  <span className="flex size-full items-center justify-center bg-black text-white">
                    ▶
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/files/${s.path}`}
                    alt={label(gi)}
                    loading="lazy"
                    className="size-full object-cover"
                  />
                )}
              </button>
            ))}
          </li>
        ))}
      </ul>
      <dialog
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="m-auto h-[85vh] w-[min(90vw,60rem)] max-h-[95vh] max-w-[98vw] overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0 text-sm text-[var(--text)] shadow-[var(--shadow)] backdrop:bg-black/50 open:flex open:flex-col"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2">
          <b className="truncate">
            {shots[at]?.label}{" "}
            <span className="font-normal text-[var(--muted)]">
              ({at + 1}/{shots.length}) · 요청 사진
            </span>
          </b>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="닫기"
            className="h-7 w-7 rounded-md text-lg leading-none hover:bg-[var(--surface-2)]"
          >
            ×
          </button>
        </div>
        {shots[at] && <PhotoViewer shots={shots} at={at} go={setAt} />}
      </dialog>
    </>
  );
}
