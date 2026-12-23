import Link from "@/app/_link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { seoulDate } from "@/modules/platform/time";
import { CONTRACT_KIND, tenureText } from "@/modules/staff/rules";
import { levelLabel, skillLabel } from "@/modules/staff/people-basis";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { canSeeRoster, competencyHistory, getProfile, insBasesOf } from "@/modules/staff/service";
import { InlineAmount, InlineMonth } from "../../_input";
import { DOC_KINDS, DOC_STATUS, type DocKind } from "@/modules/staff/contract-rules";
import { listDocuments } from "@/modules/staff/documents";
import { AssistForm } from "../../_assist";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { saveInsBasesAction, saveProfileAction } from "../actions";
import { ProfileFields } from "../profile-fields";
import { TempPasswordBox } from "../temp-password";
import { StaffFilesCard } from "../staff-files";
import { InsFillButton } from "../ins-fill";
import { InsPastForm } from "../ins-past";
import { contractInsBaseFor, insReportedOf } from "@/modules/staff/payroll";
import { jobByTitle } from "@/modules/staff/job-rules";
import { canSeeOnboarding, onboardingOf } from "@/modules/staff/onboarding";
import { OnboardingItems } from "../onboarding/items";
import { josa } from "@/modules/platform/josa";
import { MoreRows } from "../../_more";

const HIST_SHOW = 8;


