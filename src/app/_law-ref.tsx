"use client";
// 글 속 법령 근거('근로기준법 제53조')를 앱 안 조문 보기로 잇고, 개정 뒤 대표가 확인하기 전이면 '개정' 표시를 붙인다(대표 2026-12-23).
import { useEffect, useState } from "react";
import Link from "@/app/_link";
import { citeKey, lawViewHref } from "@/modules/law/cite";

let cache: Promise<Set<string>> | null = null;
function openKeys() {
  cache ??= fetch("/api/law-open")
    .then((r) => (r.ok ? r.json() : { keys: [] }))
    .then((j: { keys?: string[] }) => new Set(j.keys ?? []))
    .catch(() => new Set<string>());
  return cache;
}

export function LawRef({ text, law, jo, onNavigate }: { text: string; law: string; jo: string; onNavigate?: () => void }) {
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    let on = true;
    openKeys().then((s) => on && setChanged(s.has(citeKey(law, jo))));
    return () => {
      on = false;
    };
  }, [law, jo]);
  return (
    <>
      <Link href={lawViewHref(law, jo)} onClick={onNavigate} className="text-[var(--accent)] underline decoration-dotted underline-offset-2" title="조문 보기">
        {text}
      </Link>
      {changed && <span className="ml-0.5 rounded bg-[var(--warn-soft)] px-1 text-[0.7em] text-[var(--warn)]" title="법이 바뀌었습니다. 이 글이 새 조문과 맞는지 확인 중입니다">개정</span>}
    </>
  );
}
