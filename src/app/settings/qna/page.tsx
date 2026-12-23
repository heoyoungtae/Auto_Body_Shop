import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { loadQnaConfig, QNA_DECLINE, QNA_MAX_DAYS, QNA_MODES, qnaKeyState, type QnaDecline } from "@/modules/staff/qna";
import { AssistForm } from "../../_assist";
import { CheckGroup, RadioRow, TextAreaField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../_ui";
import { revokeQnaKeyAction, saveQnaSettingsAction } from "./actions";
import { QnaKeyIssue } from "./_key";

/** 설정 › 직원 Q&A: Claude 답 등록 방식, 질문 분야, 대표가 답할 분야, Claude 열쇠 */
export default async function QnaSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const owner = can(user, "qna.answer");
  const cfg = await loadQnaConfig(await getDb());
  const keys = [...cfg.keys].sort((a, b) => b.at.localeCompare(a.at));
  const STATE = { active: ["쓰는 중", "ok"], expired: ["기간 지남", "neutral"], revoked: ["회수함", "neutral"] } as const;
  return (
    <>
      <PageTitle help="settings.qna" sub="직원 질문에 Claude 가 답하는 방식과 Claude 가 쓰는 열쇠를 정합니다.">
        직원 Q&A
      </PageTitle>
      <ErrorBox message={sp.error} />
      {sp.notice && <Notice>{sp.notice}</Notice>}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <Card title="답 등록 방식·분야" help={{ kind: "panel", id: "qna.settings" }}>
          <AssistForm id="qna-settings" action={saveQnaSettingsAction} className="space-y-3">
            <RadioRow help="qna.mode" name="mode" required defaultValue={cfg.mode} options={Object.entries(QNA_MODES).map(([value, label]) => ({ value, label }))} />
            <TextAreaField help="qna.topics" name="topics" required rows={4} defaultValue={cfg.topics.join("\n")} />
            <CheckGroup help="qna.ownerTopics" name="ownerTopics" options={cfg.topics.map((t) => ({ value: t, label: t }))} defaultChecked={cfg.ownerTopics} />
            <CheckGroup help="qna.urgentTopics" name="urgentTopics" options={cfg.topics.map((t) => ({ value: t, label: t }))} defaultChecked={cfg.urgentTopics} />
            <TextAreaField help="qna.blockWords" name="blockWords" rows={4} defaultValue={cfg.blockWords.join("\n")} />
            {(Object.keys(QNA_DECLINE) as QnaDecline[]).map((k) => (
              <TextAreaField key={k} help="qna.declineText" name={`decline.${k}`} label={`답하지 않을 때 글: ${QNA_DECLINE[k]}`} rows={2} defaultValue={cfg.declineText[k]} />
            ))}
            {owner ? <SubmitButton>저장</SubmitButton> : <Notice>대표만 바꿀 수 있습니다.</Notice>}
          </AssistForm>
        </Card>
        <Card title="Claude 열쇠" help={{ kind: "panel", id: "qna.keys" }}>
          {keys.length > 0 && (
            <ul className="mb-3 divide-y divide-[var(--line)] text-sm">
              {keys.map((k) => {
                const st = qnaKeyState(k);
                return (
                  <li key={k.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <b>{k.label}</b>
                    <span className="font-mono text-xs">{k.hint}…</span>
                    <Badge tone={STATE[st][1]}>{STATE[st][0]}</Badge>
                    <span className="text-xs text-[var(--muted)]">
                      {fmtTime(k.until)}까지 · 마지막 {k.lastAt ? fmtTime(k.lastAt) : "아직 안 씀"} · {k.uses}번
                    </span>
                    {owner && st === "active" && (
                      <form action={revokeQnaKeyAction} className="ml-auto">
                        <input type="hidden" name="id" value={k.id} />
                        <button type="submit" data-confirm="이 열쇠를 회수할까요? Claude 가 더는 질문을 읽거나 답할 수 없습니다" className="text-xs text-[var(--danger)]">
                          회수
                        </button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {owner ? <QnaKeyIssue maxDays={QNA_MAX_DAYS} /> : <p className="text-sm text-[var(--muted)]">열쇠는 대표가 발급합니다.</p>}
        </Card>
      </div>
    </>
  );
}
