import { redirect } from "next/navigation";
import { startPage } from "./_lib/start";
import { sessionUser } from "./_lib/session";

/** 설치한 앱을 켜면 여기로 온다(start_url "/"). 이 기기 첫 화면(앱 설정 › 내 설정) > 회사 시작 화면 */
export default async function Root() {
  const u = await sessionUser();
  if (u?.locked) redirect("/lock");
  if (!u) redirect("/login");
  redirect(await startPage());
}
