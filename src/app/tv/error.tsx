"use client";
// TV 현황판 오류 화면(2026-12-09 '/tv/techbay reading n'): TV 는 보는 사람이 누를 수 없으므로 일반 오류 안내에 멈춰 있지 않고
// 오류를 기록한 뒤 잠시 뒤 저절로 다시 불러온다. 계속 나면 30초 → 1분 → 2분 … 최대 10분 간격으로 늘린다(오류 기록 폭주 막기).
import { useEffect, useState } from "react";
import { reportBrowserError } from "../_error-report";

const KEY = "abs:tv-error-retry";
const BASE_SEC = 30;
const MAX_SEC = 600;

function nextWait(): number {
  try {
    const raw = sessionStorage.getItem(KEY);
    const prev = raw ? (JSON.parse(raw) as { n: number; at: number }) : null;
    // 15분 넘게 멀쩡했으면 처음부터 다시 센다
    const n = prev && Date.now() - prev.at < 15 * 60_000 ? prev.n + 1 : 0;
    sessionStorage.setItem(KEY, JSON.stringify({ n, at: Date.now() }));
    return Math.min(MAX_SEC, BASE_SEC * 2 ** n);
  } catch {
    return BASE_SEC;
  }
}

export default function TvError({ error }: { error: Error & { digest?: string } }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    reportBrowserError(error);
    const wait = nextWait();
    setLeft(wait);
    const until = Date.now() + wait * 1000;
    const t = setInterval(() => {
      const s = Math.ceil((until - Date.now()) / 1000);
      if (s <= 0) {
        clearInterval(t);
        location.reload();
        return;
      }
      setLeft(s);
    }, 1000);
    return () => clearInterval(t);
  }, [error]);
  return (
    <div className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-4 bg-[#0c1524] p-8 text-center text-[#eef3fa]">
      <p className="text-3xl font-semibold">현황판을 다시 불러오는 중입니다</p>
      <p className="text-xl opacity-70">{left === null ? "잠시만 기다려 주세요." : `${left}초 뒤 저절로 다시 불러옵니다.`}</p>
      <button type="button" onClick={() => location.reload()} className="mt-2 rounded-md border border-[#3a4a63] px-5 py-2 text-lg">
        지금 다시 불러오기
      </button>
    </div>
  );
}
