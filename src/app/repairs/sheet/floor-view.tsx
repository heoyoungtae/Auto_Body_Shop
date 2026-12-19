"use client";
import { Plate } from "@/app/_plate";
// 입고 차량 현황 '배치도' 보기(대표 2026-12-05 "관제 차량 위치를 참고해 공장 배치도로"):
// 관제 '위치 현황'과 같은 배치에 구역마다 옅은 바탕색(대표 "구역별 바탕색", "조색실·사무실도 다르게")을 칠하고 방마다 차를 놓는다.
// 차 한 칸 = 차 한 대(관제는 파츠마다 칸). 테크베이 차는 부위 칩(주황 작업 중·회색 대기, '차체'는 차량번호 옆), 우리 차는 지금 공정.
// 공장장·대표는 우리 차를 끌어(휴대폰은 ⇄ 누르고 구역 누름) 다른 구역에 놓는다. 테크베이 차는 관제가 원본이라 옮기지 않는다.
// 휴대폰처럼 좁은 화면은 구역을 위에서 아래로 쌓는다.
import Link from "@/app/_link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type CSSProperties } from "react";
import { FLOOR_COLS, stayWord, ZONE_COLORS, type FloorTile, type FloorView, type FloorZoneView, type ZoneColor } from "@/modules/dashboard/floor-plan";
import { TV_LATE_COLOR, TV_STATES } from "@/modules/dashboard/tv-rules";
import { moveCarAction } from "./actions";

const HATCH = "repeating-linear-gradient(45deg, var(--surface-2) 0 7px, color-mix(in srgb, var(--line) 70%, transparent) 7px 9px)";

/** 구역 바탕: 색을 화면 바탕과 섞어 옅게(어두운 화면에서도 같은 식) */
export function zoneBg(c: ZoneColor) {
  const hue = ZONE_COLORS[c].hue;
  if (c === "hatch") return { background: HATCH, borderColor: "var(--line)" };
  if (!hue) return { background: "var(--surface)", borderColor: "var(--line)" };
  return { background: `color-mix(in srgb, ${hue} var(--zone-mix), var(--surface))`, borderColor: `color-mix(in srgb, ${hue} var(--zone-line), var(--surface))` };
}
export const zoneInk = (c: ZoneColor) => {
  const hue = ZONE_COLORS[c].hue;
  return hue ? `color-mix(in srgb, ${hue} 70%, var(--fg))` : undefined;
};

const chip = "inline-block rounded px-1 text-[11px] leading-4";
/** 관제 '차체' 파츠 = 차 몸통. 차량번호 옆에 붙여 몸통이 있는 방과 떼어낸 부품만 있는 방을 한눈에 가른다(대표 2026-12-06). */
const BODY_PART = "차체";
/** 관제 '차량전체'(떼어낸 부품 없는 차체, 대표 2026-12-06)도 몸통으로 본다 */
const WHOLE_CAR = "차량전체";

function PartChip({ p }: { p: FloorTile["parts"][number] }) {
  return (
    <span
      className={`${chip} shrink-0`}
      style={{ background: p.now ? TV_STATES.work.color : TV_STATES.wait.color, color: TV_STATES.work.fg }}
      title={p.task ? `${p.name}: ${p.task}${p.now ? " 중" : " 대기"}` : p.name}
    >
      {p.name}
    </span>
  );
}

function Tile({ t, canMove, moving, onPick }: { t: FloorTile; canMove: boolean; moving: boolean; onPick: (ro: string | null) => void }) {
  const st = t.tone ? TV_STATES[t.tone] : null;
  const movable = canMove && !t.fromRsc && !!t.ro;
  const body = t.parts.find((p) => p.name === BODY_PART || p.name === WHOLE_CAR);
  const rest = t.parts.filter((p) => p !== body);
  return (
    <div
      draggable={movable}
      onDragStart={(e) => {
        if (!movable) return;
        e.dataTransfer.setData("text/ro", t.ro!);
        e.dataTransfer.effectAllowed = "move";
      }}
      className={`min-w-0 max-w-[12rem] flex-1 basis-[9.5rem] rounded-md border bg-[var(--surface)] px-2 py-1 ${t.ghost ? "border-dashed opacity-80" : "border-[var(--line)]"} ${moving ? "ring-2 ring-[var(--accent)]" : ""} ${movable ? "cursor-grab" : ""}`}
      style={t.late > 0 ? { boxShadow: `inset 3px 0 0 ${TV_LATE_COLOR}` } : undefined}
    >
      <div className="flex items-center gap-1">
        {t.ro ? (
          <Link href={`/repairs/${t.ro}`} className="truncate text-[14px] font-bold hover:text-[var(--accent)] hover:underline">
            <Plate v={t.plate} />
          </Link>
        ) : (
          <b className="truncate text-[14px]"><Plate v={t.plate} /></b>
        )}
        {body && <PartChip p={body} />}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {t.tb && <span className="rounded border border-[var(--accent)] px-1 text-[10px] leading-4 text-[var(--accent)]">TB</span>}
          {movable && (
            <button type="button" onClick={() => onPick(moving ? null : t.ro)} title="다른 구역으로 옮기기" aria-label="다른 구역으로 옮기기" className="text-[var(--muted)] hover:text-[var(--accent)]">
              ⇄
            </button>
          )}
        </span>
      </div>
      <div className="flex items-center gap-1 text-[11px] text-[var(--muted)]">
        <span className="truncate" title={t.model}>
          {t.ghost ? "관제에만 있음 · 입고 등록 안 됨" : t.model || "—"}
        </span>
        {t.over > 0 && (
          <span className={`${chip} ml-auto shrink-0 font-semibold text-white`} style={{ background: TV_LATE_COLOR }} title="머묾 기준 시간을 넘겼습니다">
            ⚠ {stayWord(t.over)}
          </span>
        )}
      </div>
      {rest.length > 0 ? (
        <div className="mt-0.5 flex flex-wrap gap-0.5">
          {rest.map((p, i) => (
            <PartChip key={i} p={p} />
          ))}
        </div>
      ) : (
        t.parts.length === 0 &&
        st && (
          <div className="mt-0.5 flex flex-wrap gap-0.5">
            <span className={chip} style={{ background: st.color, color: st.fg }}>
              {t.task ?? st.label}
            </span>
          </div>
        )
      )}
      {t.also.map((a, i) => (
        <div key={i} className="truncate text-[11px] text-[var(--accent)]" title={`＋${a}`}>
          ＋{a}
        </div>
      ))}
    </div>
  );
}

