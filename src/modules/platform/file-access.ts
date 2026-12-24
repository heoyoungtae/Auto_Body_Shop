// 직원 파일 보기(/api/files)의 폴더별 권한(대표 2026-12-02 '파일 올리기 보안' F5).
// 로그인만 하면 주소를 아는 파일을 다 열 수 있던 것을, 폴더마다 볼 사람을 정한다.
// - 법규 대장(legal)·받은 문서(corr)·문서 기록(docs)은 각자 전용 주소(권한 확인)로만 연다.
// - 암호화해 둔 서류(.bin: 직원 서류함·사업자등록증)와 격리 파일은 여기서 열지 않는다.
// - 업체 견적서 원본(quotes)은 재고 관리 권한(공장장·대표)만.
// 통장 사본(sup/…/bankbook)·지출 증빙(exp)은 원래대로 각 모듈이 따로 본다.
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";

type Actor = { id: string; roles: readonly Role[] };

/** 닫힌 폴더면 이유를, 열어도 되면 null */
export function closedFolder(rel: string, actor: Actor): string | null {
  const top = rel.split("/")[0];
  if (rel.endsWith(".bin") || top === "hr" || rel.startsWith("shop/bizreg/")) return "암호화해 둔 서류는 해당 화면에서만 엽니다";
  if (top === "quarantine") return "바이러스가 발견되어 격리한 파일입니다";
  if (top === "legal" || top === "corr" || top === "docs") return "이 파일은 해당 대장 화면에서 엽니다";
  if (top === "qa") return "개발자 Q&A 첨부는 그 질문 화면에서 엽니다";
  if (top === "quotes" && !can(actor, "stock.manage")) return "업체 견적서 원본은 공장장·대표만 봅니다";
  return null;
}
