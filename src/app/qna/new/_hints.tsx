"use client";
// 질문을 쓰는 동안 바로 보이는 도움(대표 2026-12-24 "앱 응급조치"): 궁금한 것 칸에 친 낱말로
// 앱 화면 도움말과 전에 답한 '모두 보는 질문'을 찾아 보여 준다. 미리 적어 둔 글이라 기다리지 않는다
import Link from "@/app/_link";
import { useEffect, useState } from "react";

export type Hint = { kind: "help" | "qna"; title: string; text: string; href: string };

const words = (s: string) => s.toLowerCase().split(/[\s,.?!·()'"]+/).filter((w) => w.length >= 2);

export function QnaHints({ hints }: { hints: Hint[] }) {
  const [q, setQ] = useState("");
  useEffect(() => {
    const el = document.querySelector<HTMLInputElement>('#qna-new input[name="title"]');
    const body = document.querySelector<HTMLTextAreaElement>('#qna-new textarea[name="body"]');
    const read = () => setQ(`${el?.value ?? ""} ${body?.value ?? ""}`);
    el?.addEventListener("input", read);
    body?.addEventListener("input", read);
    read();
    return () => {
      el?.removeEventListener("input", read);
      body?.removeEventListener("input", read);
    };
  }, []);
  const ws = words(q);
  if (!ws.length) return null;
  const scored = hints
    .map((h) => {
      const hay = `${h.title} ${h.text}`.toLowerCase();
      const score = ws.reduce((n, w) => n + (h.title.toLowerCase().includes(w) ? 3 : hay.includes(w) ? 1 : 0), 0) + (h.kind === "qna" ? 1 : 0);
      return { h, score };
    })
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (!scored.length) return null;
  return (
    <div className="rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-sm">
      <p className="mb-1 text-xs text-[var(--muted)]">묻기 전에 이것을 먼저 보세요. 풀리면 묻지 않아도 됩니다.</p>
      <ul className="space-y-1">
        {scored.map(({ h }) => (
          <li key={h.href} className="min-w-0 truncate">
            <span className="mr-1 text-xs text-[var(--muted)]">{h.kind === "qna" ? "전에 답한 질문" : "도움말"}</span>
            <Link href={h.href} className="font-medium text-[var(--accent)]" target="_blank">
              {h.title}
            </Link>
            <span className="ml-1 text-xs text-[var(--muted)]">{h.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
