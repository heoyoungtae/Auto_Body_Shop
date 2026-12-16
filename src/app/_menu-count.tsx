"use client";
// 메뉴 옆 숫자를 지금 열린 화면이 가진 값으로 맞춘다(대표 2026-12-16 "메뉴 숫자와 목록이 같이").
// 메뉴 숫자는 서버가 따로 저장한 값을 그리므로, 그 목록 화면이 방금 새로 읽은 값과 잠깐 어긋날 수 있다.
// 목록 화면이 떠 있는 동안은 그 화면이 보인 건수를 메뉴에 그대로 쓰고, 화면을 떠나면 서버 값으로 돌아간다.
import { useEffect, useSyncExternalStore } from "react";

const vals = new Map<string, number | null>();
const subs = new Set<() => void>();
let snap: Record<string, number | null> = {};
const fire = () => {
  snap = Object.fromEntries(vals);
  subs.forEach((f) => f());
};

/** 목록 화면에 둔다: 이 화면이 떠 있는 동안 메뉴(href) 숫자 = n(0이면 숨김) */
export function MenuCount({ href, n }: { href: string; n: number }) {
  useEffect(() => {
    vals.set(href, n > 0 ? n : null);
    fire();
  }, [href, n]);
  useEffect(
    () => () => {
      vals.delete(href);
      fire();
    },
    [href],
  );
  return null;
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
const EMPTY: Record<string, number | null> = {};

/** 서버 숫자 위에 열린 화면 값을 덮는다. 로그인 끊김·모양 바뀜('!')은 그대로, 화면 값 null 은 숨김 */
export function overlayCounts(counts: Record<string, number | "!">, over: Record<string, number | null>): Record<string, number | "!"> {
  if (!Object.keys(over).length) return counts;
  const out: Record<string, number | "!"> = { ...counts };
  for (const [k, v] of Object.entries(over)) {
    if (out[k] === "!") continue;
    if (v == null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** 사이드 메뉴가 쓴다 */
export function useMenuCounts(counts: Record<string, number | "!">): Record<string, number | "!"> {
  return overlayCounts(counts, useSyncExternalStore(subscribe, () => snap, () => EMPTY));
}
