"use client";
// 서명란: 손가락·펜·마우스로 그린 서명을 PNG 로 숨은 칸 signature 에 넣는다.
import { useEffect, useRef, useState } from "react";
import { trimCanvas } from "../stamp-image";

/** trim: 빈 가장자리를 잘라 낸다(서류에 찍을 서명 등록용) */
export function SignaturePad({ name = "signature", hint = "이 칸에 고객(탁송이면 기사)이 서명합니다", trim = false }: { name?: string; hint?: string; trim?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const drawing = useRef(false);
  // 숨은 칸의 value 는 속성으로 다뤄져 다시 그릴 때 지워지므로 상태로 묶는다
  const [data, setData] = useState("");
  const has = data !== "";

  const inked = useRef(false);

  // 화면에 보이는 크기에 맞춰 그림판 크기를 잡는다. 접힌 칸(<details> '매장에서 서명 받기' 등) 안에서는
  // 처음 그릴 때 폭이 0이라 그림판이 0×0이 되어 선이 안 보였다. 펼쳐지면(크기 바뀜)·누를 때 다시 잡는다.
  const fit = () => {
    const c = canvas.current;
    if (!c) return false;
    const r = c.getBoundingClientRect();
    const w = Math.round(r.width * 2);
    const h = Math.round(r.height * 2);
    if (w === 0 || h === 0) return false;
    if (c.width === w && c.height === h) return true;
    // 이미 그린 서명이 있으면 지우지 않는다(보이는 크기만 늘거나 줄어든다)
    if (inked.current && c.width > 0 && c.height > 0) return true;
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
    return true;
  };

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  // 누른 곳을 그림판 좌표로(보이는 크기와 그림판 크기가 달라도 맞게)
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    const sx = r.width ? c.width / 2 / r.width : 1;
    const sy = r.height ? c.height / 2 / r.height : 1;
    return [(e.clientX - r.left) * sx, (e.clientY - r.top) * sy] as const;
  };
  const changed = () => queueMicrotask(() => hidden.current?.form?.dispatchEvent(new Event("change", { bubbles: true })));
  const save = () => {
    // 실제로 선을 그린 때만 '서명을 받았습니다'
    if (canvas.current && inked.current && canvas.current.width > 0) setData(((trim && trimCanvas(canvas.current)) || canvas.current).toDataURL("image/png"));
    changed();
  };
  const clear = () => {
    const c = canvas.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    inked.current = false;
    fit();
    setData("");
    changed();
  };

  return (
    <div id="signature" tabIndex={-1}>
      <input ref={hidden} type="hidden" name={name} value={data} />
      <canvas
        ref={canvas}
        className="h-36 w-full touch-none rounded-md border-2 border-dashed border-[var(--line-strong)] bg-white"
        aria-label="서명란"
        onPointerDown={(e) => {
          if (!fit()) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          inked.current = true;
          const ctx = e.currentTarget.getContext("2d")!;
          const [x, y] = pos(e);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 0.1, y + 0.1);
          ctx.stroke();
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d")!;
          const [x, y] = pos(e);
          ctx.lineTo(x, y);
          ctx.stroke();
        }}
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          save();
        }}
      />
      <div className="mt-1 flex items-center justify-between text-xs text-[var(--muted)]">
        <span>{has ? "서명을 받았습니다" : hint}</span>
        <button type="button" onClick={clear} className="text-[var(--accent)] hover:underline">
          지우고 다시
        </button>
      </div>
    </div>
  );
}