function Zone({ q, show, canMove, moving, setMoving, onDrop }: { q: FloorZoneView; show: (t: FloorTile) => boolean; canMove: boolean; moving: string | null; setMoving: (ro: string | null) => void; onDrop: (ro: string, zone: string) => void }) {
  const [over, setOver] = useState(false);
  const tiles = q.tiles.filter(show);
  const target = canMove && q.ours && q.role !== "none";
  const area = { gridColumn: `${q.x + 1} / span ${q.w}`, gridRow: `${q.y + 1} / span ${q.h}` };
  if (q.role === "none")
    return (
      <div className="flex min-h-[2rem] items-center justify-center rounded-md border text-xs text-[var(--muted)] max-md:hidden" style={{ ...area, ...zoneBg(q.color) }}>
        {q.name}
      </div>
    );
  return (
    <section
      aria-label={q.name}
      className={`min-w-0 rounded-md border p-1.5 max-md:mb-1.5 ${over || (moving && target) ? "outline-2 outline-[var(--accent)] outline-dashed" : ""} ${q.role === "ready" || q.role === "unplaced" ? "border-dashed" : ""}`}
      style={{ ...area, ...zoneBg(q.color) }}
      onDragOver={(e) => {
        if (!target) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const ro = e.dataTransfer.getData("text/ro");
        if (target && ro) onDrop(ro, q.id);
      }}
      onClick={(e) => {
        if (moving && target && e.target === e.currentTarget) onDrop(moving, q.id);
      }}
    >
      <h3 className="mb-1 flex items-center gap-2 border-b border-black/5 pb-0.5 text-xs font-semibold" style={{ color: zoneInk(q.color) }}>
        {q.name}
        <span className="ml-auto font-normal tabular-nums text-[var(--muted)]">{q.cap > 0 ? `${q.tiles.length}/${q.cap}` : `${q.tiles.length}대`}</span>
      </h3>
      {moving && target && (
        <button type="button" onClick={() => onDrop(moving, q.id)} className="mb-1 w-full rounded border border-dashed border-[var(--accent)] py-0.5 text-xs text-[var(--accent)]">
          여기에 놓기
        </button>
      )}
      <div className="flex flex-wrap gap-1">
        {tiles.map((t) => (
          <Tile key={t.key} t={t} canMove={canMove} moving={!!moving && moving === t.ro} onPick={setMoving} />
        ))}
        {tiles.length === 0 && q.tiles.length > 0 && <span className="text-xs text-[var(--muted)]">고른 조건의 차 없음</span>}
      </div>
    </section>
  );
}

/**
 * 자리 없는 차(대표 2026-12-06 관제에 '자리 안 정해짐' 구역이 없음): 배치도 윗줄 오른쪽 빈 곳(관제도 비워 둔 곳)이 있으면 거기, 없으면 배치도 아래 한 줄.
 * 우리 차를 여기로 끌어 놓으면 손으로 놓은 자리를 뺀다.
 */
function looseArea(zones: FloorZoneView[]) {
  const top = zones.filter((q) => q.y === 0);
  if (!top.length) return null;
  const x0 = Math.max(...top.map((q) => q.x + q.w));
  const h = Math.min(...top.map((q) => q.h));
  if (FLOOR_COLS - x0 < 8) return null;
  const hit = zones.some((q) => q.x + q.w > x0 && q.y < h);
  return hit ? null : { gridColumn: `${x0 + 1} / span ${FLOOR_COLS - x0}`, gridRow: `1 / span ${h}` };
}

