import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { changePassword, endSessions, sessionsOf } from "@/modules/auth/service";
import { UserError } from "@/modules/platform/errors";
import { saveUserSignature, userSignature } from "@/modules/auth/signature";
import { AssistForm } from "../_assist";
import { PasswordField, TextField } from "../_input";
import { can } from "@/modules/auth/permissions";
import { clearMyRsc, myRsc, saveMyRsc } from "@/modules/partner/rsc-mine";
import { SubmitButton } from "../_submit";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { MoreRows } from "../_more";
import { Badge, Card, Panels, ErrorBox, fmtTime, Notice, PageTitle } from "../_ui";
import { SignaturePad } from "../repairs/signature-pad";
import { NeedImageNote, StampImageInput } from "../stamp-image";

/** 로그인된 기기 처음 보일 줄 수 */
const SESSIONS_FIRST = 6;

async function changePasswordAction(form: FormData) {
  "use server";
  const user = await requireUser();
  const next = String(form.get("next") ?? "");
  if (next !== String(form.get("next2") ?? "")) redirect(errorUrl("/account", "새 비밀번호 두 칸이 서로 다릅니다"));
  try {
    await changePassword(await getDb(), user.id, String(form.get("current") ?? ""), next);
  } catch (e) {
    redirect(errorUrl("/account", userMessage(e)));
  }
  redirect(noticeUrl("/account", "비밀번호를 바꿨습니다"));
}

async function endOtherSessionsAction() {
  "use server";
  const user = await requireUser();
  let n = 0;
  try {
    n = await endSessions(await getDb(), user.id, user.id, "all", user.sessionHash);
  } catch (e) {
    redirect(errorUrl("/account", userMessage(e)));
  }
  redirect(noticeUrl("/account", `다른 기기 ${n}곳을 로그아웃했습니다`));
}

const png = (v: FormDataEntryValue | null) => {
  const m = /^data:image\/png;base64,(.+)$/.exec(String(v ?? ""));
  return m ? new Uint8Array(Buffer.from(m[1], "base64")) : null;
};

async function signatureAction(form: FormData) {
  "use server";
  const user = await requireUser();
  const clear = form.get("intent") === "clear";
  try {
    const img = clear ? null : (png(form.get("signatureFile")) ?? png(form.get("signature")));
    if (!clear && !img) throw new UserError("서명을 그리거나 그림 파일을 골라 주세요");
    await saveUserSignature(await getDb(), user.id, img);
  } catch (e) {
    redirect(errorUrl("/account", userMessage(e)));
  }
  redirect(noticeUrl("/account", clear ? "서명을 지웠습니다. 앞으로 내는 서류의 작성자 칸은 비어 있게 됩니다" : "서명을 등록했습니다. 앞으로 내가 작성해 발급하는 견적서·정비명세서에 찍힙니다"));
}

