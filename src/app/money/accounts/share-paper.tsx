"use client";
// 공유 아이콘 하나(대표 2026-12-09 "PC인지 휴대폰인지에 따라 맞는 절차"):
// - 휴대폰·태블릿(손가락 화면 + 그림 공유 됨): 쪽마다 그림을 만들어 공유 창 → 카카오톡 단톡방 고르기. 공유 창에서 취소하면 아무것도 안 남김.
// - PC: 모든 쪽을 한 장으로 이어 붙여 바로 복사 → 카카오톡에서 Ctrl+V.
// - 옆 ▾: 쪽마다 따로 복사·쪽별 그림 내려받기.
// 앱은 카카오톡에서 실제로 보냈는지 모르므로(대표 "눌렀다가도 안 보낼 수 있으니") 끝나면 '보냈나요?'를 묻고 '보냈음'일 때만 업체에 줌을 적는다.
import { toCanvas } from "html-to-image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { shareSentAction, shareUnsentAction } from "./share-actions";

/** 그림으로 만들 종이: 화면 맞춤 틀(data-fit-paper) 안 종이, 또는 data-share-paper */
const PAPER_SEL = "[data-fit-paper] > *, [data-share-paper]";
/** 글씨가 또렷하게 2배 */
const SCALE = 2;

function papers(root: HTMLElement | null) {
  return root ? [...root.querySelectorAll<HTMLElement>(PAPER_SEL)] : [];
}

/** 화면 배율(zoom)이 없는 복사본을 화면 밖에 두고 그린다(보이는 화면은 그대로) */
async function drawPaper(el: HTMLElement): Promise<HTMLCanvasElement> {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none;";
  const copy = el.cloneNode(true) as HTMLElement;
  copy.style.zoom = "1";
  copy.style.margin = "0";
  host.appendChild(copy);
  document.body.appendChild(host);
  try {
    // 앱 글꼴은 기기 글꼴이라 따로 싣지 않는다
    return await toCanvas(copy, { pixelRatio: SCALE, backgroundColor: "#ffffff", skipFonts: true, cacheBust: false });
  } finally {
    host.remove();
  }
}

async function drawAll(root: HTMLElement | null) {
  const list = papers(root);
  if (!list.length) throw new Error("그림으로 만들 종이가 없습니다");
  const out: HTMLCanvasElement[] = [];
  for (const el of list) out.push(await drawPaper(el));
  return out;
}

/** 여러 쪽을 위아래로 이어 붙인 한 장(쪽 사이 회색 띠) */
function stitch(cs: HTMLCanvasElement[]) {
  if (cs.length === 1) return cs[0];
  const gap = 16 * SCALE;
  const w = Math.max(...cs.map((c) => c.width));
  const h = cs.reduce((s, c) => s + c.height, 0) + gap * (cs.length - 1);
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const g = out.getContext("2d")!;
  g.fillStyle = "#d6d9de";
  g.fillRect(0, 0, w, h);
  let y = 0;
  for (const c of cs) {
    g.drawImage(c, Math.round((w - c.width) / 2), y);
    y += c.height + gap;
  }
  return out;
}

const blobOf = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("그림을 만들지 못했습니다"))), "image/png"));

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** 손가락 화면이고 그림 공유가 되는 기기(휴대폰·태블릿) */
function phoneShare() {
  try {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const f = new File([new Uint8Array(1)], "a.png", { type: "image/png" });
    return touch && !!navigator.canShare?.({ files: [f] });
  } catch {
    return false;
  }
}

type Step = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "ask"; text: string } | { kind: "pages"; cs: HTMLCanvasElement[]; i: number } | { kind: "msg"; text: string; bad?: boolean };