/** 근로자 명부 한 사람(F-11-01): 대표·회계가 적고, 본인은 본다 */
export default async function StaffProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string; ih?: string }> }) {
  const { id } = await params;
  const { error, notice, ih } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [u] = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(eq(appUser.id, id));
  if (!u) notFound();
  const full = canSeeRoster(user);
  if (!full && user.id !== id) {
    return (
      <>
        <PageTitle help="staff.profile">{u.name}</PageTitle>
        <ErrorBox message="근로자 명부는 대표·회계 담당과 본인만 봅니다." />
      </>
    );
  }
  const [p, hist, docs, onboard, pb] = await Promise.all([getProfile(db, user, id), competencyHistory(db, id), listDocuments(db, user, id), onboardingOf(db, id), loadPeopleBasis(db)]);
  const isOwner = pb.owner?.userId === id;
  const insBases = full ? await insBasesOf(db, id) : [];
  // 계약서로 어림한 보수월액과 지금 쓰는 신고 보수(이번 달 기준)
  const insCalc = full && !isOwner ? await contractInsBaseFor(db, id) : null;
  const insNow = insReportedOf(insBases, seoulDate().slice(0, 7));
  const insSame = !!insCalc && insNow?.health === insCalc.health && insNow?.pension === insCalc.pension;
  // 사업주 분석용 인건비와 같은 방식(대표 12-23): 칸은 마지막 적용 한 줄, 🕘으로 지난 이력, 지난 줄은 대표만 까닭·비밀번호로
  const insLast = insBases.at(-1);
  const insHist = ih === "1";
  const thisYm = seoulDate().slice(0, 7);
  const insFillFrom = insCalc && insLast && insCalc.from <= insLast.from ? (thisYm > insLast.from ? thisYm : insLast.from) : insCalc?.from ?? "";
  const jobKey = jobByTitle(p?.job);
  const has = (k: DocKind) => docs.some((r) => r.d.kind === k && r.d.status !== "cancelled");
  const today = seoulDate();
  const lic = p?.licenses ?? [];
  return (
    <>
      <PageTitle help="staff.profile" sub={p?.hiredOn ? `입사 ${p.hiredOn} · 근속 ${tenureText(p.hiredOn, p.leftOn || today)}` : "아직 명부를 적지 않았습니다."}>
        {u.name} 근로자 명부
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      {full && (
        <div className="mt-3">
          <TempPasswordBox user={user} userId={id} back={`/staff/${id}`} />
        </div>
      )}
      <div className="mt-4 grid gap-4 xl:grid-cols-[2fr_1fr]">
        <Card title="명부 기재 사항" help={{ kind: "panel", id: "staff.profile" }} fieldsInHelp>
          {full ? (
            <AssistForm id={`profile-${id}`} action={saveProfileAction} className="space-y-4">
              <input type="hidden" name="userId" value={id} />
              <ProfileFields p={p} />
              <SubmitButton>명부 저장</SubmitButton>
            </AssistForm>
          ) : p ? (
            <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-[8rem_1fr]">
              <dt className="text-[var(--muted)]">종사 업무</dt>
              <dd>
                {jobKey ? (
                  <Link href={`/jobs/${jobKey}`} className="text-[var(--accent)]">
                    {p.job} 직무기술서
                  </Link>
                ) : (
                  p.job
                )}
              </dd>
              <dt className="text-[var(--muted)]">입사일</dt>
              <dd>{p.hiredOn}</dd>
              <dt className="text-[var(--muted)]">계약 형태</dt>
              <dd>
                {CONTRACT_KIND[p.contractKind as keyof typeof CONTRACT_KIND] ?? "—"}
                {p.contractEnd && ` (~${p.contractEnd})`}
              </dd>
              <dt className="text-[var(--muted)]">생년월일</dt>
              <dd>{p.birth || "—"}</dd>
              <dt className="text-[var(--muted)]">휴대폰</dt>
              <dd>{p.phone || "—"}</dd>
              <dt className="text-[var(--muted)]">비상연락처</dt>
              <dd>{p.emName ? `${p.emName}${p.emRelation ? `(${p.emRelation})` : ""} ${p.emPhone}` : "—"}</dd>
              <dt className="text-[var(--muted)]">주소</dt>
              <dd>{p.address ? `(${p.zip}) ${p.address} ${p.addressDetail}` : "—"}</dd>
              <dt className="text-[var(--muted)]">자격증</dt>
              <dd>{lic.length ? lic.map((l) => `${l.name}${l.on ? `(${l.on})` : ""}`).join(", ") : "—"}</dd>
            </dl>
          ) : (
            <p className="text-sm text-[var(--muted)]">아직 명부가 없습니다. 회계 담당이나 대표에게 요청하세요.</p>
          )}
          {!full && <p className="mt-3 text-xs text-[var(--muted)]">틀린 곳이 있으면 회계 담당에게 고쳐 달라고 하세요. 명부는 대표·회계 담당이 적습니다.</p>}
        </Card>

        {full && p && !isOwner && (
          <Card
            id="ins"
            title="4대보험 신고 보수"
            help={{ kind: "panel", id: "staff.insBases" }}
            fieldsInHelp
            actions={
              insBases.length ? (
                <Link href={insHist ? `/staff/${id}#ins` : `/staff/${id}?ih=1#ins`} className="grid h-8 min-w-8 place-items-center rounded-md px-1.5 text-sm text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]" title={insHist ? "이력 접기" : "지난 이력 보기"} aria-label="4대보험 신고 보수 이력">
                  🕘{insBases.length > 1 ? ` ${insBases.length}` : ""}
                </Link>
              ) : undefined
            }
          >
            <AssistForm id={`ins-bases-${id}`} action={saveInsBasesAction} className="space-y-2">
              <input type="hidden" name="userId" value={id} />
              {insCalc && (
                <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2.5 py-1.5 text-sm ${insSame ? "bg-[var(--surface-2)]" : insNow ? "bg-[var(--warn-soft)]" : "bg-[var(--accent-soft)]"}`}>
                  <span>
                    계약서 {insCalc.docNo} 기준 보수월액 <b className="tabular-nums">{insCalc.health.toLocaleString("ko-KR")}원</b> · 국민연금 <b className="tabular-nums">{insCalc.pension.toLocaleString("ko-KR")}원</b>
                    {insSame ? <span className="ml-1 text-[var(--ok)]">✓ 신고 보수와 같음</span> : insNow ? <span className="ml-1 text-[var(--warn)]">신고 보수와 다름</span> : null}
                  </span>
                  {!insSame && <InsFillButton from={insFillFrom} pension={insCalc.pension} health={insCalc.health} />}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <InlineMonth help="staff.insFrom" name="insFrom" label="적용 시작 달" defaultValue={insLast?.from ?? ""} min={insLast?.from} />
                <InlineAmount help="staff.insPension" name="insPension" label="국민연금" defaultValue={insLast?.pension ?? undefined} narrow />
                <InlineAmount help="staff.insHealth" name="insHealth" label="건강보험" defaultValue={insLast?.health ?? undefined} narrow />
                <SubmitButton small>저장</SubmitButton>
              </div>
            </AssistForm>
            {insHist && insBases.length > 0 && (
              <ul className="mt-3 divide-y divide-[var(--line)] border-t border-[var(--line)] text-sm">
                {insBases
                  .map((r, i) => ({ r, i }))
                  .reverse()
                  .map(({ r, i }) => {
                    const next = insBases[i + 1];
                    return (
                      <li key={r.from} className="py-1.5">
                        <div className="flex flex-wrap items-center gap-x-3">
                          <span className="tabular-nums">{r.from} ~ {next ? `${next.from} 전` : "지금"}</span>
                          <span className="tabular-nums">국민연금 <b>{r.pension != null ? `${r.pension.toLocaleString("ko-KR")}원` : "앞 줄 값"}</b> · 건강보험 <b>{r.health != null ? `${r.health.toLocaleString("ko-KR")}원` : "앞 줄 값"}</b></span>
                          {!next && <span className="text-xs text-[var(--muted)]">마지막 적용(위 칸에서 고침)</span>}
                        </div>
                        {next && user.roles.includes("owner") && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-xs text-[var(--accent)]">이 줄 고치기(대표·까닭·비밀번호)</summary>
                            <InsPastForm userId={id} row={r} prev={insBases[i - 1] ?? null} next={next} />
                          </details>
                        )}
                      </li>
                    );
                  })}
              </ul>
            )}
          </Card>
        )}

        <Card title="계약서·서약서" help={{ kind: "panel", id: "staff.docs" }}>
          {docs.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {docs.map(({ d }) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Link href={`/staff/docs/${d.id}`} className="font-semibold text-[var(--accent)]">
                    {DOC_KINDS[d.kind as DocKind]?.label}
                  </Link>
                  <span className="text-xs text-[var(--muted)]">{d.docNo}</span>
                  <Badge tone={d.status === "signed" ? "ok" : d.status === "cancelled" ? "neutral" : "warn"}>{DOC_STATUS[d.status as keyof typeof DOC_STATUS]}</Badge>
                  {d.kind === "contract" && d.status === "signed" && !d.deliveredAt && !isOwner && <Badge tone="warn">교부 필요</Badge>}
                  {d.kind === "contract" && isOwner && <Badge tone="neutral">사업주라 급여에 쓰지 않음</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">아직 서류가 없습니다.</p>
          )}
          {full && (
            <>
              {isOwner && <p className="mt-2 text-sm text-[var(--muted)]">사업주(대표)는 근로자가 아니어서 근로계약서를 쓰지 않습니다. 작업시간 분석의 인건비는 설정 › 인사 기준 › 숫자 기준 › 사업주의 분석용 월 인건비를 씁니다.</p>}
              {((!has("contract") && !isOwner) || !has("pledge_join")) && <p className="mt-2 text-sm text-[var(--warn)]">{[!has("contract") && !isOwner && "근로계약서", !has("pledge_join") && "정보보호 서약서"].filter(Boolean).join("·")}{josa([!has("contract") && !isOwner && "근로계약서", !has("pledge_join") && "정보보호 서약서"].filter(Boolean).join("·"), "을")} 아직 받지 않았습니다.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {!isOwner && (
                  <Link href={`/staff/${id}/docs/new?kind=contract`} className={buttonClass("secondary")}>
                    근로계약서 쓰기
                  </Link>
                )}
                <Link href={`/staff/${id}/docs/new?kind=pledge_join`} className={buttonClass("secondary")}>
                  정보보호 서약서
                </Link>
                {p?.leftOn && (
                  <Link href={`/staff/${id}/docs/new?kind=pledge_leave`} className={buttonClass("secondary")}>
                    퇴직 확인서
                  </Link>
                )}
              </div>
            </>
          )}
        </Card>

        {onboard && (full || canSeeOnboarding(user) || user.id === id) && (
          <Card title="신입 오리엔테이션(F-11-09)" help={{ kind: "panel", id: "staff.onboarding" }} actions={<Badge tone={onboard.done === onboard.total ? "ok" : "neutral"}>{onboard.done}/{onboard.total}</Badge>}>
            <OnboardingItems items={onboard.items} today={today} />
            {jobKey && (
              <Link href={`/jobs/${jobKey}`} className="mt-3 inline-block text-sm font-semibold text-[var(--accent)]">
                {p?.job} 직무기술서 →
              </Link>
            )}
          </Card>
        )}

        <StaffFilesCard db={db} user={user} userId={id} licenses={lic.map((l) => l.name).filter(Boolean)} leftOn={p?.leftOn} />

      </div>

      {/* 역량 이력은 열이 많은 표라 두 칸 틀 밖에서 화면 폭 끝까지(대표 2026-12-23 정리정돈) */}
      <div className="mt-4">
        <Card title="역량 평가 이력" help={{ kind: "panel", id: "staff.history" }}>
          {hist.length ? (
            // 한 줄에 역량·단계·상태·평가일·평가자(대표 2026-12-23 "화면 정리정돈"). 긴 이력은 앞 8줄만 보이고 더보기
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr className="border-b border-[var(--line)]">
                  <th className="py-1.5 pr-3 font-medium">역량</th>
                  <th className="py-1.5 pr-3 font-medium">단계</th>
                  <th className="py-1.5 pr-3 font-medium">상태</th>
                  <th className="py-1.5 pr-3 font-medium">평가일</th>
                  <th className="py-1.5 pr-3 font-medium">평가자</th>
                  <th className="py-1.5 font-medium">메모</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {hist.map(({ c, by }, i) => (
                  <tr key={c.id} data-more={i >= HIST_SHOW ? "" : undefined} hidden={i >= HIST_SHOW || undefined}>
                    <td className="py-1.5 pr-3 font-semibold whitespace-nowrap">{skillLabel(pb, c.skill)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{c.level ? `${c.level}단계 ${levelLabel(pb, c.level)}` : "없음"}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{c.confirmedAt ? <Badge tone="ok">확정</Badge> : c.rejectedAt ? <Badge tone="danger">되돌림</Badge> : <Badge tone="warn">대표 확인 대기</Badge>}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums text-[var(--muted)]">{c.assessedOn}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap text-[var(--muted)]">{by ?? ""}</td>
                    <td className="min-w-[8rem] py-1.5 text-[var(--muted)]">{c.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-[var(--muted)]">평가 기록이 없습니다.</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {hist.length > HIST_SHOW && <MoreRows hidden={hist.length - HIST_SHOW} unit="줄" />}
            <Link href={`/staff/competency?u=${id}`} className="text-sm font-semibold text-[var(--accent)]">
              역량 표에서 평가하기 →
            </Link>
          </div>
        </Card>
      </div>
    </>
  );
}
