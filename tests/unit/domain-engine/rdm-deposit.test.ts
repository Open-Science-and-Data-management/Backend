// unit — SPEC-rdm-sync: payload ที่ส่ง GakuNin RDM + ตาราง backoff (pure)
import { describe, expect, it } from "vitest";
import {
  RDM_DEPOSIT_FORMAT,
  buildRdmDeposit,
  nextRetryDelaySeconds,
  rdmProjectLabel,
} from "@/shared/domain-engine/rdm-deposit.js";

const policy = { maxAttempts: 4, baseSeconds: 60, maxSeconds: 200 };

describe("buildRdmDeposit", () => {
  it("ห่อ snapshot ด้วย metadata ของแผน", () => {
    const doc = buildRdmDeposit(
      { title: "Soil", dataset: [] },
      { dmpId: "d-1", versionNumber: 3, planMode: "institutional", exportedAt: new Date("2026-12-15T01:02:03Z") },
    );
    expect(doc).toEqual({
      format: RDM_DEPOSIT_FORMAT,
      dmp_id: "d-1",
      version: 3,
      plan_mode: "institutional",
      exported_at: "2026-12-15T01:02:03.000Z",
      dmp: { title: "Soil", dataset: [] },
    });
  });
});

describe("rdmProjectLabel", () => {
  it("ใช้ title จาก snapshot ก่อน แล้วค่อย fallback", () => {
    expect(rdmProjectLabel({ title: "  Soil  ", description: "d" }, "x")).toEqual({ title: "Soil", description: "d" });
    expect(rdmProjectLabel({ title: "" }, "From row")).toEqual({ title: "From row", description: "" });
    expect(rdmProjectLabel({}, " ")).toEqual({ title: "Untitled DMP", description: "" });
  });
});

describe("nextRetryDelaySeconds", () => {
  it("exponential แล้วชนเพดาน", () => {
    expect(nextRetryDelaySeconds(1, true, policy)).toBe(60);
    expect(nextRetryDelaySeconds(2, true, policy)).toBe(120);
    expect(nextRetryDelaySeconds(3, true, policy)).toBe(200);
  });

  it("ครบ maxAttempts หรือ retry ไม่ได้ → เลิก", () => {
    expect(nextRetryDelaySeconds(4, true, policy)).toBeNull();
    expect(nextRetryDelaySeconds(1, false, policy)).toBeNull();
  });
});
