import { Inject, Injectable } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { HttpAdapterHost, ModuleRef } from "@nestjs/core";
import { buildOpenApiDocument, type OpenApiDocument } from "./openapi-document.js";

@Injectable()
export class OpenApiService {
  private doc?: OpenApiDocument;

  constructor(
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(HttpAdapterHost) private readonly httpAdapterHost: HttpAdapterHost,
  ) {}

  document(): OpenApiDocument {
    this.doc ??= this.build();
    return this.doc;
  }

  private build(): OpenApiDocument {
    interface NestContainerSurface {
      applicationConfig: unknown;
    }
    const container = Reflect.get(this.moduleRef, "container") as NestContainerSurface;
    const adapter = this.httpAdapterHost.httpAdapter;
    const appLike = { container, config: container.applicationConfig, getHttpAdapter: () => adapter };
    return buildOpenApiDocument(appLike as unknown as INestApplication);
  }
}
