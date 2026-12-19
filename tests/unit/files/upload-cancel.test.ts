// audit F9 — browser ยกเลิก upload → backend หยุดที่ checkpoint ไม่ embed/caption ต่อ และไม่เขียนไฟล์
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "@/shared/config/index.js";
import { FilesService } from "@/features/files/files.service.js";
import type { AccessClaims } from "@/features/auth/jwt.js";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const proposal = () => {
  const buffer = readFileSync(new URL("../../fixtures/proposal-sample.docx", import.meta.url));
  return { buffer, size: buffer.byteLength, mimetype: DOCX, originalname: "proposal.docx" };
};
const claims = { sub: "u-1" } as AccessClaims;

beforeAll(async () => {
  await loadConfig();
});

const service = (embed: () => Promise<number[][]>) => {
  const storage = { put: vi.fn(async () => "path"), get: vi.fn(), delete: vi.fn() };
  const embedding = { model: "test", embedPassages: vi.fn(embed), embedQuery: vi.fn() };
  const ai = { complete: vi.fn() };
  const projects = { assertVisible: vi.fn(async () => undefined) };
  const db = { transaction: vi.fn(), insert: vi.fn(), update: vi.fn(), select: vi.fn() };
  const files = new FilesService(db as never, storage as never, embedding as never, ai as never, projects as never);
  return { files, storage, embedding, db };
};

describe("upload cancelled by the browser (F9)", () => {
  it("does nothing costly when the connection is already gone", async () => {
    const { files, storage, embedding } = service(async () => []);
    const gone = new AbortController();
    gone.abort();
    await expect(files.upload(claims, "p-1", proposal(), "proposal", gone.signal)).rejects.toMatchObject({
      code: "upload_cancelled",
    });
    expect(embedding.embedPassages).not.toHaveBeenCalled();
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("stops before storing when the browser leaves during embedding", async () => {
    const leaving = new AbortController();
    const { files, storage, db } = service(async () => {
      leaving.abort(); // ผู้ใช้ปิดหน้าระหว่าง embed
      return [];
    });
    await expect(files.upload(claims, "p-1", proposal(), "proposal", leaving.signal)).rejects.toMatchObject({
      code: "upload_cancelled",
    });
    expect(storage.put).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });
});
