import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TABLET_DEVICE_COOKIE } from "@/modules/repair/tablet-device";
import { DEMO_PASSWORD, DEMO_USERS } from "@/db/seed";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { AssistForm } from "../_assist";
import { PasswordField, TextField } from "../_input";
import { SubmitButton } from "../_submit";
import { ErrorBox, PageTitle } from "../_ui";
import { sessionUser } from "../_lib/session";
import { loginAction } from "./actions";
import { DemoPick } from "./demo-pick";
import { loadAppLook } from "@/modules/platform/app-look";
import { brandSize, brandUrl, loadBrand } from "@/modules/platform/brand-assets";
import { getDb } from "@/db/runtime";
import { InstallHint } from "../_install-hint";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const me = await sessionUser();
  if (me) redirect(me.locked ? "/lock" : "/home");
  // 등록한 작업장 태블릿이면 저절로 로그인(대표 2026-12-11). 오류로 돌아온 때는 다시 보내지 않는다
  if (!error && (await cookies()).get(TABLET_DEVICE_COOKIE)?.value) redirect("/api/tablet/enter");
  const demo = process.env.DEMO_SEED === "1" || !process.env.DATABASE_URL;
  // 로고는 설정 › 로고·앱 아이콘에 올린 그림(없으면 앱 기본 그림)
  const db = await getDb();
  const [brand, look] = await Promise.all([loadBrand(db), loadAppLook(db)]);
  const APP_NAME = look.name;
  const [lw, lh] = brandSize(brand, "logo-light");
  return (
    <div data-login-page className="mx-auto max-w-sm">
      {/* 가로형 공식 로고: 밝은 화면용·어두운 화면용 두 장 */}
      <div className="mb-5">
        {/* eslint-disable-next-line @next/next/no-img-element -- 정적 로고 그림 */}
        <img src={brandUrl(brand, "logo-light")} alt={APP_NAME} title={APP_NAME} width={lw} height={lh} className="only-light h-auto w-full" />
        {/* eslint-disable-next-line @next/next/no-img-element -- 정적 로고 그림 */}
        <img src={brandUrl(brand, "logo-dark")} alt={APP_NAME} title={APP_NAME} width={lw} height={lh} className="only-dark h-auto w-full" />
      </div>
      <PageTitle help="login" sub="대표·공장장·상담원·기술자·품질·안전환경·회계">
        직원 로그인
      </PageTitle>
      {/* 홈 화면 앱으로 연 게 아니면 '홈 화면에 추가' 안내(대표 지시 2026-11-21) */}
      {look.install.hint && <InstallHint appName={look.shortName} what="결재·업무지시·작업 배정" days={look.install.hintDays} />}
      <AssistForm id="login" action={loginAction} guard={false} className="space-y-4">
        <ErrorBox message={error} />
        <TextField help="login.loginId" name="loginId" autoComplete="username" autoCapitalize="none" spellCheck={false} lower required />
        <PasswordField help="login.password" name="password" autoComplete="current-password" required />
        <SubmitButton full>로그인</SubmitButton>
        {demo && (
          <DemoPick
            password={DEMO_PASSWORD}
            users={DEMO_USERS.map((u) => ({ loginId: u.loginId, label: `${u.name} · ${u.roles.map((r) => ROLE_LABEL[r]).join("·")}` }))}
          />
        )}
      </AssistForm>
    </div>
  );
}
