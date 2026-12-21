"use client";
// 견적 화면의 차 그림: 견적 줄(진단 줄에서 만든 것)과 부위를 서로 가리킨다.
// 줄에 마우스를 올리거나 누르면 그림의 부위가, 그림의 부위·번호를 누르면 그 부위의 줄들이 강조되고 표가 그 줄로 움직인다.
// 견적 표의 줄은 data-damage(진단 줄 id)만 달아 두고, 여기서 찾아 연결한다(표는 서버가 그린다).
// 한 화면에 그림과 표 보기(대표 2026-12-04): 큰 5면 그림은 원래 자리에 그대로 두고, 표를 내려 큰 그림 윗부분이 조금이라도 가려지면
// 넓은 화면은 오른쪽 칸(sideSlot)에, 좁은 화면은 표 위(topSlot, 화면 위에 붙음)에 작은 그림이 따라온다.
// 작은 그림은 손댄 줄의 부위가 보이는 면으로 저절로 바뀌고, ⤢로 5면 전체를 크게 본다.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { roDamage } from "@/db/schema";
import type { CarLook, View } from "@/modules/repair/body-map";
import { partName } from "@/modules/repair/rules";
import { CarMap } from "./car-map";
import { damageFills, damagePins, MethodLegend, type PinSubs } from "./damage-map";

type Damage = typeof roDamage.$inferSelect;
type Face = "all" | View;

const FOLD_KEY = "est.miniMap.folded";

