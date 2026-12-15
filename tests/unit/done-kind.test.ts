import { describe, expect, it } from "vitest";
import { countKinds, doneKindOf } from "@/modules/partner/done-kind";

describe("상품화 완료 구분(대표 2026-12-15)", () => {
  it("수리 없이 출고·보증(0원)·청구·출고 전", () => {
    const nr = doneKindOf({ noRepairReason: "작업불가 2", outsideReason: null, statementWon: null });
    const out = doneKindOf({ noRepairReason: null, outsideReason: "그릴 → 작업불가", statementWon: null });
    const w = doneKindOf({ noRepairReason: null, outsideReason: null, statementWon: 0, priorRo: { id: "r", docNo: "RO-2612-0055" }, reworkReason: "색 차이" });
    const b = doneKindOf({ noRepairReason: null, outsideReason: null, statementWon: 121000 });
    const wait = doneKindOf({ noRepairReason: null, outsideReason: null, statementWon: null });
    expect(nr).toMatchObject({ kind: "norepair", why: "작업불가 2" });
    expect(out).toMatchObject({ kind: "norepair", why: "그릴 → 작업불가 · 상품화 앱에서만 완료" });
    expect(w).toMatchObject({ kind: "warranty", won: 0, why: "색 차이", priorRo: { docNo: "RO-2612-0055" } });
    expect(b).toMatchObject({ kind: "bill", won: 121000 });
    expect(wait.kind).toBe("wait");
    // 수리 없이 출고가 금액보다 먼저
    expect(doneKindOf({ noRepairReason: "", outsideReason: null, statementWon: 0 }).kind).toBe("norepair");
    expect(countKinds([nr, out, w, b, wait])).toEqual({ bill: 1, norepair: 2, warranty: 1, wait: 1 });
  });
});
