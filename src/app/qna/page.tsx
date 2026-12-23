import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { listQuestions, QNA_SOURCE, QNA_STATUS, QNA_TONE, type QnaFilter, type QnaStatus } from "@/modules/staff/qna";
import { requireUser } from "../_lib/session";
import { Badge, buttonClass, Card, Empty, ErrorBox, fmtTime, Notice, PageTitle } from "../_ui";

const TABS: [QnaFilter, string, boolean][] = [
  ["todo", "확인할 것", true],
  ["mine", "내 질문", false],
  ["shared", "모두 보는 질문", false],
  ["all", "전체", false],
];

/** 직원 Q&A: 묻고 답 받기. 대표는 Claude 답 확인·대표 답 필요를 먼저 본다 */
export default async function QnaPage({ searchParams }: { searchParams: Promise<{ f?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = can(user, "qna.answer");
  const tabs = TABS.filter(([, , ownerOnly]) => owner || !ownerOnly);
  const f = (tabs.find(([k]) => k === q.f)?.[0] ?? tabs[0][0]) as QnaFilter;
  const rows = await listQuestions(await getDb(), user, f);
  return (
    <>
      <PageTitle
        help="qna"
        sub="궁금한 것을 물으면 Claude 가 앱·사내 표준서·설정을 보고 답합니다. 근거가 없는 것은 대표가 답합니다."
        actions={
          <Link href="/qna/new" className={buttonClass()}>
            질문하기
          </Link>
        }
      >
        직원 Q&A
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      <Card title="질문 목록" help={{ kind: "panel", id: "qna.list" }}>
        <nav className="mb-2 flex flex-wrap gap-1 text-sm">
          {tabs.map(([k, label]) => (
            <Link key={k} href={`/qna?f=${k}`} className={`rounded-md border px-3 py-1.5 ${k === f ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)]"}`}>
              {label}
            </Link>
          ))}
        </nav>
        {rows.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {rows.map(({ q: r, asker }) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                <Badge tone={QNA_TONE[r.status as QnaStatus]}>{QNA_STATUS[r.status as QnaStatus]}</Badge>
                {r.urgent && ["waiting", "review", "owner"].includes(r.status) && <Badge tone="danger">급함</Badge>}
                <span className="text-xs text-[var(--muted)]">{r.topic}</span>
                <Link href={`/qna/${r.id}`} className="min-w-0 font-medium text-[var(--accent)]">
                  {r.title}
                </Link>
                {r.photos.length > 0 && <span className="text-xs text-[var(--muted)]">사진 {r.photos.length}</span>}
                {r.answerSource && <span className="text-xs text-[var(--muted)]">{QNA_SOURCE[r.answerSource]}</span>}
                {r.shared && <Badge tone="accent">모두 봄</Badge>}
                <span className="ml-auto text-xs text-[var(--muted)]">
                  {r.docNo} · {asker} · {fmtTime(r.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty action={<Link href="/qna/new" className="text-[var(--accent)]">질문하기</Link>}>해당하는 질문이 없습니다.</Empty>
        )}
      </Card>
    </>
  );
}
