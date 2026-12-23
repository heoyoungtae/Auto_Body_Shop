"use client";
// 조회 단추 없이 바로 반응하는 조회 줄(대표 2026-12-09 "조회 버튼 없애고 즉시 반응하게").
// 고르는 칸(select)은 바꾸는 즉시, 글·날짜 칸은 잠깐 멈추면 주소를 바꾼다. Enter·× 지우기(requestSubmit)도 같은 길로.
// 화면을 통째로 다시 읽지 않고 주소만 바꿔서 치는 중인 칸의 글자·커서가 그대로 남는다.
import { usePathname, useRouter } from "next/navigation";
import { useRef, useTransition, type ReactNode } from "react";

export function LiveForm({ className, children }: { className?: string; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const ref = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, start] = useTransition();
  const go = () => {
    if (timer.current) clearTimeout(timer.current);
    const f = ref.current;
    if (!f) return;
    const p = new URLSearchParams();
    for (const [k, v] of new FormData(f)) if (typeof v === "string" && v.trim()) p.set(k, v.trim());
    const qs = p.toString();
    start(() => router.replace(`${path}${qs ? `?${qs}` : ""}`, { scroll: false }));
  };
  const later = (ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(go, ms);
  };
  return (
    <form
      ref={ref}
      method="get"
      aria-busy={pending}
      className={`${className ?? ""} ${pending ? "opacity-80" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
      onChange={(e) => {
        const t = e.target as HTMLElement;
        if (t.tagName === "SELECT") go();
        else if ((t as HTMLInputElement).type === "date" || (t as HTMLInputElement).dataset.pick === "date") later(500);
      }}
      onInput={(e) => {
        const t = e.target as HTMLInputElement;
        if (t.tagName === "INPUT" && t.type !== "date" && t.dataset.pick !== "date" && t.type !== "hidden") later(300);
      }}
    >
      {children}
    </form>
  );
}
