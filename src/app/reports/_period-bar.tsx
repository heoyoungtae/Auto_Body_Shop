// 보고서 기간 고르기: 일·주·월·분기·반기·연, ◀ 앞 / 뒤 ▶, 임의 기간(최근 7·30·90일·올해, 시작~끝), 비교 기준(앞 기간·작년 같은 기간)
import Link from "@/app/_link";
import { COMPARE, type CompareKind, PERIOD_KINDS, type Period, type PeriodKind } from "@/modules/report/period";
import { addDays } from "@/modules/platform/time";
import { DateField } from "../_input";
import { Badge, Button, Card } from "../_ui";

/** keep: 기간을 바꿔도 이어 갈 보고서별 보기 값(차종·부위 분석의 기준 b 등) */
export function periodHref(base: string, p: { kind: string; from: string; to: string }, cmp: CompareKind, at?: string, keep: Record<string, string | undefined> = {}) {
  const c = cmp === "prev" ? "" : `&c=${cmp}`;
  const x = Object.entries(keep)
    .filter(([, v]) => v)
    .map(([k, v]) => `&${k}=${encodeURIComponent(v!)}`)
    .join("");
  return p.kind === "custom" ? `${base}?k=custom&from=${p.from}&to=${p.to}${c}${x}` : `${base}?k=${p.kind}&at=${at ?? p.from}${c}${x}`;
}

/** 자주 쓰는 임의 기간(대표 2026-12-05 "작업 평가는 수시로, 기간도 임의로") */
const RANGES: { label: string; days?: number; ytd?: boolean }[] = [
  { label: "최근 7일", days: 7 },
  { label: "최근 30일", days: 30 },
  { label: "최근 90일", days: 90 },
  { label: "올해", ytd: true },
];

/**
 * 기간 패널(대표 2026-12-05 "이 패널 정돈하라"): 한 줄에 기간 종류·◀ 기간 ▶·비교 기준, 둘째 줄에 임의 기간(빠른 기간 + 시작~끝).
 * '이 날이 든 ○ 보기'는 ◀▶와 시작~끝으로 갈음해 뺐다(주소 ?k=…&at= 은 그대로 읽음)
 */
export function PeriodBar({ base, p, q, cmp, today, keep = {} }: { base: string; p: Period; q: Period; cmp: CompareKind; today: string; keep?: Record<string, string | undefined> }) {
  const running = p.to >= today && p.from <= today;
  const kindHref = (k: PeriodKind) => periodHref(base, { kind: k, from: p.kind === "custom" ? p.to : p.from, to: p.to }, cmp, p.kind === "custom" ? p.to : running ? today : p.from, keep);
  const move = (d: string) => (p.kind === "custom" ? null : periodHref(base, { kind: p.kind, from: d, to: d }, cmp, d, keep));
  const range = (r: (typeof RANGES)[number]) => ({ kind: "custom", from: r.ytd ? `${today.slice(0, 4)}-01-01` : addDays(today, -(r.days! - 1)), to: today });
  const seg = "inline-flex overflow-hidden rounded-md border border-[var(--line)] text-sm";
  const segItem = (on: boolean) => `px-2.5 py-1 ${on ? "bg-[var(--accent)] text-white" : "hover:bg-[var(--surface-2)]"}`;
  return (
    <Card title="기간" help={{ kind: "panel", id: "rep.period" }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <nav className={`no-print ${seg}`} aria-label="기간 종류">
          {(Object.keys(PERIOD_KINDS) as PeriodKind[]).map((k) => (
            <Link key={k} href={kindHref(k)} className={`${segItem(k === p.kind)} border-r border-[var(--line)] last:border-r-0`} aria-current={k === p.kind ? "page" : undefined}>
              {PERIOD_KINDS[k]}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-1">
          {move(p.prev) && (
            <Link href={move(p.prev)!} className="no-print rounded-md px-2 py-1 hover:bg-[var(--surface-2)]" title="앞 기간" aria-label="앞 기간">
              ◀
            </Link>
          )}
          <b className="text-lg">{p.kind === "custom" ? `${p.from} ~ ${p.to}` : p.label}</b>
          {move(p.next) && p.next <= today && (
            <Link href={move(p.next)!} className="no-print rounded-md px-2 py-1 hover:bg-[var(--surface-2)]" title="뒤 기간" aria-label="뒤 기간">
              ▶
            </Link>
          )}
          {!running && p.kind !== "custom" && (
            <Link href={periodHref(base, { kind: p.kind, from: today, to: today }, cmp, today, keep)} className="no-print ml-1 text-xs text-[var(--accent)] hover:underline">
              이번 {PERIOD_KINDS[p.kind]}
            </Link>
          )}
          {running && <Badge tone="warn">진행 중 · 오늘까지</Badge>}
        </div>
        <span className="text-xs text-[var(--muted)]">
          {p.kind === "custom" ? "" : `${p.from} ~ ${p.to} · `}
          {p.days}일 · 비교 {q.label}
        </span>
        <nav className={`no-print ml-auto ${seg}`} aria-label="비교 기준">
          {(Object.keys(COMPARE) as CompareKind[]).map((c) => (
            <Link key={c} href={periodHref(base, p, c, p.from, keep)} className={`${segItem(c === cmp)} border-r border-[var(--line)] last:border-r-0`} aria-current={c === cmp ? "true" : undefined}>
              비교: {COMPARE[c]}
            </Link>
          ))}
        </nav>
      </div>
      <form method="get" action={base} className="no-print mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3 text-sm">
        <span className="text-xs text-[var(--muted)]">임의 기간</span>
        {RANGES.map((r) => {
          const x = range(r);
          const on = p.kind === "custom" && p.from === x.from && p.to === x.to;
          return (
            <Link key={r.label} href={periodHref(base, x, cmp, undefined, keep)} className={`rounded-md border border-[var(--line)] ${segItem(on)}`}>
              {r.label}
            </Link>
          );
        })}
        <input type="hidden" name="k" value="custom" />
        {cmp !== "prev" && <input type="hidden" name="c" value={cmp} />}
        {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        {/* 칸을 상자로 감싸야 양식 칸 줄 흐름 규칙(globals.css :has(> .fld))이 한 줄을 깨지 않는다 */}
        <div>
          <DateField help="rep.from" name="from" defaultValue={p.from} quick={[]} plain />
        </div>
        <span className="text-[var(--muted)]">~</span>
        <div>
          <DateField help="rep.to" name="to" defaultValue={p.to} quick={[]} plain />
        </div>
        <Button type="submit" variant="secondary">
          보기
        </Button>
      </form>
    </Card>
  );
}
