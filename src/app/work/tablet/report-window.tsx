"use client";
// 작업장 결과보고서 창(대표 2026-12-10): 상품화 앱 결과보고서와 같은 모양.
// 항목마다 부품대기·작업불가·작업완료(다시 누르면 미입력), 사진 줄(연속 찍기·동영상·올리기, 찍는 대로 올라감), 그 아래 특이사항 한 줄.
// 저장 단추는 그냥 '저장'(다시 열어 이어서 넣고 또 저장). 결과를 골랐는데 사진·동영상이 없으면 노란 경고(상품화 완료가 막힘).
// 창은 × 또는 창 밖을 누르면 닫힘(대표 2026-12-10). 사진은 닫아도 이미 올라가 있다.
import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkReportItem } from "@/db/schema";
import type { WorkReportView } from "@/modules/repair/work-report";
import { itemWarn, MAX_VIDEO_BYTES, REPORT_RESULTS, reportCounts, type ReportEdit } from "@/modules/repair/work-report-rules";
import { shrink } from "../../repairs/photo-slots";
import { reportLoadAction, reportMediaAction, reportMediaRemoveAction, reportSaveAction } from "./actions";

const RESULT_ON: Record<string, string> = {
  pending: "border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]",
  fail: "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]",
  done: "border-[var(--ok)] bg-[var(--ok-soft)] text-[var(--ok)]",
};
const fileUrl = (p: string) => `/api/files/${p}`;
type Draft = Record<string, { result: string; memo: string }>;

