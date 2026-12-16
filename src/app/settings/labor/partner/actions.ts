"use server";
// 설정 › 공임 기준표 › 업체 단가표(대표 결정 2026-12-01, 테크베이 별도 단가). 바꾸기는 대표·회계(회계가 바꾸면 대표 알림).
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { PERMS } from "@/modules/auth/permissions";
import { addPartnerItem, createPartnerTable, removePartnerItem, importPartnerSheet, setPartnerRate, setSpotPct } from "@/modules/repair/partner-rate";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../../_lib/session";
import { josa } from "@/modules/platform/josa";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const won = (f: FormData, k: string) => {
  const v = s(f, k).replace(/\D/g, "");
  return v ? Number(v) : null;
};
const editor = () => requireUser([...PERMS["rates.partner"].roles]);
const page = (c: string, extra = "") => `/settings/labor/partner?c=${encodeURIComponent(c)}${extra}`;

export async function createPartnerTableAction(form: FormData) {
  const user = await editor();
  const c = s(form, "customerId");
  try {
    if (!c) throw new UserError("단가표를 만들 업체를 골라 주세요");
    await createPartnerTable(await getDb(), user, c, form.getAll("seed").includes("techbay"));
  } catch (e) {
    redirect(errorUrl("/settings/labor/partner", userMessage(e)));
  }
  redirect(noticeUrl(page(c), "업체 단가표를 만들었습니다. 이 업체의 일반 수리 건은 견적을 만들 때 이 단가가 저절로 들어갑니다"));
}

export async function setPartnerRateAction(form: FormData) {
  const user = await editor();
  const c = s(form, "customerId");
  const code = s(form, "code");
  try {
    await setPartnerRate(await getDb(), user, { customerId: c, code, dom: won(form, "dom"), imp: won(form, "imp"), effectiveFrom: s(form, "effectiveFrom"), reason: s(form, "reason"), clear: form.getAll("opt").includes("clear"), outOfRange: form.getAll("opt").includes("range") });
  } catch (e) {
    redirect(errorUrl(page(c, `&code=${encodeURIComponent(code)}`), userMessage(e)));
  }
  redirect(noticeUrl(page(c), "단가를 바꿨습니다. 시행일부터 입고한 차의 견적에 적용됩니다(이미 낸 견적·청구서는 그대로)"));
}

export async function addPartnerItemAction(form: FormData) {
  const user = await editor();
  const c = s(form, "customerId");
  let code = "";
  try {
    code = await addPartnerItem(await getDb(), user, { customerId: c, section: s(form, "section"), name: s(form, "name"), cat: s(form, "cat"), dom: won(form, "dom") ?? 0, imp: won(form, "imp") });
  } catch (e) {
    redirect(errorUrl(page(c), userMessage(e)));
  }
  redirect(noticeUrl(page(c, `&code=${code}`), "업체 전용 항목을 더했습니다. 이 업체 견적의 '기준표에서 고르기'에 나옵니다"));
}

export async function removePartnerItemAction(form: FormData) {
  const user = await editor();
  const c = s(form, "customerId");
  let name = "";
  try {
    name = await removePartnerItem(await getDb(), user, c, s(form, "code"));
  } catch (e) {
    redirect(errorUrl(page(c), userMessage(e)));
  }
  redirect(noticeUrl(page(c), `업체 전용 항목 '${name}'${josa(name, "을")} 뺐습니다. 이미 쓴 견적 줄은 그대로입니다`));
}

export async function setSpotPctAction(form: FormData) {
  const user = await editor();
  const c = s(form, "customerId");
  try {
    await setSpotPct(await getDb(), user, c, Number(s(form, "pct").replace(/\D/g, "")));
  } catch (e) {
    redirect(errorUrl(page(c), userMessage(e)));
  }
  redirect(noticeUrl(page(c), "부분 도장 비율을 바꿨습니다"));
}

export async function importPartnerSheetAction(form: FormData) {
  const user = await editor();
  const c = s(form, "customerId");
  let msg = "";
  try {
    const f = form.get("file");
    if (!(f instanceof File) || !f.size) throw new UserError("올릴 단가표 엑셀을 골라 주세요");
    const r = await importPartnerSheet(await getDb(), user, c, { bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name }, s(form, "effectiveFrom"), s(form, "reason"));
    msg = r.changed ? `${r.changed}개 항목 단가를 바꿨습니다${r.skipped.length ? `. 건너뛴 줄: ${r.skipped.slice(0, 5).join(", ")}${r.skipped.length > 5 ? ` 외 ${r.skipped.length - 5}줄` : ""}` : ""}` : "바뀐 단가가 없습니다(엑셀 값이 지금 단가와 같음)";
  } catch (e) {
    redirect(errorUrl(page(c), userMessage(e)));
  }
  redirect(noticeUrl(page(c), msg));
}
