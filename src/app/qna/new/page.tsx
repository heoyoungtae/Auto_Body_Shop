import { getDb } from "@/db/runtime";
import { PAGE_HELP, ROUTE_HELP } from "@/modules/help/pages";
import { getQuestion, listQuestions, loadQnaConfig } from "@/modules/staff/qna";
import { QnaHints, type Hint } from "./_hints";
import { AssistForm } from "../../_assist";
import { CheckGroup, RadioRow, TextAreaField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Card, ErrorBox, PageTitle } from "../../_ui";
import { askAction } from "../actions";

/** 직원 Q&A 묻기: 누구나. 분야를 고르고, 사진은 다음 화면에서 붙인다 */
export default async function NewQuestionPage({ searchParams }: { searchParams: Promise<{ error?: string; parent?: string; from?: string; topic?: string; code?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const cfg = await loadQnaConfig(db);
  // 바로 보이는 도움: 화면 도움말(주소에 [id] 없는 것)과 답한 '모두 보는 질문'
  const shared = await listQuestions(db, user, "shared");
  const hints: Hint[] = [
    ...shared.filter((r) => r.q.answer).map((r) => ({ kind: "qna" as const, title: r.q.title, text: (r.q.answer ?? "").slice(0, 120), href: `/qna/${r.q.id}` })),
    ...Object.entries(ROUTE_HELP)
      .filter(([route]) => !route.includes("["))
      .map(([route, key]) => ({ kind: "help" as const, title: PAGE_HELP[key].title, text: PAGE_HELP[key].purpose.slice(0, 120), href: route })),
  ];
  const parent = q.parent ? (await getQuestion(db, user, q.parent).catch(() => null))?.q : null;
  return (
    <>
      <PageTitle help="qna.new" sub={parent ? `${parent.docNo} '${parent.title}'에 이어서 묻습니다.` : q.code ? `오류 번호 ${q.code}를 함께 보냅니다. 무엇을 누르다 오류가 났는지 적어 주세요.` : "앱 쓰는 법, 작업 방법, 규정 등 궁금한 것을 묻습니다. 사진(화면 캡처)은 다음 화면에서 붙입니다."}>
        질문하기
      </PageTitle>
      <ErrorBox message={q.error} />
      <Card title="질문" help={{ kind: "panel", id: "qna.form" }}>
        <AssistForm id="qna-new" domId="qna-new" action={askAction} className="grid gap-3 md:grid-cols-2">
          {parent && <input type="hidden" name="parentId" value={parent.id} />}
          {q.code && <input type="hidden" name="errorCode" value={q.code} />}
          <div className="md:col-span-2">
            <RadioRow
              help="qna.topic"
              name="topic"
              required
              defaultValue={parent?.topic ?? (q.topic && cfg.topics.includes(q.topic) ? q.topic : undefined)}
              options={cfg.topics.map((t) => ({ value: t, label: cfg.ownerTopics.includes(t) ? `${t}(대표 답)` : cfg.urgentTopics.includes(t) ? `${t}(급함)` : t }))}
            />
          </div>
          <TextField help="qna.title" name="title" required defaultValue={parent ? `${parent.title} — 이어서` : ""} />
          <TextField help="qna.screen" name="screen" defaultValue={q.from ?? parent?.screen ?? ""} />
          <div className="md:col-span-2">
            <QnaHints hints={hints} />
          </div>
          <div className="md:col-span-2">
            <TextAreaField help="qna.body" name="body" required rows={5} />
          </div>
          <div className="md:col-span-2">
            <CheckGroup help="qna.urgent" name="urgent" options={[{ value: "1", label: "급함(지금 일이 멈춰 있음)" }]} />
          </div>
          <div className="md:col-span-2">
            <SubmitButton>묻기</SubmitButton>
          </div>
        </AssistForm>
      </Card>
    </>
  );
}
