export const RDM_DEPOSIT_FORMAT = "uni-backend/dmp-snapshot@1";

export interface RdmDepositMeta {
  dmpId: string;
  versionNumber: number;
  planMode: string | null;
  exportedAt: Date;
}

export interface RdmDepositDoc {
  format: typeof RDM_DEPOSIT_FORMAT;
  dmp_id: string;
  version: number;
  plan_mode: string | null;
  exported_at: string;
  dmp: Record<string, unknown>;
}

export function buildRdmDeposit(snapshot: Record<string, unknown>, meta: RdmDepositMeta): RdmDepositDoc {
  return {
    format: RDM_DEPOSIT_FORMAT,
    dmp_id: meta.dmpId,
    version: meta.versionNumber,
    plan_mode: meta.planMode,
    exported_at: meta.exportedAt.toISOString(),
    dmp: snapshot,
  };
}

export function rdmProjectLabel(snapshot: Record<string, unknown>, fallbackTitle: string): { title: string; description: string } {
  const title = typeof snapshot.title === "string" && snapshot.title.trim().length > 0 ? snapshot.title.trim() : fallbackTitle.trim();
  const description = typeof snapshot.description === "string" ? snapshot.description : "";
  return { title: title.length > 0 ? title : "Untitled DMP", description };
}

export interface BackoffPolicy {
  maxAttempts: number;
  baseSeconds: number;
  maxSeconds: number;
}

export function nextRetryDelaySeconds(attempts: number, retryable: boolean, policy: BackoffPolicy): number | null {
  if (!retryable || attempts >= policy.maxAttempts) return null;
  const delay = policy.baseSeconds * 2 ** Math.max(0, attempts - 1);
  return Math.min(delay, policy.maxSeconds);
}
