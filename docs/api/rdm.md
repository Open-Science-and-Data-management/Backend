# GakuNin RDM sync

แผนที่ **มีผลแล้ว** ถูกส่งไปเก็บที่ GakuNin RDM อัตโนมัติ ทุกครั้งที่ version in force เปลี่ยน (approve, finalize, minor edits) ไม่ต้องเรียกอะไรเพิ่ม ส่วนนี้มีไว้แสดงสถานะและให้กดส่งใหม่ — spec: `docs/specs/SPEC-rdm-sync.md`

## Retrieve the sync status

`GET /dmps/{dmpId}/rdm` — ใครเห็นแผนได้ก็เห็นสถานะได้ (กฎเดียวกับ `GET /dmps/{dmpId}`)

```json
{
  "object": "rdm_sync",
  "dmp_id": "0193…",
  "status": "synced",
  "version_number": 2,
  "synced_version": 2,
  "attempts": 1,
  "max_attempts": 6,
  "next_attempt_at": null,
  "last_error": null,
  "rdm_url": "https://rdm.example/abcde/",
  "synced_at": "2026-12-15T08:00:00.000Z",
  "worker_enabled": true
}
```

| status | ความหมาย | UI แนะนำ |
|---|---|---|
| `not_queued` | แผนยังไม่เคยมีผล | ไม่ต้องแสดง |
| `queued` | รอส่ง (`next_attempt_at` = รอบถัดไป, `last_error` มีค่า = เคยล้มแล้ว) | "กำลังรอส่ง" |
| `sending` | กำลังส่ง | "กำลังส่ง" |
| `synced` | `synced_version` อยู่ใน RDM แล้ว — ลิงก์ `rdm_url` | ลิงก์ "เปิดใน GakuNin RDM" |
| `failed` | เลิก retry แล้ว — ผู้เขียนแผนได้ notification `rdm_sync_failed` | แสดง `last_error` + ปุ่มส่งใหม่ |

`synced_version < version_number` = เวอร์ชันใหม่ยังไม่ถึง RDM

## Send again

`POST /dmps/{dmpId}/rdm/sync` → **202** + `rdm_sync` (`status: "queued"`, `attempts: 0`)

| Error | เมื่อ |
|---|---|
| 404 `dmp_not_found` | ไม่มีแผน หรือไม่ใช่แผนของนักวิจัยคนนี้ |
| 403 `permission_denied` | admin |
| 403 `plan_not_reviewable` | committee กับแผน independent |
| 409 `plan_not_in_force` | แผนยังไม่มีเวอร์ชันที่มีผล |
