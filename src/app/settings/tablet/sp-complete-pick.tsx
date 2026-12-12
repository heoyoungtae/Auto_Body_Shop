"use client";
// 설정 › 작업장 태블릿 '상품화 완료 누르기'(대표 2026-12-12 "+버튼 만들어 줘", "상품화 완료 권한을 추가 지정").
// 공장장·대표 칸은 늘 보이고, '+'를 누르면 다른 역할이나 직원 한 사람을 더한다. 더한 칸도 체크 상자라 끄고 저장하면 빠진다.
// 역할 = name spComplete, 직원 = name spCompleteUsers 로 폼이 그대로 보낸다.
import { useEffect, useId, useRef, useState } from "react";
import { Shell } from "../../_input";
import { useBackClose } from "../../_back-close";
import { SP_COMPLETE_BASE, SP_COMPLETE_LABEL, SP_COMPLETE_WHO, type SpCompleteWho } from "@/modules/repair/tablet-rules";

type Person = { id: string; name: string };
const box = "flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--line)] px-2.5 has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)]";

export function SpCompletePick({ roles, users, people }: { roles: SpCompleteWho[]; users: string[]; people: Person[] }) {
  const id = useId();
  const [shownRoles, setShownRoles] = useState<SpCompleteWho[]>(() => SP_COMPLETE_WHO.filter((r) => SP_COMPLETE_BASE.includes(r) || roles.includes(r)));
  const [shownUsers, setShownUsers] = useState<string[]>(() => users.filter((u) => people.some((p) => p.id === u)));
  const [fresh, setFresh] = useState<string[]>([]);
  // 칸 묶음(.fld)이 넘침을 자르므로 고르기 창은 화면 기준(fixed)으로 '+' 바로 아래에 띄운다
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const [q, setQ] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  useBackClose(!!open, () => setOpen(null));
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    const shut = (e: Event) => !wrap.current?.contains(e.target as Node) && setOpen(null);
    window.addEventListener("scroll", shut, true);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", shut, true);
    };
  }, [open]);

  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const moreRoles = SP_COMPLETE_WHO.filter((r) => !shownRoles.includes(r));
  const moreUsers = people.filter((p) => !shownUsers.includes(p.id) && (!q.trim() || p.name.includes(q.trim())));
  const add = (k: string, isUser: boolean) => {
    if (isUser) setShownUsers((xs) => [...xs, k]);
    else setShownRoles((xs) => SP_COMPLETE_WHO.filter((r) => xs.includes(r) || r === k));
    setFresh((xs) => [...xs, k]);
    setOpen(null);
    setQ("");
  };

  return (
    <Shell fit id={id} helpKey="tablet.spComplete">
      <div id={id} role="group" className="flex flex-wrap items-center gap-1.5" ref={wrap}>
        {shownRoles.map((r) => (
          <label key={r} className={box}>
            <input type="checkbox" data-assist="group" name="spComplete" value={r} defaultChecked={roles.includes(r) || fresh.includes(r)} className="size-4" /> {SP_COMPLETE_LABEL[r]}
          </label>
        ))}
        {shownUsers.map((u) => (
          <label key={u} className={box} title="직원 한 사람">
            <input type="checkbox" data-assist="group" name="spCompleteUsers" value={u} defaultChecked={users.includes(u) || fresh.includes(u)} className="size-4" /> {nameOf.get(u) ?? "?"}
          </label>
        ))}
        <span className="relative">
          <button
            type="button"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setOpen((v) => (v ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - 264)), y: r.bottom + 4 }));
            }}
            aria-label="누를 사람 더하기"
            title="역할이나 직원을 더합니다"
            aria-expanded={!!open}
            className="grid size-10 place-items-center rounded-md border border-dashed border-[var(--line-strong)] text-xl leading-none text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            +
          </button>
          {open && (
            <div style={{ left: open.x, top: open.y }} className="fixed z-50 w-64 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] p-2 shadow-lg">
              {moreRoles.length > 0 && (
                <>
                  <p className="px-1 pb-1 text-xs text-[var(--muted)]">역할(그 역할 모두)</p>
                  <div className="mb-2 flex flex-wrap gap-1">
                    {moreRoles.map((r) => (
                      <button key={r} type="button" onClick={() => add(r, false)} className="min-h-9 rounded-md border border-[var(--line)] px-2.5 text-sm hover:border-[var(--accent)]">
                        {SP_COMPLETE_LABEL[r]}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <p className="px-1 pb-1 text-xs text-[var(--muted)]">직원 한 사람</p>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 찾기" aria-label="이름 찾기" className="mb-1 h-9 w-full rounded-md border border-[var(--line)] bg-[var(--bg)] px-2 text-sm" />
              <div className="max-h-48 overflow-y-auto">
                {moreUsers.length ? (
                  moreUsers.map((p) => (
                    <button key={p.id} type="button" onClick={() => add(p.id, true)} className="block min-h-9 w-full rounded-md px-2 text-left text-sm hover:bg-[var(--surface-2)]">
                      {p.name}
                    </button>
                  ))
                ) : (
                  <p className="px-2 py-1 text-sm text-[var(--muted)]">더할 직원이 없습니다</p>
                )}
              </div>
            </div>
          )}
        </span>
      </div>
    </Shell>
  );
}
