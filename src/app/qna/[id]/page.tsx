import Link from "@/app/_link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { getQuestion, QNA_SOURCE, QNA_STATUS, QNA_TONE, type QnaStatus } from "@/modules/staff/qna";
import { AssistForm } from "../../_assist";
import { TextAreaField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../_ui";
import { PhotoStrip } from "../../photo-strip";
import { qnaAction, removeQnaPhotoAction, uploadQnaPhotoAction } from "../actions";

/** 직원 Q&A 한 건: 질문·사진, 답(Claude 초안 확인·대표 답), 해결됨·이어서 묻기 */
export default async function QuestionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const r = await getQuestion(await getDb(), user, id).catch(() => null);
  if (!r) notFound();
  const { q, names, parent, children } = r;
  const owner = can(user, "qna.answer");
  const mine = q.askerId === user.id;
  const status = q.status as QnaStatus;
  const nm = (u: string | null) => (u ? (names.get(u) ?? "-") : "Claude");
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex gap-2 py-1">
      <dt className="w-24 shrink-0 text-[var(--muted)]">{k}</dt>
      <dd className="min-w-0 whitespace-pre-wrap">{v || "-"}</dd>
    </div>
  );
  const hidden = (intent: string) => (
    <>
      <input type="hidden" name="id" value={q.id} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
  return (
    <>
      <PageTitle help="qna.detail" sub={`${q.docNo} · ${q.topic} · ${names.get(q.askerId) ?? "-"} · ${fmtTime(q.createdAt)}`}>
        {q.title} <Badge tone={QNA_TONE[status]}>{QNA_STATUS[status]}</Badge>
        {q.urgent && (status === "waiting" || status === "review" || status === "owner") && (
          <>
            {" "}
            <Badge tone="danger">급함</Badge>
          </>
        )}
      </PageTitle>
      <ErrorBox message={sp.error} />
      {sp.notice && <Notice>{sp.notice}</Notice>}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <Card title="질문" help={{ kind: "panel", id: "qna.question" }}>
          <dl className="text-sm">
            {parent && row("앞 질문", <Link href={`/qna/${parent.id}`} className="text-[var(--accent)]">{parent.docNo} {parent.title}</Link>)}
            {row("분야", q.topic)}
            {q.screen && row("화면", q.screen)}
            {row("내용", q.body)}
            {q.errorRefs.length > 0 &&
              row(
                "앱 오류",
                <ul className="space-y-0.5 text-xs">
                  {q.errorRefs.map((e, i) => (
                    <li key={i}>
                      {fmtTime(e.at)} · {e.path || "-"} · <span className="font-mono">{e.code || e.kind}</span> · {e.message}
                    </li>
                  ))}
                </ul>,
              )}
          </dl>
          <div className="mt-3">
            <PhotoStrip fields={{ id: q.id }} upload={uploadQnaPhotoAction} remove={removeQnaPhotoAction} photos={q.photos} editable={(mine || owner) && (status === "waiting" || status === "owner")} label="질문" />
          </div>
          {children.length > 0 && (
            <p className="mt-2 text-sm">
              이어서 물은 것:{" "}
              {children.map((c) => (
                <Link key={c.id} href={`/qna/${c.id}`} className="mr-2 text-[var(--accent)]">
                  {c.docNo} {c.title}
                </Link>
              ))}
            </p>
          )}
        </Card>

        <Card title="답" help={{ kind: "panel", id: "qna.answer" }}>
          {(status === "answered" || status === "closed" || status === "declined") && (
            <>
              <div className="whitespace-pre-wrap rounded-md bg-[var(--surface-2)] p-3 text-sm">{q.answer}</div>
              <dl className="mt-2 text-sm">
                {q.answerBasis && row("근거", q.answerBasis)}
                {row("답한 이", `${QNA_SOURCE[q.answerSource ?? ""] ?? ""}${q.answeredBy ? ` · 확인 ${nm(q.answeredBy)}` : ""} · ${fmtTime(q.answeredAt)}`)}
                {status === "closed" && row("결과", `${q.answerSource === "declined" ? "확인함" : q.helpful ? "해결됨" : "도움 안 됨"} · ${fmtTime(q.closedAt)}`)}
              </dl>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {status === "declined" && mine && (
                  <AssistForm id={`qna-ack-${q.id}`} action={qnaAction} guard={false}>
                    {hidden("solved")}
                    <SubmitButton variant="secondary">확인했어요</SubmitButton>
                  </AssistForm>
                )}
                {status === "answered" && mine && (
                  <>
                    <AssistForm id={`qna-solved-${q.id}`} action={qnaAction} guard={false}>
                      {hidden("solved")}
                      <SubmitButton>해결됐어요</SubmitButton>
                    </AssistForm>
                    <AssistForm id={`qna-unhelp-${q.id}`} action={qnaAction} guard={false}>
                      {hidden("unhelpful")}
                      <SubmitButton variant="secondary">도움 안 됨</SubmitButton>
                    </AssistForm>
                  </>
                )}
                {(mine || owner) && status !== "declined" && (
                  <Link href={`/qna/new?parent=${q.id}`} className={buttonClass("secondary")}>
                    이어서 묻기
                  </Link>
                )}
                {owner && (
                  <AssistForm id={`qna-share-${q.id}`} action={qnaAction} guard={false}>
                    {hidden(q.shared ? "unshare" : "share")}
                    <SubmitButton variant="secondary">{q.shared ? "모든 직원에게 보이기 끄기" : "모든 직원에게 보이기"}</SubmitButton>
                  </AssistForm>
                )}
              </div>
            </>
          )}

          {status === "waiting" && <p className="text-sm text-[var(--muted)]">Claude 가 읽어 가면 답합니다(영업일 1시간마다). 답이 오면 알림이 갑니다.</p>}
          {status === "review" && !owner && <p className="text-sm text-[var(--muted)]">Claude 가 답을 썼고 대표가 확인하고 있습니다.</p>}
          {status === "owner" && !owner && <p className="text-sm text-[var(--muted)]">대표가 답합니다.</p>}
          {q.claudeNote && (status === "owner" || status === "review" || status === "waiting" || status === "declined") && owner && (
            <p className="mb-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
              <b>{status === "waiting" ? "Claude 에게 남긴 말" : "메모"}:</b> {q.claudeNote}
            </p>
          )}

          {owner && (status === "review" || status === "owner" || status === "waiting" || status === "declined") && (
            <div className="space-y-3">
              <AssistForm id={`qna-answer-${q.id}`} action={qnaAction} className="space-y-3">
                {hidden("answer")}
                {status === "review" && <p className="text-sm text-[var(--muted)]">Claude 초안({fmtTime(q.draftAt)})입니다. 그대로 두거나 고친 뒤 등록하세요.</p>}
                <TextAreaField help="qna.answerText" name="answer" required rows={8} defaultValue={status === "declined" ? "" : (q.draft ?? "")} />
                <TextField help="qna.basis" name="basis" defaultValue={q.draftBasis ?? ""} />
                {status === "declined" && <p className="text-sm text-[var(--muted)]">Claude 가 답하지 않은 질문입니다. 대표가 답해도 되는 것이면 아래에 답을 써서 등록하세요.</p>}
                <SubmitButton>{status === "review" ? "확인하고 등록" : "답 등록"}</SubmitButton>
              </AssistForm>
              {(status === "review" || status === "owner" || status === "declined") && (
                <details>
                  <summary className="cursor-pointer text-sm text-[var(--accent)]">Claude 에게 다시 답하게 돌려보내기</summary>
                  <AssistForm id={`qna-return-${q.id}`} action={qnaAction} className="mt-2 space-y-2">
                    {hidden("return")}
                    <TextAreaField help="qna.returnNote" name="note" rows={2} />
                    <SubmitButton variant="secondary">돌려보내기</SubmitButton>
                  </AssistForm>
                </details>
              )}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
