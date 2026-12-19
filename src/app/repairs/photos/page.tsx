import { Plate } from "@/app/_plate";
// 수리 업무 › 수리 사진 기록(대표 2026-12-09 "진행"): 수리 건 × 부위 한 줄, 단계별 사진 장수(0장 빨강), 줄을 누르면 공정 차례 사진 띠.
// 제목 줄 ☰·▦ 로 목록 보기 / 사진 보기(진단·출고 검사 한 쌍 바둑판). 조회줄은 공용(상태 → 업체 종류 → 기간 세트 → 바로 고르기 → 찾기).
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { runList, type Q } from "@/modules/listq/core";
import { PHOTO_KINDS, photoRecordsList } from "@/modules/listq/defs/repair";
import { can } from "@/modules/auth/permissions";
import { seoulDateTime } from "@/modules/platform/time";
import { FIX_STAGES, GROUP_LABEL, GROUPS, STAGES, WORK_STAGES, type Stage } from "@/modules/repair/photo-stage";
import { pairOf, spResultLabel, type RecRow } from "@/modules/repair/photo-records";
import { requireUser } from "../../_lib/session";
import { ListBar, ListPager } from "../../_list-bar";
import { Badge, Card, Empty, PageTitle } from "../../_ui";
import { PhotoLanes, type LaneShot } from "./photo-lanes";

const DAYS = "일월화수목금토";
const withDay = (d: Date) => {
  const t = seoulDateTime(d);
  return `${t.slice(5, 10)}(${DAYS[new Date(`${t.slice(0, 10)}T00:00:00Z`).getUTCDay()]})`;
};
const ORDER: Stage[] = ["intake", "close", ...WORK_STAGES, "inspect"];
const seg = "inline-flex max-w-full flex-wrap overflow-hidden rounded-md border border-[var(--line-strong)] max-sm:w-full";
const segItem = (on: boolean) => `-mr-px -mb-px inline-flex h-11 items-center justify-center whitespace-nowrap border-r border-b border-[var(--line-strong)] px-3 text-sm max-sm:flex-auto ${on ? "bg-[var(--accent)] font-semibold text-[var(--accent-fg)]" : "hover:bg-[var(--surface-2)]"}`;
const ICON = (on: boolean) => `inline-flex h-9 w-9 items-center justify-center rounded-md border text-base ${on ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]" : "border-[var(--line-strong)] hover:bg-[var(--surface-2)]"}`;

const SP_TONE: Record<string, string> = { pending: "bg-[var(--warn-soft)] text-[var(--warn)]", fail: "bg-[var(--danger-soft)] text-[var(--danger)]", done: "bg-[var(--ok-soft)] text-[var(--ok)]" };
/** 테크베이 차: 상품화 앱 결과보고서 그대로(결과·사진·동영상·특이사항) */
function SpCounts({ sp }: { sp: NonNullable<RecRow["sp"]> }) {
  const chip = (n: number, label: string) => <span className={`flex justify-between rounded px-1.5 text-xs whitespace-nowrap ${n ? "bg-[var(--ok-soft)] text-[var(--ok)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>{label} <b className="tabular-nums">{n}</b></span>;
  return (
    <span className="grid grid-cols-[repeat(4,3.75rem)] gap-1" title={sp.memo ? `특이사항: ${sp.memo}` : undefined}>
      <span className={`col-span-2 rounded px-1.5 text-center text-xs whitespace-nowrap ${SP_TONE[sp.result] ?? "bg-[var(--surface-2)] text-[var(--muted)]"}`}>
        {spResultLabel(sp.result)}
        {sp.memo ? " ✎" : ""}
      </span>
      {chip(sp.photos, "사진")}
      {chip(sp.videos.length, "영상")}
    </span>
  );
}

function Counts({ r }: { r: RecRow }) {
  if (r.sp) return <SpCounts sp={r.sp} />;
  return (
    <span className="grid grid-cols-[repeat(4,3.75rem)] gap-1">
      {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => (
        <span key={g} className={`flex justify-between rounded px-1.5 text-xs whitespace-nowrap ${r.counts[g] ? "bg-[var(--ok-soft)] text-[var(--ok)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>
          {GROUP_LABEL[g]} <b className="tabular-nums">{r.counts[g]}</b>
        </span>
      ))}
    </span>
  );
}

const shotsOf = (r: RecRow): LaneShot[] =>
  r.photos.map((p) => ({ path: p.path, stage: p.stage, fixed: p.fixed, at: p.at ? seoulDateTime(p.at).slice(5, 16) : null, taken: p.taken, wait: p.wait, place: p.place, who: p.who, work: p.step }));

