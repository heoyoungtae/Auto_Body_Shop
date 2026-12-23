import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { listQuestions, QNA_STATUS, QNA_TONE, type QnaFilter, type QnaStatus } from "@/modules/staff/qna";
import { requireUser } from "../_lib/session";
import { Badge, buttonClass, Card, Empty, ErrorBox, fmtTime, Notice, PageTitle } from "../_ui";

const TABS: [QnaFilter, string][] = [
  ["mine", "내 질문"],
  ["shared", "모두 보는 질문"],
];

/** 개발자 Q&A: 직원이 앱에 관해 개발자에게 묻고 답을 받는다. 내 질문은 나만, 개발자가 모두에게 보이게 한 질문은 모든 직원이 본다 */
export default async function QnaPage({ searchParams }: { searchParams: Promise<{ f?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const f: QnaFilter = q.f === "shared" ? "shared" : "mine";
  const rows = await listQuestions(await getDb(), user, f);
  return (
    <>
      <PageTitle
        help="qna"
        actions={
          <Link href="/qna/new" className={buttonClass()}>
            질문하기
          </Link>
        }
      >
        개발자 Q&A
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      <Card title="질문 목록" help={{ kind: "panel", id: "qna.list" }}>
        <nav className="mb-2 flex flex-wrap gap-1 text-sm">
          {TABS.map(([k, label]) => (
            <Link key={k} href={`/qna?f=${k}`} className={`rounded-md border px-3 py-1.5 ${k === f ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)]"}`}>
              {label}
            </Link>
          ))}
        </nav>
        {rows.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {rows.map(({ q: r, asker }) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-2">
                <Badge tone={QNA_TONE[r.status as QnaStatus]}>{QNA_STATUS[r.status as QnaStatus]}</Badge>
                {r.urgent && (r.status === "waiting" || r.status === "review") && <Badge tone="danger">급함</Badge>}
                <Link href={`/qna/${r.id}`} className="min-w-0 font-medium text-[var(--accent)]">
                  {r.title}
                </Link>
                <span className="text-xs text-[var(--muted)]">
                  {r.topic}
                  {r.photos.length > 0 ? ` · 사진 ${r.photos.length}` : ""}
                </span>
                <span className="ml-auto text-xs text-[var(--muted)]">
                  {r.docNo} · {f === "shared" ? `${asker} · ` : ""}
                  {fmtTime(r.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty action={f === "mine" ? <Link href="/qna/new" className="text-[var(--accent)]">질문하기</Link> : undefined}>{f === "mine" ? "물은 것이 없습니다." : "아직 모두에게 보이는 질문이 없습니다."}</Empty>
        )}
      </Card>
    </>
  );
}