async function rscAction(form: FormData) {
  "use server";
  const user = await requireUser();
  const clear = form.get("intent") === "clear";
  try {
    if (clear) await clearMyRsc(await getDb(), user.id);
    else await saveMyRsc(await getDb(), user.id, String(form.get("rscLogin") ?? ""), String(form.get("rscPassword") ?? ""));
  } catch (e) {
    redirect(errorUrl("/account", userMessage(e)));
  }
  redirect(noticeUrl("/account", clear ? "관제 계정을 지웠습니다" : "관제에 로그인해 확인하고 저장했습니다"));
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const sign = await userSignature(db, user.id);
  const worker = can(user, "work.do") || can(user, "work.assign");
  const rsc = worker ? await myRsc(db, user.id) : null;
  const mine = (await sessionsOf(db, [user.id], user.sessionHash)).get(user.id) ?? [];
  return (
    <div className="space-y-4">
      <PageTitle help="account" sub={`${user.loginId} · ${user.roles.map((r) => ROLE_LABEL[r]).join("·")}`}>
        {user.name}
      </PageTitle>
      <div className="space-y-2 empty:hidden">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>

      <Panels min="30rem">
      <Card title="내 서명" help={{ kind: "panel", id: "account.signature" }}>
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          <div>
            <p className="mb-1 text-sm font-medium">지금 등록된 서명</p>
            <div className="grid h-28 place-items-center rounded-md border border-[var(--line)] bg-white">
              {sign ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/${sign}`} alt="등록된 내 서명" className="max-h-24 max-w-[14rem] object-contain" />
              ) : (
                <span className="text-sm text-[var(--muted)]">아직 없음</span>
              )}
            </div>
            {sign && (
              <form action={signatureAction} className="mt-2">
                <input type="hidden" name="intent" value="clear" />
                <SubmitButton variant="secondary">서명 지우기</SubmitButton>
              </form>
            )}
          </div>
          <AssistForm id="account-signature" action={signatureAction} guard={false} className="space-y-4">
            <div>
              <p className="mb-1 text-sm font-medium">여기에 그리기</p>
              <SignaturePad name="signature" trim hint="손가락·펜·마우스로 평소 서명을 크게 그립니다" />
            </div>
            <div>
              <p className="mb-1 text-sm font-medium">또는 서명·도장 그림 올리기</p>
              <StampImageInput name="signatureFile" label="그림 파일 고르기" hint="흰 종이에 쓴 서명이나 개인 도장을 찍은 사진(PNG·JPG). 흰 바탕은 저절로 지웁니다. 올린 그림이 있으면 그린 서명보다 먼저 씁니다." />
            </div>
            <NeedImageNote fields={["signature", "signatureFile"]} msg="서명을 그리거나 그림 파일을 골라야 저장됩니다." />
            <SubmitButton>{sign ? "서명 바꾸기" : "서명 등록"}</SubmitButton>
          </AssistForm>
        </div>
      </Card>


      <Card title={`로그인된 기기 ${mine.length}곳`} help={{ kind: "panel", id: "account.sessions" }}>
        <ul className="divide-y divide-[var(--line)] text-sm">
          {/* 기기가 많으면 처음 몇 줄만, 나머지는 옆 패널 바닥까지 들어가는 만큼 보이고 '더보기'로 펼친다(docs/ui-rules.md) */}
          {mine.map((x, i) => (
            <li key={x.id} data-more={i >= SESSIONS_FIRST ? "" : undefined} hidden={i >= SESSIONS_FIRST} className="flex flex-wrap items-center gap-2 py-2">
              <b>{x.device}</b>
              {x.current && <Badge tone="ok">지금 이 기기</Badge>}
              <span className="text-[var(--muted)]">
                로그인 {fmtTime(x.createdAt)} · 마지막 사용 {fmtTime(x.lastSeenAt ?? x.createdAt)}
                {x.ip ? ` · IP ${x.ip}` : ""}
              </span>
            </li>
          ))}
        </ul>
        {mine.length > SESSIONS_FIRST && <MoreRows hidden={mine.length - SESSIONS_FIRST} unit="곳" />}
        {mine.length > 1 && (
          <form action={endOtherSessionsAction} className="mt-2">
            <SubmitButton variant="secondary">다른 기기 모두 로그아웃</SubmitButton>
          </form>
        )}
      </Card>

      {rsc && (
        <Card title="내 관제 계정" help={{ kind: "panel", id: "account.rsc" }}>
          <AssistForm id="account-rsc" action={rscAction} className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-start">
            <TextField help="account.rscLogin" name="rscLogin" defaultValue={rsc.login} autoComplete="off" required />
            <PasswordField help="account.rscPassword" name="rscPassword" autoComplete="new-password" required={!rsc.has} />
            <div className="flex items-center gap-2 md:pt-6">
              <SubmitButton>{rsc.has ? "확인·저장" : "넣기"}</SubmitButton>
            </div>
          </AssistForm>
          {rsc.has && (
            <form action={rscAction} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="ok">확인됨</Badge>
              <span className="text-[var(--muted)]">{rsc.checkedAt ? `마지막 확인 ${fmtTime(new Date(rsc.checkedAt))}` : ""}</span>
              <input type="hidden" name="intent" value="clear" />
              <SubmitButton variant="secondary">지우기</SubmitButton>
            </form>
          )}
        </Card>
      )}

      <Card title="비밀번호 바꾸기" help={{ kind: "panel", id: "account.password" }}>
        <AssistForm id="account" action={changePasswordAction} className="grid gap-4 md:grid-cols-3 md:items-start">
          <PasswordField help="account.current" name="current" autoComplete="current-password" required />
          <PasswordField help="account.next" name="next" autoComplete="new-password" required rules />
          <PasswordField help="account.next2" name="next2" autoComplete="new-password" required matchName="next" />
          <div className="md:col-span-3">
            <SubmitButton>비밀번호 바꾸기</SubmitButton>
          </div>
        </AssistForm>
      </Card>
      </Panels>
      <p className="text-sm">
        <a href={`/staff/${user.id}#files`} className="text-[var(--accent)] underline">
          내 근로자 명부·서류함
        </a>{" "}
        <span className="text-[var(--muted)]">— 이력서·자격증 사본을 올리면 대표·회계 담당이 확인합니다</span>
      </p>
    </div>
  );
}
