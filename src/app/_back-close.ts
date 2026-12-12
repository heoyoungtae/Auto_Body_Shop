"use client";
// 휴대폰 뒤로 단추로 열린 창 닫기(휴대폰 점검 3번, 대표 2026-12-12 '진행').
// 화면 안에서만 열고 닫는 창(결과보고서·견적 항목·장소 고르기·확인 창·메뉴 서랍 …)은 브라우저 '뒤로' 기록에 남지 않아,
// 안드로이드 뒤로 단추를 누르면 창이 아니라 화면 전체가 넘어가거나 앱이 닫혔다.
// 이제 창이 열리면 같은 주소 칸을 하나 쌓고(__win = 창 깊이), 뒤로 단추는 그 칸을 빼며 맨 위 창만 닫는다.
// 창이 닫히면(× ·창 밖·뒤로 단추 모두) 쌓아 둔 칸을 조용히 뺀다. 닫기 전에 묻는 창(예: '저장할까요?')이 뜨면 창과 칸이 그대로 남는다.
// 참고: 브라우저 기본 <dialog>(확인 창 등)는 크롬이 뒤로 단추로 스스로 닫으므로 여기 맡기지 않는다.
import { useEffect, useRef } from "react";

type Entry = { level: number; close: () => void; href: string };

const stack: Entry[] = [];
/** 우리가 부른 history.back() 이 남은 수(그 popstate 는 우리 몫이라 화면도, 다른 지킴이도 보지 않게 한다) */
let skip = 0;

const levelNow = (): number => {
  const w = (history.state as { __win?: unknown } | null)?.__win;
  return typeof w === "number" ? w : 0;
};

function push(e: Entry) {
  history.pushState({ ...(history.state ?? {}), __win: e.level }, "", location.href);
}

/** 우리 칸을 빼는 중인지(저장 안 함 지킴이가 이 뒤로가기를 묻지 않게) */
export const backCloseBusy = () => skip > 0;

if (typeof window !== "undefined") {
  // 화면(Next)이 같은 주소 기록을 바꿀 때(새로 봄 등) 창 깊이 표시가 지워지지 않게 붙여 둔다.
  const orig = history.replaceState.bind(history);
  history.replaceState = function (data: unknown, unused: string, url?: string | URL | null) {
    const w = levelNow();
    if (w > 0 && data && typeof data === "object" && !("__win" in (data as object))) {
      const same = url == null || new URL(String(url), location.href).href === location.href;
      if (same) data = { ...(data as object), __win: w };
    }
    return orig(data, unused, url);
  };

  // 다른 지킴이(저장 안 함 지킴이·화면 넘김)보다 먼저 받는다: 이 파일은 그쪽에서 불러 먼저 붙는다.
  window.addEventListener(
    "popstate",
    (ev) => {
      if (skip > 0) {
        skip--;
        ev.stopImmediatePropagation();
        return;
      }
      const now = levelNow();
      const hit = stack.filter((e) => e.level > now && e.href === location.href);
      if (!hit.length) return;
      ev.stopImmediatePropagation();
      // 칸을 먼저 다시 쌓고 닫기를 부른다. 정말 닫히면 그 창이 닫힐 때 칸을 뺀다(× 와 같은 길).
      // 닫기 전에 묻는 창('저장할까요?')이 뜨면 이 창은 그대로 열려 있고 칸도 그대로라 다음 뒤로 단추가 또 이 창을 받는다.
      for (const e of hit) push(e);
      for (const e of [...hit].reverse()) e.close();
    },
    true,
  );

  // 새로 고침 뒤에 남은 창 칸은 처음 칸으로 되돌린다(빈 뒤로 누름이 생기지 않게)
  const left = levelNow();
  if (left > 0) {
    skip++;
    history.go(-left);
  }
}

/**
 * 창이 열려 있는 동안 뒤로 단추가 이 창을 닫게 한다.
 * open: 창이 열렸는지(창 부품이 열릴 때만 그려지면 true 그대로), close: 닫는 함수(× 와 같은 것).
 */
export function useBackClose(open: boolean, close: () => void) {
  const ref = useRef(close);
  useEffect(() => {
    ref.current = close;
  });
  useEffect(() => {
    if (!open) return;
    // 깊이는 지금 열린 창 수로만 센다(화면 칸은 늘 0). 방금 닫힌 창의 칸이 아직 안 빠졌어도 겹쳐 세지 않는다
    const top = stack.reduce((m, e) => Math.max(m, e.level), 0);
    const e: Entry = { level: top + 1, close: () => ref.current(), href: location.href };
    stack.push(e);
    push(e);
    return () => {
      const i = stack.indexOf(e);
      if (i >= 0) stack.splice(i, 1);
      // 닫힘: 쌓아 둔 칸을 뺀다. 다른 화면으로 넘어가며 닫힌 것이면(주소·깊이가 바뀜) 그대로 둔다
      setTimeout(() => {
        if (location.href === e.href && levelNow() >= e.level) {
          skip++;
          history.back();
        }
      }, 0);
    };
  }, [open]);
}
