"use client";
// 패널 목록 '더보기'(대표 지시 2026-12-04 "업데이트 이력이 길어지면 다른 패널과 하단을 맞추고 더보기를 두어 펼쳐볼 수 있게").
// 목록 줄 가운데 처음 몇 줄만 보이고 나머지는 data-more + hidden 으로 넣어 둔다.
// PC 에서는 _panel-pack.tsx 가 패널을 옆 패널 바닥까지 늘리며 들어가는 만큼 숨긴 줄을 보인다.
// 그래도 남은 줄은 이 단추로 한꺼번에 펼친다(휴대폰 1열은 처음 줄 수만 보이고 단추로 펼침). 펼친 줄은 data-more 를 떼어 자동 배치가 다시 숨기지 않게 한다.
import { useEffect, useRef, useState } from "react";
import { holdPack } from "./_panel-pack";

export function MoreRows({ hidden, unit = "건" }: { /** 처음에 숨긴 줄 수. 처음 그릴 때부터 단추를 보여, 단추가 나중에 생겨 패널 높이가 바뀌는 일을 막는다 */ hidden: number; /** 남은 수 뒤에 붙는 말 */ unit?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [left, setLeft] = useState(hidden);
  const [open, setOpen] = useState(false);
  const panel = () => ref.current?.closest("section") ?? null;

  useEffect(() => {
    const p = panel();
    if (!p) return;
    const count = () => setLeft(p.querySelectorAll("[data-more][hidden]").length);
    count();
    const mo = new MutationObserver(count);
    mo.observe(p, { subtree: true, attributes: true, attributeFilter: ["hidden"], childList: true });
    return () => mo.disconnect();
  }, []);

  const toggle = () => {
    const p = panel();
    if (!p) return;
    if (!open) {
      for (const e of Array.from(p.querySelectorAll<HTMLElement>("[data-more]"))) {
        e.removeAttribute("data-more");
        e.dataset.moreOpen = "";
        e.hidden = false;
      }
      setOpen(true);
    } else {
      // 처음 모양으로: 다시 숨기고, 자동 배치가 들어가는 만큼 다시 보인다
      for (const e of Array.from(p.querySelectorAll<HTMLElement>("[data-more-open]"))) {
        delete e.dataset.moreOpen;
        e.dataset.more = "";
        e.hidden = true;
      }
      setOpen(false);
      p.scrollIntoView({ block: "nearest" });
    }
    // 패널 높이가 바뀌었으니 자동 배치를 다시 잰다(_panel-pack 은 화면 폭이 바뀔 때 풀었다가 다시 놓는다)
    // 펼친 패널이 다른 열로 뛰지 않게 잠시 열을 지킨다
    holdPack(1500, p);
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  };

  return (
    <button
      ref={ref}
      type="button"
      onClick={toggle}
      hidden={!open && left === 0}
      className="mt-2 w-full rounded-md border border-[var(--line)] py-1.5 text-sm text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
    >
      {open ? "접기 ▲" : `더보기 ${left}${unit} ▼`}
    </button>
  );
}
