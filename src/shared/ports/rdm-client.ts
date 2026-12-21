export interface RdmDepositInput {
  nodeId: string | null;
  title: string;
  description: string;
  fileName: string;
  content: Buffer;
}

export interface RdmDepositResult {
  nodeId: string;

  projectUrl: string;
}

export interface RdmClient {
  deposit(input: RdmDepositInput): Promise<RdmDepositResult>;
}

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
