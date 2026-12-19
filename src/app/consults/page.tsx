import { Plate } from "@/app/_plate";
import { can } from "@/modules/auth/permissions";
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { listConsultations, reservationCalendar } from "@/modules/customer/service";
import { runList, tabOf, type Q } from "@/modules/listq/core";
import { CONSULT_TABS, consultsList } from "@/modules/listq/defs/repair";
import { CHANNEL_LABEL, INSURANCE_LABEL, RESULT_LABEL, seoulParts } from "@/modules/customer/rules";
import { seoulDate } from "@/modules/platform/time";
import { dayLabel } from "../_format";
import { requireUser } from "../_lib/session";
import { Badge, buttonClass, Empty, PageTitle } from "../_ui";
import { HelpButton } from "../_help-drawer";
import { Calendar } from "./calendar";
import { ListBar, ListPager } from "../_list-bar";
import { josa } from "@/modules/platform/josa";

/** 손상 글: 부위 글에 이미 들어 있는 손상 유형은 다시 붙이지 않는다('본네트가 찌그러짐 찌그러짐' 막기) */
function damageText(parts: string | null, types: string[]) {
  const p = parts ?? "";
  return [p, types.filter((t) => !p.includes(t)).join("·")].filter(Boolean).join(" ");
}

const RESULT_TONE = { open: "neutral", reserved: "accent", recontact: "warn", declined: "neutral", converted: "ok" } as const;

export default async function ConsultsPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireUser();
  if (q.q && !q.s) q.s = q.q; // 예전 주소(?q=)
  const f = q.f && CONSULT_TABS.some((t) => t.v === q.f) ? q.f : q.d ? "reservations" : tabOf(consultsList, q)!;
  const db = await getDb();
  const today = seoulDate();
  const [r, cal, due] = await Promise.all([runList(db, consultsList, user, { ...q, f }), reservationCalendar(db, 14), f === "due" ? Promise.resolve(null) : listConsultations(db, "due")]);
  const rows = r.rows;
  const canWrite = can(user, "consult.write");
  const href = (o: Record<string, string | null>) => `/consults${r.qs(o)}`;

  return (
    <>
      <PageTitle
        help="consults"
        std="F-01-01 · STD-01" sub="상담 일지를 쓰고 입고 예약을 잡습니다."
        actions={
          canWrite && (
            <Link href="/consults/new" className={buttonClass()}>
              새 상담
            </Link>
          )
        }
      >
        상담·예약
      </PageTitle>
      <div className="space-y-3">
          {/* 상태 탭은 조회줄(ListBar)이 그린다. 입고 예약 2주 달력은 '입고 예약' 탭을 누르면 거르기 상자 안 맨 아래 줄에 펼쳐진다. 다른 탭에서는 접어 둔다(대표 2026-12-15) */}
          <ListBar
            r={r}
            badges={due?.length ? { due: due.length } : undefined}
            tail={
              f === "reservations" && <div className="flex items-center gap-2.5 max-md:flex-wrap">
                <span className="flex shrink-0 items-center gap-1 text-sm font-medium whitespace-nowrap">
                  입고 예약{cal[0]?.cap ? <span className="font-normal text-[var(--muted)]">하루 {cal[0].cap}대</span> : null}
                  <HelpButton topic={{ kind: "panel", id: "consult.calendar" }} name="입고 예약" />
                </span>
                <Calendar days={cal} today={today} picked={q.d} />
              </div>
            }
          />
          {q.d && (
            <p className="text-sm">
              <b>{dayLabel(q.d, today)}</b> 입고 예약만 보는 중 · <Link href={href({ d: null, f: null })} className="text-[var(--accent)]">모두 보기</Link>
            </p>
          )}
          {rows.length ? (
            <div className="overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--surface)]">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-[var(--surface-2)] text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="px-3 py-2">번호·일시</th>
                    <th className="px-3 py-2">고객·차량</th>
                    <th className="px-3 py-2">손상</th>
                    <th className="px-3 py-2">결과·챙길 것</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-[var(--surface-2)]">
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <Link href={`/consults/${r.id}`} className="font-medium text-[var(--accent)] hover:underline">
                          {r.docNo}
                        </Link>
                        <div className="text-xs text-[var(--muted)]">
                          {seoulParts(r.at).date.slice(5)} {seoulParts(r.at).time} · {r.source === "web" ? "홈페이지" : CHANNEL_LABEL[r.channel]}
                          {r.channel === "online" && !r.webReplyAt && <span className="ml-1 text-[var(--warn)]">· 답 안 씀</span>}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <Link href={`/customers/${r.customerId}`} className="hover:underline">
                          {r.customerName}
                        </Link>
                        {r.plateNo && <span className="ml-1.5 tabular-nums"><Plate v={r.plateNo} /></span>}
                        <div className="text-xs text-[var(--muted)]">
                          {[r.phone ?? "연락처 없음", r.model].filter(Boolean).join(" · ")}
                        </div>
                      </td>
                      <td className="px-3 py-1.5">
                        <span className="line-clamp-2">{damageText(r.damageParts, r.damageTypes)}</span>
                        {r.insurance !== "self" && <div className="text-xs text-[var(--muted)]">{INSURANCE_LABEL[r.insurance]}</div>}
                      </td>
                      <td className="px-3 py-1.5">
                        <span className="flex flex-wrap gap-1 [&>span]:whitespace-nowrap">
                          <Badge tone={RESULT_TONE[r.result]}>{RESULT_LABEL[r.result]}</Badge>
                          {r.flags.map((x) => (
                            <Badge key={x.label} tone={x.tone}>
                              {x.label}
                            </Badge>
                          ))}
                        </span>
                        {r.result === "reserved" && r.reservedAt && (
                          <div className="whitespace-nowrap text-xs">
                            {dayLabel(seoulParts(r.reservedAt).date, today).split(" · ")[0]} {seoulParts(r.reservedAt).time}
                            {!r.confirmSentAt && <span className="text-[var(--warn)]"> · 확인 안내 전</span>}
                          </div>
                        )}
                        {r.result === "recontact" && r.recontactOn && <div className="whitespace-nowrap text-xs">{r.recontactOn.slice(5)} 재연락</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty action={canWrite && <Link href="/consults/new" className={buttonClass()}>새 상담</Link>}>
              {f === "due" ? "오늘 챙길 상담이 없습니다." : q.s ? `'${q.s}'${josa(q.s, "으로")} 찾은 상담이 없습니다.` : r.loaded ? "조건에 맞는 상담이 없습니다." : "아직 상담이 없습니다. 전화·방문·문자로 문의가 오면 '새 상담'으로 적습니다."}
            </Empty>
          )}
          <ListPager r={r} />
      </div>
    </>
  );
}
