import { getDb } from "@/db/runtime";
import { devMailLinkState } from "@/modules/platform/dev-access";
import { PasswordField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { ErrorBox, Notice, PageTitle } from "../../_ui";
import { saveDevMailPassAction } from "./actions";

/**
 * 개발자용: 개발자 Q&A 새 질문을 받을 Gmail 의 앱 비밀번호 넣기(개발자 2026-12-24 "대표가 바꿀 필요가 없는 건데?").
 * Claude 가 개발자 열쇠로 만든 한 번만 쓰는 링크(30분)로만 열린다. 로그인 없음. 비밀번호는 채팅·대표 화면에 나오지 않는다.
 */
export default async function DevMailPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string; done?: string }> }) {
  const [{ token }, q] = await Promise.all([params, searchParams]);
  const head = <PageTitle help="public.devMail">개발자 메일 앱 비밀번호</PageTitle>;
  if (q.done)
    return (
      <div className="mx-auto max-w-xl">
        {head}
        <Notice>시험 메일을 보내고 저장했습니다. 받은편지함(없으면 스팸함)을 확인하세요. 이 링크는 이제 쓸 수 없습니다. 창을 닫으셔도 됩니다.</Notice>
      </div>
    );
  const st = await devMailLinkState(await getDb(), token);
  if (!st.ok)
    return (
      <div className="mx-auto max-w-xl">
        {head}
        <Notice>링크 기한(30분)이 지났거나 이미 쓴 링크입니다. 새 링크를 받아 주세요.</Notice>
      </div>
    );
  return (
    <div className="mx-auto max-w-xl space-y-3">
      {head}
      <ErrorBox message={q.error} />
      <p className="text-sm">
        보내는 Gmail <b>{st.from}</b> · 받는 주소 <b>{st.to}</b>
      </p>
      <form action={saveDevMailPassAction} className="space-y-2">
        <input type="hidden" name="token" value={token} />
        <PasswordField help="qna.mailPass" name="pass" required autoComplete="new-password" />
        <SubmitButton>시험 메일 보내고 저장</SubmitButton>
      </form>
    </div>
  );
}
