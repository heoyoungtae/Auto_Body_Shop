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
      }
      set('[data-day="sum"][data-k="lines"]', String(sum.lines));
      set('[data-day="sum"][data-k="supply"]', won(sum.supply));
      set('[data-day="sum"][data-k="vat"]', won(sum.vat));
      set('[data-day="sum"][data-k="total"]', won(sum.supply + sum.vat));
      set("[data-trade-count]", sum.days ? `발주서 ${sum.days}장 · 품명 ${on.size}개 · ${won(sum.supply + sum.vat)}원` : "넣을 것 없음");
    };
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset?.tradeAll != null) for (const b of form.querySelectorAll<HTMLInputElement>("input[data-trade-item]")) b.checked = t.checked;
      run();
    };
    form.addEventListener("change", onChange);
    run();
    return () => form.removeEventListener("change", onChange);
  }, [days]);
  return <span ref={ref} hidden />;
}
