// 보고서 한 장(보고서 센터에서 고른 것). 기간·비교 기준을 바꾸고, 숫자를 누르면 그 전표 목록으로 간다. 입력하는 값은 없다.
import type { ReactNode } from "react";
import Link from "@/app/_link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/runtime";
import { canReport, FAMILIES, reportById, reportSwitchedOff } from "@/modules/report/catalog";
import { featuresOff } from "@/modules/platform/features";
import { totalRow } from "@/modules/report/kit";
import { COMPARE, isCompare, periodFromQuery, PERIOD_KINDS } from "@/modules/report/period";
import { runReport } from "@/modules/report/run";
import { getSnapshot } from "@/modules/report/snapshot";
import { delta, fmtMetric } from "@/modules/report/service";
import { seoulDate } from "@/modules/platform/time";
import type { PanelHelpKey } from "@/modules/help/panels";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, fmtTime, PageTitle, Panels } from "../../_ui";
import { PeriodBar, periodHref } from "../_period-bar";
import { PdfButton, PrintButton } from "../print-button";
import { familyReports, FamilyTabs, ReportTabs, visibleTabs } from "../_tabs";
import { RememberTab } from "../_remember-tab";
import { ReportTable } from "../report-table";
import { ReportChart } from "../report-chart";

/** 표 칸 숫자: 단위는 머리줄에 있으므로 숫자만(원·건·대는 정수, 나머지는 소수 한 자리) */
const fmtNum = (v: number, unit?: string) => (unit === "원" || unit === "건" || unit === "대" || !unit ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString("ko-KR");

const toneCls = { danger: "text-[var(--danger)]", warn: "text-[var(--warn,#b45309)]", ok: "text-[var(--ok)]" } as const;

export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string; at?: string; from?: string; to?: string; c?: string; acct?: string; saved?: string; b?: string; g?: string; sh?: string; t?: string }> }) {
  const { id } = await params;
  const q = await searchParams;
  const user = { ...(await requireUser()), off: await featuresOff(await getDb()) };
  const def = reportById(id);
  if (!def) notFound();
  const fam = FAMILIES[def.family];
  if (reportSwitchedOff(user, def))
    return (
      <>
        <PageTitle help="reports.view" sub={def.desc}>
          {def.no}. {def.title}
        </PageTitle>
        <p className="text-sm text-[var(--muted)]">
          설정 › 간소화에서 꺼 둔 기능의 보고서입니다. 대표가{" "}
          <Link href="/settings/simplify" className="text-[var(--accent)]">
            설정 › 간소화
          </Link>
          에서 다시 켜면 볼 수 있습니다. 꺼 둔 동안의 기록은 지우지 않았습니다.
        </p>
      </>
    );
  if (!canReport(user, def))
    return (
      <>
        <PageTitle help="reports.view" sub={def.desc}>
          {def.no}. {def.title}
        </PageTitle>
        <p className="text-sm text-[var(--muted)]">이 보고서는 권한표의 &apos;{fam.label}&apos; 보기 권한이 있는 사람만 봅니다.</p>
      </>
    );
  if (def.phase)
    return (
      <>
        <PageTitle help="reports.view" sub={def.desc} std={def.std}>
          {def.no}. {def.title}
        </PageTitle>
        <FamilyTabs tabs={visibleTabs(user)} current={def.family} link />
        <ReportTabs list={familyReports(user, def.family)} current={def.id} qs="" />
        <Card title="아직 만들지 않은 보고서" help={{ kind: "panel", id: "rep.phase" }}>
          <p className="text-sm">
            <Badge tone="neutral">{def.phase}</Badge> {def.wait}
          </p>
        </Card>
      </>
    );
  const today = seoulDate();
  const p = periodFromQuery(q, today);
  const cmp = q.c && isCompare(q.c) ? q.c : "prev";
  const db = await getDb();
  const r = await runReport(db, user, id, p, cmp, undefined, { acct: q.acct, b: q.b, g: q.g, sh: q.sh, t: q.t });
  // 보고서별 보기 값(기간을 바꿔도 이어 감)
  const fl = r.body.views?.filters ?? [];
  const keep: Record<string, string | undefined> = { b: r.body.views && q.b ? q.b : undefined, g: r.body.views && q.g ? q.g : undefined };
  for (const f of fl) keep[f.key] = f.value || undefined;
  // 월 마감 승인 때 저장한 그 달 보고서(마감 저장본)
  const snap = p.kind === "month" && !q.acct && !Object.values(keep).some(Boolean) ? await getSnapshot(db, p.from.slice(0, 7), id) : null;
  const showSaved = !!snap && q.saved === "1";
  if (showSaved) {
    r.body = { ...snap.body, trends: undefined };
    r.trend = null;
  }
  const base = `/reports/${id}`;
  const extra = q.acct ? `&acct=${encodeURIComponent(q.acct)}` : "";
  const csv = `${periodHref(`${base}/csv`, p, cmp, p.from, keep)}${extra}`;
  const hwpx = `${periodHref(`${base}/hwpx`, p, cmp, p.from, keep)}${extra}`;
  const hasTarget = r.body.kpis.some((k) => k.target != null);
  return (
    <>
      <PageTitle
        help="reports.view"
        sub={`${fam.label} · ${def.desc}`}
        std={def.std}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            <Link href={`/reports?tab=${def.family}`} className={buttonClass("secondary")}>
              보고서 목록
            </Link>
            <PrintButton />
            <PdfButton fileName={`${def.title}_${p.from}_${p.to}`} />
            <a href={csv} className={buttonClass("secondary")} title="엑셀에서 바로 열리는 파일(CSV)">
              엑셀
            </a>
            <a href={hwpx} className={buttonClass("secondary")} title="한글 문서(HWPX, 한글 2014 이후에서 열림)">
              한글
            </a>
          </div>
        }
      >
        {def.no}. {def.title}
      </PageTitle>

      <FamilyTabs tabs={visibleTabs(user)} current={def.family} link />
      <RememberTab tab={def.family} />
      <ReportTabs list={familyReports(user, def.family)} current={def.id} qs={periodHref("", p, cmp, p.kind === "custom" ? undefined : p.from)} />
      <PeriodBar base={base} p={p} q={r.q} cmp={cmp} today={today} keep={keep} />
      {r.body.views && (
        <Card title={r.body.views.label} help={{ kind: "panel", id: r.body.views.help }}>
          <nav className="inline-flex overflow-hidden rounded-md border border-[var(--line)] text-sm" aria-label={r.body.views.label}>
            {r.body.views.options.map((o) => {
              const on = o.value === r.body.views!.value;
              return (
                <Link key={o.value} href={periodHref(base, p, cmp, p.kind === "custom" ? undefined : p.from, { ...keep, g: undefined, b: o.value })} aria-current={on ? "true" : undefined} className={`border-r border-[var(--line)] px-3 py-1.5 last:border-r-0 ${on ? "bg-[var(--accent)] text-[var(--accent-fg)]" : "hover:bg-[var(--surface-2)]"}`}>
                  {o.label}
                </Link>
              );
            })}
          </nav>
          {r.body.views.note && <p className="mt-2 text-xs text-[var(--muted)]">{r.body.views.note}</p>}
          {fl.map((f) => (
            <div key={f.key} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-[var(--muted)]">{f.label}</span>
              <nav className="inline-flex flex-wrap overflow-hidden rounded-md border border-[var(--line)]" aria-label={f.label}>
                {f.options.map((o) => {
                  const on = o.value === f.value;
                  return (
                    <Link key={o.value} href={periodHref(base, p, cmp, p.kind === "custom" ? undefined : p.from, { ...keep, [f.key]: o.value || undefined })} aria-current={on ? "true" : undefined} className={`border-r border-[var(--line)] px-3 py-1.5 last:border-r-0 ${on ? "bg-[var(--accent)] text-[var(--accent-fg)]" : "hover:bg-[var(--surface-2)]"}`}>
                      {o.label}
                    </Link>
                  );
                })}
              </nav>
            </div>
          ))}
        </Card>
      )}

      {snap && (
        <Card title={showSaved ? "마감 저장본을 보는 중" : "마감 저장본 있음"} help={{ kind: "panel", id: "rep.saved" }}>
          <p className="text-sm">
            {showSaved ? (
              <>
                {fmtTime(snap.savedAt)} 월 마감 승인 때 저장한 숫자입니다. 추이 그래프는 없습니다.{" "}
                <Link href={periodHref(base, p, cmp, p.from)} className="text-[var(--accent)]">
                  지금 계산으로 보기
                </Link>
              </>
            ) : (
              <>
                이 달은 월 마감 승인({fmtTime(snap.savedAt)}) 때 숫자를 저장해 두었습니다.{" "}
                <Link href={`${periodHref(base, p, cmp, p.from)}&saved=1`} className="text-[var(--accent)]">
                  마감 저장본 보기
                </Link>
              </>
            )}
          </p>
        </Card>
      )}

      {r.body.kpis.length > 0 && (
        <Card title="핵심 숫자" help={{ kind: "panel", id: `rep.r.${id}` as PanelHelpKey }}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-[var(--muted)]">
                  <th className="py-1 pr-2">항목</th>
                  <th className="pr-2 text-right">이번 기간</th>
                  <th className="pr-2 text-right">{COMPARE[cmp]}</th>
                  <th className="pr-2 text-right">변화</th>
                  {hasTarget && <th className="pr-2">목표</th>}
                  <th>비고</th>
                </tr>
              </thead>
              <tbody>
                {r.body.kpis.map((m) => {
                  const d = delta(m);
                  return (
                    <tr key={m.key} className="border-t border-[var(--line)]">
                      <td className="py-1.5 pr-2">
                        {m.href ? (
                          <Link href={m.href} className="text-[var(--accent)] hover:underline">
                            {m.label}
                          </Link>
                        ) : (
                          m.label
                        )}
                      </td>
                      <td className={`pr-2 text-right font-semibold whitespace-nowrap tabular-nums ${m.ok === false ? "text-[var(--danger)]" : m.ok ? "text-[var(--ok)]" : ""}`}>{fmtMetric(m.value, m.unit)}</td>
                      <td className="pr-2 text-right whitespace-nowrap text-[var(--muted)] tabular-nums">{m.now ? "지금 기준" : fmtMetric(m.prev, m.unit)}</td>
                      <td className={`pr-2 text-right text-xs whitespace-nowrap ${d?.tone === "ok" ? "text-[var(--ok)]" : d?.tone === "danger" ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>{d?.text ?? ""}</td>
                      {hasTarget && (
                        <td className="pr-2 text-xs whitespace-nowrap">
                          {m.target != null && `${fmtMetric(m.target, m.unit)} ${m.better === "down" ? "이하" : "이상"}`} {m.ok === false && <Badge tone="danger">미달</Badge>}
                        </td>
                      )}
                      <td className="text-xs text-[var(--muted)]">{m.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {!!r.body.charts?.length && (
        <Panels min="30rem" className="report-charts print:block print:space-y-3">
          {r.body.charts.map((ch) => (
            <Card key={ch.key} title={ch.title} help={{ kind: "panel", id: ch.help }} wide={ch.kind === "heat"}>
              <ReportChart c={ch} />
            </Card>
          ))}
        </Panels>
      )}

      {r.body.tables.map((t) => {
        const tot = totalRow(t);
        return (
          <Card key={t.key} title={`${t.title}${t.now ? " · 지금 기준" : ""}`} help={{ kind: "panel", id: t.help }}>
            {t.rows.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">{t.empty ?? "자료가 없습니다."}</p>
            ) : (
              <Fold folded={!!t.folded} count={t.rows.length}>
              {/* 화면: 정렬·거르기 되는 표(대표 2026-12-05). 인쇄: 원래 차례 전체 */}
              <div className="print:hidden">
                <ReportTable cols={t.cols} rows={t.rows} total={t.total === false ? null : Array.isArray(t.total) ? t.total : tot ? "auto" : null} />
              </div>
              <div className="hidden overflow-x-auto print:block">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-[var(--muted)]">
                      {t.cols.map((c, i) => (
                        <th key={i} className={`py-1 pr-2 ${c.num ? "text-right" : ""}`}>
                          {c.label}
                          {c.unit && !c.label.includes(c.unit) ? `(${c.unit})` : ""}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {t.rows.map((row, ri) => (
                      <tr key={ri} className={`border-t border-[var(--line)] ${row.tone ? toneCls[row.tone] : ""}`}>
                        {row.cells.map((v, i) => {
                          const c = t.cols[i];
                          const text = typeof v === "number" ? fmtNum(v, c?.unit) : (v ?? "—");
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
                  </tbody>
                  {tot && (
                    <tfoot>
                      <tr className="border-t-2 border-[var(--line)] font-semibold">
                        {tot.map((v, i) => (
                          <td key={i} className={`py-1.5 pr-2 ${t.cols[i]?.num ? "text-right whitespace-nowrap tabular-nums" : ""}`}>
                            {typeof v === "number" ? fmtNum(v, t.cols[i]?.unit) : (v ?? "")}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              </Fold>
            )}
            {t.note && <p className="mt-2 text-xs text-[var(--muted)]">{t.note}</p>}
          </Card>
        );
      })}

      {r.trend && (
        <Card title={`추이 · 최근 ${r.trend.periods.length}개 ${p.kind === "custom" ? "같은 길이 기간" : PERIOD_KINDS[p.kind]}`} help={{ kind: "panel", id: "rep.trend" }}>
          <div className="grid gap-4 md:grid-cols-2">
            {r.trend.series.map((s) => {
              const max = Math.max(1, ...s.values);
              return (
                <figure key={s.key}>
                  <figcaption className="mb-1 text-xs font-semibold">
                    {s.label} <span className="font-normal text-[var(--muted)]">이번 {fmtMetric(s.values[s.values.length - 1], s.unit)}</span>
                  </figcaption>
                  <div className="flex h-24 items-end gap-0.5" role="img" aria-label={`${s.label} 추이`}>
                    {s.values.map((v, i) => (
                      <Link key={i} href={periodHref(base, r.trend!.periods[i], cmp, r.trend!.periods[i].from)} title={`${r.trend!.periods[i].label}: ${fmtMetric(v, s.unit)}`} className="flex h-full flex-1 items-end">
                        <span className={`block w-full rounded-t-sm ${i === s.values.length - 1 ? "bg-[var(--accent)]" : "bg-[var(--accent)]/40"}`} style={{ height: `${v ? Math.max(4, (v / max) * 100) : 0}%` }} />
                      </Link>
                    ))}
                  </div>
                  <div className="mt-0.5 flex gap-0.5 text-[10px] text-[var(--muted)]">
                    {r.trend!.labels.map((l, i) => (
                      <span key={i} className="flex-1 truncate text-center">
                        {i % Math.ceil(r.trend!.labels.length / 7) === 0 || i === r.trend!.labels.length - 1 ? l : ""}
                      </span>
                    ))}
                  </div>
                </figure>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-[var(--muted)]">막대에 마우스를 올리면 값이, 누르면 그 기간 보고서가 열립니다.</p>
        </Card>
      )}

      <p className="report-sheet hidden text-xs text-[var(--muted)] print:block">
        출력: {today} · {user.name} · 통계·보고서 {def.no}. {def.title} · 비교: {COMPARE[cmp]} {r.q.label}
      </p>
      {r.body.notes?.map((n, i) => (
        <p key={i} className="text-xs text-[var(--muted)]">
          {n}
        </p>
      ))}
    </>
  );
}

/** 처음에 접어 두는 표(t.folded): 줄 수만 보이고 누르면 펼침 */
function Fold({ folded, count, children }: { folded: boolean; count: number; children: ReactNode }) {
  if (!folded) return <>{children}</>;
  return (
    <details>
      <summary className="cursor-pointer text-sm text-[var(--accent)]">{count}줄 · 펼쳐 보기</summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}
