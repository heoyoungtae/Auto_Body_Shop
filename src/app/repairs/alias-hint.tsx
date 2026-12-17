"use client";
// 직원이 친 세부 부위·견적 줄 이름이 '다른 말 → 표준 말' 표에 걸리면 칸 아래에 표준 이름을 보여 주고 바꾸기 단추를 둔다(대표 2026-12-17).
// 입력을 막지 않는다: 누르지 않으면 적은 그대로 저장된다(대표 2026-12-04 입력 도움은 알림만).
import { useEffect, useRef, useState } from "react";
import { type Aliases, fixWords, standardSubName } from "@/modules/repair/sub-alias";

export function AliasHint({ field, aliases, mode, subs = {}, partField = "part" }: { field: string; aliases: Aliases; /** sub: 세부 부위 이름 전체 · text: 글 안 낱말 */ mode: "sub" | "text"; /** 부위별 세부 부위 목록(기본+더한 것) */ subs?: Record<string, string[]>; partField?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState<{ from: string; to: string } | null>(null);
  // 표·목록은 화면마다 새 객체로 올 수 있어 ref 로 들고, 듣기는 칸 이름이 바뀔 때만 다시 붙인다
  const data = useRef({ aliases, subs });
  data.current = { aliases, subs };

  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    const input = () => form.elements.namedItem(field) as HTMLInputElement | null;
    const check = () => {
      const el = input();
      const v = el?.value ?? "";
      const part = String(new FormData(form).get(partField) ?? "");
      const { aliases: a, subs: l } = data.current;
      const to = !v.trim() ? "" : mode === "sub" ? standardSubName(part, v, a, l[part] ?? []) : fixWords(v, a.words);
      const next = to.trim() && to.trim() !== v.trim() ? { from: v, to } : null;
      setNow((cur) => (cur?.from === next?.from && cur?.to === next?.to ? cur : next));
    };
    check();
    form.addEventListener("input", check);
    form.addEventListener("change", check);
    return () => {
      form.removeEventListener("input", check);
      form.removeEventListener("change", check);
    };
  }, [field, mode, partField]);

  const apply = () => {
    const el = box.current?.closest("form")?.elements.namedItem(field) as HTMLInputElement | null;
    if (!el || !now) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(el, now.to);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  return (
    <span ref={box} className="block" data-alias-hint={field}>
      {now && (
        <span className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-[var(--muted)]">표준 이름</span>
          <b>{now.to}</b>
          <button type="button" onClick={apply} className="inline-flex h-7 items-center rounded-md border border-[var(--accent)] px-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]">
            바꾸기
          </button>
        </span>
      )}
    </span>
  );
}
