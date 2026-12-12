"use client";
// 아이폰 홈 화면 앱 ← 단추(휴대폰 점검 3번, 대표 2026-12-12 '진행').
// 아이폰은 홈 화면에 둔 앱(브라우저 주소 줄 없이 열림)에 뒤로 단추가 없다. 그때만 머리줄 맨 왼쪽에 ← 를 둔다.
// 안드로이드·브라우저는 기기·브라우저 뒤로 단추가 있으니 보이지 않는다. 첫 화면에서도 보이지 않는다.
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const FIRST = new Set(["/", "/home", "/my", "/work/mine", "/work/tablet", "/login"]);

export function BackButton({ staff }: { staff: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const [ios, setIos] = useState(false);
  useEffect(() => setIos((navigator as Navigator & { standalone?: boolean }).standalone === true), []);
  if (!ios || FIRST.has(path)) return null;
  const back = () => {
    const from = location.href;
    history.back();
    // 앱을 이 화면에서 바로 열어 돌아갈 곳이 없으면 첫 화면으로
    setTimeout(() => location.href === from && router.push(staff ? "/home" : "/my"), 400);
  };
  return (
    <button type="button" onClick={back} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-2xl leading-none hover:bg-[var(--surface-2)]" aria-label="뒤로" title="뒤로">
      ←
    </button>
  );
}
