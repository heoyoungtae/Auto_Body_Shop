"use client";
// 배치도 고치기(공장장·대표): 바둑판(가로 64칸) 위에서 구역을 끌어 옮기고 오른쪽 아래 모서리로 크기를 맞춘다.
// 구역을 누르면 오른쪽에서 이름·쓰임·바탕색·관제 위치 이름·작업장·우리 차 놓음·머묾 기준·비면 알림을 고친다.
// 저장은 한 번에(구역 전체를 JSON 으로 보냄). 값 검사는 서버(cleanPlan)가 다시 한다.
import { askConfirm } from "../../_confirm";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { SuggestInput } from "../../_suggest";
import type { FieldHelpKey } from "@/modules/help/fields";
import { Shell } from "../../_input";
import { FLOOR_COLS, FLOOR_ROWS_MAX, ZONE_COLORS, ZONE_ROLE_LABEL, ZONE_ROLES, type FloorPlan, type Zone, type ZoneColor, type ZoneRole } from "@/modules/dashboard/floor-plan";
import { zoneBg, zoneInk } from "../../repairs/sheet/floor-view";

const ROW_PX = 22;
const input = "h-9 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm";

/** 칸 하나: 이름·? 도움말(Shell) + 안의 칸(묶음 칸이라 data-assist="group") */
function F({ help, children }: { help: FieldHelpKey; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <Shell id={id} helpKey={help}>
      {children(id)}
    </Shell>
  );
}

type Drag = { id: string; mode: "move" | "size"; sx: number; sy: number; z: Zone };

