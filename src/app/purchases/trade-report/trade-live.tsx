"use client";
// 거래보고 확인 화면: 품명 체크를 바꾸거나 날짜 '처리'를 바꾸면 날짜별·넣을 것 합계와 넣기 단추 글을 바로 다시 셈한다(대표 2026-12-16)
import { useEffect, useRef } from "react";

type Day = { date: string; done: boolean; byItem: Record<string, { supply: number; lines: number }> };

const won = (n: number) => n.toLocaleString("ko-KR");

export function TradeLive({ days }: { days: Day[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const set = (sel: string, v: string) => {
      const el = form.querySelector<HTMLElement>(sel);
      if (el) el.textContent = v;
    };
    const run = () => {
      const boxes = Array.from(form.querySelectorAll<HTMLInputElement>("input[data-trade-item]"));
      const on = new Set(boxes.filter((b) => b.checked).map((b) => b.dataset.tradeItem!));
      const all = form.querySelector<HTMLInputElement>("input[data-trade-all]");
      if (all) {
        all.checked = on.size === boxes.length;
        all.indeterminate = on.size > 0 && on.size < boxes.length;
      }
      const sum = { lines: 0, supply: 0, vat: 0, days: 0 };
      // 넣을 날짜(건너뜀·이미 넣음 빼고)에 실제로 나오는 체크한 품명
      const used = new Set<string>();
      for (const d of days) {
        let supply = 0;
        let lines = 0;
        for (const [k, v] of Object.entries(d.byItem))
          if (on.has(k)) {
            supply += v.supply;
            lines += v.lines;
          }
        const vat = Math.round(supply * 0.1);
        set(`[data-day="${d.date}"][data-k="lines"]`, String(lines));
        set(`[data-day="${d.date}"][data-k="supply"]`, won(supply));
        set(`[data-day="${d.date}"][data-k="vat"]`, won(vat));
        set(`[data-day="${d.date}"][data-k="total"]`, won(supply + vat));
        const act = form.querySelector<HTMLSelectElement>(`select[name="act_${d.date}"]`);
        if (d.done || act?.value === "skip" || !lines) continue;
        sum.lines += lines;
        sum.supply += supply;
        sum.vat += vat;
        sum.days++;
        for (const k of Object.keys(d.byItem)) if (on.has(k)) used.add(k);
      }
      set('[data-day="sum"][data-k="lines"]', String(sum.lines));
      set('[data-day="sum"][data-k="supply"]', won(sum.supply));
      set('[data-day="sum"][data-k="vat"]', won(sum.vat));
      set('[data-day="sum"][data-k="total"]', won(sum.supply + sum.vat));
      const label = sum.days ? `발주서 ${sum.days}장 · 품명 ${used.size}개 · ${won(sum.supply + sum.vat)}원` : "넣을 것 없음";
      for (const el of document.querySelectorAll<HTMLElement>("[data-trade-count]")) el.textContent = label;
    };
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset?.tradeAll != null) for (const b of form.querySelectorAll<HTMLInputElement>("input[data-trade-item]")) b.checked = t.checked;
      run();
    };
    // 보냈다가 오류로 돌아오면 폼 도우미가 고른 값(처리 칸·체크)을 되살린다: 그 'input'·되살림 끝에도 다시 셈
    form.addEventListener("change", onChange);
    form.addEventListener("input", run);
    form.addEventListener("assist:restored", run);
    run();
    // 아래 고정 줄의 단추 글은 폼의 input 때 단추 글을 다시 읽는다: 처음 셈 뒤 한 번 알려 준다
    form.dispatchEvent(new Event("input", { bubbles: true }));
    return () => {
      form.removeEventListener("change", onChange);
      form.removeEventListener("input", run);
      form.removeEventListener("assist:restored", run);
    };
  }, [days]);
  return <span ref={ref} hidden />;
}
