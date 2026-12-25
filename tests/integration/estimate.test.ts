// 견적(STD-03, 법정 서식 별지 제89호의3): 진단에서 항목 만들기, 공임 계산, 검토(전결), 발급
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createConsultation } from "@/modules/customer/service";
import { DIRECTION_SLOTS } from "@/modules/repair/rules";
import { addPhoto, confirmDiagnosis, listDamage, reopenDiagnosis, saveDamage, signIntake, startRepair } from "@/modules/repair/service";
import { createEstimate, discardRevision, dropUnchangedRevisions, estimateGone, getEstimate, issueEstimate, listEstimates, revisionState, reviewEstimate, reviseEstimate, saveEstimateHeader, saveLine, moveLineDamage, addDamageForLine, addNewPartLine, moveLineOrder, submitEstimate, syncEstimateWithDiagnosis } from "@/modules/repair/estimate";
import { createWorkOrder } from "@/modules/repair/work";
import { buildLines, totals } from "@/modules/repair/estimate-rules";
import { defaultLaborTable } from "@/modules/repair/labor";
import { changeLabor, loadLabor } from "@/modules/repair/labor-store";
import { saveShopInfo, validBizNo } from "@/modules/platform/shop";
import { approvalTodos, approvalView, approveByLink, approveInStore, recordInsurerApproval, sendApprovalLink } from "@/modules/repair/estimate-approval";
import { approvalGroups } from "@/modules/repair/estimate-rules";
import { notification, estimate as estimateT, purchaseLine, purchaseOrder, repairOrder, workOrder, workStep } from "@/db/schema";
import { eq } from "drizzle-orm";
import { seedShop, testDb } from "./db";
import { viewsOf } from "@/modules/repair/body-map";
import { listNewParts, listStoppedParts, newPartProblem, settleNewPart } from "@/modules/repair/new-parts";
import { loadAliases, standardSubName } from "@/modules/repair/sub-names";
import { loadSubParts } from "@/modules/repair/sub-parts";
import { lineMismatches } from "@/modules/repair/line-damage";
import { relinkDamage, removeEmptyDamage } from "@/modules/repair/damage-relink";
import { TINY_PNG, TINY_WEBP } from "../fixtures/tiny-images";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-09T01:00:00Z");
const PNG = TINY_PNG;
const WEBP = TINY_WEBP;
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

async function estimating() {
  const c = await createConsultation(db, ids.advisor, { newCustomer: { name: "홍길동", phone: "010-1234-5678" }, consent: { required: true, photo: false, marketing: false, method: "phone" }, newVehicle: { plateNo: "12가3456", model: "아반떼", year: 2021, options: ["radar_front"] }, channel: "phone", damageTypes: ["찌그러짐"], damageParts: "앞범퍼", methods: [], insurance: "self", result: "open", partsPref: "품질인증 대체부품" }, now);
  const { id } = await startRepair(db, ids.advisor, c.id, now);
  for (const s of [...DIRECTION_SLOTS, "dash"]) await addPhoto(db, ids.advisor, id, s, WEBP);
  await signIntake(db, ids.advisor, id, { mileage: 45000, bodyNotes: [], warningLights: "", marks: [], valuables: "", valuablesNone: true, devices: [], keyCount: 1, keyTag: "", coversOn: true, parkSpot: "", delivered: false, driverName: "", intakeNote: "", agreeChecked: true, agreeMove: true, signerName: "홍길동", signaturePng: PNG, consentNow: false }, now);
  const tech = { id: ids.tech1, roles: ["technician" as const] };
  await saveDamage(db, tech, id, { part: "f_bumper", kind: "D", sizeCm: 30, depthMm: 5, paintLayer: "base", crease: false, broken: true, structural: false });
  await saveDamage(db, tech, id, { part: "l_f_door", kind: "D", sizeCm: 8, depthMm: 2, paintLayer: "none", crease: false, broken: false, structural: false });
  await confirmDiagnosis(db, boss(), id, "", now);
  return id;
}

