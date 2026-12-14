"use client";
// 보고서 표: 열 제목을 누르면 정렬(큰 순 → 작은 순 → 원래 차례), 찾기 칸과 글 열 값 고르기(▾)로 거르기(대표 2026-12-05).
// 거르면 합계 줄은 남은 줄로 다시 셈한다. 화면에서만 바꾸고, 인쇄·엑셀(CSV)은 원래 표 전체(page.tsx 의 인쇄용 표·csv 경로).
import Link from "@/app/_link";
import { useMemo, useState } from "react";
import type { Cell, Col, Row } from "@/modules/report/kit";

const fmtNum = (v: number, unit?: string) => (unit === "원" || unit === "건" || unit === "대" || !unit ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString("ko-KR");
const toneCls = { danger: "text-[var(--danger)]", warn: "text-[var(--warn,#b45309)]", ok: "text-[var(--ok)]" } as const;
const NO_SUM = new Set(["%", "일", "점", "회"]);
const show = (v: Cell, c?: Col) => (typeof v === "number" ? fmtNum(v, c?.unit) : (v ?? "—"));

export function ReportTable({ cols, rows, total }: { cols: Col[]; rows: Row[]; /** 보고서가 정한 합계 줄(null=없음, "auto"=숫자 칸 더하기) */ total: Cell[] | null | "auto" }) {
  const [sort, setSort] = useState<{ i: number; dir: 1 | -1 } | null>(null);
  const [q, setQ] = useState("");
  const [picks, setPicks] = useState<Record<number, string[]>>({});
  const [open, setOpen] = useState<number | null>(null);
  // 값 고르기는 글 열 가운데 값 종류가 2~30개인 것만
  const choices = useMemo(
    () =>
      cols.map((c, i) => {
        if (c.num) return null;
        const vs = [...new Set(rows.map((r) => String(r.cells[i] ?? "—")))];
        return vs.length >= 2 && vs.length <= 30 ? vs.sort((a, b) => a.localeCompare(b, "ko")) : null;
      }),
    [cols, rows],
  );
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let out = rows.filter((r) => {
      for (const [k, vs] of Object.entries(picks)) if (vs.length && !vs.includes(String(r.cells[Number(k)] ?? "—"))) return false;
      if (!words.length) return true;
      const text = r.cells.map((v, i) => String(show(v, cols[i]))).join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
    if (sort) {
      const { i, dir } = sort;
      out = [...out].sort((a, b) => {
        const x = a.cells[i];
        const y = b.cells[i];
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ko", { numeric: true })) * dir;
      });
    }
    return out;
  }, [rows, cols, q, picks, sort]);
  const filtered = shown.length !== rows.length;
  const tot: Cell[] | null =
    total === "auto"
      ? shown.length && cols.some((c) => c.num)
        ? cols.map((c, i) => (i === 0 ? (filtered ? "합계(거른 줄)" : "합계") : c.num && !NO_SUM.has(c.unit ?? "") ? shown.reduce((a, r) => a + (typeof r.cells[i] === "number" ? (r.cells[i] as number) : 0), 0) : null))
        : null
      : filtered
        ? null
        : total;
  const click = (i: number) => setSort((s) => (!s || s.i !== i ? { i, dir: cols[i].num ? -1 : 1 } : s.dir === (cols[i].num ? -1 : 1) ? { i, dir: (s.dir * -1) as 1 | -1 } : null));
  const togglePick = (i: number, v: string) => setPicks((p) => ({ ...p, [i]: p[i]?.includes(v) ? p[i].filter((x) => x !== v) : [...(p[i] ?? []), v] }));
  const anyPick = Object.values(picks).some((v) => v.length);

  return (
    <div>
      {rows.length > 5 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="표에서 찾기(낱말 여럿은 띄어 쓰기)"
            aria-label="표에서 찾기"
            className="h-8 w-56 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2"
          />
          {(filtered || sort) && (
            <>
              <span className="text-[var(--muted)]">
                {shown.length}/{rows.length}줄
              </span>
              <button
                type="button"
                className="text-[var(--accent)] hover:underline"
                onClick={() => {
                  setQ("");
                  setPicks({});
                  setSort(null);
                }}
              >
                처음대로
              </button>
            </>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-left text-xs text-[var(--muted)]">
              {cols.map((c, i) => (
                <th key={i} className={`relative py-1 pr-2 ${c.num ? "text-right" : ""}`} aria-sort={sort?.i === i ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                  <button type="button" onClick={() => click(i)} className="hover:text-[var(--fg)]" title="눌러서 정렬(큰 순 → 작은 순 → 원래 차례)">
                    {c.label}
                    {c.unit && !c.label.includes(c.unit) ? `(${c.unit})` : ""}
                    <span className={sort?.i === i ? "text-[var(--accent)]" : "opacity-30"}>{sort?.i === i ? (sort.dir === 1 ? " ▲" : " ▼") : " ↕"}</span>
                  </button>
                  {choices[i] && (
                    <button type="button" onClick={() => setOpen(open === i ? null : i)} className={`ml-1 ${picks[i]?.length ? "text-[var(--accent)]" : ""}`} title="값 골라 거르기" aria-label={`${c.label} 값 골라 거르기`}>
                      ▾{picks[i]?.length ? picks[i].length : ""}
                    </button>
                  )}
                  {open === i && choices[i] && (
                    <div className="absolute left-0 top-full z-20 mt-1 max-h-64 w-56 overflow-y-auto rounded-md border border-[var(--line)] bg-[var(--surface)] p-2 text-sm font-normal text-[var(--fg)] shadow-[var(--shadow-lg)]">
                      {choices[i]!.map((v) => (
                        <label key={v} className="flex cursor-pointer items-center gap-2 py-0.5">
                          <input type="checkbox" data-assist="group" checked={!!picks[i]?.includes(v)} onChange={() => togglePick(i, v)} />
                          <span className="truncate">{v}</span>
                        </label>
                      ))}
                      <div className="mt-1 flex justify-between border-t border-[var(--line)] pt-1 text-xs">
                        <button type="button" className="text-[var(--accent)]" onClick={() => setPicks((p) => ({ ...p, [i]: [] }))}>
                          모두 보기
                        </button>
                        <button type="button" className="text-[var(--accent)]" onClick={() => setOpen(null)}>
                          닫기
                        </button>
                      </div>
                    </div>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, ri) => (
              <tr key={ri} className={`border-t border-[var(--line)] ${row.tone ? toneCls[row.tone] : ""}`}>
                {row.cells.map((v, i) => {
                  const c = cols[i];
                  const text = show(v, c);
                  return (
                    <td key={i} className={`py-1.5 pr-2 ${c?.num ? "text-right whitespace-nowrap tabular-nums" : ""}`}>
                      {i === 0 && row.href ? (
                        <Link href={row.href} className="text-[var(--accent)] hover:underline">
                          {text}
                        </Link>
                      ) : (
                        text
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={cols.length} className="py-2 text-[var(--muted)]">
                  맞는 줄이 없습니다{anyPick || q ? " — '처음대로'를 누르면 모두 보입니다" : ""}
                </td>
              </tr>
            )}
          </tbody>
          {tot && (
            <tfoot>
              <tr className="border-t-2 border-[var(--line)] font-semibold">
                {tot.map((v, i) => (
                  <td key={i} className={`py-1.5 pr-2 ${cols[i]?.num ? "text-right whitespace-nowrap tabular-nums" : ""}`}>
                    {typeof v === "number" ? fmtNum(v, cols[i]?.unit) : (v ?? "")}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
