// GrdmClient — GakuNin RDM (OSF API v2 + WaterButler) — ADR-0032
// endpoint ตาม GRDM มาตรฐาน; instance ของปันสารต่างไป → แก้ไฟล์นี้ไฟล์เดียว
//   project:  {apiUrl}/nodes/                                  (JSON:API)
//   ไฟล์:     {filesUrl}/resources/{node}/providers/osfstorage/ (WaterButler)
import type { RdmClient, RdmDepositInput, RdmDepositResult } from "@/shared/ports/rdm-client.js";
import { RdmError } from "@/shared/ports/rdm-client.js";

export interface GrdmClientOptions {
  apiUrl: string;
  filesUrl: string;
  token: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

const JSON_API = "application/vnd.api+json";

interface NodeDoc {
  data?: { id?: string; links?: { html?: string } };
}
interface FileListDoc {
  data?: { attributes?: { name?: string; path?: string } }[];
}

export class GrdmClient implements RdmClient {
  private readonly apiUrl: string;
  private readonly filesUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: GrdmClientOptions) {
    this.apiUrl = opts.apiUrl.replace(/\/+$/, "");
    this.filesUrl = opts.filesUrl.replace(/\/+$/, "");
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async deposit(input: RdmDepositInput): Promise<RdmDepositResult> {
    const node = (input.nodeId !== null ? await this.findNode(input.nodeId) : null) ?? (await this.createNode(input));
    await this.putFile(node.nodeId, input.fileName, input.content);
    return node;
  }

  /** project เดิม — ถูกลบใน RDM แล้ว (404/410) คืน null ให้สร้างใหม่ */
  private async findNode(nodeId: string): Promise<RdmDepositResult | null> {
    const res = await this.call(`${this.apiUrl}/nodes/${encodeURIComponent(nodeId)}/`, { method: "GET" });
    if (res.status === 404 || res.status === 410) return null;
    await expectOk(res, "read project");
    return toNode((await res.json()) as NodeDoc, nodeId);
  }

  private async createNode(input: RdmDepositInput): Promise<RdmDepositResult> {
    const res = await this.call(`${this.apiUrl}/nodes/`, {
      method: "POST",
      headers: { "Content-Type": JSON_API },
      body: JSON.stringify({
        data: { type: "nodes", attributes: { title: input.title, category: "project", description: input.description } },
      }),
    });
    await expectOk(res, "create project");
    const doc = (await res.json()) as NodeDoc;
    const id = doc.data?.id;
    if (id === undefined) throw new RdmError("GRDM create project: response has no id", false, res.status);
    return toNode(doc, id);
  }

  /** อัปโหลดไฟล์ใหม่; มีชื่อซ้ำแล้ว (409) → เขียนทับไฟล์เดิม */
  private async putFile(nodeId: string, fileName: string, content: Buffer): Promise<void> {
    const base = `${this.filesUrl}/resources/${encodeURIComponent(nodeId)}/providers/osfstorage`;
    const created = await this.call(`${base}/?kind=file&name=${encodeURIComponent(fileName)}`, { method: "PUT", body: content });
    if (created.status !== 409) {
      await expectOk(created, "upload file");
      return;
    }
    const path = await this.findFilePath(nodeId, fileName);
    const updated = await this.call(`${base}${path}?kind=file`, { method: "PUT", body: content });
    await expectOk(updated, "update file");
  }

  private async findFilePath(nodeId: string, fileName: string): Promise<string> {
    const url = `${this.apiUrl}/nodes/${encodeURIComponent(nodeId)}/files/osfstorage/?filter[name]=${encodeURIComponent(fileName)}`;
    const res = await this.call(url, { method: "GET" });
    await expectOk(res, "find file");
    const doc = (await res.json()) as FileListDoc;
    const path = doc.data?.find((f) => f.attributes?.name === fileName)?.attributes?.path;
    if (path === undefined) throw new RdmError(`GRDM: ${fileName} exists but was not listed`, true, res.status);
    return path.startsWith("/") ? path : `/${path}`;
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        headers: { Authorization: `Bearer ${this.opts.token}`, Accept: JSON_API, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
    } catch (error) {
      // network ล่ม / timeout — ลองใหม่ได้
      const reason = error instanceof Error ? error.message : String(error);
      throw new RdmError(`GRDM unreachable: ${reason}`, true);
    }
  }
}

function toNode(doc: NodeDoc, fallbackId: string): RdmDepositResult {
  const nodeId = doc.data?.id ?? fallbackId;
  return { nodeId, projectUrl: doc.data?.links?.html ?? "" };
}

async function expectOk(res: Response, step: string): Promise<void> {
  if (res.ok) return;
  const body = (await res.text().catch(() => "")).slice(0, 300);
  const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
  throw new RdmError(`GRDM ${step} ${String(res.status)}: ${body || res.statusText}`, retryable, res.status);
}
