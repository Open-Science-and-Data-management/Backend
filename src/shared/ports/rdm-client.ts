// RdmClient port — ส่งแผนที่มีผลไป GakuNin RDM (ADR-0032)
// ระดับความหมายเท่านั้น: รายละเอียด HTTP ของ RDM อยู่ใน adapter

export interface RdmDepositInput {
  /** project ใน RDM ที่เคยสร้างไว้ — null = สร้างใหม่ */
  nodeId: string | null;
  title: string;
  description: string;
  fileName: string;
  content: Buffer;
}

export interface RdmDepositResult {
  nodeId: string;
  /** หน้า project ใน RDM ที่ผู้ใช้เปิดดูได้ */
  projectUrl: string;
}

export interface RdmClient {
  deposit(input: RdmDepositInput): Promise<RdmDepositResult>;
}

/** retryable = ลองใหม่แล้วมีโอกาสผ่าน (network, 5xx, 429, timeout) */
export class RdmError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = "RdmError";
  }
}

export const RDM_CLIENT = Symbol("RDM_CLIENT");
