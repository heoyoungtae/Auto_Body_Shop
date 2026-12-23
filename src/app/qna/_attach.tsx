"use client";
// 개발자 Q&A 첨부 칸(대표 2026-12-24 "첨부파일은 어디다 넣니?", "다른 파일도 받아라", "한글HWP도").
// 파일 올리기·(휴대폰) 찍기·끌어 놓기·화면 캡처 Ctrl+V. 사진은 줄여서 올린다.
// form: 묻기 화면 — 숨은 파일 칸(name=files)에 담아 '묻기'와 함께 보낸다.
// live: 질문 화면 — 고르는 대로 바로 올리고 뺀다.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { askConfirm } from "../_confirm";
import { accepts } from "../_drop-files";
import { Shell } from "../_input";
import { shrink } from "../repairs/photo-slots";

type Act = (form: FormData) => Promise<{ ok: true } | { ok: false; error: string }>;
export type Shown = { href: string; image: boolean; label: string; path?: string };

const isImg = (f: File) => /^image\/(jpeg|png|webp)$/.test(f.type);
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

async function prepare(f: File): Promise<File> {
  if (!isImg(f)) return f;
  const { blob } = await shrink(f);
  return new File([blob], f.name.replace(/\.[a-z0-9]+$/i, "") + (blob.type === "image/webp" ? ".webp" : ".jpg"), { type: blob.type });
}

export function QnaAttach({ max, accept, kinds, maxBytes, shown = [], live }: { max: number; accept: string; kinds: string; maxBytes: number; shown?: Shown[]; live?: { id: string; upload: Act; remove: Act } }) {
  const router = useRouter();
  const holder = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = shown.length + files.length;

  useEffect(() => {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    if (holder.current) holder.current.files = dt.files;
    const u = files.map((f) => (isImg(f) ? URL.createObjectURL(f) : ""));
    setUrls(u);
    return () => u.forEach((x) => x && URL.revokeObjectURL(x));
  }, [files]);

  const add = async (all: File[]) => {
    if (!all.length) return;
    setError(null);
    const list = all.filter((f) => accepts(accept, f));
    if (list.length < all.length) setError(`받지 않는 형식은 뺐습니다(${all.filter((f) => !list.includes(f)).map((f) => f.name).join(", ")}). ${kinds}만 받습니다`);
    if (!list.length) return;
    const room = max - count;
    if (room <= 0) return setError(`첨부는 ${max}개까지입니다`);
    const big = list.find((f) => f.size > maxBytes && !isImg(f));
    if (big) return setError(`'${big.name}'은(는) 너무 큽니다(파일 하나 ${kb(maxBytes)}까지)`);
    setBusy(true);
    try {
      const ready: File[] = [];
      for (const f of list.slice(0, room)) ready.push(await prepare(f));
      if (list.length > room) setError(`첨부는 ${max}개까지라 ${list.length - room}개는 뺐습니다`);
      if (live) {
        for (const f of ready) {
          const fd = new FormData();
          fd.set("id", live.id);
          fd.set("file", f, f.name);
          const r = await live.upload(fd);
          if (!r.ok) throw new Error(r.error);
        }
        router.refresh();
      } else setFiles((p) => [...p, ...ready].slice(0, max));
    } catch (e) {
      setError(e instanceof Error ? e.message : "올리지 못했습니다");
    } finally {
      setBusy(false);
    }
  };
  const removeShown = async (path: string) => {
    if (!live || !(await askConfirm("이 첨부를 뺄까요?", { ok: "빼기", danger: true }))) return;
    const fd = new FormData();
    fd.set("id", live.id);
    fd.set("path", path);
    const r = await live.remove(fd);
    if (!r.ok) setError(r.error);
    router.refresh();
  };

  // 화면 캡처 붙여 넣기(글을 붙일 때는 건드리지 않음)
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const list = Array.from(e.clipboardData?.files ?? []);
      if (!list.length) return;
      e.preventDefault();
      void add(list);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  });

  const chip = "relative flex h-20 items-center rounded-md border border-[var(--line)] bg-[var(--surface-2)] text-xs";
  const x = (on: () => void) => (
    <button type="button" aria-label="이 첨부 빼기" onClick={on} className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-[var(--danger)] text-xs text-white">
      ✕
    </button>
  );
  const body = (
    <div id="qna-files" className="space-y-2">
      {(shown.length > 0 || files.length > 0) && (
        <ul className="flex flex-wrap gap-2">
          {shown.map((s) => (
            <li key={s.href} className={s.image ? "relative" : `${chip} max-w-56 px-3`}>
              <a href={s.href} target="_blank" rel="noreferrer" className={s.image ? "" : "truncate text-[var(--accent)]"}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.image ? <img src={s.href} alt={s.label} className="h-20 w-20 rounded-md border border-[var(--line)] object-cover" loading="lazy" /> : `📎 ${s.label}`}
              </a>
              {live && s.path && x(() => void removeShown(s.path!))}
            </li>
          ))}
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className={urls[i] ? "relative" : `${chip} max-w-56 px-3`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {urls[i] ? <img src={urls[i]} alt={f.name} className="h-20 w-20 rounded-md border border-[var(--line)] object-cover" /> : <span className="truncate">📎 {f.name} · {kb(f.size)}</span>}
              {x(() => setFiles((p) => p.filter((_, j) => j !== i)))}
            </li>
          ))}
        </ul>
      )}
      {count < max && (
        <div className="flex flex-wrap items-center gap-2">
          <input ref={pick} type="file" multiple accept={accept} className="hidden" data-assist="upload" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; void add(l); }} />
          <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" data-assist="upload" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; void add(l); }} />
          <button type="button" disabled={busy} onClick={() => pick.current?.click()} className="rounded-md border border-dashed border-[var(--line-strong)] px-3 py-1.5 text-sm">
            {busy ? "올리는 중…" : "📎 파일 올리기"}
          </button>
          <button type="button" disabled={busy} onClick={() => cam.current?.click()} className="rounded-md border border-dashed border-[var(--line-strong)] px-3 py-1.5 text-sm [@media(pointer:fine)]:hidden">
            📷 찍기
          </button>
        </div>
      )}
      <p className="text-xs text-[var(--muted)]">
        {kinds}. 이 칸에 끌어 놓거나 화면 캡처를 Ctrl+V 로 붙여 넣어도 됩니다({count}/{max}개).
      </p>
      {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
      {!live && (
        <div data-drop="off" hidden>
          <input ref={holder} type="file" name="files" multiple tabIndex={-1} data-assist="upload" />
        </div>
      )}
    </div>
  );
  return live ? body : (
    <Shell id="qna-files" helpKey="qna.photos">
      {body}
    </Shell>
  );
}
