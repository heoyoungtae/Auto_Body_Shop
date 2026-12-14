// 작업 지시서 두 보기(대표 2026-12-11): 견적 항목별(작업자용 견적표) · 파츠별(파츠×작업). 작업 보드 차량번호가 여는 화면
import Link from "@/app/_link";

export function OrderSheetTabs({ base, now }: { base: string; now: "lines" | "parts" }) {
  const tab = (key: "lines" | "parts", href: string, label: string) => (
    <Link
      href={href}
      aria-current={now === key ? "page" : undefined}
      className={`px-3 py-1.5 text-sm ${now === key ? "bg-[var(--accent)] font-semibold text-white" : "hover:bg-[var(--bg)]"}`}
    >
      {label}
    </Link>
  );
  return (
    <span className="inline-flex overflow-hidden rounded-md border border-[var(--line)]">
      {tab("lines", base, "견적 항목별")}
      {tab("parts", `${base}/parts`, "파츠별")}
    </span>
  );
}
