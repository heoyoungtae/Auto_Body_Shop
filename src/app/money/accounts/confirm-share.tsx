"use client";
// 확인 링크 공유(대표 2026-12-05 "카카오톡으로 링크 보낼 수도"): 휴대폰은 공유 창(카카오톡 고름), PC는 링크 복사
import { useState } from "react";
import { buttonClass } from "../../_ui";

export function ConfirmShare({ url, text }: { url: string; text: string }) {
  const [msg, setMsg] = useState("");
  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: text, text, url });
        return;
      }
    } catch {
      return;
    }
    copy();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      setMsg("복사했습니다. 카카오톡 대화방에 붙여 넣으세요");
    } catch {
      setMsg("복사하지 못했습니다. 아래 주소를 길게 눌러 복사하세요");
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={share} className={buttonClass()}>
        카카오톡으로 공유
      </button>
      <button type="button" onClick={copy} className={buttonClass("secondary")}>
        링크 복사
      </button>
      <span className="break-all text-xs text-[var(--muted)]">{msg || url}</span>
    </span>
  );
}
