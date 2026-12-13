"use client";
// 끝난 칸 길게 눌러 끝 되돌리기(대표 2026-12-13 "공장장·대표 본인만, 확인 창 뒤", "끝낸 작업자도"). 그 사람에게만 이 감싸개를 쓴다.
// 0.7초 누르면 확인 창 → 예면 boardAction(intent reopen)을 보낸다. 짧게 누르면 아무 일 없음.
import { useRef, type ReactNode } from "react";
import { askConfirm } from "@/app/_confirm";
import { boardAction } from "./actions";

export function ReopenHold({ woId, cellId, what, back, className, style, chip, children }: { woId: string; cellId: string; what: string; back: string; className: string; style: React.CSSProperties; chip: string; children: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const down = () => {
    stop();
    timer.current = setTimeout(async () => {
      timer.current = null;
      if (await askConfirm(`${what} 끝을 되돌릴까요?\n작업 중으로 돌아갑니다(시작 시각·작업자는 그대로, 끝 시각·걸린 시간만 지움). 기록이 남습니다.`, { ok: "끝 되돌리기" }))
        form.current?.requestSubmit();
    }, 700);
  };
  return (
    <form ref={form} action={boardAction}>
      <input type="hidden" name="intent" value="reopen" />
      <input type="hidden" name="woId" value={woId} />
      <input type="hidden" name="cells" value={cellId} />
      <input type="hidden" name="back" value={back} />
      <div
        data-chip={chip}
        className={`${className} cursor-pointer select-none`}
        style={style}
        title="길게 누르면 끝 되돌리기(작업 중으로)"
        onPointerDown={down}
        onPointerUp={stop}
        onPointerLeave={stop}
        onContextMenu={(e) => e.preventDefault()}
      >
        {children}
      </div>
    </form>
  );
}
