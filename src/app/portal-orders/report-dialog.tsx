"use client";
// 결과보고서 내용 팝업창(대표 2026-12-05 "팝업창을 띄우는 것이 낫지 않을까"): 칩을 누르면 화면 가운데 창, 바깥·Esc·× 로 닫는다.
// 대표 2026-12-05 "화면 크기에 맞춰 자동 조정, 사이즈 변경, 정렬": 창은 화면의 90%까지 커지고 오른쪽 아래 모서리로 크기를 바꾼다.
// 대표 2026-12-10 "상품화 앱과 같이": 상품화 앱은 요구 항목마다 부품대기·작업불가·작업완료 중 하나를 고르고 메모·파일을 넣는다.
//  → 항목 카드마다 세 칸(고른 칸만 색)·메모·사진, 구분(판금/도색 등)별 묶음, 항목 앞 요청 번호 '요N', 맨 위 개수 줄(부품대기·작업불가·작업완료·미입력 차례).
//  사진 크게 보기는 휠·두 손가락 확대, 끌어 옮기기, 더블클릭 2배↔맞춤, 원본 크기, 새 탭, 아래 작은 사진 줄(서류 사진이 작아 못 읽던 것)
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PhotoViewer as Viewer, type Shot } from "../_photo-viewer";
import { useRouter } from "next/navigation";
import { syncReportAction } from "./actions";
import type { ResultItem } from "@/modules/partner/techbay";
import { itemTodo, reportTodo, resultKind, workCounts, type ResultKind } from "@/modules/partner/report-todo";

type Report = { items: ResultItem[]; memo?: string; images?: string[] };
const isVideo = (u: string) => /video_url|\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

/** 결과 글 → 세 칸 중 어느 것(상품화 앱 차례: 부품대기·작업불가·작업완료). 빈 값은 미입력, 모르는 값은 other */
export const RESULT_KINDS = [
  { key: "pending", label: "부품대기", on: "border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]" },
  { key: "fail", label: "작업불가", on: "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]" },
  { key: "done", label: "작업완료", on: "border-[var(--ok)] bg-[var(--ok-soft)] text-[var(--ok)]" },
] as const;
type Kind = ResultKind;

