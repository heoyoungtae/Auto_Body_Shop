import { redirect } from "next/navigation";
import { sessionUser } from "./_lib/session";

export default async function Root() {
  const u = await sessionUser();
  redirect(u?.locked ? "/lock" : u ? "/home" : "/login");
}
