# ADR-0032: ส่งแผนที่มีผลไป GakuNin RDM ผ่าน outbox table + RdmClient port

## Status
Proposed — spec: `docs/specs/SPEC-rdm-sync.md`

## Date
2026-12-15

## Context
แผนที่ approve/finalize แล้วต้องไปอยู่ใน GakuNin RDM ของปันสาร แต่ RDM เป็นระบบภายนอก ล่มได้ ช้าได้ และ API ของ instance ปันสารยังไม่ยืนยัน ถ้ายิง HTTP ตรงใน `approveTx` การอนุมัติจะพังตาม RDM และถ้ายิงหลัง commit แบบ fire-and-forget งานหายเงียบเมื่อ process ตาย

## Decision
1. **Outbox**: ตาราง `rdm_syncs` หนึ่งแถวต่อแผน upsert ใน transaction เดียวกับ approve/finalize/minor-edits — commit แล้วไม่หาย, rollback แล้วไม่ส่ง
2. **Worker ใน process เดียวกับ API** (setInterval + `FOR UPDATE SKIP LOCKED`) — ไม่เพิ่ม Redis/queue ใหม่; หลาย instance ปลอดภัยเพราะ SKIP LOCKED + claim token
3. **Port `RdmClient`** ระดับความหมาย (`deposit`) ไม่ใช่ระดับ HTTP — รายละเอียด OSF API v2/WaterButler อยู่ใน adapter `grdm` ไฟล์เดียว ถ้าปันสารมี endpoint ต่างไป แก้ adapter อย่างเดียว; `mock` adapter สำหรับ dev/CI (เหมือน `ai.mock`)
4. **Error สองชนิด**: `RdmError.retryable` — 5xx/429/network/timeout retry แบบ exponential backoff, ที่เหลือ fail ทันที (retry ไปก็ไม่หาย เช่น token ผิด) — ผู้ใช้กดส่งใหม่ได้เสมอ
5. **Payload** สร้างด้วย pure function ใน domain-engine (`buildRdmDeposit`) — เปลี่ยนรูปแบบไฟล์ (เช่นเป็น RDA maDMP) ไม่แตะ worker/adapter

## Consequences
- approve/finalize ไม่ขึ้นกับ RDM อีกต่อไป; ความล่าช้าสูงสุด ≈ `pollSeconds` เมื่อ RDM ปกติ
- เพิ่ม table 1 + enum 1 + ค่า notification type 1 (`rdm_sync_failed`)
- worker ใน API process: ถ้าวันหน้า scale แยก worker ได้ทันที (logic อยู่ใน service, ไม่ผูก HTTP)
- ยังไม่รองรับ token ต่อผู้ใช้ — รอคำตอบเรื่อง Keycloak/GRDM