/** 사진은 우리 서버(/api/techbay-media)를 거쳐 창 안에서 본다(대표 2026-12-05 "앱 링크로 보면 안 되는데"). 누르면 크게, ◀ ▶·방향키로 넘김 */
export function ReportDialog({ chip, title, report, orderId, reqNos }: { chip: ReactNode; title: string; report: Report; orderId: string; reqNos?: (number | null)[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [big, setBig] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const router = useRouter();
  // 열 때 그 주문 하나만 상품화 앱과 바로 맞춘다(대표 2026-12-11 "결과보고서를 열 때는 즉시 동기화"). 바뀐 게 있으면 화면을 새로 고친다
  const openNow = () => {
    ref.current?.showModal();
    setSyncing(true);
    void syncReportAction(orderId)
      .then((r) => r.changed && router.refresh())
      .finally(() => setSyncing(false));
  };
  const src = (i: number | "all", p: number) => `/api/techbay-media/${orderId}/${i}/${p}`;
  const tag = (i: number) => (reqNos?.[i] ? `요${reqNos[i]}` : "");
  // 넘겨 보기용 사진 줄(전체 사진 → 항목 차례)
  const shots: Shot[] = [
    ...(report.images ?? []).map((u, p) => ({ src: src("all", p), video: isVideo(u), label: `전체 사진 ${p + 1}` })),
    ...report.items.flatMap((it, i) => (it.urls ?? []).map((u, p) => ({ src: src(i, p), video: isVideo(u), label: `${[tag(i), it.content || "항목"].filter(Boolean).join(" ")} · ${p + 1}/${it.urls!.length}` }))),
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
    return <PhotoRow count={urls.length} isVid={(p) => isVideo(urls[p])} src={(p) => src(i, p)} open={(p) => setBig(start + p)} />;
  };
  // 맨 위 개수 줄(대표 2026-12-10 차례: 부품대기·작업불가·작업완료·미입력)
  const kinds = report.items.map((it) => resultKind(it.result));
  const count = (k: Kind) => kinds.filter((x) => x === k).length;
  const photoTotal = (report.images?.length ?? 0) + report.items.reduce((s, it) => s + (it.urls?.length ?? 0), 0);
  // 구분(판금/도색 등)이 이어지는 항목끼리 묶는다
  const groups: { type: string; idx: number[] }[] = [];
  report.items.forEach((it, i) => {
    const last = groups[groups.length - 1];
    if (last && last.type === it.type) last.idx.push(i);
    else groups.push({ type: it.type, idx: [i] });
  });
  const todo = reportTodo(report.items);
  const works = workCounts(report.items);
  const shot = big === null ? null : shots[big];
  return (
    <>
      <button type="button" onClick={openNow} title="눌러서 결과보고서 내용 보기" className="cursor-pointer">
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
            {shot ? (
              <>
                {shot.label} <span className="font-normal text-[var(--muted)]">({big! + 1}/{shots.length}) · {title}</span>
              </>
            ) : (
              <>
                결과보고서 · {title}
                {syncing && <span className="ml-2 text-xs font-normal text-[var(--muted)]">상품화 앱과 맞추는 중…</span>}
              </>
            )}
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
          <Viewer shots={shots} at={big!} go={setBig} />
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2 text-xs">
              {RESULT_KINDS.map((k) => (
                <span key={k.key} className={`rounded-full border px-2 py-0.5 font-medium ${count(k.key) ? k.on : "border-[var(--line)] text-[var(--muted)]"}`}>
                  {k.label} {count(k.key)}
                </span>
              ))}
              <span className={`rounded-full border px-2 py-0.5 font-medium ${count("none") ? "border-[var(--warn)] text-[var(--warn)]" : "border-[var(--line)] text-[var(--muted)]"}`} title="부품대기·작업불가·작업완료 중 아무것도 고르지 않은 요구 항목">
                미입력 {count("none")}
              </span>
              {count("other") > 0 && <span className="rounded-full border border-[var(--line)] px-2 py-0.5">기타 {count("other")}</span>}
              <span className="mx-1 h-4 w-px bg-[var(--line)]" />
              <span className="rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 font-medium" title="요구 항목 글에 '교환'·'교체'가 들어간 부위 수(상품화 앱 결과 보고서의 교환 칸)">
                교환 {works.replace}
              </span>
              <span className="rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 font-medium" title="요구 항목 글에 '판금'이 들어간 부위 수(상품화 앱 결과 보고서의 판금 칸)">
                판금 {works.sheet}
              </span>
              <span className="ml-auto text-[var(--muted)]">사진/동영상 {photoTotal}</span>
            </div>
            {(todo.result > 0 || todo.photo > 0) && (
              <p className="shrink-0 border-b border-[var(--warn)] bg-[var(--warn-soft)] px-4 py-1.5 text-xs font-medium text-[var(--warn)]" title="상품화 앱은 결과보고서를 사진 없이도 저장하지만, 사진이 빠진 부위가 있으면 상품화 완료가 막힙니다">
                ⚠ 상품화 완료 전 할 일: {[todo.photo > 0 && `사진 넣을 부위 ${todo.photo}곳`, todo.result > 0 && `결과 고를 부위 ${todo.result}곳`].filter(Boolean).join(" · ")}
              </p>
            )}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              {(report.memo || (report.images ?? []).length > 0) && (
                <section className="space-y-2 rounded-lg border border-[var(--line)] p-3">
                  <p className="text-xs font-medium text-[var(--muted)]">결과보고서 전체</p>
                  {report.memo && <p className="whitespace-pre-wrap rounded-md bg-[var(--surface-2)] px-3 py-2">{report.memo}</p>}
                  {(report.images ?? []).length > 0 && grid(report.images!, "all")}
                </section>
              )}
              {groups.map((g, gi) => (
                <div key={gi} className="space-y-2">
                  {g.type && <p className="px-1 text-xs font-bold text-[var(--muted)]">{g.type}</p>}
                  {g.idx.map((i) => {
                    const it = report.items[i];
                    const k = kinds[i];
                    const need = itemTodo(it);
                    const hasPhotos = !!it.urls?.length;
                    return (
                      <section key={i} className={`space-y-2 rounded-lg border p-3 ${need ? "border-[var(--warn)]" : "border-[var(--line)]"}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          {tag(i) && <span className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-xs font-bold">{tag(i)}</span>}
                          <b className="min-w-0 flex-1">{it.content || "-"}</b>
                          {k === "other" && <span className="rounded-md border border-[var(--line)] px-2 py-0.5 text-xs">{it.result}</span>}
                        </div>
                        {/* 상품화 앱처럼 제목 아래 한 줄 전체 폭: 부위마다 하나만 고른다(대표 2026-12-10) */}
                        <div className="grid grid-cols-3 gap-1.5 text-xs" aria-label={`결과: ${k === "none" ? "미입력" : it.result}`}>
                          {RESULT_KINDS.map((r) => (
                            <span key={r.key} className={`rounded-full border py-1 text-center ${k === r.key ? `${r.on} font-bold` : "border-transparent bg-[var(--surface-2)] text-[var(--muted)] opacity-70"}`}>
                              {r.label}
                            </span>
                          ))}
                        </div>
                        {need && (
                          <p className="text-xs font-medium text-[var(--warn)]">⚠ {need === "result" ? "결과 미입력 · 상품화 완료 안 됨" : "사진 없음 · 상품화 완료 안 됨"}</p>
                        )}
                        {it.photos === 0 && !it.memo ? (
                          <p className="text-xs text-[var(--muted)]">사진/동영상 없음 · 특이사항 없음</p>
                        ) : (
                          <>
                            <p className="text-xs text-[var(--muted)]">
                              사진/동영상 {it.photos || "없음"}
                              {it.photos > 0 && !hasPhotos ? "(못 읽음)" : ""}
                            </p>
                            {hasPhotos && grid(it.urls!, i)}
                            <p className="text-xs text-[var(--muted)]">특이사항{it.memo ? "" : " 없음"}</p>
                            {it.memo && <p className="whitespace-pre-wrap rounded-md bg-[var(--surface-2)] px-3 py-1.5">{it.memo}</p>}
                          </>
                        )}
                      </section>
                    );
                  })}
                </div>
              ))}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

/** 사진 한 줄(대표 2026-12-10 "사진 화면 폭에 따라 자동"): 줄 폭을 재서 들어가는 칸 수만큼 채우고, 넘치면 마지막 칸에 '+남은 장수'. 창 크기를 바꾸면 다시 맞춘다 */
export const TILE_MIN = 88; // 5.5rem
export const TILE_GAP = 6;
export const rowCols = (width: number, min = TILE_MIN, gap = TILE_GAP) => Math.max(1, Math.floor((width + gap) / (min + gap)));
function PhotoRow({ count, isVid, src, open }: { count: number; isVid: (p: number) => boolean; src: (p: number) => string; open: (p: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(8);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => el.clientWidth && setCols(rowCols(el.clientWidth));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const more = count > cols ? count - (cols - 1) : 0;
  const shown = more ? cols : count;
  return (
    <div ref={box} className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {Array.from({ length: shown }, (_, p) => (
        <button key={p} type="button" onClick={() => open(p)} title={more && p === shown - 1 ? `나머지 ${more}장 보기` : "크게 보기"} className="relative aspect-square overflow-hidden rounded-md border border-[var(--line)] bg-black">
          {isVid(p) ? (
            <span className="flex h-full w-full items-center justify-center text-2xl text-white">▶</span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src(p)} alt={`결과 사진 ${p + 1}`} loading="lazy" className="h-full w-full object-cover" />
          )}
          {more > 0 && p === shown - 1 && <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-lg font-bold text-white">+{more}</span>}
        </button>
      ))}
    </div>
  );
}
