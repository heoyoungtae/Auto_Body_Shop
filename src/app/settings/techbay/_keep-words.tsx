"use client";
// 낱말 줄 '고치기'의 '더할 낱말' 칸은 저장하면 칸 내용 전체로 바뀐다. 이미 더한 낱말을 칸에서 지운 채 저장하면
// 그 낱말이 빠지므로 저장 단추에 확인 창을 붙인다(대표 2026-12-24 '2열'이 모르게 빠짐). 창은 _delete-guard 가 띄운다
import { useEffect, useRef } from "react";

const split = (s: string) => s.split(/[,，、\n]/).map((w) => w.replace(/\s+/g, "")).filter(Boolean);

export function KeepWordsAsk({ had }: { had: string[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    const input = form?.querySelector<HTMLInputElement>('input[name="add"]');
    const save = form?.querySelector<HTMLButtonElement>('button[name="intent"][value="save"]');
    if (!form || !input || !save) return;
    const keep = had.map((w) => w.replace(/\s+/g, ""));
    const sync = () => {
      const now = new Set(split(input.value));
      const gone = keep.filter((w) => !now.has(w));
      if (gone.length) save.dataset.confirm = `더했던 낱말 ${gone.map((w) => `'${w}'`).join(", ")}을(를) 뺄까요?\n'더할 낱말' 칸에 남은 낱말만 저장됩니다. 빼지 않으려면 취소하고 칸에 다시 적으세요.`;
      else delete save.dataset.confirm;
    };
    sync();
    input.addEventListener("input", sync);
    return () => input.removeEventListener("input", sync);
  }, [had]);
  return <span ref={ref} hidden />;
}
