"use client";
// 결과보고서 창 맨 위 '반납 위치' 줄(대표 2026-12-14): 테크베이 주문 메모에 '휴일 반납' 안내가 있는 차만 보인다.
// 영업일 반납 / 휴일 반납(주차) 중 고르고(처음 값 = 오늘 달력), 휴일 반납이면 구역·상세 위치(A30)·차량 사진.
// 빠진 것은 노란 글로만 알린다(상품화 완료를 막지 않음, 대표 "막지 마라"). 상품화 앱에는 반납 위치 칸이 없어 우리 앱에만 적는다.
import { useEffect, useRef, useState } from "react";
import { normSpot, spotOk } from "@/modules/repair/holiday-return-rules";
import type { ReturnView } from "@/modules/repair/holiday-return";
import { shrink } from "../../repairs/photo-slots";
import { returnLoadAction, returnPhotoAction, returnPhotoRemoveAction, returnSaveAction } from "./actions";

type Mode = boolean | "board";

export function ReturnRow({ roId, mode, small = false, onMsg, onOpen }: { roId: string; mode: Mode; small?: boolean; onMsg: (m: { ok: boolean; text: string }) => void; onOpen?: (path: string) => void }) {
  const [v, setV] = useState<ReturnView | null>(null);
  const [spot, setSpot] = useState("");
  const [busy, setBusy] = useState(0);
  const cam = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void returnLoadAction(roId, mode).then((r) => {
      if (!r.ok) return;
      setV(r.view);
      setSpot(r.view.ret.spot ?? "");
    });
  }, [roId, mode]);
  if (!v?.asked) return null;

  const holiday = v.kind === "holiday";
  const zone = v.ret.zone ?? "";
  const save = async (next: { kind?: "holiday" | "business"; zone?: string; spot?: string }) => {
    const r = await returnSaveAction(roId, { kind: next.kind ?? v.kind, zone: next.zone ?? zone, spot: next.spot ?? spot }, mode);
    if (!r.ok) return onMsg({ ok: false, text: r.error });
    setV(r.view);
    setSpot(r.view.ret.spot ?? "");
  };
  const add = async (files: File[]) => {
    for (const f of files) {
      setBusy((b) => b + 1);
      try {
        const fd = new FormData();
        fd.set("roId", roId);
        if (mode === "board") fd.set("phone", "board");
        else if (mode) fd.set("phone", "1");
        fd.set("file", (await shrink(f)).blob, "photo.webp");
        const r = await returnPhotoAction(fd);
        if (!r.ok) throw new Error(r.error);
        setV(r.view);
      } catch (e) {
        onMsg({ ok: false, text: e instanceof Error ? e.message : "올리지 못했습니다" });
      } finally {
        setBusy((b) => b - 1);
      }
    }
  };
  const drop = async (path: string) => {
    const r = await returnPhotoRemoveAction(roId, path, mode);
    if (!r.ok) return onMsg({ ok: false, text: r.error });
    setV(r.view);
  };
  const photos = v.ret.photos ?? [];
  const bad = !!spot && v.cfg.spotCheck && !spotOk(spot);
  const btn = small ? "h-[46px] rounded-xl text-sm font-bold" : "h-12 rounded-xl text-base font-bold";
  const on = { background: "var(--accent)", color: "var(--accent-fg)" };
  const off = { background: "var(--surface-2)", color: "var(--muted)" };
  const tile = small ? "h-[50px] w-16 rounded-md" : "h-[78px] w-[104px] rounded-lg";

  return (
    <section className={`rounded-xl ${small ? "p-2.5" : "p-3"}`} style={{ border: v.gaps.length ? "2px solid var(--warn)" : "1px solid var(--line)" }} data-confirm-what="반납 차량 사진">
      <div className={`flex flex-wrap items-center ${small ? "mb-2 gap-2" : "mb-2.5 gap-2.5"}`}>
        <b className={small ? "text-base" : "text-[19px]"}>반납 위치</b>
        <span className="text-sm text-[var(--muted)]">오늘 {v.closedToday ? `휴일(${v.closedToday})` : "영업일"} · 휴일엔 {v.cfg.zones.join("·")} 빈 칸에 주차</span>
      </div>
      <div className={`grid grid-cols-2 ${small ? "mb-2 gap-1.5" : "mb-2.5 gap-2"}`}>
        <button type="button" onClick={() => void save({ kind: "business" })} className={btn} style={!holiday ? on : off}>
          {!holiday ? "✓ " : ""}영업일 반납
        </button>
        <button type="button" onClick={() => void save({ kind: "holiday" })} className={btn} style={holiday ? on : off}>
          {holiday ? "✓ " : ""}휴일 반납(주차)
        </button>
      </div>
      {holiday && (
        <div className={`flex flex-wrap items-center ${small ? "gap-1.5" : "gap-2"}`}>
          {v.cfg.zones.map((z) => (
            <button key={z} type="button" onClick={() => void save({ zone: z === zone ? "" : z })} className={`${btn} px-4`} style={z === zone ? on : off}>
              {z === zone ? "✓ " : ""}
              {z}
            </button>
          ))}
          <input
            data-assist="preview"
            type="text"
            inputMode="text"
            autoCapitalize="characters"
            placeholder="예: A30"
            aria-label="상세 위치"
            value={spot}
            onChange={(e) => setSpot(normSpot(e.target.value))}
            onBlur={() => spot !== (v.ret.spot ?? "") && void save({ spot })}
            onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
            className={`${small ? "h-[46px] w-28 text-base" : "h-12 w-36 text-lg"} rounded-xl border px-3 font-bold uppercase`}
            style={{ borderColor: bad ? "var(--warn)" : "var(--line-strong)" }}
          />
          <button type="button" onClick={() => cam.current?.click()} className={`${tile} flex shrink-0 flex-col items-center justify-center gap-0.5 border-2 border-dashed text-xs font-bold`} style={{ borderColor: photos.length < v.cfg.minPhotos ? "var(--warn)" : "var(--line-strong)", color: photos.length < v.cfg.minPhotos ? "var(--warn)" : "var(--muted)" }}>
            <span className="text-lg leading-none">📷</span>
            {small ? "" : "차량 사진"}
          </button>
          {busy > 0 && <span className={`${tile} grid shrink-0 place-items-center border border-[var(--line-strong)] text-xs text-[var(--muted)]`}>올리는 중 {busy}</span>}
          {photos.map((p) => (
            <span key={p.path} className={`relative shrink-0 overflow-hidden bg-black ${tile}`}>
              <button type="button" onClick={() => onOpen?.(p.path)} className="size-full">
                <img src={`/api/files/${p.path}`} alt="반납 차량 사진" className="size-full object-cover" loading="lazy" />
              </button>
              <button type="button" onClick={() => void drop(p.path)} data-confirm="이 반납 차량 사진을 뺄까요? 뺀 사진은 되돌릴 수 없습니다." aria-label="사진 빼기" className="absolute right-0.5 top-0.5 grid size-6 place-items-center rounded-full bg-black/75 text-sm text-white">
                ×
              </button>
            </span>
          ))}
          <input
            data-assist="upload"
            ref={cam}
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            className="hidden"
            onChange={(e) => {
              const f = e.currentTarget.files ? Array.from(e.currentTarget.files) : [];
              e.currentTarget.value = "";
              if (f.length) void add(f);
            }}
          />
        </div>
      )}
      {v.gaps.length > 0 && <p className={`${small ? "mt-2 text-xs" : "mt-2.5 text-sm"}`} style={{ color: "var(--warn)" }}>⚠ {v.gaps.join(" ")} · 상품화 완료는 막지 않습니다</p>}
      <p className={`${small ? "mt-1 text-xs" : "mt-1 text-[13px]"} text-[var(--muted)]`}>상품화 앱에는 아직 반납 위치 칸이 없어 우리 앱에만 적습니다.</p>
    </section>
  );
}
