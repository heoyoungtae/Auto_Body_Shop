// 홈페이지 주소에서 없는 쪽(잘못 친 주소)을 열면 proxy 가 여기로 보낸다(site/rules.ts routeFor). 곧바로 없는 쪽 화면 ../not-found.tsx(help="site.missing")으로, 상태 404
import { notFound } from "next/navigation";

export default function SiteMissing() {
  notFound();
}