export function ReportWindow({ roId, plate, onClose }: { roId: string; plate: string; onClose: () => void }) {
  const [rep, setRep] = useState<WorkReportView | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Draft>({});
  const [orig, setOrig] = useState<Draft>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [cam, setCam] = useState<string | null>(null);
  const [big, setBig] = useState<{ key: string; i: number } | null>(null);

  const load = useCallback(async () => {
    const r = await reportLoadAction(roId);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setRep(r.report);
    setNames(r.names);
    const d = Object.fromEntries(r.report.items.map((i) => [i.key, { result: i.result, memo: i.memo }]));
    setDraft(d);
    setOrig(d);
  }, [roId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !cam && !big && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose, cam, big]);

  // 사진·동영상 하나씩 올림(찍는 대로). 올라가면 그 항목 사진 줄에 바로 붙인다
  const upload = async (key: string, files: File[]) => {
    for (const f of files) {
      setBusy((b) => ({ ...b, [key]: (b[key] ?? 0) + 1 }));
      try {
        const video = f.type.startsWith("video/");
        if (video && f.size > MAX_VIDEO_BYTES) throw new Error("동영상이 너무 깁니다(28MB까지, 30초 안쪽으로 찍어 주세요)");
        const body = video ? f : (await shrink(f)).blob;
        const fd = new FormData();
        fd.set("roId", roId);
        fd.set("key", key);
        fd.set("takenAt", String(f.lastModified || Date.now()));
        fd.set("file", body, video ? "video.mp4" : "photo.webp");
        const r = await reportMediaAction(fd);
        if (!r.ok) throw new Error(r.error);
        setRep((cur) => (cur ? { ...cur, items: cur.items.map((i) => (i.key === key ? { ...i, media: [...i.media, { path: r.path, kind: r.kind, at: new Date().toISOString(), by: "" }] } : i)) } : cur));
      } catch (e) {
        setMsg({ ok: false, text: e instanceof Error ? e.message : "올리지 못했습니다" });
      } finally {
        setBusy((b) => ({ ...b, [key]: (b[key] ?? 1) - 1 }));
      }
    }
  };

  const remove = async (key: string, path: string) => {
    const r = await reportMediaRemoveAction(roId, key, path);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setBig(null);
    setRep((cur) => (cur ? { ...cur, items: cur.items.map((i) => (i.key === key ? { ...i, media: i.media.filter((m) => m.path !== path) } : i)) } : cur));
  };

  const save = async () => {
    if (!rep) return;
    setSaving(true);
    const edits: ReportEdit[] = rep.items
      .filter((i) => draft[i.key] && (draft[i.key].result !== orig[i.key]?.result || draft[i.key].memo !== orig[i.key]?.memo))
      .map((i) => ({ key: i.key, result: draft[i.key].result, memo: draft[i.key].memo, orig: orig[i.key] ?? { result: "", memo: "" } }));
    const r = await reportSaveAction(roId, edits);
    setSaving(false);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: r.msg });
    await load();
  };

  const items = rep?.items.map((i) => ({ ...i, result: draft[i.key]?.result ?? i.result, memo: draft[i.key]?.memo ?? i.memo })) ?? [];
  const n = reportCounts(items);
  const dirty = rep ? rep.items.some((i) => draft[i.key] && (draft[i.key].result !== orig[i.key]?.result || draft[i.key].memo !== orig[i.key]?.memo)) : false;
  const uploading = Object.values(busy).some((v) => v > 0);
  const bigItem = big ? items.find((i) => i.key === big.key) : null;
  const bigMedia = bigItem?.media[big!.i];

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-2 md:p-4" onClick={onClose}>
      <div className="flex max-h-full w-full max-w-4xl flex-col rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${plate} 결과보고서`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--line)] px-4 py-3">
          <b className="text-xl">{plate} 결과보고서</b>
          <span className="text-sm">
            부품대기 <b>{n.pending}</b> · 작업불가 <b>{n.fail}</b> · 작업완료 <b>{n.done}</b> · 미입력 <b>{n.none}</b> · 사진 <b>{n.media}</b>
          </span>
          {n.warn > 0 && <span className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-2 text-sm text-[var(--warn)]">⚠ 사진 넣을 항목 {n.warn}</span>}
          <button type="button" onClick={onClose} className="ml-auto grid size-11 place-items-center rounded-lg border border-[var(--line)] text-2xl" aria-label="닫기">
            ×
          </button>
        </div>
        {msg && <p className={`mx-4 mt-2 rounded-md border px-3 py-1.5 text-sm ${msg.ok ? "border-[var(--ok)]" : "border-[var(--danger)] text-[var(--danger)]"}`}>{msg.text}</p>}
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {!rep && !msg && <p className="py-8 text-center text-[var(--muted)]">불러오는 중…</p>}
          {rep && !items.length && <p className="py-8 text-center text-[var(--muted)]">{rep.techbay ? "확인한 요청 줄이 없습니다(상품화 접수 화면에서 요청 줄을 확인하세요)" : "진단 부위가 없습니다(수리 건에서 진단을 먼저 하세요)"}</p>}
          {items.map((it) => (
            <Item
              key={it.key}
              it={it}
              techbay={rep?.techbay ?? false}
              busy={busy[it.key] ?? 0}
              names={names}
              onResult={(v) => setDraft((d) => ({ ...d, [it.key]: { ...(d[it.key] ?? { memo: it.memo, result: "" }), result: d[it.key]?.result === v ? "" : v } }))}
              onMemo={(v) => setDraft((d) => ({ ...d, [it.key]: { ...(d[it.key] ?? { result: it.result, memo: "" }), memo: v } }))}
              onCam={() => setCam(it.key)}
              onFiles={(f) => void upload(it.key, f)}
              onOpen={(i) => setBig({ key: it.key, i })}
            />
          ))}
        </div>
        <div className="flex items-center gap-3 border-t border-[var(--line)] px-4 py-3">
          <span className="text-sm text-[var(--muted)]">{uploading ? "사진 올리는 중…" : rep?.spOn ? (rep.spState === "queued" ? "상품화 앱 보낼 차례" : rep.spState === "sent" ? "상품화 앱에 보냄" : rep.spState === "failed" ? "상품화 앱 보내기 실패(대표에게 알림)" : "저장하면 상품화 앱에도 보냅니다") : "사진은 찍는 대로 올라갑니다"}</span>
          <button type="button" disabled={!rep || saving || !dirty} onClick={() => void save()} className="ml-auto min-h-12 rounded-xl bg-[var(--accent)] px-8 text-lg font-bold text-[var(--accent-fg)] disabled:opacity-40">
            {saving ? "저장 중…" : "저장"}
          </button>
        </div>
      </div>
      {cam && <LiveCamera label={items.find((i) => i.key === cam)?.content ?? ""} onShot={(f) => void upload(cam, [f])} onClose={() => setCam(null)} />}
      {bigItem && bigMedia && (
        <div className="fixed inset-0 z-[96] flex flex-col bg-black/95" onClick={(e) => (e.stopPropagation(), setBig(null))}>
          <div className="flex items-center gap-2 p-2 text-white" onClick={(e) => e.stopPropagation()}>
            <span className="flex-1 truncate">
              {bigItem.content} · {big!.i + 1}/{bigItem.media.length} {bigMedia.by && names[bigMedia.by] ? `· ${names[bigMedia.by]}` : ""}
            </span>
            <button type="button" onClick={() => void remove(bigItem.key, bigMedia.path)} className="min-h-11 rounded-lg border border-white/40 px-3 text-sm">
              빼기
            </button>
            <button type="button" onClick={() => setBig(null)} className="grid size-11 place-items-center rounded-lg border border-white/40 text-2xl" aria-label="닫기">
              ×
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center" onClick={(e) => e.stopPropagation()}>
            {bigMedia.kind === "video" ? <video src={fileUrl(bigMedia.path)} controls playsInline className="max-h-full max-w-full" /> : <img src={fileUrl(bigMedia.path)} alt="" className="max-h-full max-w-full object-contain" />}
            {bigItem.media.length > 1 && (
              <>
                <button type="button" onClick={() => setBig({ key: bigItem.key, i: (big!.i - 1 + bigItem.media.length) % bigItem.media.length })} className="absolute left-2 grid size-14 place-items-center rounded-full bg-white/20 text-3xl text-white" aria-label="앞 사진">
                  ◀
                </button>
                <button type="button" onClick={() => setBig({ key: bigItem.key, i: (big!.i + 1) % bigItem.media.length })} className="absolute right-2 grid size-14 place-items-center rounded-full bg-white/20 text-3xl text-white" aria-label="다음 사진">
                  ▶
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Item({
  it,
  techbay,
  busy,
  names,
  onResult,
  onMemo,
  onCam,
  onFiles,
  onOpen,
}: {
  it: WorkReportItem;
  techbay: boolean;
  busy: number;
  names: Record<string, string>;
  onResult: (v: string) => void;
  onMemo: (v: string) => void;
  onCam: () => void;
  onFiles: (f: File[]) => void;
  onOpen: (i: number) => void;
}) {
  const vid = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const warn = itemWarn(it);
  const take = (el: HTMLInputElement) => {
    const f = el.files ? Array.from(el.files) : [];
    el.value = "";
    if (f.length) onFiles(f);
  };
  return (
    <section className={`rounded-xl border-2 p-2 ${warn ? "border-[var(--warn)] bg-[var(--warn-soft)]" : "border-[var(--line)]"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="min-w-0 flex-1 text-base">
          {it.no != null && <span className="mr-1 text-[var(--accent)]">{techbay ? `요${it.no}` : it.no}</span>}
          {it.type && <span className="mr-1 text-xs text-[var(--muted)]">[{it.type}]</span>}
          {it.content}
        </b>
        <div className="flex gap-1">
          {REPORT_RESULTS.map((r) => (
            <button key={r.key} type="button" onClick={() => onResult(r.key)} className={`min-h-11 rounded-lg border-2 px-3 text-sm font-semibold ${it.result === r.key ? RESULT_ON[r.key] : "border-[var(--line)] text-[var(--muted)]"}`}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-1">
        {it.media.map((m, i) => (
          <button key={m.path} type="button" onClick={() => onOpen(i)} className="relative size-16 shrink-0 overflow-hidden rounded-lg border border-[var(--line)] bg-black" title={m.by && names[m.by] ? `올린 사람 ${names[m.by]}` : undefined}>
            {m.kind === "video" ? <span className="grid size-full place-items-center text-2xl text-white">▶</span> : <img src={`/api/files/${m.path}`} alt="" className="size-full object-cover" loading="lazy" />}
          </button>
        ))}
        {busy > 0 && <span className="grid size-16 shrink-0 place-items-center rounded-lg border border-dashed border-[var(--line-strong)] text-xs text-[var(--muted)]">올리는 중 {busy}</span>}
        <button type="button" onClick={onCam} className="grid size-16 shrink-0 place-items-center rounded-lg border-2 border-dashed border-[var(--accent)] text-xs font-semibold text-[var(--accent)]">
          <span className="text-xl">📷</span>연속 찍기
        </button>
        <button type="button" onClick={() => vid.current?.click()} className="grid size-16 shrink-0 place-items-center rounded-lg border-2 border-dashed border-[var(--line-strong)] text-xs">
          <span className="text-xl">🎬</span>동영상
        </button>
        <button type="button" onClick={() => pick.current?.click()} className="grid size-16 shrink-0 place-items-center rounded-lg border-2 border-dashed border-[var(--line-strong)] text-xs">
          <span className="text-xl">🖼</span>올리기
        </button>
        <input ref={vid} type="file" data-assist="upload" accept="video/*" capture="environment" className="hidden" onChange={(e) => take(e.currentTarget)} />
        <input ref={pick} type="file" data-assist="upload" accept="image/*,video/*" multiple className="hidden" onChange={(e) => take(e.currentTarget)} />
      </div>
      <input
        type="text"
        data-assist="preview"
        value={it.memo}
        onChange={(e) => onMemo(e.currentTarget.value)}
        maxLength={500}
        placeholder="특이사항"
        aria-label="특이사항"
        className="mt-1 h-11 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-sm"
      />
      {warn && <p className="mt-1 text-xs font-semibold text-[var(--warn)]">결과를 골랐는데 사진·동영상이 없습니다. 상품화 완료가 막힙니다.</p>}
    </section>
  );
}

/** 연속 찍기: 창을 연 채로 셔터만 누르면 한 장씩 바로 올라간다(뒤 카메라). 카메라를 못 쓰면 기본 카메라 앱으로 한 장 */
function LiveCamera({ label, onShot, onClose }: { label: string; onShot: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const fallback = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [count, setCount] = useState(0);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    if (typeof navigator.mediaDevices?.getUserMedia !== "function") {
      setFailed(true);
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => {});
        }
        setReady(true);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    c.toBlob(
      (b) => {
        if (!b) return;
        onShot(new File([b], `shot-${Date.now()}.jpg`, { type: "image/jpeg", lastModified: Date.now() }));
        setCount((n) => n + 1);
        setFlash(true);
        setTimeout(() => setFlash(false), 120);
      },
      "image/jpeg",
      0.9,
    );
  };
  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-black text-white" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 p-2">
        <span className="flex-1 truncate">📷 {label} · {count}장 올림</span>
        <button type="button" onClick={onClose} className="grid size-12 place-items-center rounded-lg border border-white/40 text-2xl" aria-label="닫기">
          ×
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <video ref={video} playsInline muted className={`max-h-full max-w-full ${flash ? "opacity-30" : ""}`} />
        {!ready && !failed && <p className="absolute">카메라를 켜는 중… 카메라 사용을 물으면 '허용'을 누릅니다.</p>}
        {failed && (
          <div className="absolute space-y-3 text-center">
            <p>카메라를 열지 못했습니다. 기본 카메라 앱으로 찍습니다.</p>
            <button type="button" onClick={() => fallback.current?.click()} className="min-h-12 rounded-xl bg-white px-6 font-bold text-black">
              카메라 앱 열기
            </button>
            <input
              ref={fallback}
              type="file"
              data-assist="upload"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (f) {
                  onShot(f);
                  setCount((n) => n + 1);
                }
              }}
            />
          </div>
        )}
      </div>
      <div className="flex justify-center p-4">
        <button type="button" disabled={!ready} onClick={snap} className="size-20 rounded-full border-4 border-white bg-white/30 disabled:opacity-30" aria-label="찍기" />
      </div>
    </div>
  );
}