export function ShareButton({ kind, ids = [], fileName, title, rootId = "share-root" }: { /** 없으면(견적서·정비명세서) '보냈나요?'를 묻지 않고 알림만 */ kind?: "trade" | "bill"; /** '보냈음' 때 업체에 줌을 적을 문서들 */ ids?: string[]; /** 그림 파일 이름(확장자 빼고) */ fileName: string; /** 공유 창 제목 */ title: string; rootId?: string }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [phone, setPhone] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => setPhone(phoneShare()), []);
  // 끝 알림은 잠깐 보이고 사라진다(잘못된 것은 남김)
  useEffect(() => {
    if (step.kind !== "msg" || step.bad) return;
    const t = setTimeout(() => setStep({ kind: "idle" }), 5000);
    return () => clearTimeout(t);
  }, [step]);
  const root = () => document.getElementById(rootId);
  // 업체에 줌을 적지 않는 종이(견적서·정비명세서)는 묻지 않고 끝 알림만
  const done = (text: string) => setStep(kind ? { kind: "ask", text } : { kind: "msg", text });
  const fail = (e: unknown) => setStep({ kind: "msg", text: e instanceof Error ? e.message : "그림을 만들지 못했습니다", bad: true });

  const main = async () => {
    if (step.kind === "busy") return;
    if (phone) {
      setStep({ kind: "busy", text: "그림 만드는 중…" });
      try {
        const cs = await drawAll(root());
        const files = await Promise.all(cs.map(async (c, i) => new File([await blobOf(c)], `${fileName}${cs.length > 1 ? `_${i + 1}` : ""}.png`, { type: "image/png" })));
        try {
          await navigator.share({ files, title });
        } catch (e) {
          // 공유 창에서 취소: 묻지 않는다
          if (e instanceof DOMException && e.name === "AbortError") return setStep({ kind: "idle" });
          throw e;
        }
        done(`${files.length}쪽을 공유 창으로 넘겼습니다`);
      } catch (e) {
        fail(e);
      }
      return;
    }
    // PC: 한 장으로 이어 붙여 복사. 누른 순간에 복사를 시작해야 브라우저가 허락한다(그림은 뒤이어 채움)
    setStep({ kind: "busy", text: "그림 만드는 중…" });
    let n = 0;
    try {
      const png = drawAll(root()).then((cs) => {
        n = cs.length;
        return blobOf(stitch(cs));
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      done(`${n > 1 ? `${n}쪽을 한 장으로 ` : ""}복사했습니다 — 카카오톡 ${kind ? "단톡방" : "대화창"}에서 Ctrl+V`);
    } catch {
      // 복사가 막힌 브라우저: 내려받기로
      try {
        const cs = await drawAll(root());
        download(await blobOf(stitch(cs)), `${fileName}.png`);
        done("복사가 안 되는 브라우저라 그림을 내려받았습니다 — 카카오톡 창에 끌어 놓으세요");
      } catch (e) {
        fail(e);
      }
    }
  };

  const perPage = async () => {
    menu.current?.removeAttribute("open");
    setStep({ kind: "busy", text: "그림 만드는 중…" });
    try {
      const cs = await drawAll(root());
      setStep({ kind: "pages", cs, i: 0 });
    } catch (e) {
      fail(e);
    }
  };
  const copyPage = async (cs: HTMLCanvasElement[], i: number) => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blobOf(cs[i]) })]);
      if (i + 1 < cs.length) setStep({ kind: "pages", cs, i: i + 1 });
      else done(`${cs.length}쪽을 모두 복사했습니다`);
    } catch (e) {
      fail(e);
    }
  };
  const files = async () => {
    menu.current?.removeAttribute("open");
    setStep({ kind: "busy", text: "그림 만드는 중…" });
    try {
      const cs = await drawAll(root());
      for (let i = 0; i < cs.length; i++) download(await blobOf(cs[i]), `${fileName}${cs.length > 1 ? `_${i + 1}` : ""}.png`);
      done(`그림 ${cs.length}개를 내려받았습니다 — 카카오톡 창에 끌어 놓으세요`);
    } catch (e) {
      fail(e);
    }
  };
  const answer = async (sent: boolean) => {
    if (!sent || !kind) return setStep({ kind: "idle" });
    const r = await shareSentAction(kind, ids);
    setStep({ kind: "msg", text: r.message, bad: !r.ok });
    if (r.ok) router.refresh();
  };

  const icon = (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12M7 8l5-5 5 5" />
      <path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
    </svg>
  );
  return (
    <span className="relative inline-flex flex-wrap items-center gap-2">
      <span className="inline-flex">
        <button type="button" onClick={main} disabled={step.kind === "busy"} title={phone ? "공유(카카오톡·문자 등)" : "그림 복사(카카오톡에서 Ctrl+V)"} aria-label="공유" className="inline-flex h-11 items-center justify-center rounded-l-md bg-[var(--accent)] px-3 text-[var(--accent-fg)] shadow-[var(--shadow)] hover:brightness-110 disabled:opacity-50">
          {icon}
        </button>
        <details ref={menu} className="relative">
          <summary aria-label="다른 방법" title="다른 방법" className="inline-flex h-11 cursor-pointer list-none items-center rounded-r-md border-l border-[var(--accent-fg)]/30 bg-[var(--accent)] px-1.5 text-xs text-[var(--accent-fg)] [&::-webkit-details-marker]:hidden">
            ▾
          </summary>
          <div className="absolute right-0 z-30 mt-1 w-48 rounded-md border border-[var(--line)] bg-[var(--surface)] p-1 text-sm shadow-lg">
            <button type="button" onClick={perPage} className="block w-full rounded px-2 py-2 text-left hover:bg-[var(--surface-2)]">
              쪽마다 따로 복사
            </button>
            <button type="button" onClick={files} className="block w-full rounded px-2 py-2 text-left hover:bg-[var(--surface-2)]">
              쪽별 그림 내려받기
            </button>
          </div>
        </details>
      </span>
      {/* 안내 글은 단추 아래 작은 상자(대표 2026-12-17 "화면 벗어남"): 단추 옆 한 줄로 길게 밀려 화면 밖으로 나가지 않게 */}
      {step.kind !== "idle" && (
        <div role="status" className="absolute right-0 top-full z-30 mt-1 w-max max-w-[min(20rem,calc(100vw-1.5rem))] rounded-md border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-sm leading-snug whitespace-normal shadow-lg">
        {step.kind === "busy" && <span className="text-[var(--muted)]">{step.text}</span>}
        {step.kind === "pages" && (
          <span className="flex flex-wrap items-center gap-2">
            {step.i > 0 && <span className="text-[var(--muted)]">{step.i}쪽 복사함 · 붙여 넣은 뒤</span>}
            <button type="button" onClick={() => copyPage(step.cs, step.i)} className="rounded-md border border-[var(--line-strong)] px-2 py-1">
              {step.i === 0 ? "1쪽 복사" : `다음 쪽 복사 (${step.i + 1}/${step.cs.length})`}
            </button>
          </span>
        )}
        {step.kind === "ask" && (
          <span className="flex flex-wrap items-center gap-1.5 text-[var(--warn)]">
            <span>{step.text}</span>
            <span className="font-semibold">· 단톡방에 보냈나요?</span>
            <button type="button" onClick={() => answer(true)} className="rounded bg-[var(--accent)] px-2 py-0.5 text-[var(--accent-fg)]">
              보냈음
            </button>
            <button type="button" onClick={() => answer(false)} className="rounded border border-[var(--line-strong)] px-2 py-0.5 text-[var(--fg)]">
              안 보냄
            </button>
          </span>
        )}
        {step.kind === "msg" && (
          <span className={`flex items-start gap-2 ${step.bad ? "text-[var(--danger)]" : "text-[var(--ok)]"}`}>
            <span>{step.text}</span>
            <button type="button" onClick={() => setStep({ kind: "idle" })} aria-label="닫기" className="text-[var(--muted)] hover:text-[var(--fg)]">
              ✕
            </button>
          </span>
        )}
        </div>
      )}
    </span>
  );
}

/** 업체에 줌 표시 + ✕ 지우기 */
export function SentMark({ kind, id, on, label = "업체에 줌" }: { kind: "trade" | "bill"; id: string; on: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ok-soft)] px-2 py-0.5 text-xs font-medium text-[var(--ok)]">
      {label} {on}
      <button
        type="button"
        disabled={busy}
        title="잘못 찍혔으면 지우기"
        aria-label="업체에 줌 지우기"
        data-confirm={`‘${label} ${on}’ 표시를 지울까요?\n잘못 찍혔을 때만 지우세요. 다시 보내면 새로 찍힙니다.`}
        className="ml-0.5 opacity-70 hover:opacity-100"
        onClick={async () => {
          setBusy(true);
          const r = await shareUnsentAction(kind, id);
          setBusy(false);
          if (r.ok) router.refresh();
        }}
      >
        ✕
      </button>
    </span>
  );
}
