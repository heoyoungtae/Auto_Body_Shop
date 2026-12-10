"use client";
// 양식 밖(패널 제목 줄 등)에 둔 저장 단추: 그 양식에서 바꾼 것이 있을 때만 켠다(대표 2026-12-10 "저장 버튼은 변경된 경우만 활성").
// 처음 값과 지금 값(FormData)을 견주어 다르면 켠다. 고를 목록이 숨은 칸 값을 바꾸는 경우도 있어 속성 변화도 지켜본다.
import { useEffect, useState, type ReactNode } from "react";
import { SubmitButton } from "./_submit";

const snap = (f: HTMLFormElement) =>
  JSON.stringify(
    Array.from(new FormData(f).entries())
      .filter(([, v]) => typeof v === "string")
      .map(([k, v]) => [k, v]),
  );

export function DirtySubmit({ form, children, variant = "secondary", initiallyDirty = false }: { form: string; children: ReactNode; variant?: "primary" | "secondary" | "danger"; /** 화면이 처음 값을 채워 둔 칸이 있어 아직 저장 안 된 값이 있을 때 */ initiallyDirty?: boolean }) {
  const [dirty, setDirty] = useState(initiallyDirty);
  useEffect(() => {
    const f = document.getElementById(form);
    if (!(f instanceof HTMLFormElement)) return;
    const base = snap(f);
    const check = () => setDirty(initiallyDirty || snap(f) !== base);
    const later = () => requestAnimationFrame(check);
    f.addEventListener("input", later);
    f.addEventListener("change", later);
    f.addEventListener("click", later);
    f.addEventListener("reset", later);
    const mo = new MutationObserver(later);
    mo.observe(f, { attributes: true, subtree: true, childList: true, attributeFilter: ["value"] });
    return () => {
      f.removeEventListener("input", later);
      f.removeEventListener("change", later);
      f.removeEventListener("click", later);
      f.removeEventListener("reset", later);
      mo.disconnect();
    };
  }, [form, initiallyDirty]);
  return (
    <SubmitButton form={form} variant={variant} disabled={!dirty}>
      {children}
    </SubmitButton>
  );
}
