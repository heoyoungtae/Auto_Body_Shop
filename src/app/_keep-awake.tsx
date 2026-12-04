"use client";
// 화면 안 꺼짐(앱 설정 3묶음 2026-12-04): 작업장 태블릿·TV 처럼 늘 켜 둘 기기는 앱이 열려 있는 동안 화면이 꺼지지 않게 한다.
// 이 기기에만 기억(localStorage 'screen:awake'). 브라우저가 지원할 때만(Wake Lock API), 앱이 화면에 보일 때만 걸린다.
import { useEffect } from "react";

export const AWAKE_KEY = "screen:awake";
export const AWAKE_EVENT = "app:awake";

export const awakeOn = () => {
  try {
    return localStorage.getItem(AWAKE_KEY) === "1";
  } catch {
    return false;
  }
};

type Sentinel = { release: () => Promise<void> };

export function KeepAwake() {
  useEffect(() => {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Sentinel> } }).wakeLock;
    if (!wl) return;
    let s: Sentinel | null = null;
    const sync = async () => {
      if (awakeOn() && document.visibilityState === "visible") {
        if (!s) s = await wl.request("screen").catch(() => null);
      } else if (s) {
        await s.release().catch(() => undefined);
        s = null;
      }
    };
    // 화면이 다시 보이면 브라우저가 풀어 둔 것을 다시 건다
    const onVis = () => {
      s = null;
      void sync();
    };
    void sync();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener(AWAKE_EVENT, sync);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(AWAKE_EVENT, sync);
      void s?.release().catch(() => undefined);
    };
  }, []);
  return null;
}
