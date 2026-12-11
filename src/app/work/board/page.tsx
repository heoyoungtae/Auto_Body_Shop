// 작업 보드는 작업 공정(/work)으로 합침(대표 2026-12-11). 예전 주소·즐겨찾기는 그리로 넘긴다
import { redirect } from "next/navigation";

// 도움말은 넘겨 간 화면 것(help="work")

export default async function OldBoard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const qs = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
  redirect(qs ? `/work?${qs}` : "/work");
}
