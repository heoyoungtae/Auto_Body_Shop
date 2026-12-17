"use client";
// 수리 사진 기록 펼침(대표 2026-12-09): 사진을 공정 차례 띠(입고 → 진단 → 탈거 … 부착 → 출고 검사)로 한 줄에 놓는다.
// 사진을 누르면 화면 가운데 창(◀ ▶·방향키·Esc), 창 아래에서 공정을 고친다. ⇆ 는 진단·출고 검사 한 쌍을 나란히 본다.
import { useEffect, useRef, useState, useTransition } from "react";
import { setStageAction } from "./actions";
import { josa } from "@/modules/platform/josa";

export type LaneShot = { path: string; stage: string; fixed: boolean; at: string | null; taken: boolean; wait: boolean; place: string | null; who?: string | null; work: boolean };
type Props = { shots: LaneShot[]; stages: Record<string, string>; order: string[]; workStages: string[]; canFix: boolean; pair: { before: string | null; after: string | null } };

const src = (p: string) => `/api/files/${p}`;
const ICON = "inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--line-strong)] text-base hover:bg-[var(--surface-2)]";

export function PhotoLanes({ shots, stages, order, workStages, canFix, pair }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [cur, setCur] = useState<number | null>(null);
  const [cmp, setCmp] = useState(false);
  const [list, setList] = useState(shots);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const open = (i: number | null, compare = false) => {
    setCur(i);
    setCmp(compare);
    setMsg(null);
    ref.current?.showModal();
  };
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const key = (e: KeyboardEvent) => {
      if (cmp || cur == null) return;
      if (e.key === "ArrowRight") setCur((c) => (c == null ? c : Math.min(list.length - 1, c + 1)));
      if (e.key === "ArrowLeft") setCur((c) => (c == null ? c : Math.max(0, c - 1)));
    };
    d.addEventListener("keydown", key);
    return () => d.removeEventListener("keydown", key);
  }, [cmp, cur, list.length]);
  const lanes = order.map((st) => ({ st, xs: list.map((s, i) => ({ s, i })).filter((x) => x.s.stage === st) })).filter((l) => l.xs.length);
  const one = cur != null ? list[cur] : null;
  const fix = (stage: string) => {
    if (!one) return;
    start(async () => {
      const r = await setStageAction(one.path, stage);
      if (!r.ok) return setMsg(r.error);
      setList((xs) => xs.map((x) => (x.path === one.path ? { ...x, stage: stage || x.stage, fixed: !!stage } : x)));
      setMsg(stage ? `'${stages[stage]}'${josa(stages[stage], "으로")} 고쳤습니다` : "찍은 시각대로 다시 나눕니다(목록을 새로 열면 보입니다)");
    });
  };
  return (
    <div>
      {lanes.length ? (
        <div className="flex flex-wrap gap-2">
          {lanes.map((l) => (
            <div key={l.st} className="rounded-md border border-[var(--line)] p-1.5">
              <p className="mb-1 text-xs">
                <b>{stages[l.st]}</b> <span className="text-[var(--muted)]">{l.xs.length}</span>
              </p>
              <div className="flex flex-wrap gap-1">
                {l.xs.map(({ s, i }) => (
                  <button key={s.path} type="button" onClick={() => open(i)} className="relative" title={[s.at, s.place, s.who].filter(Boolean).join(" · ") || (s.wait ? "찍은 시각 읽는 중" : "찍은 시각 없음")}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src(s.path)} alt={stages[s.stage]} loading="lazy" className="h-12 w-16 rounded object-cover" />
                    {s.fixed && <span className="absolute top-0 right-0 rounded-bl bg-[var(--accent)] px-0.5 text-[10px] text-[var(--accent-fg)]">✎</span>}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-[var(--muted)]">사진이 없습니다.</p>
      )}
      {(pair.before || pair.after) && (
        <button type="button" className={`${ICON} mt-2`} onClick={() => open(null, true)} title="진단·출고 검사 나란히 보기" aria-label="전후 비교">
          ⇆
        </button>
      )}
      <dialog ref={ref} className="m-auto max-h-[92vh] w-[min(96vw,1200px)] rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 text-[var(--fg)] backdrop:bg-black/70" onClick={(e) => e.target === ref.current && ref.current?.close()}>
        <div className="mb-2 flex items-center gap-2">
          <b className="text-sm">{cmp ? "진단 · 출고 검사" : one ? `${stages[one.stage]} ${cur! + 1}/${list.length}` : ""}</b>
          {!cmp && one && (
            <span className="text-xs text-[var(--muted)]">
              {one.at ? `${one.taken ? "찍은 때" : "올린 때"} ${one.at}` : one.wait ? "찍은 시각 읽는 중(원본에서 차례로 채움)" : "원본에 찍은 시각 없음"}
              {one.place ? ` · ${one.place}` : ""}
              {one.who ? ` · ${one.who}` : ""}
            </span>
          )}
          <span className="ml-auto flex gap-1">
            {!cmp && (
              <>
                <button type="button" className={ICON} onClick={() => setCur((c) => Math.max(0, (c ?? 0) - 1))} aria-label="앞 사진">
                  ◀
                </button>
                <button type="button" className={ICON} onClick={() => setCur((c) => Math.min(list.length - 1, (c ?? 0) + 1))} aria-label="다음 사진">
                  ▶
                </button>
                {one && (
                  <a className={ICON} href={src(one.path)} download aria-label="이 사진 내려받기" title="내려받기">
                    ⤓
                  </a>
                )}
              </>
            )}
            <button type="button" className={ICON} onClick={() => ref.current?.close()} aria-label="닫기">
              ×
            </button>
          </span>
        </div>
        {cmp ? (
          <div className="grid grid-cols-2 gap-2">
            {[pair.before, pair.after].map((p, i) =>
              p ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={src(p)} alt={i ? "출고 검사" : "진단"} className="max-h-[78vh] w-full rounded object-contain" />
              ) : (
                <p key={i} className="flex items-center justify-center rounded bg-[var(--danger-soft)] p-8 text-sm text-[var(--danger)]">
                  {i ? "출고 검사 사진 없음" : "진단 사진 없음"}
                </p>
              ),
            )}
          </div>
        ) : (
          one && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src(one.path)} alt={stages[one.stage]} className="mx-auto max-h-[72vh] min-h-[40vh] max-w-full rounded object-contain" />
              {canFix && one.work && (
                <div className="mt-2 flex flex-wrap items-center gap-1 text-sm">
                  <span className="text-xs text-[var(--muted)]">공정</span>
                  {workStages.map((st) => (
                    <button key={st} type="button" disabled={pending} onClick={() => fix(st)} className={`rounded-md border px-2 py-1 text-xs ${one.stage === st ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]" : "border-[var(--line-strong)] hover:bg-[var(--surface-2)]"}`}>
                      {stages[st]}
                    </button>
                  ))}
                  {one.fixed && (
                    <button type="button" disabled={pending} onClick={() => fix("")} className="rounded-md border border-[var(--line-strong)] px-2 py-1 text-xs hover:bg-[var(--surface-2)]">
                      시각대로
                    </button>
                  )}
                  {msg && <span className="text-xs text-[var(--muted)]">{msg}</span>}
                </div>
              )}
            </>
          )
        )}
      </dialog>
    </div>
  );
}
