// 인쇄 단추(대표 2026-12-04): 누르면 같은 탭에서 인쇄 화면(메뉴가 보이는 보통 화면에 A4 종이, 화면 폭·한 장 맞춤 _fit-paper.tsx)이
// 먼저 열리고, 거기서 확인·캡처한 뒤 '인쇄'를 누른다. 크롬 인쇄 창은 앱이 크기를 바꿀 수 없어 작게 보이기 때문.
import Link from "@/app/_link";
import { buttonClass } from "./_ui";

export function PrintLink({ href, children, variant, title }: { href: string; children: React.ReactNode; variant?: "secondary"; title?: string }) {
  return (
    <Link href={href} className={buttonClass(variant)} title={title ?? "인쇄 화면을 연 뒤 인쇄합니다"}>
      {children}
    </Link>
  );
}
