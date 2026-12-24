"use server";
// 문자관리 설정 화면의 동작. 바꾸기·시험 발송·잔액 조회는 대표만.
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { GIFT_IMAGE_KINDS, GIFT_IMAGE_RULES, type GiftImageKind } from "@/modules/messaging/gift";
import { giftBalance, giftOverview, kakaoTest, saveGift, saveGiftImage, saveKakao, saveSms, smsBalance, smsOverview, smsTest } from "@/modules/messaging/service";
import { connBack } from "./connections/back";
import { KAKAO_KEYS } from "@/modules/messaging/kakao";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireOwner, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

/** 시험 발송 실패: 대행사가 알려 준 사유를 그대로 보여 준다(설정을 고치는 데 필요) */
const failMsg = (e: unknown) => (e instanceof UserError ? e.message : `시험 발송 실패: ${e instanceof Error ? e.message : String(e)}`);
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const n = (f: FormData, k: string) => Number(s(f, k).replace(/[^\d]/g, "") || 0);
/** f.<공급사>.<칸> 이름에서 고른 공급사 칸만 꺼낸다 */
const fieldsOf = (f: FormData, provider: string) =>
  Object.fromEntries(
    [...f.keys()]
      .filter((k) => k.startsWith(`f.${provider}.`))
      .map((k) => [k.slice(`f.${provider}.`.length), s(f, k)]),
  );
/** 폼에 없는 공급사 칸은 지금 저장된 값(비밀 칸은 저장 함수가 앞 값을 지킨다). 연결은 설정 › 외부 연결, 번호·모양은 원래 화면에서 따로 저장 */
type Prov = { id: string; fields: { key: string; secret?: boolean; value: string }[] };
const savedFields = (providers: Prov[], id: string) =>
  Object.fromEntries((providers.find((p) => p.id === id)?.fields ?? []).filter((f) => !f.secret).map((f) => [f.key, f.value]));
const has = (f: FormData, k: string) => f.has(k);

export async function saveSmsAction(form: FormData) {
  const user = await requireOwner();
  const back = connBack(form, "/settings/messaging");
  try {
    const db = await getDb();
    const o = await smsOverview(db);
    const conn = has(form, "provider");
    const provider = conn ? s(form, "provider") : o.current;
    await saveSms(db, user.id, {
      provider,
      sender: has(form, "sender") ? s(form, "sender") : o.sender,
      optout: has(form, "optout") ? s(form, "optout") : o.optout,
      fields: conn ? fieldsOf(form, provider) : savedFields(o.providers, provider),
      checklist: conn ? form.getAll("check").map(String) : Object.keys(o.checklist).filter((k) => o.checklist[k]),
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "저장했습니다. 설정 › 문자 발송 서비스에서 내 번호로 시험 발송해 확인하세요"));
}

export async function smsTestAction(form: FormData) {
  const user = await requireOwner();
  let msg: string;
  try {
    const r = await smsTest(await getDb(), user.id, s(form, "to"));
    if (!r.ok) throw new Error(r.error ?? "발송 실패");
    msg = r.demo ? "데모 모드라 실제로 보내지 않고 이력만 남겼습니다" : "시험 문자를 보냈습니다. 휴대폰을 확인하세요";
  } catch (e) {
    redirect(errorUrl("/settings/messaging", failMsg(e)));
  }
  redirect(noticeUrl("/settings/messaging", msg));
}

export async function smsBalanceAction() {
  await requireOwner();
  let msg: string;
  try {
    msg = await smsBalance(await getDb());
  } catch (e) {
    redirect(errorUrl("/settings/messaging", userMessage(e)));
  }
  redirect(noticeUrl("/settings/messaging", msg));
}

export async function saveKakaoAction(form: FormData) {
  const user = await requireOwner();
  try {
    await saveKakao(await getDb(), user.id, {
      enabled: form.getAll("enabled").includes("1"),
      pfId: s(form, "pfId"),
      codes: Object.fromEntries(KAKAO_KEYS.map((k) => [k, s(form, `code.${k}`)])),
      reviewed: form.getAll("reviewed").map(String),
    });
  } catch (e) {
    redirect(errorUrl("/settings/kakao", userMessage(e)));
  }
  redirect(noticeUrl("/settings/kakao", "저장했습니다"));
}

export async function kakaoTestAction(form: FormData) {
  const user = await requireOwner();
  let msg: string;
  try {
    const r = await kakaoTest(await getDb(), user.id, s(form, "key"), s(form, "to"));
    if (!r.ok) throw new Error(r.error ?? "발송 실패");
    msg = r.demo ? "데모 모드라 실제로 보내지 않고 이력만 남겼습니다" : "시험 알림톡을 보냈습니다. 카카오톡을 확인하세요";
  } catch (e) {
    redirect(errorUrl("/settings/kakao", failMsg(e)));
  }
  redirect(noticeUrl("/settings/kakao", msg));
}

export async function saveGiftAction(form: FormData) {
  const user = await requireOwner();
  const back = connBack(form, "/settings/gift");
  try {
    const db = await getDb();
    const o = await giftOverview(db);
    const conn = has(form, "provider");
    const provider = conn ? s(form, "provider") : o.provider;
    const look = has(form, "callback");
    await saveGift(db, user.id, {
      provider,
      callback: look ? s(form, "callback") : o.callback,
      title: look ? s(form, "title") : o.title,
      defaultMessage: look ? s(form, "defaultMessage") : o.defaultMessage,
      templateId: look ? s(form, "templateId") : o.templateId,
      bannerId: look ? s(form, "bannerId") : o.bannerId,
      monthLimit: look ? n(form, "monthLimit") : o.monthLimit,
      unitLimit: look ? n(form, "unitLimit") : o.unitLimit,
      dupDays: look ? n(form, "dupDays") : o.dupDays,
      fields: conn ? fieldsOf(form, provider) : savedFields(o.providers, provider),
      checklist: conn ? form.getAll("check").map(String) : Object.keys(o.checklist).filter((k) => o.checklist[k]),
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "저장했습니다"));
}

/** 미리보기용 카드·배너 그림 올리기·빼기(대표) */
export async function giftImageAction(form: FormData) {
  const user = await requireOwner();
  const kind = s(form, "kind") as GiftImageKind;
  const remove = s(form, "intent") === "remove";
  const back = "/settings/gift#gift-images";
  let msg = "";
  try {
    if (!(GIFT_IMAGE_KINDS as readonly string[]).includes(kind)) throw new UserError("어느 그림인지 알 수 없습니다");
    const rule = GIFT_IMAGE_RULES[kind];
    if (remove) {
      await saveGiftImage(await getDb(), user.id, kind, null);
      msg = `${rule.label}${josa(rule.label, "을")} 뺐습니다. 미리보기에 기본 모양이 보입니다`;
    } else {
      const f = form.get("file");
      if (!(f instanceof File) || f.size === 0) throw new UserError("올릴 그림 파일을 골라 주세요");
      await saveGiftImage(await getDb(), user.id, kind, { bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name });
      msg = `${rule.label}${josa(rule.label, "을")} 올렸습니다`;
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl("/settings/gift", msg) + "#gift-images");
}

export async function giftBalanceAction() {
  await requireOwner();
  let msg: string;
  try {
    msg = await giftBalance(await getDb());
  } catch (e) {
    redirect(errorUrl("/settings/gift", userMessage(e)));
  }
  redirect(noticeUrl("/settings/gift", msg));
}
