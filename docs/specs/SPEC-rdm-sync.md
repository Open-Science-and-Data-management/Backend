# Spec: rdm-sync

**Map:** `docs/specs/SPEC.md` (module id `rdm-sync`) · **Depends on:** `dmp-lifecycle` (approve/finalize/minor-edits)
**ADR ที่เกี่ยว:** 0002 (ports/adapters), 0024 (notifications), **0032 (outbox + RdmClient port — decision ชุดนี้)**

> **Status: Draft (2026-12-15)** — ทำงานกับ mock adapter ได้ครบ; adapter GRDM จริงเขียนตาม OSF API v2 + WaterButler แต่ยังไม่เคยยิง instance ของปันสาร

## Objective
แผนที่ **มีผลแล้ว** (version in force) ถูกส่งไปเก็บที่ GakuNin RDM ที่ปันสารดูแลโดยอัตโนมัติ — ส่งไม่ผ่านไม่ทำให้ approve/finalize พัง, retry เองแบบ backoff, ผู้ใช้เห็นสถานะและกดส่งใหม่ได้

## Behaviour
1. **Enqueue ใน transaction เดียวกับการเปลี่ยนแปลง** (outbox): `approveTx`, `finalizeTx`, `minorEditsTx` upsert แถว `rdm_syncs` ของแผน → `status=queued`, `version_number = version in force`, `attempts=0`
   - แผนหนึ่งมีแถวเดียว: enqueue ซ้ำระหว่างรอ = ส่งเวอร์ชันล่าสุดทีเดียว (coalesce)
2. **Worker** (`RdmSyncService`) poll ทุก `rdm.pollSeconds` — claim แถว `queued` ที่ถึงเวลา (หรือ `sending` ค้างเกิน `rdm.staleMinutes`) ด้วย `FOR UPDATE SKIP LOCKED` ทีละ `rdm.batchSize`
3. ส่ง: `RdmClient.deposit({ nodeId, title, description, fileName, content })`
   - `nodeId` null → adapter สร้าง project ใหม่ใน RDM แล้วคืน id; ครั้งต่อไปเขียนทับไฟล์เดิมใน project เดิม
   - content = `buildRdmDeposit()` (pure, domain-engine): snapshot ของ version in force ห่อด้วย metadata (`dmp_id`, `version`, `plan_mode`, `exported_at`)
4. ผล:
   - สำเร็จ → `synced`, จด `rdm_node_id`, `rdm_url`, `synced_version`, `synced_at`
   - ล้มแบบ retry ได้ (network, 5xx, 429, timeout) → `queued` + `next_attempt_at = now + min(base·2^(n-1), max)`
   - ล้มแบบ retry ไม่ได้ (4xx อื่น เช่น token ผิด) หรือครบ `rdm.maxAttempts` → `failed` + notification `rdm_sync_failed` ถึงผู้เขียนแผน
5. ระหว่างส่ง ถ้ามี enqueue ใหม่เข้ามา (claim token เปลี่ยน) → ผลของรอบเก่าจด node/url อย่างเดียว ไม่ทับ `queued` ของรอบใหม่
6. `rdm.enabled=false` → ยัง enqueue ตามปกติ แต่ worker ไม่ทำงาน (เปิดทีหลังแล้วคิวค้างถูกส่งเอง)

## API
| Method | Path | ใคร | ผล |
|---|---|---|---|
| GET | `/dmps/{dmpId}/rdm` | ใครก็ได้ที่เห็นแผน (กฎเดียวกับ `GET /dmps/{id}`) | `rdm_sync` object |
| POST | `/dmps/{dmpId}/rdm/sync` | เจ้าของแผน, committee, chief | 202 + `rdm_sync` (queued ใหม่, attempts=0) |

`rdm_sync`:
```json
{
  "object": "rdm_sync",
  "dmp_id": "…",
  "status": "not_queued | queued | sending | synced | failed",
  "version_number": 2,
  "synced_version": 1,
  "attempts": 1,
  "max_attempts": 6,
  "next_attempt_at": "…",
  "last_error": "GRDM 503: Service Unavailable",
  "rdm_url": "https://rdm.example/abcde/",
  "synced_at": "…",
  "worker_enabled": true
}
```
Errors: แผนไม่เห็น → 404 `dmp_not_found`; แผนยังไม่มีผล → 409 `plan_not_in_force`; admin → 403 `permission_denied` (เหมือน dmps)

## Config (`config.toml [rdm]`, env `RDM_TOKEN`)
`enabled`, `mock`, `apiUrl`, `filesUrl`, `fileName`, `pollSeconds`, `batchSize`, `maxAttempts`, `retryBaseSeconds`, `retryMaxSeconds`, `staleMinutes`, `requestTimeoutMs` — `mock=false` ต้องมี `RDM_TOKEN` (fail-fast ตอนบูต)

## Open questions (ถามปันสาร)
1. instance ของปันสารเปิด OSF API v2 (`/v2/nodes`) + WaterButler (`/v1/resources`) แบบ GRDM มาตรฐานไหม หรือมี endpoint DMP เฉพาะ
2. ใช้ token แบบไหน: service account token เดียว (แบบที่ทำไว้) หรือ token ต่อผู้ใช้ผ่าน Keycloak
3. ต้องการไฟล์รูปแบบไหน: snapshot ของเรา (ตอนนี้), RDA maDMP JSON, หรือ metadata schema ของ GRDM
4. project ใน RDM ควรเป็นของใคร (เจ้าของแผน / บัญชีกลาง) และใครต้องเป็น contributor

## Commands
```bash
pnpm db:generate && pnpm db:migrate
pnpm typecheck && pnpm lint
pnpm test -- tests/unit/rdm tests/e2e/rdm-sync.test.ts
```
