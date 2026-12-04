// 자리 비우기 잠금 화면(앱 설정 2묶음, 대표 2026-12-04). 잠긴 채로 새로 고치거나 다른 화면을 열면 여기로 온다.
// 보통은 지금 화면 위에 덮개로 잠기므로(쓰던 입력이 남음) 이 화면은 잠긴 뒤 새로 고쳤을 때만 보인다.
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { loadAppLook } from "@/modules/platform/app-look";
import { sessionUser } from "../_lib/session";
import { LockScreen } from "../_lock";
import { PageTitle } from "../_ui";

export const metadata = { title: "잠금" };

export default async function LockPage() {
  const me = await sessionUser();
  if (!me) redirect("/login");
  if (!me.locked) redirect("/home");
  const look = await loadAppLook(await getDb());
  return (
    <>
      <div className="sr-only">
        <PageTitle help="lock">잠금</PageTitle>
      </div>
      <LockScreen name={me.name} role={me.roles.map((r) => ROLE_LABEL[r]).join("·")} hasPin={!!me.hasPin} method={look.lock.method} text={look.lock.text} />
    </>
  );
}
