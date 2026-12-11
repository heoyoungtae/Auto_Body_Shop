"use client";
// 차례 고치기(설정 › 견적 기준): ▲▼ 또는 줄을 끌어 놓아 차례를 바꾸고 '저장'. 저장 전에는 화면에서만 바뀐다.
import { useState, type ReactNode } from "react";
import { SubmitButton } from "../../_submit";

export type OrderRow = {
  id: string;
  label: string;
  /** 묶음 머리(앞 줄과 다를 때 줄 위에 보임) */ head?: string;
  cells?: ReactNode[];
};

const move = <T,>(list: T[], from: number, to: number) => {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
};

export function OrderEditor({
  rows,
  initial,
  canEdit,
  action,
  name,
  heads,
  saveLabel = "차례 저장",
}: {
  rows: OrderRow[];
  initial: string[];
  canEdit: boolean;
  action: (form: FormData) => void | Promise<void>;
  /** 저장할 때 보내는 칸 이름(쉼표로 이은 id) */
  name: string;
  /** 표 머리(차례·이름 뒤에 붙는 칸들) */
  heads?: string[];
  saveLabel?: string;
}) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const [order, setOrder] = useState(initial.filter((id) => byId.has(id)));
  const [drag, setDrag] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const changed = order.join() !== initial.join();
  const step = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    setOrder(move(order, i, j));
    setPicked(order[i]);
  };
  const cols = 3 + (heads?.length ?? 0);
  return (
    <form action={action}>
      <input type="hidden" name={name} value={order.join(",")} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
              {canEdit && <th className="py-1.5 font-medium" />}
              <th className="py-1.5 pr-2 text-right font-medium whitespace-nowrap">차례</th>
              <th className="py-1.5 pr-3 font-medium">이름</th>
              {heads?.map((h) => (
                <th key={h} className="py-1.5 pr-3 font-medium whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((id, i) => {
              const r = byId.get(id)!;
              // 줄 위 묶음 머리(앞, 운전석 옆 …): 앞 줄과 묶음이 바뀔 때만
              const head = r.head;
              const showHead = head && head !== byId.get(order[i - 1] ?? "")?.head;
              return [
                showHead && (
                  <tr key={`h-${id}`}>
                    <td colSpan={cols} className="pt-2 pb-1 text-xs font-semibold text-[var(--accent)]">
                      {head}
                    </td>
                  </tr>
                ),
                <tr
                  key={id}
                  draggable={canEdit}
                  onDragStart={() => setDrag(i)}
                  onDragOver={(e) => canEdit && drag !== null && e.preventDefault()}
                  onDrop={() => {
                    if (drag !== null && drag !== i) {
                      setOrder(move(order, drag, i));
                      setPicked(order[drag]);
                    }
                    setDrag(null);
                  }}
                  onDragEnd={() => setDrag(null)}
                  className={`border-t border-[var(--line)] ${picked === id ? "bg-[var(--accent-soft)]" : ""} ${drag === i ? "opacity-50" : ""} ${canEdit ? "cursor-grab" : ""}`}
                >
                  {canEdit && (
                    <td className="w-12 py-0.5 whitespace-nowrap">
                      <button type="button" onClick={() => step(i, -1)} disabled={i === 0} className="px-1 disabled:opacity-25" aria-label={`${r.label} 위로`} data-tip="한 칸 위로(줄을 끌어 놓아도 됩니다)">
                        ▲
                      </button>
                      <button type="button" onClick={() => step(i, 1)} disabled={i === order.length - 1} className="px-1 disabled:opacity-25" aria-label={`${r.label} 아래로`} data-tip="한 칸 아래로">
                        ▼
                      </button>
                    </td>
                  )}
                  <td className="w-8 py-0.5 pr-2 text-right tabular-nums text-[var(--muted)]">{i + 1}</td>
                  <td className="py-0.5 pr-3 font-medium whitespace-nowrap">{r.label}</td>
                  {r.cells?.map((c, k) => (
                    <td key={k} className="py-0.5 pr-3">
                      {c}
                    </td>
                  ))}
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <SubmitButton disabled={!changed}>{saveLabel}</SubmitButton>
          {changed && (
            <button type="button" className="text-sm text-[var(--muted)] underline" data-confirm={"저장하지 않고 바꾼 차례를 모두 버릴까요?\n버린 차례는 되돌릴 수 없어 다시 옮겨야 합니다."} onClick={() => (setOrder(initial), setPicked(null))}>
              저장 안 하고 되돌리기
            </button>
          )}
          {!changed && <span className="text-xs text-[var(--muted)]">▲▼를 누르거나 줄을 끌어 놓으면 저장 단추가 켜집니다</span>}
        </div>
      )}
    </form>
  );
}
