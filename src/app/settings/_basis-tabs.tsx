// 견적 기준 탭 줄(대표 2026-12-04 "기준을 설정 한 곳에서 관리"): 흩어진 견적 기준 화면을 한 줄 탭으로 잇는다.
// 각 화면은 제자리에 두고(업체 단가표는 그대로, 대표 2026-12-03) 맨 위에 이 탭 줄을 붙인다.
import Link from "@/app/_link";
import { buttonClass } from "../_ui";

export const BASIS_TABS = [
  { k: "order", href: "/settings/estimate-basis", label: "부위·차례" },
  { k: "detach", href: "/settings/estimate-rules", label: "같이 넣는 작업" },
  { k: "methods", href: "/settings/estimate-basis?tab=methods", label: "수리 방법" },
  { k: "calc", href: "/settings/estimate-basis?tab=calc", label: "계산 비율" },
  { k: "cats", href: "/settings/estimate-basis?tab=cats", label: "항목 구분 기준" },
  { k: "words", href: "/settings/estimate-basis?tab=words", label: "차형 낱말" },
  { k: "labor", href: "/settings/labor", label: "공임 기준표" },
  { k: "partner", href: "/settings/labor/partner", label: "업체 단가표" },
  { k: "sheetgrade", href: "/settings/sheet-grade", label: "판금 단계" },
  { k: "subparts", href: "/settings/body-parts", label: "세부 부위" },
  { k: "techbay", href: "/settings/techbay?tab=words", label: "테크베이 글" },
  { k: "numbers", href: "/settings/policies?g=work", label: "견적 숫자" },
  { k: "xlsx", href: "/settings/estimate-basis?tab=import", label: "엑셀" },
  { k: "history", href: "/settings/estimate-basis?tab=history", label: "바꾼 이력" },
] as const;
export type BasisTab = (typeof BASIS_TABS)[number]["k"];

export function BasisTabs({ on }: { on: BasisTab }) {
  return (
    <nav className="no-print mb-4 flex flex-wrap gap-1.5" aria-label="견적 기준 탭">
      {BASIS_TABS.map((t) => (
        <Link key={t.k} href={t.href} className={buttonClass(t.k === on ? "primary" : "secondary")} aria-current={t.k === on ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
