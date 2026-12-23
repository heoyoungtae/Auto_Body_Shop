"use client";
// 질문하면서 사진(화면 캡처) 붙이기(대표 2026-12-24 "첨부파일은 어디다 넣니?"): 찍기·올리기·끌어 놓기·붙여넣기(Ctrl+V).
// 고른 사진은 줄여서 숨은 파일 칸(name=photos)에 담아 '묻기'와 함께 보낸다(최대 6장).
import { useEffect, useRef, useState } from "react";
import { Shell } from "../../_input";
import { PhotoPick } from "../../photo-pick";
import { shrink } from "../../repairs/photo-slots";

export function QnaPhotos({ max }: { max: number }) {
  const holder = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 숨은 칸·미리보기를 고른 사진과 맞춘다
  useEffect(() => {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    if (holder.current) holder.current.files = dt.files;
    const u = files.map((f) => URL.createObjectURL(f));
    setUrls(u);
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, [files]);

  const add = async (list: File[]) => {
    const imgs = list.filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return setError("사진(그림) 파일만 붙일 수 있습니다");
    setError(null);
    setBusy(true);
    try {
      const out: File[] = [];
      for (const f of imgs.slice(0, Math.max(0, max - files.length))) {
        const { blob } = await shrink(f);
        out.push(
          new File(
            [blob],
            `photo.${blob.type === "image/webp" ? "webp" : "jpg"}`,
            { type: blob.type },
          ),
        );
      }
      if (imgs.length > max - files.length)
        setError(`사진은 ${max}장까지입니다`);
      setFiles((prev) => [...prev, ...out].slice(0, max));
    } catch {
      setError("사진을 읽지 못했습니다");
    } finally {
      setBusy(false);
    }
  };

  // 화면 캡처를 Ctrl+V 로 붙여 넣기(글 칸에 글을 붙일 때는 건드리지 않음)
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const imgs = Array.from(e.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith("image/"),
      );
      if (!imgs.length) return;
      e.preventDefault();
      void add(imgs);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  });

  return (
    <Shell id="qna-photos" helpKey="qna.photos">
      <div id="qna-photos" className="space-y-2">
        {urls.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {urls.map((u, i) => (
              <li key={u} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={u}
                  alt={`사진 ${i + 1}`}
                  className="h-20 w-20 rounded-md border border-[var(--line)] object-cover"
                />
                <button
                  type="button"
                  aria-label="이 사진 빼기"
                  onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}
                  className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-[var(--danger)] text-xs text-white"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        {files.length < max && (
          <PhotoPick
            onFiles={(f) => void add(f)}
            multiple
            disabled={busy}
            shootLabel="찍기"
            look="tile"
            busyLabel={busy ? "줄이는 중…" : null}
          />
        )}
        <p className="text-xs text-[var(--muted)]">
          사진을 이 칸에 끌어 놓거나, 화면 캡처를 Ctrl+V 로 붙여 넣어도 됩니다(
          {files.length}/{max}장).
        </p>
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div data-drop="off" hidden>
          <input
            ref={holder}
            type="file"
            name="photos"
            multiple
            accept="image/*"
            tabIndex={-1}
          />
        </div>
      </div>
    </Shell>
  );
}
