"use client";
// 저장하지 않은 내용 지키기(대표 지시 2026-12-03).
// 예전에는 창 닫기·새로고침(beforeunload)만 물어서, 사이드 메뉴·경로·화면 안 링크·뒤로가기로 나가면 고친 값이 말없이 사라졌다.
// 이제 앱 안에서 다른 화면으로 갈 때도 이 창을 띄운다: 고친 칸을 보여 주고 [저장 안 하고 이동] / [계속 고치기].
// 고친 것을 아는 쪽은 양식 도우미(_assist.tsx)다. 양식마다 registerDirty 로 '지금 고친 칸' 함수를 맡겨 둔다.
// 창 닫기·새로고침은 브라우저가 정한 기본 확인 창만 띄울 수 있다(_assist.tsx 의 beforeunload).
import "./_back-close"; // 창 닫기 뒤로가기를 이 지킴이보다 먼저 받게(불러오는 순서로 먼저 붙는다)
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { josa } from "@/modules/platform/josa";

export type DirtyField = { label: string; value: string };
type Source = () => DirtyField[] | null;

const sources = new Set<Source>();
/** 지금 화면에서 '저장 안 하고 이동'을 고른 뒤라 묻지 않는다(다음 화면이 그려지면 풀린다) */
let released = false;

/** 양식 하나를 맡긴다. 고친 것이 없으면 null(또는 빈 배열)을 돌려주는 함수. 되돌리는 함수를 돌려준다 */
export function registerDirty(fn: Source): () => void {
  // 새 화면의 양식이 붙으면 다시 묻기 시작한다
  released = false;
  sources.add(fn);
  return () => sources.delete(fn);
}

function dirtyNow(): DirtyField[] {
  if (released) return [];
  const out: DirtyField[] = [];
  for (const s of sources) {
    try {
      const d = s();
      if (d?.length) out.push(...d);
    } catch {
      /* 양식이 이미 사라졌으면 무시 */
    }
  }
  return out;
}

/** 저장하지 않고 나가도 되는지(양식 도우미의 beforeunload 도 이것을 본다) */
export const leaveReleased = () => released;
/** 지금 화면에서 저장하지 않고 고친 칸(실시간 반영이 이 화면을 다시 읽어도 되는지 볼 때) */
export const dirtyFields = () => dirtyNow();

type Ask = { to: string; label: string; fields: DirtyField[]; resolve: (ok: boolean) => void };
let asker: ((a: Omit<Ask, "resolve">) => Promise<boolean>) | null = null;

/**
 * 코드로 화면을 옮기기 전에 부른다(메뉴 찾기 Enter 등). 고친 것이 없으면 바로 true.
 * 있으면 창을 띄우고 사람이 '저장 안 하고 이동'을 누르면 true.
 */
export async function confirmLeave(to: string, label?: string): Promise<boolean> {
  const fields = dirtyNow();
  if (!fields.length || !asker) return true;
  const ok = await asker({ to, label: label ?? "", fields });
  if (ok) released = true;
  return ok;
}

const sameScreen = (a: URL, b: URL) => a.pathname === b.pathname && a.search === b.search;

