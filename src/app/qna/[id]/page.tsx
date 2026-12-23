import Link from "@/app/_link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/runtime";
import { getQuestion, qnaAnswerNo, QNA_SOURCE, QNA_STATUS, QNA_TONE, type QnaStatus } from "@/modules/staff/qna";
import { AssistForm } from "../../_assist";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../_ui";
import { QnaAttach } from "../_attach";
import { qnaAction, removeQnaFileAction, uploadQnaFileAction } from "../actions";
import { QNA_ACCEPT, QNA_FILE_BYTES, QNA_FILE_MAX, QNA_KIND_LABEL, QNA_KINDS_TEXT, qnaKindOfPath } from "@/modules/staff/qna-files";

/** 개발자 Q&A 한 건: 질문·사진, 개발자 답, 해결됐어요·이어서 묻기 */
export default async function QuestionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const r = await getQuestion(await getDb(), user, id).catch(() => null);
  if (!r) notFound();
  const { q, askerName, parent, children } = r;
  const mine = q.askerId === user.id;
  const status = q.status as QnaStatus;
  const open = status === "waiting" || status === "review";
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex gap-2 py-0.5">
      <dt className="w-16 shrink-0 text-[var(--muted)]">{k}</dt>
      <dd className="min-w-0 whitespace-pre-wrap">{v || "-"}</dd>
    </div>
  );
  const act = (intent: string, label: string, variant?: "secondary") => (
    <AssistForm id={`qna-${intent}-${q.id}`} action={qnaAction} guard={false}>
      <input type="hidden" name="id" value={q.id} />
      <input type="hidden" name="intent" value={intent} />
      <SubmitButton variant={variant}>{label}</SubmitButton>
    </AssistForm>
  );
  return (
    <>
      <PageTitle
        help="qna.detail"
        sub={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Badge tone={QNA_TONE[status]}>{QNA_STATUS[status]}</Badge>
            {q.urgent && open && <Badge tone="danger">급함</Badge>}
            {q.topic} · {askerName} · {fmtTime(q.createdAt)}
          </span>
        }
      >
        {q.title}
      </PageTitle>
      <ErrorBox message={sp.error} />
      {sp.notice && <Notice>{sp.notice}</Notice>}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <Card title={`질문 ${q.docNo}`} help={{ kind: "panel", id: "qna.question" }}>
          <div className="whitespace-pre-wrap text-sm">{q.body}</div>
          {(parent || q.screen || q.errorRefs.length > 0) && (
            <dl className="mt-2 border-t border-[var(--line)] pt-2 text-sm">
              {parent && row("앞 질문", <Link href={`/qna/${parent.id}`} className="text-[var(--accent)]">{parent.docNo} {parent.title}</Link>)}
              {q.screen && row("화면", q.screen)}
              {q.errorRefs.length > 0 &&
                row(
                  "앱 오류",
                  <ul className="space-y-0.5 text-xs">
                    {q.errorRefs.map((e, i) => (
                      <li key={i}>
                        {fmtTime(e.at)} · {e.path || "-"} · <span className="font-mono">{e.code || e.kind}</span>
                      </li>
                    ))}
                  </ul>,
                )}
            </dl>
          )}
          {(q.photos.length > 0 || (mine && open)) && (
            <div className="mt-3">
              <QnaAttach
                max={mine && open ? QNA_FILE_MAX : q.photos.length}
                accept={QNA_ACCEPT}
                kinds={QNA_KINDS_TEXT}
                maxBytes={QNA_FILE_BYTES}
                shown={q.photos.map((p, i) => ({ href: `/qna/${q.id}/file/${i}`, image: qnaKindOfPath(p) === "image", label: `${QNA_KIND_LABEL[qnaKindOfPath(p)]} ${i + 1}.${p.split(".").pop()}`, path: mine && open ? p : undefined }))}
                live={{ id: q.id, upload: uploadQnaFileAction, remove: removeQnaFileAction }}
              />
            </div>
          )}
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

        <Card title={open ? "답" : `답 ${qnaAnswerNo(q.docNo)}`} help={{ kind: "panel", id: "qna.answer" }}>
          {open ? (
            <p className="text-sm text-[var(--muted)]">{status === "review" ? "개발자가 답을 준비하고 있습니다." : "개발자가 읽고 답합니다."} 답이 오면 알림이 갑니다.</p>
          ) : (
            <>
              <div className="whitespace-pre-wrap rounded-md bg-[var(--surface-2)] p-3 text-sm">{q.answer}</div>
              <p className="mt-1 text-xs text-[var(--muted)]">
                {QNA_SOURCE[q.answerSource ?? ""] ?? ""} · {fmtTime(q.answeredAt)}
                {status === "closed" && ` · ${q.answerSource === "declined" ? "확인함" : q.helpful ? "해결됨" : "도움 안 됨"}`}
              </p>
              {q.answerBasis && q.answerSource !== "declined" && <p className="mt-1 text-xs text-[var(--muted)]">근거: {q.answerBasis}</p>}
              {mine && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {status === "declined" && act("solved", "확인했어요", "secondary")}
                  {status === "answered" && (
                    <>
                      {act("solved", "해결됐어요")}
                      {act("unhelpful", "도움 안 됨", "secondary")}
                    </>
                  )}
                  {q.answerSource !== "declined" && (
                    <Link href={`/qna/new?parent=${q.id}`} className={buttonClass("secondary")}>
                      이어서 묻기
                    </Link>
                  )}
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