export function PlanEditor({
  plan: start,
  workplaces,
  rscLocs,
  roles,
  canEdit,
  save,
  reset,
}: {
  plan: FloorPlan;
  workplaces: { id: string; name: string; bays: number }[];
  rscLocs: string[];
  roles: { value: string; label: string }[];
  canEdit: boolean;
  save: (f: FormData) => Promise<void>;
  reset: () => Promise<void>;
}) {
  const [plan, setPlan] = useState<FloorPlan>(start);
  const [sel, setSel] = useState<string | null>(start.zones[0]?.id ?? null);
  const [dirty, setDirty] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const zone = plan.zones.find((q) => q.id === sel) ?? null;

  const setZone = (id: string, patch: Partial<Zone>) => {
    setPlan((p) => ({ ...p, zones: p.zones.map((q) => (q.id === id ? { ...q, ...patch } : q)) }));
    setDirty(true);
  };
  const setAlert = (patch: Partial<FloorPlan["alert"]>) => {
    setPlan((p) => ({ ...p, alert: { ...p.alert, ...patch } }));
    setDirty(true);
  };
  const cell = () => (box.current?.clientWidth ?? 1280) / FLOOR_COLS;

  const onDown = (e: React.PointerEvent, q: Zone, mode: Drag["mode"]) => {
    setSel(q.id);
    if (!canEdit) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id: q.id, mode, sx: e.clientX, sy: e.clientY, z: q };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = Math.round((e.clientX - d.sx) / cell());
    const dy = Math.round((e.clientY - d.sy) / ROW_PX);
    if (d.mode === "move")
      setZone(d.id, { x: Math.min(FLOOR_COLS - d.z.w, Math.max(0, d.z.x + dx)), y: Math.min(plan.rows - d.z.h, Math.max(0, d.z.y + dy)) });
    else setZone(d.id, { w: Math.min(FLOOR_COLS - d.z.x, Math.max(2, d.z.w + dx)), h: Math.min(plan.rows - d.z.y, Math.max(1, d.z.h + dy)) });
  };
  const onUp = () => {
    drag.current = null;
  };

  const add = () => {
    const n = plan.zones.length + 1;
    const id = `z${Date.now().toString(36)}`;
    const q: Zone = { id, name: `새 구역 ${n}`, role: "room", x: 0, y: Math.max(0, plan.rows - 4), w: 10, h: 4, color: "plain", rsc: "", workplaceId: null, ours: true, stayMin: 0, alertEmpty: false, autoOurs: false };
    setPlan((p) => ({ ...p, zones: [...p.zones, q] }));
    setSel(id);
    setDirty(true);
  };
  const remove = (id: string) => {
    setPlan((p) => ({ ...p, zones: p.zones.filter((q) => q.id !== id) }));
    setSel(null);
    setDirty(true);
  };

  const taken = new Set(plan.zones.flatMap((q) => q.rsc.split(",").map((x) => x.replace(/\s+/g, "")).filter(Boolean)));
  const rscOpts = useMemo(() => rscLocs.map((value) => ({ value })), [rscLocs]);
  const loose = rscLocs.filter((l) => !taken.has(l.replace(/\s+/g, "")) && !plan.zones.some((q) => q.name.replace(/\s+/g, "") === l.replace(/\s+/g, "")));

  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
      <div className="min-w-0">
        <div className="overflow-x-auto">
          <div
            ref={box}
            className="relative min-w-[40rem] touch-none select-none rounded-md border border-[var(--line)]"
            style={{
              height: plan.rows * ROW_PX,
              backgroundImage: "linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px)",
              backgroundSize: `${100 / (FLOOR_COLS / 4)}% ${ROW_PX * 2}px`,
              opacity: 1,
            }}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          >
            {plan.zones.map((q) => (
              <div
                key={q.id}
                onPointerDown={(e) => onDown(e, q, "move")}
                className={`absolute overflow-hidden rounded border-2 px-1 text-xs ${canEdit ? "cursor-move" : ""} ${sel === q.id ? "z-10 ring-2 ring-[var(--accent)]" : ""} ${q.role === "ready" || q.role === "unplaced" ? "border-dashed" : ""}`}
                style={{ left: `${(q.x / FLOOR_COLS) * 100}%`, top: q.y * ROW_PX, width: `${(q.w / FLOOR_COLS) * 100}%`, height: q.h * ROW_PX, ...zoneBg(q.color) }}
              >
                <b style={{ color: zoneInk(q.color) }}>{q.name}</b>
                {q.role === "room" && q.rsc && q.rsc !== q.name && <div className="truncate text-[10px] text-[var(--muted)]">관제: {q.rsc}</div>}
                {q.role === "room" && !q.ours && <div className="text-[10px] text-[var(--muted)]">우리 차 안 놓음</div>}
                {canEdit && (
                  <span
                    onPointerDown={(e) => onDown(e, q, "size")}
                    className="absolute right-0 bottom-0 h-3 w-3 cursor-se-resize bg-[var(--accent)]"
                    title="끌어서 크기 맞추기"
                    aria-hidden
                  />
                )}
              </div>
            ))}
          </div>
        </div>
        {canEdit && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <button type="button" onClick={add} className="h-9 rounded-md border border-[var(--line-strong)] px-3 hover:bg-[var(--surface-2)]">
              ＋ 구역 더하기
            </button>
            <F help="fp.rows">
              {(id) => (
              <input
                id={id}
                data-assist="group"
                type="number"
                min={Math.max(4, ...plan.zones.map((q) => q.y + q.h))}
                max={FLOOR_ROWS_MAX}
                value={plan.rows}
                onChange={(e) => {
                  setPlan((p) => ({ ...p, rows: Math.min(FLOOR_ROWS_MAX, Math.max(4, Number(e.target.value) || p.rows)) }));
                  setDirty(true);
                }}
                className="h-9 w-16 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2"
              />
              )}
            </F>
            <span className="text-xs text-[var(--muted)]">가로 {FLOOR_COLS}칸 고정. 현황 화면에서는 차 수만큼 구역이 아래로 늘어납니다.</span>
          </div>
        )}
        {loose.length > 0 && (
          <p className="mt-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-1.5 text-sm">
            짝이 없는 관제 위치: {loose.join(", ")}. 구역을 고르고 &lsquo;관제 위치 이름&rsquo;에 적어 주세요.
          </p>
        )}
      </div>

      <div className="space-y-3">
        {zone ? (
          <fieldset disabled={!canEdit} className="space-y-2 rounded-md border border-[var(--line)] p-3">
            <legend className="px-1 text-sm font-semibold">구역: {zone.name}</legend>
            <F help="fp.name">{(id) => <input id={id} data-assist="group" className={input} value={zone.name} maxLength={30} onChange={(e) => setZone(zone.id, { name: e.target.value })} />}</F>
            <F help="fp.role">
              {(id) => (
              <select id={id} data-assist="group" className={input} value={zone.role} onChange={(e) => setZone(zone.id, { role: e.target.value as ZoneRole, ours: e.target.value !== "none" && (e.target.value !== "room" || zone.ours) })}>
                {ZONE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ZONE_ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
              )}
            </F>
            <F help="fp.color">
              {(id) => (
              <select id={id} data-assist="group" className={input} value={zone.color} onChange={(e) => setZone(zone.id, { color: e.target.value as ZoneColor })}>
                {(Object.keys(ZONE_COLORS) as ZoneColor[]).map((c) => (
                  <option key={c} value={c}>
                    {ZONE_COLORS[c].label}
                  </option>
                ))}
              </select>
              )}
            </F>
            {zone.role === "room" && (
              <>
                <F help="fp.rsc">{(id) => <SuggestInput options={rscOpts} id={id} data-assist="group" className={input} value={zone.rsc} placeholder="예: 샌딩룸#12-1" onChange={(e) => setZone(zone.id, { rsc: e.target.value })} />}</F>
                <F help="fp.workplace">
                  {(id) => (
                  <select id={id} data-assist="group" className={input} value={zone.workplaceId ?? ""} onChange={(e) => setZone(zone.id, { workplaceId: e.target.value || null })}>
                    <option value="">잇지 않음</option>
                    {workplaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                        {w.bays ? ` (${w.bays}자리)` : ""}
                      </option>
                    ))}
                  </select>
                  )}
                </F>
                <F help="fp.ours">{(id) => <input id={id} data-assist="group" type="checkbox" className="h-5 w-5" checked={zone.ours} onChange={(e) => setZone(zone.id, { ours: e.target.checked })} />}</F>
                {!zone.ours && <F help="fp.autoOurs">{(id) => <input id={id} data-assist="group" type="checkbox" className="h-5 w-5" checked={zone.autoOurs} onChange={(e) => setZone(zone.id, { autoOurs: e.target.checked })} />}</F>}
                <F help="fp.stayMin">
                  {(id) => <input id={id} data-assist="group" className={input} type="number" min={0} max={10080} step={10} value={zone.stayMin} onChange={(e) => setZone(zone.id, { stayMin: Math.max(0, Number(e.target.value) || 0) })} />}
                </F>
                <F help="fp.alertEmpty">{(id) => <input id={id} data-assist="group" type="checkbox" className="h-5 w-5" checked={zone.alertEmpty} onChange={(e) => setZone(zone.id, { alertEmpty: e.target.checked })} />}</F>
              </>
            )}
            <F help="fp.box">
              {(id) => (
                <div className="grid grid-cols-2 gap-1.5 text-xs text-[var(--muted)]">
                  {(["x", "y", "w", "h"] as const).map((k, i) => (
                    <label key={k}>
                      {{ x: "가로", y: "세로", w: "너비", h: "높이" }[k]}
                      <input id={i === 0 ? id : undefined} data-assist="group" className={input} type="number" min={k === "w" || k === "h" ? 1 : 0} value={zone[k]} onChange={(e) => setZone(zone.id, { [k]: Math.max(0, Number(e.target.value) || 0) })} />
                    </label>
                  ))}
                </div>
              )}
            </F>
            {canEdit && (
              <button type="button" data-confirm={`‘${zone.name}’ 구역을 지울까요?\n아직 저장 전이라, 저장하지 않으면 원래대로 남습니다.`} onClick={() => remove(zone.id)} className="text-sm text-[var(--danger)] hover:underline">
                이 구역 지우기
              </button>
            )}
          </fieldset>
        ) : (
          <p className="text-sm text-[var(--muted)]">왼쪽에서 구역을 누르면 여기서 고칩니다.</p>
        )}

        <fieldset disabled={!canEdit} className="space-y-2 rounded-md border border-[var(--line)] p-3">
          <legend className="px-1 text-sm font-semibold">알림(오래 머묾·빈 방)</legend>
          <F help="fp.alertOn">{(id) => <input id={id} data-assist="group" type="checkbox" className="h-5 w-5" checked={plan.alert.on} onChange={(e) => setAlert({ on: e.target.checked })} />}</F>
          <F help="fp.alertRoles">
            {(id) => (
              <div id={id} className="flex flex-wrap gap-3 text-sm">
                {roles.map((r) => (
                  <label key={r.value} className="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      data-assist="group"
                      checked={plan.alert.roles.includes(r.value as never)}
                      onChange={(e) => setAlert({ roles: e.target.checked ? [...plan.alert.roles, r.value as never] : plan.alert.roles.filter((x) => x !== r.value) })}
                    />
                    {r.label}
                  </label>
                ))}
              </div>
            )}
          </F>
          <F help="fp.alertTime">
            {(id) => (
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">
                <input id={id} data-assist="group" className={input} type="time" value={plan.alert.from} onChange={(e) => setAlert({ from: e.target.value })} />~
                <input data-assist="group" aria-label="끝 시각" className={input} type="time" value={plan.alert.to} onChange={(e) => setAlert({ to: e.target.value })} />
              </div>
            )}
          </F>
          <F help="fp.alertEvery">{(id) => <input id={id} data-assist="group" className={input} type="number" min={1} max={60} value={plan.alert.every} onChange={(e) => setAlert({ every: Number(e.target.value) || 5 })} />}</F>
          <F help="fp.emptyMin">{(id) => <input id={id} data-assist="group" className={input} type="number" min={5} max={1440} value={plan.alert.emptyMin} onChange={(e) => setAlert({ emptyMin: Number(e.target.value) || 30 })} />}</F>
          <p className="text-xs text-[var(--muted)]">영업일에 시작~끝 시각 사이에만 살펴봅니다. 같은 차·같은 빈 방은 한 번만 알립니다.</p>
        </fieldset>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <form action={save}>
              <input type="hidden" name="plan" value={JSON.stringify(plan)} />
              <button type="submit" className="h-11 rounded-md bg-[var(--accent)] px-5 text-sm font-medium text-[var(--accent-fg)]">
                저장{dirty ? " *" : ""}
              </button>
            </form>
            <form
              action={reset}
              onSubmit={(e) => {
                // 앱 확인 창으로 묻고, '예'면 다시 보낸다
                const f = e.currentTarget;
                if (f.dataset.ok === "1") return void delete f.dataset.ok;
                e.preventDefault();
                void askConfirm("관제 '위치 현황' 모양의 처음 배치로 되돌릴까요?", { ok: "되돌리기" }).then((ok) => {
                  if (!ok) return;
                  f.dataset.ok = "1";
                  f.requestSubmit();
                });
              }}
            >
              <button type="submit" className="h-11 rounded-md border border-[var(--line-strong)] px-4 text-sm">
                처음 배치로
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
