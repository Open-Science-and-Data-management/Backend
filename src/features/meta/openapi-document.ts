import type { INestApplication } from "@nestjs/common";
import type { OpenAPIObject } from "@nestjs/swagger";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { registry } from "@shared/contracts/openapi.js";

export type OpenApiDocument = OpenAPIObject;

export function buildOpenApiDocument(app: INestApplication): OpenApiDocument {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle("uni-backend").setVersion("0.1.0").addBearerAuth().build(),
  );

  const registryDoc = new OpenApiGeneratorV31(registry.definitions).generateDocument({
    info: { title: "uni-backend", version: "0.1.0" },
    openapi: "3.1.0",
  }) as unknown as OpenApiDocument;
  for (const [path, item] of Object.entries(registryDoc.paths)) {
    document.paths[path] = { ...(document.paths[path] ?? {}), ...item };
  }
  document.components = { ...document.components, ...registryDoc.components };
  document.openapi = "3.1.0";

  for (const item of Object.values(document.paths)) {
    for (const op of Object.values(item)) {
      if (typeof op === "object" && op !== null && !Array.isArray(op) && !("security" in op)) {
        Object.assign(op, { security: [{ bearer: [] }] });
      }
    }
  }

  type OperationSpec = { parameters?: { name: string; in: string; required?: boolean; schema?: { type: string } }[] };

  for (const [path, item] of Object.entries(document.paths)) {
    const names = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    if (names.length === 0) continue;
    for (const op of Object.values(item)) {
      if (typeof op !== "object" || op === null || Array.isArray(op)) continue;
      const spec = op as OperationSpec;
      for (const name of names) {
        spec.parameters ??= [];
        if (!spec.parameters.some((p) => p.in === "path" && p.name === name)) {
          spec.parameters.push({ name, in: "path", required: true, schema: { type: "string" } });
        }
      }
    }
  }
  return document;
}
