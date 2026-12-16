import { eq, inArray } from "drizzle-orm";
import Link from "@/app/_link";
import { lineDiff, stdKeyHref } from "@/modules/quality/std-ref";
import { isLeaveKind, LEAVE_KINDS } from "@/modules/staff/leave-rules";
import { notFound } from "next/navigation";
import { getDb } from "@/db/runtime";
import { appUser, expense } from "@/db/schema";
import { activeStep } from "@/modules/approval/machine";
import { ApprovalError, events, getDoc } from "@/modules/approval/service";
import type { DocumentFlag, ResolvedStep } from "@/modules/approval/types";
import {
  DEFAULT_DELEGATION,
  isDelegationTask,
} from "@/modules/platform/delegation";
import { DEFAULT_POLICY, isPolicyKey } from "@/modules/platform/policy";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { TextAreaField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import {
  Badge,
  buttonClass,
  Card,
  ErrorBox,
  fmtTime,
  Notice,
  PageTitle,
  StatusBadge,
} from "../../_ui";
import { ActForm } from "./act-form";
import { CertSheet } from "../../certificates/cert-sheet";
import { FitPaper } from "../../_fit-paper";
import { can } from "@/modules/auth/permissions";
import { loadShopInfo } from "@/modules/platform/shop";
import { getProfile } from "@/modules/staff/service";
import { seoulDate } from "@/modules/platform/time";
import { actAction, cancelAction, discardDraftAction, resubmitAction, submitDraftAction } from "../actions";

const FIELD_LABEL: Record<string, string> = {
  ym: "달",
  party: "수신",
  partyAddr: "받는 곳 주소",
  cc: "참조",
  enclosures: "붙임",
  replyToNo: "회신하는 문서(접수 번호)",
  comment: "의견",
  report: "핵심 숫자",
  target: "대상",
  policyKey: "정책값",
  delegationTask: "전결 업무",
  current: "현재 내용",
  proposedValue: "바꿀 값",
  proposed: "바꿀 내용",
  reason: "사유",
  targetDocNo: "취소할 문서",
  secKey: "표준서 절",
  kind: "구분",
  body: "내용",
  leaveKind: "근태 종류",
  fromDate: "날짜(시작)",
  toDate: "끝나는 날",
  fromTime: "시작 시각",
  toTime: "끝 시각",
  days: "일수(영업일)",
  hours: "시간",
  deduct: "연차에서 빼는 일수",
  purpose: "용도",
  submitTo: "제출처",
  copies: "부수",
  payee: "받는 곳",
  amount: "금액(원, 부가세 포함)",
  supply: "공급가(원)",
  vat: "부가세(원)",
  category: "지출 계정",
  source: "근거 전표",
  evidence: "증빙",
  payMethod: "지급 방법",
  dueOn: "지급 예정일",
  docId: "문서 목록",
  purgeList: "파기할 기록",
};
/** 저장된 키·숫자를 사람이 읽는 말로 */
function show(k: string, v: unknown): string {
  if (k === "secKey") return "사내 표준서 본문에 연결됨 — 승인되면 '바꿀 내용'이 그 절의 새 본문이 됩니다";
  if (k === "docId")
    return "문서 목록(F-Q-04)에 연결됨 — 승인되면 판이 저절로 오릅니다";
  if (k === "policyKey" && typeof v === "string" && isPolicyKey(v))
    return DEFAULT_POLICY[v].label;
  if (k === "delegationTask" && typeof v === "string" && isDelegationTask(v))
    return DEFAULT_DELEGATION[v].label;
  if (k === "leaveKind" && typeof v === "string" && isLeaveKind(v))
    return LEAVE_KINDS[v].label;
  if (typeof v === "number") return v.toLocaleString("ko-KR");
  return String(v ?? "");
}
/** 시간(소수) → "11시간 50분" */
function hoursText(h: number): string {
  const m = Math.round(h * 60);
  return m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`;
}
type Row = { label: string; value: string; wide?: boolean };
/** 내용 칸: 근태 신청은 같은 날·시각을 한 칸으로 합치고, 0인 일수·내부 번호는 뺀다 */
function contentRows(data: Record<string, unknown>, hide: (k: string) => boolean): Row[] {
  const rows: Row[] = [];
  const leave = typeof data.leaveKind === "string" && isLeaveKind(data.leaveKind) ? LEAVE_KINDS[data.leaveKind] : null;
  const skip = new Set(["orderedBy"]);
  if (leave) {
    skip.add("fromDate").add("toDate").add("fromTime").add("toTime").add("days").add("hours").add("deduct").add("after").add("orderedByName");
    const d = data as { fromDate?: string; toDate?: string; fromTime?: string; toTime?: string; days?: number; hours?: number; deduct?: number; after?: boolean; orderedByName?: string };
    rows.push({ label: "근태 종류", value: `${leave.label}${d.after ? " (사후 신청)" : ""}` });
    rows.push({ label: "날짜", value: d.toDate && d.toDate !== d.fromDate ? `${d.fromDate} ~ ${d.toDate}` : String(d.fromDate ?? "") });
    if (d.fromTime || d.toTime) {
      const punch = data.leaveKind === "punch_fix";
      rows.push({ label: punch ? "출근 · 퇴근" : "시각", value: `${d.fromTime || "—"} ~ ${d.toTime || "—"}` });
    }
    if (d.hours) rows.push({ label: "시간", value: hoursText(d.hours) });
    if (d.days) rows.push({ label: "일수(영업일)", value: `${d.days}일` });
    if (d.deduct) rows.push({ label: "연차에서 빼는 일수", value: `${d.deduct}일` });
    if (d.orderedByName) rows.push({ label: "지시한 사람", value: d.orderedByName });
    skip.add("leaveKind");
  }
  for (const [k, v] of Object.entries(data).sort(([a], [b]) => order(a) - order(b))) {
    if (skip.has(k) || hide(k)) continue;
    const value = show(k, v);
    rows.push({ label: FIELD_LABEL[k] ?? k, value, wide: value.length > 40 || value.includes("\n") });
  }
  return rows;
}
/** jsonb 는 키 순서를 바꾸므로 양식 순서대로 다시 놓는다 */
const order = (k: string) => {
  const i = Object.keys(FIELD_LABEL).indexOf(k);
  return i < 0 ? 99 : i;
};
const EVENT_LABEL: Record<string, string> = {
  created: "작성",
  submit: "상신",
  resubmit: "재상신",
  approve: "승인",
  reject: "반려",
  confirm: "확인",
  cancelled: "취소됨",
  withdraw: "회수",
  discard: "버림",
};
const FLAG_LABEL: Record<DocumentFlag, string> = {
  proxy_approved: "대리 승인",
  owner_self_approval: "대표 자기결재",
  escalated: "담당자 없어 대표에게 올림",
};

export default async function ApprovalDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const [{ id }, { error, notice }] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const db = await getDb();
  let doc;
  try {
    doc = await getDoc(db, id);
  } catch (e) {
    if (e instanceof ApprovalError) notFound();
    throw e;
  }
  const steps = doc.steps as ResolvedStep[];
  const log = await events(db, id);
  const userIds = [
    ...new Set([
      ...(doc.drafterId ? [doc.drafterId] : []),
      ...steps.flatMap((s) => [...s.candidates, ...s.doneBy]),
      ...log
        .flatMap((e) => [e.actorId, e.onBehalfOf])
        .filter((x): x is string => !!x),
    ]),
  ];
  const names = new Map(
    (userIds.length
      ? await db
          .select({ id: appUser.id, name: appUser.name })
          .from(appUser)
          .where(inArray(appUser.id, userIds))
      : []
    ).map((u) => [u.id, u.name]),
  );
  const nm = (i: string) => names.get(i) ?? "?";
  const active = activeStep({
    status: doc.status,
    steps,
    flags: [],
    revision: doc.revision,
  } as never);
  const mine =
    !!active &&
    active.candidates.includes(user.id) &&
    !active.doneBy.includes(user.id);
  const data = doc.data as Record<string, unknown>;
  // 쓴 사람이 아직 올리지 않은 문서(연장근무 지시는 직원이 출퇴근 화면에서 답한다)
  const stuck = doc.status === "draft" && doc.drafterId === user.id && !data.orderedBy;
  // 재직증명서: 결재 문서에서 직인 찍힐 증명서를 그대로 미리 본다(본인·대표·회계·결재선만 — 생년월일·주소가 들어 있음)
  const isCert = doc.formCode === "HR-CERT" && !doc.cancelsId && !!doc.drafterId;
  const certDone = (doc.status === "confirmed" || doc.status === "checked") && !!doc.confirmedAt;
  const certSee = isCert && (doc.drafterId === user.id || can(user, "cert.all") || steps.some((s) => s.candidates.includes(user.id) || s.doneBy.includes(user.id)));
  const cert = certSee
    ? await Promise.all([getProfile(db, { id: doc.drafterId!, roles: ["owner"] }, doc.drafterId!), loadShopInfo(db)]).then(([p, shop]) => ({ p, shop, name: nm(doc.drafterId!), issuedOn: seoulDate(certDone ? doc.confirmedAt! : new Date()) }))
    : null;
  const expenseId =
    doc.formCode === "F-12-01"
      ? ((
          await db
            .select({ id: expense.id })
            .from(expense)
            .where(eq(expense.approvalDocId, doc.id))
        )[0]?.id ?? null)
      : null;
  const secKey = typeof data.secKey === "string" ? data.secKey : null;
  const settled =
    (doc.status === "confirmed" || doc.status === "checked") &&
    !doc.cancelsId &&
    doc.formCode === "F-Q-05";
  const applyLink =
    settled && user.roles.includes("owner")
      ? typeof data.policyKey === "string"
        ? `/settings/policies?key=${encodeURIComponent(data.policyKey)}&from=${doc.id}`
        : typeof data.delegationTask === "string"
          ? `/settings/delegation?task=${encodeURIComponent(data.delegationTask)}&from=${doc.id}`
          : null
      : null;
  return (
    <div className="space-y-4">
      <PageTitle
        help="approvals.detail"
        sub={`${doc.formCode} · 개정 ${doc.revision}판`}
        actions={<StatusBadge status={doc.status} />}
      >
        {doc.docNo} {doc.title}
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      <NextStep
        text={nextStep({
          status: doc.status,
          mine,
          drafter: doc.drafterId === user.id,
          order: !!data.orderedBy,
          drafterName: doc.drafterId ? nm(doc.drafterId) : "",
          activeLabel: active?.label,
          activeWho: active ? active.candidates.map(nm).join(" 또는 ") : "",
        })}
      />
      {(doc.flags as DocumentFlag[]).length > 0 && (
        <div className="flex gap-2">
          {(doc.flags as DocumentFlag[]).map((f) => (
            <Badge key={f} tone="warn">
              {FLAG_LABEL[f]}
            </Badge>
          ))}
        </div>
      )}

      <div className={cert ? "grid items-start gap-4 lg:grid-cols-2" : "space-y-4"}>
      {/* 휴대폰: 결재 → 증명서 미리보기 → 승인 처리 차례로(승인 전에 증명서를 먼저 보게) */}
      <div className={cert ? "contents lg:block lg:min-w-0 lg:space-y-4" : "min-w-0 space-y-4"}>
      <Card title="결재" help={{ kind: "panel", id: "doc.line" }}>
        {/* 결재란과 처리 이력을 한 패널로: 단계마다 누가·언제, 전체 이력은 접어 둠 */}
        <ol className="flex flex-wrap items-stretch gap-1.5 text-sm">
          {steps.map((s, i) => {
            const st = stepState(doc.status, s, log);
            return (
              <li key={s.seq} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden className="text-[var(--muted)]">›</span>}
                <div className={`rounded-md border px-2.5 py-1 leading-tight ${st.tone === "active" ? "border-[var(--accent)] bg-[var(--accent-soft)]" : st.tone === "bad" ? "border-[var(--danger)]" : "border-[var(--line)]"}`}>
                  <div>
                    <span className="text-xs text-[var(--muted)]">{s.label}</span>{" "}
                    <b className="font-medium">{s.doneBy.length ? s.doneBy.map(nm).join(", ") : s.candidates.map(nm).join(" 또는 ")}</b>
                  </div>
                  <div className={`text-xs ${st.tone === "ok" ? "text-[var(--ok)]" : st.tone === "bad" ? "text-[var(--danger)]" : st.tone === "active" ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>{st.text}</div>
                </div>
              </li>
            );
          })}
        </ol>
        {/* 의견·반려 사유는 접지 않고 바로 보이게 */}
        {log.filter((e) => e.comment).map((e) => (
          <p key={e.id} className="mt-1.5 text-sm">
            <span className="text-[var(--muted)]">{e.actorId ? nm(e.actorId) : "시스템"} {EVENT_LABEL[e.type] ?? e.type} 의견 ·</span> {e.comment}
          </p>
        ))}
        {stuck && (
          // 만들기만 되고 결재에 못 올라간 문서: 쓴 사람이 여기서 올리거나 버린다(대표 2026-12-13)
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <form action={submitDraftAction}>
              <input type="hidden" name="id" value={doc.id} />
              <SubmitButton small>올리기</SubmitButton>
            </form>
            {/* 지출 결의는 결의서 취소, 공문은 공문 버리기까지 함께(대표 2026-12-16) */}
            <form action={discardDraftAction}>
              <input type="hidden" name="id" value={doc.id} />
              <SubmitButton
                small
                variant="danger"
                confirm={
                  doc.formCode === "F-12-01"
                    ? "이 문서를 버릴까요? 결재에 올라가지 않고 '폐기'로 남고, 지출 결의서도 함께 '취소'됩니다"
                    : doc.formCode === "F-Q-12"
                      ? "이 문서를 버릴까요? 결재에 올라가지 않고 '폐기'로 남고, 공문도 함께 '버림'으로 남습니다"
                      : "이 문서를 버릴까요? 결재에 올라가지 않고 '폐기'로 남습니다"
                }
              >
                버리기
              </SubmitButton>
            </form>
          </div>
        )}
        {log.length > 0 && (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-xs text-[var(--muted)]">처리 이력 {log.length}건</summary>
            <ul className="mt-1 space-y-0.5">
              {log.map((e) => (
                <li key={e.id}>
                  <span className="text-[var(--muted)]">{seoulDateTime(e.at).slice(5)}</span>{" "}
                  {e.actorId ? nm(e.actorId) : "시스템"}
                  {e.onBehalfOf && ` (${nm(e.onBehalfOf)} 대리)`} · {EVENT_LABEL[e.type] ?? e.type}
                  {e.comment && ` · ${e.comment}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <div className={cert ? "order-3 space-y-4 lg:order-none" : "space-y-4"}>
        <div className="min-w-0 space-y-4">
          {!cert && <Card title="내용" help={{ kind: "panel", id: "doc.content" }}>
            <dl className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-6 gap-y-2 text-sm">
              {contentRows(data, (k) => k === "corrId" || k === "purge" || (!!secKey && (k === "current" || k === "proposed"))).map((r) => (
                <div key={r.label} className={r.wide ? "col-span-full" : ""}>
                  <dt className="text-xs text-[var(--muted)]">{r.label}</dt>
                  <dd className="whitespace-pre-wrap">{r.value}</dd>
                </div>
              ))}
            </dl>
            {doc.cancelsId && (
              <p className="mt-3 text-sm">
                취소 대상:{" "}
                <Link
                  className="text-[var(--accent)]"
                  href={`/approvals/${doc.cancelsId}`}
                >
                  원래 문서 보기
                </Link>
              </p>
            )}
            {doc.contentHash && (
              <p className="mt-3 break-all text-xs text-[var(--muted)]">
                확정 {fmtTime(doc.confirmedAt)} · 내용 해시 {doc.contentHash}
              </p>
            )}
          </Card>}

          {secKey && (
            <Card title="바뀌는 곳" help={{ kind: "panel", id: "doc.stdDiff" }}>
              <p className="mb-2 text-sm">
                <Link href={stdKeyHref(secKey)} className="text-[var(--accent)]">
                  사내 표준서에서 이 절 보기
                </Link>
                <span className="ml-2 text-xs text-[var(--muted)]">빨간 줄은 빠지는 글, 초록 줄은 들어가는 글입니다.</span>
              </p>
              <div className="overflow-x-auto rounded-md border border-[var(--line)] font-mono text-xs leading-relaxed">
                {lineDiff(String(data.current ?? ""), String(data.proposed ?? "")).map((d, i) =>
                  d.op === "same" && !d.text.trim() ? null : (
                    <div
                      key={i}
                      className={`whitespace-pre-wrap px-2 ${d.op === "del" ? "bg-[var(--danger-soft)] text-[var(--danger)] line-through" : d.op === "add" ? "bg-[var(--ok-soft)] text-[var(--ok)]" : "text-[var(--muted)]"}`}
                    >
                      {d.op === "del" ? "− " : d.op === "add" ? "+ " : "  "}
                      {d.text}
                    </div>
                  ),
                )}
              </div>
            </Card>
          )}

          {mine && (
            <Card
              title={`${active!.label} 처리`}
              help={{ kind: "panel", id: "doc.act" }}
            >
              <ActForm id={doc.id} kind={active!.kind} action={actAction} />
            </Card>
          )}

          {doc.status === "rejected" && doc.drafterId === user.id && (
            <div className="flex flex-wrap gap-2">
              <form action={resubmitAction}>
                <input type="hidden" name="id" value={doc.id} />
                <SubmitButton>같은 내용으로 다시 상신</SubmitButton>
              </form>
              {doc.formCode === "F-Q-05" && (
                <Link
                  href={`/approvals/new?from=${doc.id}`}
                  className={buttonClass("secondary")}
                >
                  고쳐서 새로 올리기(내용 불러옴)
                </Link>
              )}
            </div>
          )}

          {doc.formCode === "F-12-01" && !doc.cancelsId && expenseId && (
            <Link
              href={`/money/expenses/${expenseId}`}
              className={buttonClass()}
            >
              지출 결의서(증빙·지급) 보기
            </Link>
          )}

          {doc.formCode === "MGMT-M" && typeof data.ym === "string" && (
            <Link href={`/reports/monthly?ym=${data.ym}`} className={buttonClass()}>
              월간 경영보고서 화면으로
            </Link>
          )}

          {doc.formCode === "REC-PURGE" && (
            <Link href="/records/purge" className={buttonClass()}>
              보존·파기 화면으로
            </Link>
          )}

          {doc.formCode === "F-Q-12" && typeof data.corrId === "string" && (
            <Link href={`/corr/${data.corrId}`} className={buttonClass()}>
              공문 화면(미리 보기·인쇄·발송)
            </Link>
          )}

          {!cert && doc.formCode === "HR-CERT" &&
            (doc.status === "confirmed" || doc.status === "checked") &&
            !doc.cancelsId && (
              <Link
                href={`/certificates/${doc.id}/print`}
                className={buttonClass()}
              >
                재직증명서 인쇄
              </Link>
            )}

          {applyLink && (
            <Card title="설정에 반영" help={{ kind: "panel", id: "doc.apply" }}>
              <p className="mb-2 text-sm text-[var(--muted)]">
                확정된 요청서입니다. 아래 단추를 누르면 값·근거 번호·사유가
                채워진 변경 화면이 열립니다(대표).
              </p>
              <Link href={applyLink} className={buttonClass()}>
                {data.policyKey
                  ? "정책값 바꾸기 화면 열기"
                  : "전결 규정 바꾸기 화면 열기"}
              </Link>
            </Card>
          )}

          {(doc.status === "confirmed" || doc.status === "checked") &&
            !doc.cancelsId &&
            doc.formCode !== "F-12-01" && (
              <Card
                title="취소 요청"
                help={{ kind: "panel", id: "doc.cancel" }}
              >
                <AssistForm
                  id={`cancel-${doc.id}`}
                  action={cancelAction}
                  className="space-y-3"
                >
                  <input type="hidden" name="id" value={doc.id} />
                  <TextAreaField
                    help="approval.cancelReason"
                    name="reason"
                    required
                    rows={2}
                  />
                  <SubmitButton variant="danger">취소 문서 상신</SubmitButton>
                </AssistForm>
              </Card>
            )}
        </div>
      </div>
      </div>
      {cert && (
        <div className="order-2 min-w-0 lg:order-none">
        <Card
          title={`재직증명서 ${certDone ? "" : "미리보기"}`}
          help={{ kind: "panel", id: "doc.certPreview" }}
          afterHelp={<span className="text-xs font-normal text-[var(--muted)]">{(data.copies as number) ?? 1}부</span>}
          actions={certDone ? <Link href={`/certificates/${doc.id}/print`} className={buttonClass()}>인쇄</Link> : <span className="text-xs text-[var(--muted)]">승인하면 이 모양 그대로 직인이 찍힙니다</span>}
        >
          {/* 종이 폭(180mm) 그대로 두고 패널 폭에 맞춰 줄여 보인다(휴대폰에서 표가 찌그러지지 않게) */}
          <FitPaper max={1}>
            <div className="w-[180mm] rounded border border-[var(--line)]">
            <CertSheet docNo={doc.docNo} name={cert.name} p={cert.p} shop={cert.shop} purpose={String(data.purpose ?? "")} submitTo={String(data.submitTo ?? "")} issuedOn={cert.issuedOn} draft={!certDone} />
            </div>
          </FitPaper>
        </Card>
        </div>
      )}
      </div>
    </div>
  );
}

/** 결재 단계 한 칸의 상태 글: 누가 언제 했는지(처리 이력에서 찾음) */
function stepState(
  docStatus: string,
  s: ResolvedStep,
  log: { type: string; actorId: string | null; onBehalfOf: string | null; at: Date }[],
): { text: string; tone: "ok" | "active" | "bad" | "wait" } {
  const when = (types: string[]) => {
    const e = [...log].reverse().find((x) => types.includes(x.type) && (s.doneBy.includes(x.actorId ?? "") || s.doneBy.includes(x.onBehalfOf ?? "") || s.candidates.includes(x.actorId ?? "")));
    return e ? ` ${seoulDateTime(e.at).slice(5)}` : "";
  };
  if (s.kind === "draft") {
    if (docStatus === "draft") return { text: `작성${when(["created"])} · 아직 안 올림`, tone: "bad" };
    if (s.status === "done") return { text: `올림${when(["submit", "resubmit"])}`, tone: "ok" };
  }
  if (s.status === "done") return { text: `${s.kind === "confirm" ? "확인" : "승인"}${when(["approve", "confirm"])}`, tone: "ok" };
  if (s.status === "rejected") return { text: `반려${when(["reject"])}`, tone: "bad" };
  if (s.status === "active") return { text: "처리할 차례", tone: "active" };
  return { text: "대기", tone: "wait" };
}

function nextStep(x: {
  status: string;
  mine: boolean;
  drafter: boolean;
  order?: boolean;
  drafterName?: string;
  activeLabel?: string;
  activeWho: string;
}): string {
  if (x.mine)
    return `지금 내 차례(${x.activeLabel})입니다. 내용을 읽고 아래에서 승인 또는 반려해 주세요.`;
  switch (x.status) {
    case "in_progress":
      return `지금 ${x.activeWho}의 ${x.activeLabel} 차례입니다.${x.drafter ? " 처리되면 알림으로 알려 드립니다." : " 내 차례가 아니라 볼 수만 있습니다."}`;
    case "rejected":
      return x.drafter
        ? "반려됐습니다. 아래 처리 이력의 반려 사유를 보고, 고쳐서 새로 올리거나 같은 내용으로 다시 상신하세요."
        : "반려되어 기안자가 고치는 중입니다.";
    case "confirmed":
    case "checked":
      return "확정된 문서입니다. 내용은 바꿀 수 없고, 무르려면 아래 '취소 요청'을 씁니다.";
    case "cancelled":
      return "취소 문서가 확정되어 무효가 된 문서입니다. 기록으로만 남아 있습니다.";
    case "draft":
      if (x.order) return x.drafter ? "받은 연장근무 지시입니다. 출퇴근 화면에서 동의하거나 거절해 주세요." : `${x.drafterName}님이 연장근무 지시에 아직 답하지 않았습니다.`;
      return x.drafter
        ? "아직 결재에 올리지 않은 문서입니다. 내용을 확인하고 아래 '올리기'를 누르세요. 필요 없으면 '버리기'."
        : `${x.drafterName}님이 아직 결재에 올리지 않은 문서입니다. 올려야 결재가 시작됩니다.`;
    case "discarded":
      return "버린 문서입니다. 기록으로만 남아 있습니다.";
    default:
      return "작성 중인 문서입니다.";
  }
}

function NextStep({ text }: { text: string }) {
  return (
    <p className="rounded-md border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-2.5 text-sm">
      <b>지금 할 일 · </b>
      {text}
    </p>
  );
}
