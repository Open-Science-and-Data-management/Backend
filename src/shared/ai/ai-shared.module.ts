import { Module } from "@nestjs/common";
import { config } from "@/shared/config/index.js";
import { AI_CLIENT } from "@/shared/ports/ai-provider.js";
import { createOpenRouterModelFactory } from "@/shared/adapters/open-router/open-router-provider.js";
import { createMockModelFactory } from "@/shared/adapters/mock-ai/mock-language-model.js";

/** wiring เดียวของ AI_CLIENT — module ผู้บริโภค import แล้วใช้ @Inject(AI_CLIENT) ได้ */
@Module({
  providers: [
    {
      provide: AI_CLIENT,
      useFactory: () => (config().ai.mock ? createMockModelFactory() : createOpenRouterModelFactory()),
    },
  ],
  exports: [AI_CLIENT],
})
export class AiSharedModule {}