export function EstimateMap({ damages, scope, photos = [], car, sideSlot, topSlot, subs }: { damages: Damage[]; scope: string; photos?: { damageId: string; path: string }[]; car?: CarLook; sideSlot?: string; topSlot?: string; /** 번호마다 세부 부위에만 하는 작업(작은 점) */ subs?: PinSubs }) {
  const [part, setPart] = useState<string | null>(null);
  const [face, setFace] = useState<Face>("all");
  const [out, setOut] = useState(false);
  const [wide, setWide] = useState(false);
  const [folded, setFolded] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const big = useRef<HTMLDialogElement>(null);
  const partOf = (id: string | undefined) => damages.find((d) => d.id === id)?.part ?? null;
  const pins = damagePins(damages, subs);
  const viewOf = (id: string | undefined) => pins.find((p) => p.key === id)?.view ?? null;

  // 줄에 손대면 그 부위를 강조하고, 작은 그림은 그 부위가 보이는 면으로
  useEffect(() => {
    const root = document.getElementById(scope);
    if (!root) return;
    const rows = [...root.querySelectorAll<HTMLElement>("[data-damage]")];
    const over = (e: Event) => {
      const id = (e.currentTarget as HTMLElement).dataset.damage;
      setPart(partOf(id));
      const v = viewOf(id);
      if (v) setFace(v);
    };
    for (const r of rows) {
      r.addEventListener("mouseenter", over);
      r.addEventListener("focusin", over);
      r.addEventListener("click", over);
    }
    return () => {
      for (const r of rows) {
        r.removeEventListener("mouseenter", over);
        r.removeEventListener("focusin", over);
        r.removeEventListener("click", over);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, damages]);

  // 고른 부위의 줄에 표시
  useEffect(() => {
    const root = document.getElementById(scope);
    if (!root) return;
    for (const r of root.querySelectorAll<HTMLElement>("[data-damage]")) {
      const on = !!part && partOf(r.dataset.damage) === part;
      r.classList.toggle("bg-[var(--accent-soft)]", on);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part, scope]);

  // 큰 그림이 위로 잘렸는가(아래 표를 보는 중). 화면 밖→밖으로 한 번에 건너뛰는 경우도 있어 스크롤마다 본다
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      // 큰 그림(면 단추 아래 그림)의 윗부분이 머리줄 밑으로 조금이라도 들어가 전체가 안 보이면 작은 그림을 띄운다(대표 2026-12-04)
      const svg = ref.current?.querySelector("svg.car-map");
      if (!svg) return;
      const top = document.getElementById("site-header")?.getBoundingClientRect().bottom ?? 56;
      setOut(svg.getBoundingClientRect().top < top - 1);
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // 넓은 화면(오른쪽 칸이 있는 1280px 이상)인가, 접어 둔 상태 기억(이 기기만)
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1280px)");
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    try {
      setFolded(localStorage.getItem(FOLD_KEY) === "1");
    } catch {}
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    const id = wide ? sideSlot : topSlot;
    setSlot(id ? document.getElementById(id) : null);
  }, [wide, sideSlot, topSlot]);

  const fold = (v: boolean) => {
    setFolded(v);
    try {
      localStorage.setItem(FOLD_KEY, v ? "1" : "0");
    } catch {}
  };

  // 그림에서 부위를 누르면 강조하고, 그 부위의 첫 줄이 화면 밖이면 표를 그 줄로 옮긴다
  const pickPart = (p: string) => {
    const next = p === part ? null : p;
    setPart(next);
    if (!next) return;
    const root = document.getElementById(scope);
    const row = [...(root?.querySelectorAll<HTMLElement>("[data-damage]") ?? [])].find((r) => partOf(r.dataset.damage) === next);
    if (!row) return;
    const r = row.getBoundingClientRect();
    if (r.top < 120 || r.bottom > window.innerHeight) row.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const pinsWithJump = pins.map((p) => ({ ...p, onClick: () => pickPart(p.part) }));

  if (!damages.length) return null;
  const picked = damages.filter((d) => d.part === part);
  const shots = photos.filter((p) => picked.some((d) => d.id === p.damageId));
  const status = part ? (picked.length ? `${picked.map((d) => `${d.seq}. ${partName(d.part, d.subPart)}`).join(", ")} — 표에서 강조한 줄입니다` : "이 부위에는 견적 줄이 없습니다") : "부위를 누르거나 표의 줄에 손을 대면 서로 강조됩니다.";
  const fills = damageFills(damages, false, false, subs);
  const hi = part ? [part] : [];

  const mini = (
    <section className={`rounded-lg border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow)] ${wide ? "p-3" : "mb-2 px-2 py-1"}`} aria-label="따라오는 차 그림">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">차 그림</h2>
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted)]">{part ? picked.map((d) => `${d.seq}. ${partName(d.part, d.subPart)}`).join(", ") || partName(part, null) : "줄에 손대면 그 면으로"}</span>
        <button type="button" className="size-7 rounded text-base leading-none text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]" data-tip="5면 전체를 크게 보기" aria-label="크게 보기" onClick={() => big.current?.showModal()}>
          ⤢
        </button>
        <button type="button" className="size-7 rounded text-base leading-none text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]" data-tip={folded ? "그림 펼치기" : "그림 접기"} aria-label={folded ? "그림 펼치기" : "그림 접기"} aria-expanded={!folded} onClick={() => fold(!folded)}>
          {folded ? "▸" : "▾"}
        </button>
      </div>
      {!folded && <CarMap label="견적 부위(작은 그림)" fills={fills} pins={pinsWithJump} highlight={hi} onPick={pickPart} car={car} face={face} onFace={setFace} plain={!wide} className={wide ? "mt-1" : "[&>p]:hidden [&>div:first-child]:hidden [&_svg]:mx-auto [&_svg]:h-24 [&_svg]:w-auto"} />}
    </section>
  );

  return (
    <div ref={ref} className="mb-4">
      <CarMap label="견적 부위(색은 수리 방법)" fills={fills} pins={pinsWithJump} highlight={hi} onPick={pickPart} car={car} />
      <MethodLegend />
      <p className="mt-1 text-xs text-[var(--muted)]" role="status" aria-live="polite">
        {status}
      </p>
      {shots.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {shots.map((p) => (
            <a key={p.path} href={`/api/files/${p.path}`} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/files/${p.path}`} alt={`${partName(part!, null)} 손상 사진`} className="h-20 w-28 rounded object-cover" loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {out && slot && createPortal(mini, slot)}
      <dialog ref={big} className="m-auto w-[min(72rem,calc(100vw-2rem))] rounded-xl bg-[var(--surface)] p-4 text-[var(--fg)] shadow-xl backdrop:bg-black/40" onClick={(e) => e.target === big.current && big.current?.close()}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">차 그림 · 5면 전체</h2>
          <button type="button" className="size-8 rounded text-lg leading-none hover:bg-[var(--surface-2)]" aria-label="닫기(Esc)" data-tip="닫기(Esc)" onClick={() => big.current?.close()}>
            ✕
          </button>
        </div>
        <CarMap label="견적 부위(크게)" fills={fills} pins={pinsWithJump} highlight={hi} onPick={pickPart} car={car} />
        <MethodLegend />
      </dialog>
    </div>
  );
}