function Loose({ tiles, area, canMove, moving, setMoving, onDrop }: { tiles: FloorTile[]; area: CSSProperties | null; canMove: boolean; moving: string | null; setMoving: (ro: string | null) => void; onDrop: (ro: string, zone: string) => void }) {
  const [over, setOver] = useState(false);
  if (!tiles.length && !moving) return area ? <div className="max-md:hidden" style={area} /> : null;
  return (
    <section
      aria-label="자리 없음"
      className={`min-w-0 rounded-md border border-dashed border-[var(--line-strong)] p-1.5 max-md:mb-1.5 ${area ? "" : "mt-1.5"} ${over || moving ? "outline-2 outline-[var(--accent)] outline-dashed" : ""}`}
      style={area ?? undefined}
      onDragOver={(e) => {
        if (!canMove) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const ro = e.dataTransfer.getData("text/ro");
        if (canMove && ro) onDrop(ro, "-");
      }}
    >
      <h3 className="mb-1 flex items-center gap-2 border-b border-black/5 pb-0.5 text-xs font-semibold text-[var(--muted)]">
        자리 없음
        <span className="font-normal">공정이 없거나 검사·출고 대기인 우리 차</span>
        <span className="ml-auto font-normal tabular-nums">{tiles.length}대</span>
      </h3>
      {moving && canMove && (
        <button type="button" onClick={() => onDrop(moving, "-")} className="mb-1 w-full rounded border border-dashed border-[var(--accent)] py-0.5 text-xs text-[var(--accent)]">
          자리 빼기
        </button>
      )}
      <div className="flex flex-wrap gap-1">
        {tiles.map((t) => (
          <Tile key={t.key} t={t} canMove={canMove} moving={!!moving && moving === t.ro} onPick={setMoving} />
        ))}
      </div>
    </section>
  );
}

export function FloorPlanView({ floor, keys, canMove, canEdit }: { floor: FloorView; keys: Set<string>; canMove: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [moving, setMoving] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pending, start] = useTransition();
  const drop = (ro: string, zone: string) =>
    start(async () => {
      setMoving(null);
      const r = await moveCarAction(ro, zone);
      setMsg(r);
      router.refresh();
    });
  const used = [...new Set(floor.zones.map((q) => q.color))].filter((c) => c !== "plain");
  const area = looseArea(floor.zones);
  const loose = (floor.loose ?? []).filter((t) => keys.has(t.rowKey));
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
        {used.map((c) => (
          <span key={c} className="inline-flex items-center gap-1">
            <span className="h-3 w-4 rounded-sm border" style={zoneBg(c)} aria-hidden />
            {ZONE_COLORS[c].label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span className={chip} style={{ background: TV_STATES.work.color, color: TV_STATES.work.fg }}>
            부위
          </span>
          작업 중
        </span>
        <span className="inline-flex items-center gap-1">
          <span className={chip} style={{ background: TV_STATES.wait.color, color: TV_STATES.wait.fg }}>
            부위
          </span>
          대기
        </span>
        <span>TB 테크베이(관제 위치)</span>
        {canMove && <span>{moving ? "놓을 구역을 누르세요(다시 ⇄ 누르면 취소)" : "우리 차는 끌거나 ⇄ 눌러 옮김"}</span>}
        {pending && <span>옮기는 중…</span>}
        {canEdit && (
          <Link href="/settings/floor-plan" className="ml-auto text-[var(--accent)] hover:underline">
            배치도 고치기
          </Link>
        )}
      </div>
      {msg && <p className={`mb-1.5 text-sm ${msg.ok ? "text-[var(--muted)]" : "text-[var(--danger)]"}`}>{msg.msg}</p>}
      {floor.unknown.length > 0 && (
        <p className="mb-1.5 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-1.5 text-sm">
          배치도에 없는 관제 위치: {floor.unknown.join(", ")}. 그 부위는 같은 차의 다른 구역(없으면 &lsquo;자리 없음&rsquo;)에 놓았습니다.
          {canEdit && (
            <>
              {" "}
              <Link href="/settings/floor-plan" className="font-semibold text-[var(--accent)] underline">
                구역과 짝짓기
              </Link>
            </>
          )}
        </p>
      )}
      <div
        className="gap-1.5 md:grid"
        style={{ gridTemplateColumns: `repeat(${FLOOR_COLS}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${floor.rows}, minmax(1.6rem, auto))` }}
      >
        {floor.zones.map((q) => (
          <Zone key={q.id} q={q} show={(t) => keys.has(t.rowKey)} canMove={canMove} moving={moving} setMoving={setMoving} onDrop={drop} />
        ))}
        {area && <Loose tiles={loose} area={area} canMove={canMove} moving={moving} setMoving={setMoving} onDrop={drop} />}
      </div>
      {!area && <Loose tiles={loose} area={null} canMove={canMove} moving={moving} setMoving={setMoving} onDrop={drop} />}
    </div>
  );
}
