"use client";
// 인쇄 단추(대표 2026-12-04 "왜 새 탭이 열리나?"): 인쇄용 화면을 새 탭으로 열지 않고,
// 보이지 않는 틀(iframe)에 불러 그 자리에서 바로 인쇄 창을 띄운다. 인쇄 창을 닫으면 지금 화면 그대로.
// 틀에서 인쇄가 안 되는 브라우저면 인쇄용 화면으로 넘어간다(그 화면의 '인쇄' 단추로 뽑기).
import { useRef, useState } from "react";
import { buttonClass } from "./_ui";

export function PrintLink({ href, children, variant, title }: { href: string; children: React.ReactNode; variant?: "secondary"; title?: string }) {
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const go = (e: React.MouseEvent) => {
    // Ctrl·가운데 단추로 누르면 예전처럼 새 탭(화면으로 보기)
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    frame.current?.remove();
    const f = document.createElement("iframe");
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    // 크기가 0이면 한 장 맞추기(_fit-page)가 높이를 잘못 재므로 A4 크기로, 화면 밖에 둔다
    f.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;visibility:hidden";
    frame.current = f;
    const done = () => setBusy(false);
    f.onload = async () => {
      const w = f.contentWindow;
      try {
        if (!w) throw new Error("no frame");
        // 글꼴·그림이 다 들어온 뒤 뽑는다(차 그림 선화 등)
        await w.document.fonts?.ready;
        await new Promise((r) => setTimeout(r, 150));
        w.focus();
        w.print();
        done();
      } catch {
        done();
        window.location.href = href;
      }
    };
    f.src = href;
    document.body.appendChild(f);
    // 너무 오래 안 뜨면 단추만 풀어 둔다
    setTimeout(done, 15000);
  };
  return (
    <>
      <a href={href} onClick={go} className={buttonClass(variant)} title={title} aria-busy={busy}>
        {busy ? "인쇄 준비 중…" : children}
      </a>
      {/* 크롬 인쇄 창은 크기를 못 바꾸므로, 인쇄 모양을 화면에 크게 띄워 보기·캡처(대표 2026-12-04) */}
      <a href={href} className="self-center text-sm text-[var(--accent)] underline-offset-2 hover:underline" title="인쇄 모양을 화면에 크게 띄워 봅니다(캡처용)">
        크게 보기
      </a>
    </>
  );
}