export default async function PhotoRecordsPage({ searchParams }: { searchParams: Promise<Q & { open?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const lr = await runList(db, photoRecordsList, user, q);
  const grid = q.v === "grid";
  const kind = PHOTO_KINDS.some((k) => k.v === q.k) ? q.k! : "all";
  const canFix = can(user, "work.do") || can(user, "work.assign") || can(user, "estimate.write") || can(user, "settings.edit");
  const base = "/repairs/photos";
  const total = new Set(lr.all.flatMap((r) => r.photos.map((p) => p.path))).size;
  const cars = new Set(lr.all.map((r) => r.roId)).size;
  const videos = new Set(lr.all.flatMap((r) => r.sp?.videos ?? [])).size;
  const waiting = new Set(lr.all.flatMap((r) => r.photos.filter((p) => p.wait).map((p) => p.path))).size;
  return (
    <>
      <PageTitle help="repairs.photos" std="STD-04">
        수리 사진 기록
      </PageTitle>
      <Card
        title="사진 기록"
        help={{ kind: "panel", id: "photos.list" }}
        actions={
          <span data-head-actions="" className="ml-auto flex gap-1.5">
            <Link href={`${base}${lr.qs({ v: null })}`} className={ICON(!grid)} aria-label="목록 보기" title="목록 보기">
              ☰
            </Link>
            <Link href={`${base}${lr.qs({ v: "grid" })}`} className={ICON(grid)} aria-label="사진 보기" title="사진 보기(진단·출고 검사)">
              ▦
            </Link>
          </span>
        }
      >
        <ListBar
          r={lr}
          bare
          unitLabel="곳"
          extra={
            <>
              <nav aria-label="업체 종류" className={seg}>
                {PHOTO_KINDS.map((k) => (
                  <Link key={k.v} href={`${base}${lr.qs({ k: k.v === "all" ? null : k.v, pg: null })}`} className={segItem(k.v === kind)} aria-current={k.v === kind ? "true" : undefined}>
                    {k.label}
                  </Link>
                ))}
              </nav>
              <Link href={`${base}${lr.qs({ miss: q.miss ? null : "1", pg: null })}`} className={`${seg} ${segItem(!!q.miss)}`} title="입고·진단·작업·검사 중 0장인 단계가 있는 줄만(테크베이 차는 사진·동영상이 하나도 없는 항목)">
                ⚠ 빠짐만
              </Link>
            </>
          }
        />
        <p className="-mt-2 mb-2 text-xs text-[var(--muted)]">
          차 {cars}대 · 사진 {total.toLocaleString("ko-KR")}장(입고·검사 사진은 차마다 한 번 셈){videos > 0 && ` · 동영상 ${videos.toLocaleString("ko-KR")}개`}
          {waiting > 0 && ` · 찍은 시각 읽는 중 ${waiting.toLocaleString("ko-KR")}장(관제 따라가기 때마다 차례로 채움, 그동안 '작업 중')`}
        </p>
        {!lr.rows.length ? (
          <Empty>해당하는 수리 건이 없습니다.</Empty>
        ) : grid ? (
          <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(16rem,1fr))]">
            {lr.rows.map((r) => {
              const p = pairOf(r);
              return (
                <li key={r.key} className="rounded-md border border-[var(--line)] bg-[var(--surface-2)] p-2 text-sm">
                  <div className="grid grid-cols-2 gap-1">
                    {[p.before, p.after].map((x, i) =>
                      x ? (
                        <a key={i} href={`/api/files/${x.path}`} target="_blank" rel="noreferrer" className="relative">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/api/files/${x.path}`} alt={STAGES[x.stage]} loading="lazy" className="h-28 w-full rounded object-cover" />
                          <span className="absolute top-1 left-1 rounded bg-black/60 px-1 text-[10px] text-white">{i ? "출고 검사" : STAGES[x.stage]}</span>
                        </a>
                      ) : (
                        <span key={i} className="flex h-28 items-center justify-center rounded bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
                          {i ? "출고 검사 없음" : "진단 없음"}
                        </span>
                      ),
                    )}
                  </div>
                  <p className="mt-1.5">
                    <Link href={`${base}${lr.qs({ v: null, open: r.key })}#${r.key}`} className="font-mono text-xs text-[var(--accent)]">
                      {r.docNo}
                    </Link>{" "}
                    <Plate v={r.plate} /> <span className="text-xs text-[var(--muted)]">{r.model}</span>
                  </p>
                  <p className="flex flex-wrap items-center gap-1">
                    <b>{r.label}</b> {!p.realBefore && <Badge tone="warn">진단 사진 없음</Badge>}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[60rem] table-fixed text-sm max-md:min-w-0">
              {/* 열 폭 고정(대표 12-09 "찾기칸에 입력하면 열의 간격이 달라진다"): 부위가 남은 폭을 모두 쓰고, 좁으면 가로로 밀어 본다 */}
              <colgroup>
                <col className="w-[4.75rem]" />
                <col className="w-[6.75rem]" />
                <col className="w-[6rem]" />
                <col className="w-[7rem] max-md:hidden" />
                <col />
                <col className="w-[5.5rem]" />
                <col className="w-[16.5rem]" />
                <col className="w-[4rem]" />
              </colgroup>
              <thead className="text-left text-xs whitespace-nowrap text-[var(--muted)]">
                <tr>
                  <th className="py-1.5 pr-2">입고일</th>
                  <th className="pr-2">수리 건</th>
                  <th className="pr-2">차량번호</th>
                  <th className="pr-2 max-md:hidden">차종</th>
                  <th className="pr-2">부위</th>
                  <th className="pr-2 text-right">청구 금액</th>
                  <th className="pr-2" title="테크베이 차는 상품화 앱 결과보고서의 결과·사진·동영상">단계별 사진 · 상품화 결과</th>
                  <th className="text-right">합계</th>
                </tr>
              </thead>
              <tbody>
                {lr.rows.map((r, i) => {
                  const rep = i > 0 && lr.rows[i - 1].roId === r.roId;
                  const on = q.open === r.key;
                  const p = on ? pairOf(r) : null;
                  return [
                    <tr key={r.key} id={r.key} className={`scroll-mt-24 border-t border-[var(--line)] ${on ? "bg-[var(--accent-soft)]" : ""}`}>
                      <td className="py-2 pr-2 text-xs whitespace-nowrap">{rep ? "" : withDay(r.inAt)}</td>
                      <td className="pr-2 font-mono text-xs whitespace-nowrap">
                        {rep ? (
                          <span className="text-[var(--muted)]">〃</span>
                        ) : (
                          <Link href={`/repairs/${r.roId}`} className="text-[var(--accent)]" title="수리 건 화면으로">
                            {r.docNo}
                          </Link>
                        )}
                      </td>
                      <td className="pr-2 whitespace-nowrap"><Plate v={rep ? <span className="text-[var(--muted)]">〃</span> : r.plate} /></td>
                      <td className="truncate pr-2 text-xs text-[var(--muted)] max-md:hidden" title={r.model ?? undefined}>{rep ? "" : r.model}</td>
                      <td className="truncate pr-2" title={r.label}>
                        <Link href={`${base}${lr.qs({ open: on ? null : r.key })}#${r.key}`} className="font-semibold whitespace-nowrap hover:underline" scroll={false}>
                          {r.label}
                        </Link>
                      </td>
                      <td className="pr-2 text-right whitespace-nowrap tabular-nums">{r.won ? r.won.toLocaleString("ko-KR") : "-"}</td>
                      <td className="pr-2">
                        <Counts r={r} />
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <Link href={`${base}${lr.qs({ open: on ? null : r.key })}#${r.key}`} scroll={false} className="text-[var(--accent)]" aria-label={on ? "접기" : "사진 펼치기"}>
                          {r.total}장 {on ? "▴" : "▾"}
                        </Link>
                      </td>
                    </tr>,
                    on && (
                      <tr key={`${r.key}:x`} className="bg-[var(--surface-2)]">
                        <td colSpan={8} className="p-2">
                          {r.sp?.memo && <p className="mb-1.5 text-sm">특이사항: {r.sp.memo}</p>}
                          <PhotoLanes shots={shotsOf(r)} stages={STAGES} order={ORDER} workStages={FIX_STAGES} canFix={canFix} pair={{ before: p?.before?.path ?? null, after: p?.after?.path ?? null }} />
                          {!!r.sp?.videos.length && (
                            <p className="mt-1.5 flex flex-wrap gap-2 text-sm">
                              {r.sp.videos.map((v, i) => (
                                <a key={v} href={`/api/files/${v}`} target="_blank" rel="noreferrer" className="rounded border border-[var(--line-strong)] px-2 py-1 text-[var(--accent)]">
                                  ▶ 동영상 {i + 1}
                                </a>
                              ))}
                            </p>
                          )}
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
        <ListPager r={lr} />
      </Card>
    </>
  );
}
