"use client";
// 판금 사진 판독(시험): 사진을 찍거나 골라 판독기에 보낸다. 결과는 아래 기록에만 남고 견적에는 넣지 않는다.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PhotoPick } from "../../photo-pick";
import { shrink } from "../../repairs/photo-slots";
import { SelectField, TextField } from "../../_input";
import { buttonClass } from "../../_ui";
import { judgeUploadAction } from "./actions";

type Pic = { blob: Blob; url: string };

export function LabUpload({ parts, max, ready }: { parts: { value: string; label: string }[]; max: number; ready: boolean }) {
  const router = useRouter();
  const [pics, setPics] = useState<Pic[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const add = async (files: File[]) => {
    setError(null);
    setBusy("사진 줄이는 중…");
    try {
      const next: Pic[] = [];
      for (const f of files) {
        const { blob } = await shrink(f);
        next.push({ blob, url: URL.createObjectURL(blob) });
      }
      setPics((p) => [...p, ...next].slice(0, max));
      if (pics.length + next.length > max) setNote(`사진은 한 번에 ${max}장까지라 앞의 ${max}장만 둡니다`);
    } catch {
      setError("사진을 읽지 못했습니다");
    } finally {
      setBusy(null);
    }
  };

  const send = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!pics.length) {
      setError("사진을 한 장 이상 찍거나 골라 주세요");
      return;
    }
    setError(null);
    setNote(null);
    setBusy("판독 중…(10~40초)");
    const fd = new FormData(e.currentTarget);
    for (const p of pics) fd.append("file", p.blob, `photo.${p.blob.type === "image/webp" ? "webp" : "jpg"}`);
    try {
      const r = await judgeUploadAction(fd);
      if (!r.ok) throw new Error(r.error);
      if (r.error) setNote(`판독하지 못했습니다: ${r.error}`);
      for (const p of pics) URL.revokeObjectURL(p.url);
      setPics([]);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "판독하지 못했습니다");
    } finally {
      setBusy(null);
    }
  };

  return (
    <form onSubmit={send} className="space-y-3">
      {error && (
        <p role="alert" className="text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      {note && <p className="text-sm text-[var(--muted)]">{note}</p>}
      <div className="flex flex-wrap gap-2">
        {pics.map((p, i) => (
          <div key={p.url} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt={`고른 사진 ${i + 1}`} className="h-20 w-28 rounded object-cover" />
            <button type="button" aria-label="이 사진 빼기" onClick={() => setPics((x) => x.filter((y) => y !== p))} className="absolute top-0.5 right-0.5 rounded-full bg-black/60 px-1.5 text-xs text-white">
              ×
            </button>
          </div>
        ))}
        {pics.length < max && <PhotoPick onFiles={add} multiple look="tile" disabled={!!busy} busyLabel={busy} />}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <SelectField help="sheetLab.part" name="part" options={parts} placeholder="모름·고르지 않음" />
        <TextField help="sheetLab.memo" name="memo" />
      </div>
      <button type="submit" disabled={!!busy || !ready} className={buttonClass("primary")}>
        {busy && pics.length ? busy : "판독하기"}
      </button>
    </form>
  );
}
