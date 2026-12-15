// MockRdmClient — dev/CI ไม่ยิง network (rdm.mock = true) — ADR-0032
// จำไฟล์ล่าสุดต่อ node ไว้ใน memory ให้ test อ่านย้อนได้
import { randomUUID } from "node:crypto";
import type { RdmClient, RdmDepositInput, RdmDepositResult } from "@/shared/ports/rdm-client.js";

export class MockRdmClient implements RdmClient {
  readonly files = new Map<string, { title: string; fileName: string; content: Buffer }>();

  deposit(input: RdmDepositInput): Promise<RdmDepositResult> {
    const nodeId = input.nodeId ?? `mock-${randomUUID().slice(0, 8)}`;
    this.files.set(nodeId, { title: input.title, fileName: input.fileName, content: input.content });
    return Promise.resolve({ nodeId, projectUrl: `mock://rdm/${nodeId}/` });
  }
}
