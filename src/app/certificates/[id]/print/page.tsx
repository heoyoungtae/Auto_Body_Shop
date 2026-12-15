// 재직증명서: 근로자 명부(입사일·종사 업무·생년월일·주소)와 공업사 정보·직인으로 찍는다. 발급일은 대표 승인일.
import { getDb } from "@/db/runtime";
import { loadShopInfo } from "@/modules/platform/shop";
import { certificateView } from "@/modules/staff/attendance";
import { getProfile } from "@/modules/staff/service";
import { eq } from "drizzle-orm";
import { appUser } from "@/db/schema";
import { CertSheet } from "../../cert-sheet";
import { PrintButton } from "../../../repairs/[id]/estimate/[eid]/print/print-button";
import { requireUser, userMessage } from "../../../_lib/session";
import { ErrorBox, PageTitle } from "../../../_ui";

export default async function CertificatePrint({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const db = await getDb();
  let v;
  try {
    v = await certificateView(db, user, id);
  } catch (e) {
    return (
      <>
        <PageTitle help="certificates.print">재직증명서</PageTitle>
        <ErrorBox message={userMessage(e)} />
      </>
    );
  }
  const owner = v.doc.drafterId!;
  const [[u], p, shop] = await Promise.all([db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, owner)), getProfile(db, { id: owner, roles: ["owner"] }, owner), loadShopInfo(db)]);
  const missing = !shop.name || !shop.ceo || !shop.sealPath;
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="certificates.print"
          sub={`${v.doc.docNo} · ${v.data.copies}부 · 대표 승인 ${v.issuedOn}`}
          actions={
            <>
              <PrintButton />
            </>
          }
        >
          재직증명서 인쇄
        </PageTitle>
        {missing && <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">공업사 설정에 상호·대표자·직인이 다 있어야 합니다. &lsquo;설정 → 공업사 정보&rsquo;에서 채우세요.</p>}
      </div>
      <CertSheet docNo={v.doc.docNo} name={u?.name ?? ""} p={p} shop={shop} purpose={v.data.purpose} submitTo={v.data.submitTo} issuedOn={v.issuedOn} />
    </div>
  );
}
