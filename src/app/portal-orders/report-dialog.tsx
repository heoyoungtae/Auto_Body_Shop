"use client";
// 결과보고서 내용 팝업창(대표 2026-12-05 "팝업창을 띄우는 것이 낫지 않을까"): 칩을 누르면 화면 가운데 창, 바깥·Esc·× 로 닫는다.
// 대표 2026-12-05 "화면 크기에 맞춰 자동 조정, 사이즈 변경, 정렬": 창은 화면의 90%까지 커지고 오른쪽 아래 모서리로 크기를 바꾼다.
// 항목마다 결과·내용·메모 한 줄, 그 아래 사진을 창 폭에 맞춰 왼쪽부터 칸을 채운다. 결과보고서 전체 메모·사진(result.memo·images)은 맨 위
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ResultItem } from "@/modules/partner/techbay";

type Report = { items: ResultItem[]; memo?: string; images?: string[] };
type Shot = { src: string; video: boolean; label: string };
const isVideo = (u: string) => /video_url|\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

/** 사진은 우리 서버(/api/techbay-media)를 거쳐 창 안에서 본다(대표 2026-12-05 "앱 링크로 보면 안 되는데"). 누르면 크게, ◀ ▶·방향키로 넘김 */
export function ReportDialog({ chip, title, report, orderId }: { chip: ReactNode; title: string; report: Report; orderId: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [big, setBig] = useState<number | null>(null);
  const src = (i: number | "all", p: number) => `/api/techbay-media/${orderId}/${i}/${p}`;
  // 넘겨 보기용 사진 줄(전체 사진 → 항목 차례)
  const shots: Shot[] = [
    ...(report.images ?? []).map((u, p) => ({ src: src("all", p), video: isVideo(u), label: `전체 사진 ${p + 1}` })),
    ...report.items.flatMap((it, i) => (it.urls ?? []).map((u, p) => ({ src: src(i, p), video: isVideo(u), label: `${it.content || "항목"} · ${p + 1}/${it.urls!.length}` }))),
  ];
  const close = () => {
    setBig(null);
    ref.current?.close();
  };
  useEffect(() => {
    if (big === null) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setBig((b) => (b === null ? b : (b + 1) % shots.length));
      if (e.key === "ArrowLeft") setBig((b) => (b === null ? b : (b - 1 + shots.length) % shots.length));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [big, shots.length]);
  // 항목마다 넘겨 보기 줄에서 첫 사진 자리
  const starts: number[] = [];
  report.items.reduce((acc, it, i) => ((starts[i] = acc), acc + (it.urls?.length ?? 0)), (report.images ?? []).length);
  const grid = (urls: string[], i: number | "all") => {
    const start = i === "all" ? 0 : starts[i];
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-1.5">
        {urls.map((u, p) => (
          <button key={p} type="button" onClick={() => setBig(start + p)} title="크게 보기" className="aspect-square overflow-hidden rounded border border-[var(--line)] bg-black">
            {isVideo(u) ? (
              <span className="flex h-full w-full items-center justify-center text-2xl text-white">▶</span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src(i, p)} alt={`결과 사진 ${p + 1}`} loading="lazy" className="h-full w-full object-cover" />
            )}
          </button>
        ))}
      </div>
    );
  };
  const tone = (r: string) => (/부품|불가/.test(r) ? "border-[var(--warn)] bg-[var(--warn-soft)]" : r ? "border-[var(--ok)] bg-[var(--ok-soft)]" : "border-dashed border-[var(--line)] text-[var(--muted)]");
  const shot = big === null ? null : shots[big];
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} title="눌러서 결과보고서 내용 보기" className="cursor-pointer">
        {chip}
      </button>
      <dialog
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) close();
        }}
        onClose={() => setBig(null)}
        className="m-auto h-[85vh] w-[min(90vw,72rem)] min-h-[16rem] min-w-[18rem] max-h-[95vh] max-w-[98vw] resize overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0 text-sm text-[var(--text)] shadow-[var(--shadow)] backdrop:bg-black/50 open:flex open:flex-col"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2">
          <b className="truncate">
            결과보고서 · {title}
            {shot && <span className="ml-2 font-normal text-[var(--muted)]">{shot.label} ({big! + 1}/{shots.length})</span>}
          </b>
          <span className="flex items-center gap-1">
            {shot && (
              <button type="button" onClick={() => setBig(null)} className="h-7 rounded-md px-2 text-xs hover:bg-[var(--surface-2)]">
                목록
              </button>
            )}
            <button type="button" onClick={close} aria-label="닫기" className="h-7 w-7 rounded-md text-lg leading-none hover:bg-[var(--surface-2)]">
              ×
            </button>
          </span>
        </div>
        {shot ? (
          <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
            {shot.video ? (
              <video key={shot.src} src={shot.src} controls autoPlay className="max-h-full max-w-full" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shot.src} alt={shot.label} className="max-h-full max-w-full object-contain" />
            )}
            {shots.length > 1 && (
              <>
                <button type="button" aria-label="앞 사진" onClick={() => setBig((big! - 1 + shots.length) % shots.length)} className="absolute left-2 top-1/2 h-12 w-10 -translate-y-1/2 rounded-md bg-black/50 text-2xl text-white hover:bg-black/70">
                  ‹
                </button>
                <button type="button" aria-label="다음 사진" onClick={() => setBig((big! + 1) % shots.length)} className="absolute right-2 top-1/2 h-12 w-10 -translate-y-1/2 rounded-md bg-black/50 text-2xl text-white hover:bg-black/70">
                  ›
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {(report.memo || (report.images ?? []).length > 0) && (
              <section className="space-y-2">
                <p className="text-xs font-medium text-[var(--muted)]">결과보고서 전체</p>
                {report.memo && <p className="whitespace-pre-wrap rounded-md bg-[var(--surface-2)] px-3 py-2">{report.memo}</p>}
                {(report.images ?? []).length > 0 && grid(report.images!, "all")}
              </section>
            )}
            {report.items.map((it, i) => (
              <section key={i} className="space-y-2 border-t border-[var(--line)] pt-3 first:border-t-0 first:pt-0">
                <p className="flex flex-wrap items-baseline gap-2">
                  <span className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium ${tone(it.result)}`}>{it.result || "결과 없음"}</span>
                  {it.type && <span className="text-[var(--muted)]">[{it.type}]</span>}
                  <span className="font-medium">{it.content || "-"}</span>
                  {it.photos > 0 && <span className="text-xs text-[var(--muted)]">사진 {it.photos}{it.urls?.length ? "" : "(못 읽음)"}</span>}
                </p>
                <p className={`whitespace-pre-wrap text-sm ${it.memo ? "" : "text-[var(--muted)]"}`}>메모: {it.memo || "없음"}</p>
                {it.urls && it.urls.length > 0 && grid(it.urls, i)}
              </section>
            ))}
          </div>
        )}
      </dialog>
    </>
  );
}