export function LeaveGuard() {
  const router = useRouter();
  const path = usePathname();
  const [ask, setAskState] = useState<Ask | null>(null);
  const askRef = useRef<Ask | null>(null);
  const setAsk = (a: Ask | null) => {
    askRef.current = a;
    setAskState(a);
  };
  const close = (ok: boolean) => {
    const a = askRef.current;
    setAsk(null);
    a?.resolve(ok);
  };
  const keep = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    asker = (a) => new Promise<boolean>((resolve) => setAsk({ ...a, resolve }));
    return () => {
      asker = null;
    };
  }, []);

  // 다음 화면이 그려지면 다시 묻기 시작한다
  useEffect(() => {
    released = false;
  }, [path]);

  // 링크 누르기: Next 의 Link 보다 먼저(문서 capture 단계) 가로챈다
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download") || a.dataset.noGuard != null) return;
      let to: URL;
      try {
        to = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (to.origin !== location.origin) return;
      const here = new URL(location.href);
      if (sameScreen(to, here)) return; // 같은 화면 안 #이동
      if (/\/(csv|xlsx|pdf)$/.test(to.pathname)) return; // 내려받기
      const fields = dirtyNow();
      if (!fields.length) return;
      e.preventDefault();
      e.stopPropagation();
      const label = (a.getAttribute("aria-label") || a.textContent || "").replace(/\s+/g, " ").trim();
      setAsk({
        to: to.pathname + to.search + to.hash,
        label,
        fields,
        resolve: (ok) => {
          if (!ok) return;
          released = true;
          router.push(to.pathname + to.search + to.hash);
        },
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [router]);

  // 뒤로가기: 고친 것이 생기면 같은 주소 칸을 하나 더 쌓아 두고, 뒤로가기는 그 칸을 빼는 데 쓰게 한다.
  // 창(window) capture 로 Next 보다 먼저 받아 Next 가 화면을 바꾸지 않게 한다.
  useEffect(() => {
    let armed = false;
    const arm = () => {
      if (armed || !dirtyNow().length) return;
      armed = true;
      history.pushState({ ...(history.state ?? {}), __leaveGuard: 1 }, "", location.href);
    };
    const onInput = () => setTimeout(arm, 0);
    const onPop = (e: PopStateEvent) => {
      if (!armed) return;
      armed = false;
      const fields = dirtyNow();
      if (!fields.length) return; // 저장했거나 되돌렸으면 그냥 지나간다(같은 주소 칸이라 화면은 그대로)
      e.stopImmediatePropagation();
      setAsk({
        to: "",
        label: "이전 화면",
        fields,
        resolve: (ok) => {
          if (ok) {
            released = true;
            history.back();
          } else arm();
        },
      });
    };
    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onInput, true);
    window.addEventListener("popstate", onPop, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("change", onInput, true);
      window.removeEventListener("popstate", onPop, true);
    };
  }, []);

  useEffect(() => {
    if (!ask) return;
    keep.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 창이 열릴 때만
  }, [ask]);

  if (!ask) return null;
  const shown = ask.fields.slice(0, 6);
  const more = ask.fields.length - shown.length;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/35 p-4" onClick={() => close(false)}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="leave-title"
        className="w-full max-w-md rounded-xl bg-[var(--surface)] p-5 shadow-[var(--shadow-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        <p id="leave-title" className="text-lg font-bold">저장하지 않은 내용이 있습니다</p>
        <p className="mt-1 text-sm text-[var(--muted)]">
          이대로 {ask.label ? <b className="text-[var(--fg)]">{ask.label}</b> : "다른 화면"}{josa(ask.label || "다른 화면", "으로")} 가면 아래 고친 칸이 사라집니다.
        </p>
        <ul className="mt-3 space-y-1 rounded-lg bg-[var(--surface-2)] px-3 py-2 text-sm">
          {shown.map((f, i) => (
            <li key={i} className="flex gap-2">
              <span className="shrink-0 font-medium">• {f.label}</span>
              {f.value && <span className="min-w-0 truncate text-[var(--muted)]">→ {f.value}</span>}
            </li>
          ))}
          {more > 0 && <li className="text-[var(--muted)]">외 {more}칸</li>}
        </ul>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => close(true)}
            className="min-h-10 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3.5 text-sm text-[var(--danger)] hover:bg-[var(--danger-soft)]"
          >
            저장 안 하고 이동
          </button>
          <button
            ref={keep}
            type="button"
            onClick={() => close(false)}
            className="min-h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-white"
          >
            계속 고치기
          </button>
        </div>
        <p className="mt-2 text-xs text-[var(--muted)]">Esc나 창 밖을 누르면 &lsquo;계속 고치기&rsquo;입니다.</p>
      </div>
    </div>
  );
}
