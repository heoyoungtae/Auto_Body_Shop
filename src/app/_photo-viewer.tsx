"use client";
// 사진 크게 보기(공용): 키보드 ← → 앞·다음, 휠·두 손가락 확대, 끌어 옮기기, 더블클릭 2배↔맞춤, 원본 크기, 새 탭, 아래 작은 사진 줄(확대 도구는 그 줄 오른쪽).
// 업체 주문 결과보고서 창(대표 2026-12-10)과 작업 보드·태블릿·휴대폰 결과보고서 창(대표 2026-12-15 "확대/축소가 안되나?")이 함께 쓴다.
import { useEffect, useRef, useState } from "react";

export type Shot = { src: string; video: boolean; label: string };

const MIN = 1;
const MAX = 8;
const clamp = (s: number) => Math.min(MAX, Math.max(MIN, s));

/** 사진 크게 보기: 휠·두 손가락 확대, 끌어 옮기기, 더블클릭 2배↔맞춤, 원본 크기, 새 탭, 아래 작은 사진 줄 */
export function PhotoViewer({ shots, at, go, large = false, keys = true }: { shots: Shot[]; at: number; go: (i: number) => void; /** 태블릿·휴대폰: 앞·뒤 단추를 크게 */ large?: boolean; /** 키보드 ← → 로 넘기기(위에 확인 창이 떠 있으면 false) */ keys?: boolean }) {
  const shot = shots[at];
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number } | null>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  // 다른 사진으로 넘기면 맞춤으로
  useEffect(() => {
    setZ({ s: 1, x: 0, y: 0 });
    strip.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [at]);
  // 키보드 ← → = 앞·다음 사진(대표 2026-12-17). 닫힌 창 안에 그려져 있을 때(보이지 않음)·글 입력 중·동영상 조작 중엔 그대로 둔다
  useEffect(() => {
    if (!keys || shots.length < 2) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!box.current?.getClientRects().length) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input,textarea,select,video,[contenteditable='true']")) return;
      e.preventDefault();
      go(e.key === "ArrowRight" ? (at + 1) % shots.length : (at - 1 + shots.length) % shots.length);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [keys, at, shots.length, go]);
  // 휠 확대(브라우저 화면 스크롤을 막아야 해서 passive:false)
  useEffect(() => {
    const el = box.current;
    if (!el || shot.video) return;
    const w = (e: WheelEvent) => {
      e.preventDefault();
      setZ((o) => {
        const s = clamp(o.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2));
        return s === 1 ? { s, x: 0, y: 0 } : { s, x: (o.x * s) / o.s, y: (o.y * s) / o.s };
      });
    };
    el.addEventListener("wheel", w, { passive: false });
    return () => el.removeEventListener("wheel", w);
  }, [shot.video]);
  const zoomBy = (f: number) => setZ((o) => {
    const s = clamp(o.s * f);
    return s === 1 ? { s, x: 0, y: 0 } : { s, x: (o.x * s) / o.s, y: (o.y * s) / o.s };
  });
  // 원본 크기 = 사진 실제 화소 1:1(창에 맞춘 크기 대비 배율)
  const natural = () => {
    const el = img.current;
    if (!el || !el.clientWidth) return;
    setZ({ s: clamp(el.naturalWidth / el.clientWidth), x: 0, y: 0 });
  };
  const dist = () => {
    const [a, b] = [...pts.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const nav = large ? "grid size-14 place-items-center rounded-full text-3xl" : "h-12 w-10 rounded-md text-2xl";
  const ib = "grid h-8 min-w-8 place-items-center rounded-full bg-white/15 px-1.5 text-sm text-white hover:bg-white/30 disabled:opacity-40";
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-black">
      <div
        ref={box}
        className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden select-none"
        onPointerDown={(e) => {
          if (shot.video || (e.target as HTMLElement).closest("button,a")) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pts.current.size === 2) {
            pinch.current = { d: dist(), s: z.s };
            drag.current = null;
          } else if (pts.current.size === 1) drag.current = { x: e.clientX, y: e.clientY, ox: z.x, oy: z.y };
        }}
        onPointerMove={(e) => {
          if (!pts.current.has(e.pointerId)) return;
          pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const p = pinch.current;
          if (p && pts.current.size === 2) {
            const s = clamp((p.s * dist()) / (p.d || 1));
            setZ((o) => (s === 1 ? { s, x: 0, y: 0 } : { s, x: (o.x * s) / o.s, y: (o.y * s) / o.s }));
          } else if (drag.current && z.s > 1) {
            const d = drag.current;
            setZ((o) => ({ ...o, x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }));
          }
        }}
        onPointerUp={(e) => {
          pts.current.delete(e.pointerId);
          if (pts.current.size < 2) pinch.current = null;
          if (pts.current.size === 0) drag.current = null;
        }}
        onPointerCancel={(e) => {
          pts.current.delete(e.pointerId);
          pinch.current = null;
          drag.current = null;
        }}
        onDoubleClick={(e) => {
          if (shot.video || (e.target as HTMLElement).closest("button,a")) return;
          setZ((o) => (o.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2, x: 0, y: 0 }));
        }}
      >
        {shot.video ? (
          <video key={shot.src} src={shot.src} controls autoPlay className="max-h-full max-w-full" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            ref={img}
            key={shot.src}
            src={shot.src}
            alt={shot.label}
            draggable={false}
            style={{ transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})`, cursor: z.s > 1 ? "grab" : "zoom-in" }}
            className="max-h-full max-w-full object-contain"
          />
        )}
        {shots.length > 1 && (
          <>
            <button type="button" aria-label="앞 사진" onClick={() => go((at - 1 + shots.length) % shots.length)} className={`absolute left-2 top-1/2 -translate-y-1/2 bg-black/50 text-white hover:bg-black/70 ${nav}`}>
              ‹
            </button>
            <button type="button" aria-label="다음 사진" onClick={() => go((at + 1) % shots.length)} className={`absolute right-2 top-1/2 -translate-y-1/2 bg-black/50 text-white hover:bg-black/70 ${nav}`}>
              ›
            </button>
          </>
        )}
      </div>
      {/* 아래 줄: 왼쪽 작은 사진(많으면 옆으로 밀림), 오른쪽 확대 도구. 도구를 사진 위에 띄우면 상품화가 사진 아래 박아 보낸 글씨를 가려서 사진 밖으로 뺌(대표 2026-12-16) */}
      {(shots.length > 1 || !shot.video) && (
        <div className="flex shrink-0 items-center gap-1 bg-black p-1.5">
          <div ref={strip} className="flex min-w-0 flex-1 gap-1 overflow-x-auto p-0.5">
            {shots.length > 1 &&
              shots.map((s, i) => (
                <button key={i} type="button" data-i={i} onClick={() => go(i)} title={s.label} className={`h-12 w-12 shrink-0 overflow-hidden rounded ${i === at ? "outline-2 outline-white" : "opacity-50 hover:opacity-90"}`}>
                  {s.video ? (
                    <span className="flex h-full w-full items-center justify-center bg-neutral-800 text-white">▶</span>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={s.src} alt="" loading="lazy" className="h-full w-full object-cover" />
                  )}
                </button>
              ))}
          </div>
          {!shot.video && (
            <div className="flex shrink-0 items-center gap-1 border-l border-white/20 pl-1.5" title="휠·두 손가락으로 확대, 끌어서 옮기기, 더블클릭 = 2배 ↔ 맞춤">
              {/* 휴대폰(좁은 화면)은 두 손가락 확대가 되니 −·배율·+ 를 빼고 작은 사진 자리를 넓힘 */}
              <span className="hidden items-center gap-1 sm:flex">
                <button type="button" aria-label="작게" title="작게" onClick={() => zoomBy(1 / 1.25)} disabled={z.s <= MIN} className={ib}>
                  −
                </button>
                <span className="w-11 text-center text-xs text-white tabular-nums">{Math.round(z.s * 100)}%</span>
                <button type="button" aria-label="크게" title="크게" onClick={() => zoomBy(1.25)} disabled={z.s >= MAX} className={ib}>
                  +
                </button>
              </span>
              <button type="button" aria-label="창에 맞춤" title="창에 맞춤" onClick={() => setZ({ s: 1, x: 0, y: 0 })} className={ib}>
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                  <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
                </svg>
              </button>
              <button type="button" aria-label="원본 크기" title="원본 크기(1:1)" onClick={natural} className={`${ib} text-[11px] font-semibold`}>
                1:1
              </button>
              <a href={shot.src} target="_blank" rel="noopener" aria-label="새 탭" title="새 탭에서 열기" className={`${ib} inline-flex items-center justify-center`}>
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                  <path d="M9 2h5v5M14 2 7 9M12 10v4H2V4h4" />
                </svg>
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
