// integration — SPEC-rdm-sync: GrdmClient ต่อ mock server แบบ GRDM (OSF API v2 + WaterButler)
// ตรวจ: สร้าง project, อัปโหลด, ชื่อซ้ำ → เขียนทับ, project ถูกลบ → สร้างใหม่, แยก retryable
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { GrdmClient } from "@/shared/adapters/grdm/grdm-client.js";
import { RdmError } from "@/shared/ports/rdm-client.js";

interface Seen {
  method: string;
  url: string;
  auth: string | undefined;
  body: string;
}

let server: Server;
let base: string;
let seen: Seen[] = [];
let files = new Map<string, string>(); // `${node}/${name}` → content
let nodes = new Set<string>();
let failNext: number | null = null;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      parts.push(c);
    });
    req.on("end", () => {
      resolve(Buffer.concat(parts).toString("utf8"));
    });
  });
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void (async () => {
      const body = await readBody(req);
      const url = new URL(req.url ?? "/", "http://x");
      seen.push({ method: req.method ?? "", url: url.pathname + url.search, auth: req.headers.authorization, body });
      const json = (status: number, doc: unknown) => {
        res.writeHead(status, { "Content-Type": "application/vnd.api+json" });
        res.end(JSON.stringify(doc));
      };
      if (failNext !== null) {
        const status = failNext;
        failNext = null;
        json(status, { errors: [{ detail: "boom" }] });
        return;
      }
      let m: RegExpMatchArray | null;
      if (req.method === "POST" && url.pathname === "/api/v2/nodes/") {
        const id = `n${String(nodes.size + 1)}`;
        nodes.add(id);
        json(201, { data: { id, links: { html: `https://rdm.test/${id}/` } } });
        return;
      }
      if (req.method === "GET" && (m = url.pathname.match(/^\/api\/v2\/nodes\/([^/]+)\/$/))) {
        const id = m[1];
        if (nodes.has(id)) json(200, { data: { id, links: { html: `https://rdm.test/${id}/` } } });
        else json(410, {});
        return;
      }
      if (req.method === "GET" && (m = url.pathname.match(/^\/api\/v2\/nodes\/([^/]+)\/files\/osfstorage\/$/))) {
        const name = url.searchParams.get("filter[name]") ?? "";
        json(200, { data: [{ attributes: { name, path: `/${m[1]}-${name}` } }] });
        return;
      }
      if (req.method === "PUT" && (m = url.pathname.match(/^\/files\/v1\/resources\/([^/]+)\/providers\/osfstorage\/(.*)$/))) {
        const node = m[1];
        const rest = m[2];
        if (rest === "") {
          const key = `${node}/${url.searchParams.get("name") ?? ""}`;
          if (files.has(key)) {
            json(409, {});
            return;
          }
          files.set(key, body);
          json(201, { data: { id: key } });
          return;
        }
        const name = rest.slice(node.length + 1);
        files.set(`${node}/${name}`, body);
        json(200, { data: { id: rest } });
        return;
      }
      json(404, {});
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  seen = [];
  files = new Map();
  nodes = new Set();
  failNext = null;
});

const client = () => new GrdmClient({ apiUrl: `${base}/api/v2/`, filesUrl: `${base}/files/v1`, token: "tok", timeoutMs: 2000 });
const input = (nodeId: string | null, content = "{}") => ({
  nodeId,
  title: "Soil DMP",
  description: "reads",
  fileName: "dmp.json",
  content: Buffer.from(content),
});

describe("GrdmClient", () => {
  it("ไม่มี node → สร้าง project แล้วอัปโหลดไฟล์ พร้อม bearer token", async () => {
    const result = await client().deposit(input(null, '{"v":1}'));
    expect(result).toEqual({ nodeId: "n1", projectUrl: "https://rdm.test/n1/" });
    expect(files.get("n1/dmp.json")).toBe('{"v":1}');
    const create = seen.at(0);
    expect(create?.method).toBe("POST");
    expect(create?.auth).toBe("Bearer tok");
    expect(JSON.parse(create?.body ?? "{}")).toEqual({
      data: { type: "nodes", attributes: { title: "Soil DMP", category: "project", description: "reads" } },
    });
  });

  it("ส่งซ้ำที่ node เดิม → ไฟล์ชื่อซ้ำ (409) เขียนทับ ไม่สร้าง project ใหม่", async () => {
    await client().deposit(input(null, '{"v":1}'));
    const again = await client().deposit(input("n1", '{"v":2}'));
    expect(again.nodeId).toBe("n1");
    expect(nodes.size).toBe(1);
    expect(files.get("n1/dmp.json")).toBe('{"v":2}');
    expect(seen.some((s) => s.method === "PUT" && s.url.includes("/osfstorage/n1-dmp.json?kind=file"))).toBe(true);
  });

  it("project ถูกลบใน RDM (410) → สร้างใหม่", async () => {
    const result = await client().deposit(input("gone"));
    expect(result.nodeId).toBe("n1");
  });

  it("5xx/429 → RdmError retryable; 401 → ไม่ retry", async () => {
    failNext = 503;
    const e1 = await client().deposit(input(null)).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(RdmError);
    expect((e1 as RdmError).retryable).toBe(true);
    expect((e1 as RdmError).status).toBe(503);

    failNext = 401;
    const e2 = await client().deposit(input(null)).catch((e: unknown) => e);
    expect((e2 as RdmError).retryable).toBe(false);
    expect((e2 as RdmError).message).not.toContain("tok");
  });

  it("ต่อไม่ติด → retryable", async () => {
    const dead = new GrdmClient({ apiUrl: "http://127.0.0.1:1/v2", filesUrl: "http://127.0.0.1:1/v1", token: "t", timeoutMs: 500 });
    const err = await dead.deposit(input(null)).catch((e: unknown) => e);
    expect((err as RdmError).retryable).toBe(true);
  });
});