describe("견적(STD-03)", () => {
  it("공임 기준표로 항목을 만들고 합계·부가세를 계산한다", () => {
    const t = defaultLaborTable();
    const lines = buildLines([{ id: "a", part: "f_bumper", sizeCm: 30, method: "replace", calibrate: true }, { id: "b", part: "l_f_door", sizeCm: 8, method: "none", calibrate: false }], t, "pearl", "general", "품질인증 대체부품");
    expect(lines.map((l) => [l.category, l.laborCode])).toEqual([
      ["detach", "RR-bumper"],
      ["part", null],
      ["paint", "PNT-bumper"],
      ["paint", "MAT-bumper"],
      ["etc", "CAL"],
    ]); // 수리 안 함(none)은 줄이 없다
    expect(lines[3].laborWon).toBe(108_000); // 재료비 90,000 × 펄 120%
    // 세부 부위를 적으면 줄 이름에 붙고, 램프는 도장하지 않는다
    const sub = buildLines([{ id: "s", part: "f_bumper", subPart: "하단 스포일러(립)", sizeCm: 10, method: "partial", calibrate: false }], t, "solid", "general");
    expect(sub[0].name).toBe("앞범퍼(하단 스포일러(립)) 판금");
    const lamp = buildLines([{ id: "l", part: "l_headlamp", sizeCm: 5, method: "replace", calibrate: false }], t, "solid", "general");
    // 도장만(판금 없음, 2026-12-01): 판금 공임이 붙지 않는다
    const paintOnly = buildLines([{ id: "p", part: "r_f_fender", sizeCm: 10, method: "paint", calibrate: false }], t, "solid", "general");
    expect(paintOnly.map((l) => l.category)).not.toContain("sheet");
    expect(paintOnly.some((l) => l.category === "paint")).toBe(true);
    expect(lamp.map((l) => l.category)).toEqual(["detach", "part"]);
    expect(lines[1].partCode).toBe("D");
    expect(lines[0].laborWon).toBe(38_000); // 60분 × 38,000
    expect(lines[2].laborWon).toBe(264_000); // 220,000 × 120%
    expect(totals([{ qty: 2, unitWon: 10_000, laborWon: 5_005 }])).toEqual({ parts: 20_000, labor: 5_005, sum: 25_005, vat: 2_501, total: 27_506 });
  });

  it("진단 → 견적 → 검토(전결) → 발급. 사업장 정보·부품 단가가 없으면 막는다(등록년월일은 선택)", async () => {
    const roId = await estimating();
    const { id } = await createEstimate(db, advisor(), roId, now);
    expect((await createEstimate(db, advisor(), roId, now)).id).toBe(id);
    let e = await getEstimate(db, id);
    expect(e.docNo).toBe("ES-2611-0001");
    expect(e.kind).toBe("general");
    expect(e.lines.some((l) => l.category === "etc" && l.laborCode === "CAL")).toBe(true); // 전방 레이더 → 보정
    await expect(submitEstimate(db, advisor(), id, now)).rejects.toThrow(/부품 단가/);
    await expect(submitEstimate(db, advisor(), id, now)).rejects.not.toThrow(/등록년월일/);
    const part = e.lines.find((l) => l.category === "part")!;
    await saveLine(db, advisor(), id, { id: part.id, payer: "general", category: "part", name: part.name, partCode: "D", partNo: "86511-AA000", qty: 1, unitWon: 180_000, laborMinutes: null, laborWon: null, note: "", autoItem: true }, now);
    const paintBefore = e.lines.find((l) => l.laborCode === "PNT-bumper")!.laborWon;
    await saveEstimateHeader(db, advisor(), id, { kind: "general", paintGrade: "tricoat", dueDate: "2026-11-13", note: "", registeredOn: "2021-03-15" }, now);
    e = await getEstimate(db, id);
    expect(e.lines.find((l) => l.laborCode === "PNT-bumper")!.laborWon).toBe(308_000);
    expect(paintBefore).toBe(242_000);
    expect(e.vehicle.registeredOn).toBe("2021-03-15");
    expect(e.totalWon).toBe(totals(e.lines).total);
    // 기준표에서 고른 줄(코드 남김)은 도장 등급을 바꾸면 다시 계산된다
    await saveLine(db, advisor(), id, { payer: "general", category: "paint", name: "왼쪽 앞도어 도장 재료비", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: 126_000, note: "", laborCode: "MAT-door" }, now);
    await saveEstimateHeader(db, advisor(), id, { kind: "general", paintGrade: "solid", dueDate: "2026-11-13", note: "", registeredOn: "2021-03-15" }, now);
    e = await getEstimate(db, id);
    expect(e.lines.find((l) => l.laborCode === "MAT-door")!.laborWon).toBe(90_000);
    // 손으로 넣은 작업 줄은 이름의 부위로 번호가 저절로 붙는다(대표 2026-12-03)
    const doorDmg = (await listDamage(db, roId)).find((d) => d.part === "l_f_door")!;
    expect(e.lines.find((l) => l.laborCode === "MAT-door")!.damageId).toBe(doorDmg.id);
    await submitEstimate(db, advisor(), id, now);
    await expect(reviewEstimate(db, advisor(), id, true, "", now)).rejects.toThrow(/공장장/);
    await reviewEstimate(db, boss(), id, true, "", now);
    await expect(issueEstimate(db, advisor(), id, now)).rejects.toThrow(/사업장 정보/);
    await expect(saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "123-45-67890", repairRegNo: "제1호", address: "경기", phone: "031" })).rejects.toThrow(/사업자등록번호/);
    await saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "220-81-62517", repairRegNo: "제2026-1호", address: "경기도", phone: "031-000-0000" });
    await issueEstimate(db, advisor(), id, now);
    e = await getEstimate(db, id);
    expect([e.status, e.issuedOn, e.validUntil]).toEqual(["sent", "2026-11-09", "2026-12-09"]);
    expect((e.snapshot as { plateNo: string }).plateNo).toBe("12가3456");
  });

  it("목록에 없는 부위를 견적에서 바로 넣는다(임시 부위, 대표 2026-12-03): 가까운 부위의 세부 부위로 번호·줄을 함께, 처음이면 알림, 설정에서 정리", async () => {
    expect(newPartProblem("r_quarter", "사이드 가니시")).toBeNull();
    expect(newPartProblem("f_bumper", "A필러")?.soft).toBe(true);
    expect(newPartProblem("f_bumper", "앞범퍼")).toMatchObject({ soft: false });
    expect(newPartProblem("nope", "가니시")?.msg).toMatch(/가장 가까운 부위/);
    expect(newPartProblem("l_a_pillar", "A필러")).toMatchObject({ soft: false });
    expect(newPartProblem("r_f_fender", "펜더 몰딩")).toBeNull();
    expect(newPartProblem("r_quarter", "운전석 뒤펜더")?.soft).toBe(true);
    expect(newPartProblem("l_r_door", "휠 하우스 몰딩")?.soft).toBe(true);
    const roId = await estimating();
    const { id } = await createEstimate(db, advisor(), roId, now);
    const line = { payer: "general", category: "paint", name: "", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: 50_000, note: "" };
    await expect(addNewPartLine(db, advisor(), id, { name: "A필러", part: "f_bumper", view: "front", cells: [4] }, line, now)).rejects.toThrow(/이미 있는 부위/);
    await expect(addNewPartLine(db, advisor(), id, { name: "앞범퍼", part: "f_bumper", view: "front", cells: [4], force: true }, line, now)).rejects.toThrow(/이미 있는 부위/);
    expect((await addNewPartLine(db, advisor(), id, { name: "휠 하우스 몰딩", part: "l_r_door", view: "left", cells: [6], force: true }, line, now)).first).toBe(true);
    const before = (await listDamage(db, roId)).length;
    const r = await addNewPartLine(db, advisor(), id, { name: " 사이드  가니시 ", part: "r_quarter", view: "right", cells: [1, 2] }, line, now);
    expect(r.first).toBe(true);
    const ds = await listDamage(db, roId);
    expect(ds.length).toBe(before + 1);
    const d = ds.find((x) => x.seq === r.seq)!;
    expect([d.part, d.subPart, d.view, d.cells, d.method]).toEqual(["r_quarter", "사이드 가니시", "right", [1, 2], "paint"]);
    let e = await getEstimate(db, id);
    const l = e.lines.find((x) => x.damageId === d.id)!;
    expect(l.name).toMatch(/가니시\) 도장$/);
    expect(l.laborWon).toBe(50_000);
    expect(lineMismatches(e.lines, ds).some((m) => m.lineId === l.id)).toBe(false); // 번호·부위가 맞는다
    const notes = await db.select().from(notification).where(eq(notification.userId, ids.manager));
    expect(notes.some((n) => n.title.includes("사이드 가니시"))).toBe(true);
    // 같은 이름 두 번째는 알리지 않는다
    expect((await addNewPartLine(db, advisor(), id, { name: "사이드가니시", part: "r_quarter", view: "", cells: [] }, { ...line, name: "가니시 탈부착", category: "detach" }, now)).first).toBe(false);
    // 정리 목록: 두 번 쓰임(빈칸 무시)
    let fresh = await listNewParts(db);
    const row = fresh.find((x) => x.part === "r_quarter")!;
    expect(row.uses).toBe(2);
    await expect(settleNewPart(db, advisor(), { part: "r_quarter", name: row.name, action: "promote" })).rejects.toThrow(/공장장·대표/);
    // 정식 부위 요청은 받지 않는다(대표 2026-12-10)
    await expect(settleNewPart(db, boss(), { part: "r_quarter", name: row.name, action: "request" })).rejects.toThrow(/정리 방법/);
    await settleNewPart(db, boss(), { part: "r_quarter", name: row.name, action: "promote" });
    expect((await loadSubParts(db)).r_quarter).toContain("사이드 가니시");
    fresh = await listNewParts(db);
    expect(fresh.some((x) => x.part === "r_quarter")).toBe(false);
    // 합치기: 다른 이름을 있는 이름으로
    await addNewPartLine(db, advisor(), id, { name: "가니쉬", part: "r_quarter", view: "right", cells: [1] }, line, now);
    await settleNewPart(db, boss(), { part: "r_quarter", name: "가니쉬", action: "merge", target: "사이드 가니시" });
    expect((await listDamage(db, roId)).filter((x) => x.subPart === "사이드 가니시").length).toBe(2);
    expect((await listDamage(db, roId)).some((x) => x.subPart === "가니쉬")).toBe(false);
    // 합치면 다른 말 표(그 부위만)에 들어가 다음부터 표준 이름으로 바꾸라고 알린다(대표 2026-12-17)
    const al = await loadAliases(db);
    expect(al.names).toContainEqual({ part: "r_quarter", from: "가니쉬", to: "사이드 가니시" });
    expect(standardSubName("r_quarter", "가니쉬", al, [])).toBe("사이드 가니시");
    // 적용 그만하기: 정리 목록에서만 빼고 '적용 그만한 이름'에 보인다. 되살리면 돌아온다
    await addNewPartLine(db, advisor(), id, { name: "임시 메모", part: "roof", view: "top", cells: [4] }, line, now);
    await settleNewPart(db, boss(), { part: "roof", name: "임시 메모", action: "keep" });
    expect((await listNewParts(db)).some((x) => x.part === "roof")).toBe(false);
    expect((await listStoppedParts(db)).map((x) => x.name)).toEqual(["임시 메모"]);
    await settleNewPart(db, boss(), { part: "roof", name: "임시 메모", action: "restore" });
    expect((await listNewParts(db)).some((x) => x.part === "roof")).toBe(true);
    expect(await listStoppedParts(db)).toEqual([]);
    await settleNewPart(db, boss(), { part: "roof", name: "임시 메모", action: "keep" });
    // 작성 중이 아니면 넣을 수 없다
    e = await getEstimate(db, id);
    await db.update(estimateT).set({ status: "review" }).where(eq(estimateT.id, id));
    await expect(addNewPartLine(db, advisor(), id, { name: "트림", part: "roof", view: "top", cells: [] }, line, now)).rejects.toThrow(/검토 중/);
  });

  it("공임 기준표는 시행일부터 바뀌고 사유가 필요하다", async () => {
    await expect(changeLabor(db, ids.owner, { code: "RATE", value: 40_000, effectiveFrom: "2026-11-09", reason: "" }, "2026-11-09")).rejects.toThrow(/사유/);
    await changeLabor(db, ids.owner, { code: "RATE", value: 40_000, effectiveFrom: "2026-12-01", reason: "실측" }, "2026-11-09");
    expect((await loadLabor(db, "2026-11-30")).RATE).toBe(38_000);
    expect((await loadLabor(db, "2026-12-01")).RATE).toBe(40_000);
    expect(validBizNo("220-81-62517")).toBe(true);
  });

  it("고객 승인: 링크로 묶음별 승인(일부), 매장 서명은 서명이 있어야, 보험사 회신은 보험 견적만, 재연락 할 일", async () => {
    const roId = await estimating();
    const { id } = await createEstimate(db, advisor(), roId, now);
    let e = await getEstimate(db, id);
    const part = e.lines.find((l) => l.category === "part")!;
    await saveLine(db, advisor(), id, { id: part.id, payer: "general", category: "part", name: part.name, partCode: "D", partNo: "", qty: 1, unitWon: 180_000, laborMinutes: null, laborWon: null, note: "", autoItem: true }, now);
    await saveEstimateHeader(db, advisor(), id, { kind: "general", paintGrade: "metallic", dueDate: "", note: "", registeredOn: "2021-03-15" }, now);
    await submitEstimate(db, advisor(), id, now);
    await reviewEstimate(db, boss(), id, true, "", now);
    await saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "220-81-62517", repairRegNo: "제2026-1호", address: "경기도", phone: "031-000-0000" });
    await expect(sendApprovalLink(db, advisor(), id, now)).rejects.toThrow(/발급한 뒤/);
    await issueEstimate(db, advisor(), id, now);
    expect((await approvalTodos(db, now)).map((t) => t.kind)).toEqual(["ask"]);

    const { token } = await sendApprovalLink(db, advisor(), id, now);
    const day1 = new Date(now.getTime() + 864e5);
    expect((await approvalTodos(db, now)).map((t) => t.kind)).toEqual([null]);
    expect((await approvalTodos(db, day1)).map((t) => t.kind)).toEqual(["followup"]);
    const view = await approvalView(db, token, now);
    if (view.state !== "open") throw new Error(view.state);
    expect(view.name).toBe("홍**");
    e = await getEstimate(db, id);
    const groups = approvalGroups(e.lines);
    expect(groups.length).toBe(2); // 앞범퍼 묶음, 앞문 덴트
    const bumper = groups.find((g) => g.names.some((n) => n.includes("부품")))!;
    // 손님 링크 그림: 진단 줄 묶음마다 부위 하나씩(키 = 묶음 키), 차형도 함께
    expect(view.zones.map((z) => z.key).sort()).toEqual(groups.filter((g) => !g.key.startsWith("line:")).map((g) => g.key).sort());
    expect(view.zones.every((z) => z.part && z.label)).toBe(true);
    expect(view.car.body).toBeTruthy();

    await expect(approveByLink(db, token, { groups: [bumper.key], name: "홍길동", agree: true, signaturePng: null }, {}, now)).rejects.toThrow(/서명/);
    await expect(approveByLink(db, token, { groups: [bumper.key], name: "홍길동", agree: false, signaturePng: PNG }, {}, now)).rejects.toThrow(/체크/);
    await expect(recordInsurerApproval(db, advisor(), id, { groups: [], name: "보험사", ref: "1" }, now)).rejects.toThrow(/보험 견적/);
    const r = await approveByLink(db, token, { groups: [bumper.key], name: "홍길동", agree: true, signaturePng: PNG }, { ip: "1.2.3.4" }, day1);
    expect(r.outcome).toBe("partial");
    e = await getEstimate(db, id);
    expect(e.status).toBe("partial");
    expect(e.approvalMethod).toBe("link");
    expect(e.approvalRef).toMatch(/IP 1\.2\.3\.4/);
    expect(e.lines.filter((l) => l.approved).length).toBe(bumper.lineIds.length);
    expect(r.approvedTotal).toBe(totals(e.lines, true).total);
    expect(r.approvedTotal).toBe(bumper.sum + Math.round(bumper.sum / 10));
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("working");
    expect((await approvalView(db, token, day1)).state).toBe("done");
    await expect(approveInStore(db, advisor(), id, { groups: [], name: "홍길동", signaturePng: PNG }, day1)).rejects.toThrow(/이미/);
    expect(await approvalTodos(db, day1)).toEqual([]);
  });

  it("견적 고치기: 검토 중은 작성 중으로, 보낸 견적은 새 차수로(폐기), 진단을 고치면 견적 줄이 맞춰지고, 승인 뒤에는 변경 견적을 다시 승인받는다", async () => {
    const roId = await estimating();
    await saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "220-81-62517", repairRegNo: "제2026-1호", address: "경기도", phone: "031-000-0000" });
    const roStatus = async () => (await db.select().from(repairOrder).where(eq(repairOrder.id, roId)))[0].status;
    const priced = async (id: string) => {
      const e = await getEstimate(db, id);
      for (const l of e.lines.filter((x) => x.category === "part" && !x.unitWon))
        await saveLine(db, advisor(), id, { id: l.id, payer: "general", category: "part", name: l.name, partCode: "D", partNo: "", qty: 1, unitWon: 180_000, laborMinutes: null, laborWon: null, note: "", autoItem: true }, now);
    };
    const issue = async (id: string) => {
      await priced(id);
      await submitEstimate(db, advisor(), id, now);
      await reviewEstimate(db, boss(), id, true, "", now);
      await issueEstimate(db, advisor(), id, now);
    };
    const { id: e1 } = await createEstimate(db, advisor(), roId, now);
    await priced(e1);
    await submitEstimate(db, advisor(), e1, now);
    // 검토 중 → 작성 중으로(같은 견적)
    expect(await reviseEstimate(db, advisor(), e1, now)).toMatchObject({ id: e1, mode: "reopen" });
    expect((await getEstimate(db, e1)).status).toBe("draft");
    // 보낸 견적 → 새 차수, 보낸 것은 폐기
    await submitEstimate(db, advisor(), e1, now);
    await reviewEstimate(db, boss(), e1, true, "", now);
    await issueEstimate(db, advisor(), e1, now);
    const r2 = await reviseEstimate(db, advisor(), e1, now);
    expect(r2.mode).toBe("newRev");
    const e2 = await getEstimate(db, r2.id);
    expect([e2.rev, e2.status, (await getEstimate(db, e1)).status]).toEqual([2, "draft", "void"]);
    expect(e2.lines.every((l) => l.fromLineId)).toBe(true);
    expect(e2.lines.find((l) => l.category === "part")!.unitWon).toBe(180_000); // 고친 단가는 베껴 온다

    // 진단을 고치면(앞문: 판금 → 교환) 작성 중 견적 줄이 맞춰진다. 손으로 넣은 줄은 남는다
    await saveLine(db, advisor(), r2.id, { payer: "general", category: "etc", name: "실내 청소", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: 20_000, note: "" }, now);
    await reopenDiagnosis(db, boss(), roId, now);
    const door = (await listDamage(db, roId)).find((d) => d.part === "l_f_door")!;
    await saveDamage(db, { id: ids.tech1, roles: ["technician"] }, roId, { id: door.id, part: "l_f_door", kind: "D", sizeCm: 8, depthMm: 2, paintLayer: "none", crease: false, broken: false, structural: false, method: "replace", methodReason: "고객 요청 교환", works: ["replace", "paint"] });
    await confirmDiagnosis(db, boss(), roId, "", now);
    const sy = await syncEstimateWithDiagnosis(db, ids.manager, roId, now);
    expect(sy && !sy.resumed && sy.mode).toBe("draft");
    let e = await getEstimate(db, r2.id);
    const doorLines = e.lines.filter((l) => l.damageId === door.id);
    expect(doorLines.some((l) => l.laborCode === "RR-door")).toBe(true);
    expect(doorLines.some((l) => l.laborCode?.startsWith("SHT-"))).toBe(false);
    expect(e.lines.some((l) => l.name === "실내 청소")).toBe(true);
    // 바뀐 것 없이 다시 확인하면 아무것도 안 한다
    await reopenDiagnosis(db, boss(), roId, now);
    await confirmDiagnosis(db, boss(), roId, "", now);
    expect(await syncEstimateWithDiagnosis(db, ids.manager, roId, now)).toBeNull();

    // 고객 승인 → 작업 → 변경 견적(새 차수) → 다시 승인하면 앞 견적 폐기, 지시서·발주가 새 차수에 이어짐
    await issue(r2.id);
    e = await getEstimate(db, r2.id);
    // 발급한 견적도 줄 번호만 옮길 수 있다(금액·차수 그대로, 대표 2026-12-03 "기존에 잘못된 것도 바로잡게")
    {
      const bumper = (await listDamage(db, roId)).find((d) => d.part === "f_bumper")!;
      const l = e.lines.find((x) => x.damageId === door.id && x.category !== "part")!;
      await moveLineDamage(db, advisor(), r2.id, l.id, bumper.id);
      expect((await getEstimate(db, r2.id)).lines.find((x) => x.id === l.id)!.damageId).toBe(bumper.id);
      expect((await getEstimate(db, r2.id)).totalWon).toBe(e.totalWon);
      await moveLineDamage(db, advisor(), r2.id, l.id, door.id);
      await expect(moveLineDamage(db, advisor(), r2.id, l.id, "00000000-0000-0000-0000-000000000000")).rejects.toThrow("진단 번호가 아닙니다");
      // 진단에 없는 부위를 견적에서 새 번호로 더한다(승인·발급한 견적도, 대표 2026-12-03)
      const before = (await listDamage(db, roId)).length;
      const r = await addDamageForLine(db, advisor(), r2.id, l.id, "r_bumper");
      const nd = (await listDamage(db, roId)).find((d) => d.seq === r.seq)!;
      expect([r.seq, nd.part, (await listDamage(db, roId)).length]).toEqual([before + 1, "r_bumper", before + 1]);
      // 그림에 번호가 보이게 면을 정해 둔다(대표 2026-12-03 "12번 운전석 A필러가 차 그림에 안 나온다")
      expect(nd.view).toBe(viewsOf("r_bumper")[0]);
      expect((await getEstimate(db, r2.id)).lines.find((x) => x.id === l.id)!.damageId).toBe(nd.id);
      expect((await getEstimate(db, r2.id)).totalWon).toBe(e.totalWon);
      const mv = await moveLineDamage(db, advisor(), r2.id, l.id, door.id);
      // 견적에서 더한 번호를 아무 줄도 안 쓰면 지운다(대표 2026-12-03 "번호가 없어졌는데 차 그림에 남아 있다"). 진단에서 찍은 번호는 그대로
      expect(mv?.removed).toEqual([r.seq]);
      expect((await listDamage(db, roId)).length).toBe(before);
      // 번호 잇기만 고치기(대표 2026-12-25): 부위·맡은 요청만, 금액·견적 줄 그대로, 파츠가 바뀌면 막음, 줄 있는 번호는 못 지움
      {
        expect((await db.select().from(repairOrder).where(eq(repairOrder.id, roId)))[0].status).toBe("estimating");
        await expect(relinkDamage(db, advisor(), roId, door.id, { part: "r_f_door" })).rejects.toThrow("공장장");
        expect(await relinkDamage(db, boss(), roId, door.id, { part: "r_f_door", reqNos: [2, 1, 2] }, now)).toBe(true);
        const d2 = (await listDamage(db, roId)).find((d) => d.id === door.id)!;
        expect([d2.part, d2.reqNos, d2.view]).toEqual(["r_f_door", [1, 2], viewsOf("r_f_door")[0]]);
        expect((await getEstimate(db, r2.id)).totalWon).toBe(e.totalWon);
        const bumper = (await listDamage(db, roId)).find((d) => d.part === "f_bumper")!;
        await expect(relinkDamage(db, boss(), roId, bumper.id, { part: "hood" })).rejects.toThrow("진단 다시 열기");
        await expect(removeEmptyDamage(db, boss(), roId, door.id)).rejects.toThrow("견적 줄");
        await relinkDamage(db, boss(), roId, door.id, { part: "l_f_door", reqNos: [] }, now);
      }
      // 줄 순서: 번호순으로 모이고, 발급한 견적도 ▲▼·번호순 정렬(대표 2026-12-03)
      const seqOk = async () => {
        const ls = (await getEstimate(db, r2.id)).lines;
        const ds = new Map((await listDamage(db, roId)).map((d) => [d.id, d.seq]));
        const g = ls.map((x) => (x.damageId ? ds.get(x.damageId)! : 1e9));
        return g.every((v, i) => i === 0 || g[i - 1] <= v);
      };
      await moveLineOrder(db, advisor(), r2.id, l.id, "sort");
      expect(await seqOk()).toBe(true);
      const grp = (await getEstimate(db, r2.id)).lines.filter((x) => x.damageId === door.id);
      if (grp.length > 1) {
        await moveLineOrder(db, advisor(), r2.id, grp[1].id, "up");
        expect((await getEstimate(db, r2.id)).lines.filter((x) => x.damageId === door.id)[0].id).toBe(grp[1].id);
      }
      expect(await seqOk()).toBe(true);
    }
    await approveInStore(db, advisor(), r2.id, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
    expect(await roStatus()).toBe("working");
    const wo = await createWorkOrder(db, boss(), roId, now);
    const stepsBefore = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
    const r3 = await reviseEstimate(db, advisor(), r2.id, now);
    expect(r3.mode).toBe("newRev");
    expect(await roStatus()).toBe("estimating");
    expect((await getEstimate(db, r2.id)).status).toBe("accepted"); // 앞 승인은 새 차수 승인 전까지 그대로
    await saveLine(db, advisor(), r3.id, { payer: "general", category: "etc", name: "휠 수리 외주", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: 60, laborWon: null, note: "" }, now);
    await issue(r3.id);
    e = await getEstimate(db, r3.id);
    await approveInStore(db, advisor(), r3.id, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
    expect(await roStatus()).toBe("working");
    expect((await getEstimate(db, r2.id)).status).toBe("void");
    expect((await listEstimates(db, roId)).map((x) => [x.rev, x.status])).toEqual([[3, "accepted"]]);
    const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId));
    expect(w.estimateId).toBe(r3.id);
    expect((await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId))).length).toBe(1);
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, w.id));
    expect(steps.length).toBe(stepsBefore.length + 1);
    const newIds = new Set(e.lines.map((l) => l.id));
    expect(steps.every((s) => s.lineIds.every((x) => newIds.has(x)))).toBe(true);
    // 부품 발주는 앞 차수에서 만든 것만(같은 처음 줄은 다시 넣지 않음)
    const pls = await db.select({ id: purchaseLine.id }).from(purchaseLine).innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId)).where(eq(purchaseOrder.repairOrderId, roId));
    expect(pls.length).toBe(e.lines.filter((l) => l.category === "part").length);
    expect((await db.select().from(estimateT).where(eq(estimateT.repairOrderId, roId))).length).toBe(3);
  });
  it("변경 견적에서 줄을 다른 번호로 옮기면 지난 차수만 쓰던 '견적에서 더한 번호'는 승인 때 지운다(대표 2026-12-19)", async () => {
    const roId = await estimating();
    await saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "220-81-62517", repairRegNo: "제2026-1호", address: "경기도", phone: "031-000-0000" });
    const issue = async (id: string) => {
      const e = await getEstimate(db, id);
      for (const l of e.lines.filter((x) => x.category === "part" && !x.unitWon))
        await saveLine(db, advisor(), id, { id: l.id, payer: "general", category: "part", name: l.name, partCode: "D", partNo: "", qty: 1, unitWon: 180_000, laborMinutes: null, laborWon: null, note: "", autoItem: true }, now);
      await submitEstimate(db, advisor(), id, now);
      await reviewEstimate(db, boss(), id, true, "", now);
      await issueEstimate(db, advisor(), id, now);
    };
    const { id: e1 } = await createEstimate(db, advisor(), roId, now);
    let e = await getEstimate(db, e1);
    const l1 = e.lines.find((x) => x.damageId)!;
    const home = l1.damageId!;
    const nd = await addDamageForLine(db, advisor(), e1, l1.id, "r_bumper");
    await issue(e1);
    e = await getEstimate(db, e1);
    await approveInStore(db, advisor(), e1, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
    const r2 = await reviseEstimate(db, advisor(), e1, now);
    const copy = (await getEstimate(db, r2.id)).lines.find((x) => x.fromLineId === l1.id || x.id === l1.id)!;
    // 앞 차수(승인)가 아직 그 번호를 쓰므로 옮겨도 남는다
    expect((await moveLineDamage(db, advisor(), r2.id, copy.id, home))?.removed).toEqual([]);
    expect((await listDamage(db, roId)).some((d) => d.seq === nd.seq)).toBe(true);
    await issue(r2.id);
    e = await getEstimate(db, r2.id);
    await approveInStore(db, advisor(), r2.id, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
    expect((await getEstimate(db, e1)).status).toBe("void");
    // 앞 차수가 무효가 되면 지운다. 지난 차수 줄은 번호 없음으로
    expect((await listDamage(db, roId)).some((d) => d.seq === nd.seq)).toBe(false);
    expect((await getEstimate(db, e1)).lines.find((x) => x.id === l1.id)!.damageId).toBeNull();
  });
  it("견적 고치기만 누르고 바꾼 것이 없으면 새 차수를 남기지 않는다(대표 2026-12-02)", async () => {
    const roId = await estimating();
    await saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "220-81-62517", repairRegNo: "제2026-1호", address: "경기도", phone: "031-000-0000" });
    const roStatus = async () => (await db.select().from(repairOrder).where(eq(repairOrder.id, roId)))[0].status;
    const issue = async (id: string) => {
      const e = await getEstimate(db, id);
      for (const l of e.lines.filter((x) => x.category === "part" && !x.unitWon))
        await saveLine(db, advisor(), id, { id: l.id, payer: "general", category: "part", name: l.name, partCode: "D", partNo: "", qty: 1, unitWon: 180_000, laborMinutes: null, laborWon: null, note: "", autoItem: true }, now);
      await submitEstimate(db, advisor(), id, now);
      await reviewEstimate(db, boss(), id, true, "", now);
      await issueEstimate(db, advisor(), id, now);
    };
    const { id: e1 } = await createEstimate(db, advisor(), roId, now);
    expect(await revisionState(db, e1)).toBeNull(); // 1차는 비교할 앞 차수가 없다
    await issue(e1);

    // 보낸 견적에서 베낀 2차를 취소하면 보낸 견적이 다시 살아난다
    const s2 = await reviseEstimate(db, advisor(), e1, now);
    expect((await getEstimate(db, e1)).status).toBe("void");
    expect(await revisionState(db, s2.id)).toMatchObject({ unchanged: true, changeOrder: false });
    expect(await dropUnchangedRevisions(db, ids.advisor, roId, { now })).toEqual([]); // 승인 전 베낌은 저절로 지우지 않음(같은 내용 다시 발급할 수 있음)
    expect(await discardRevision(db, advisor(), s2.id, now)).toMatchObject({ revived: true, resumed: null });
    expect((await getEstimate(db, e1)).status).toBe("sent");
    expect((await listEstimates(db, roId)).map((x) => x.rev)).toEqual([1]);

    // 승인 → 작업 → 견적 고치기(2차)만 누르고 나가면 2차는 지워지고 1차 승인대로 작업
    const e = await getEstimate(db, e1);
    await approveInStore(db, advisor(), e1, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
    const r2 = await reviseEstimate(db, advisor(), e1, now);
    expect(await roStatus()).toBe("estimating");
    await expect(submitEstimate(db, advisor(), r2.id, now)).rejects.toThrow(/달라진 것이 없습니다/);
    expect(await dropUnchangedRevisions(db, ids.advisor, roId, { keep: r2.id, now })).toEqual([]); // 지금 그 견적을 보는 중이면 그대로
    expect(await dropUnchangedRevisions(db, ids.manager, roId, { now })).toEqual([]); // 다른 사람: 10분 안에는 안 지움(고치는 중일 수 있음)
    expect(await dropUnchangedRevisions(db, ids.advisor, roId, { now })).toEqual([]); // 만든 사람도 2분 안에는 안 지움(다른 탭·휴대폰의 수리 건 화면이 방금 만든 견적을 지우지 않게)
    expect(await dropUnchangedRevisions(db, ids.manager, roId, { now: new Date(Date.now() + 3 * 60_000) })).toEqual([]); // 고친 시각은 합계 다시 셈 때 실제 시각
    const d = await dropUnchangedRevisions(db, ids.advisor, roId, { now: new Date(Date.now() + 2 * 60_000 + 1000) });
    expect(d.map((x) => [x.docNo, x.resumed])).toEqual([[r2.docNo, "working"]]);
    expect(await roStatus()).toBe("working");
    expect((await getEstimate(db, e1)).status).toBe("accepted");
    expect((await db.select().from(estimateT).where(eq(estimateT.repairOrderId, roId))).length).toBe(1);
    // 지워진 견적 주소는 지금 견적으로 넘긴다(대표 2026-12-16 '없는 견적입니다')
    expect(await estimateGone(db, roId, r2.id)).toEqual({ to: { id: e1, docNo: e.docNo } });
    expect(await estimateGone(db, roId, e1)).toBeNull();

    // 고친 변경 견적은 저절로 지우지 않고, '고치기 취소'로만 버린다
    const r3 = await reviseEstimate(db, advisor(), e1, now);
    await saveLine(db, advisor(), r3.id, { payer: "general", category: "etc", name: "실내 청소", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: 20_000, note: "" }, now);
    expect(await revisionState(db, r3.id)).toMatchObject({ unchanged: false, changeOrder: true });
    expect(await dropUnchangedRevisions(db, ids.advisor, roId, { now: new Date(now.getTime() + 3600_000) })).toEqual([]);
    expect(await discardRevision(db, advisor(), r3.id, now)).toMatchObject({ resumed: "working" });
    expect(await roStatus()).toBe("working");
    await expect(discardRevision(db, advisor(), e1, now)).rejects.toThrow(/작성 중이 아니라/);
  });
});
