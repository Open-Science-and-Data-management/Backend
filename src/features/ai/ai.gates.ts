// ai.gates — quota/idempotency gates แบบ db-first ฟังก์ชัน ดึงมาจาก AiService เพื่อให้ endpoint ใหม่ (rag-chat, analyze-single-shot) ใช้ซ้ำได้
import * as aiRepo from "@/features/ai/ai.repository.js";
import type { Db } from "@/features/projects/projects.repository.js";
import type { AiSseEvent } from "@/shared/contracts/envelope.js";
import { ApiError } from "@/shared/http/error-envelope.js";
import type { AccessClaims } from "@/features/auth/jwt.js";

export function requireIdempotencyKey(header: string): string {
  if (header === "") throw new ApiError(400, "field_invalid", "Idempotency-Key header is required for AI actions", "/idempotency-key");
  return header;
}

export async function idempotencyGate(
  db: Db,
  claims: AccessClaims,
  key: string,
  action: string,
): Promise<{ idem: aiRepo.IdempotencyRow | null; snapshot: AiSseEvent[] | null }> {
  const existing = await aiRepo.findIdempotencyKey(db, claims.sub, key, action);
  if (existing === null) {
    return { idem: await aiRepo.insertIdempotencyKey(db, { key, userId: claims.sub, action }), snapshot: null };
  }
  if (existing.responseSnapshot !== null) return { idem: existing, snapshot: existing.responseSnapshot as AiSseEvent[] };

  return { idem: existing, snapshot: null };
}

export async function quotaGate(db: Db, claims: AccessClaims): Promise<aiRepo.QuotaRow> {
  const q = await aiRepo.getQuota(db, claims.sub);
  if (q.limit > 0 && q.used >= q.limit) {
    throw new ApiError(429, "quota_exceeded", "โควตา AI ของเดือนนี้หมดแล้ว", undefined, { resets_at: q.resetsAt.toISOString() });
  }
  return q;
}

export function quotaHint(limit: number, used: number): AiSseEvent | null {
  if (limit === 0) return null;
  const remaining = limit - used;
  if (remaining > Math.ceil(limit * 0.2)) return null;
  return { event: "status", message: `โควตา AI คงเหลือ ${String(remaining)} tokens` };
}
