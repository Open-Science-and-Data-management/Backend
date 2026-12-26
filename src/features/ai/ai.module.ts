import { Module } from "@nestjs/common";
import { FilesModule } from "@/features/files/files.module.js";
import { ProjectsModule } from "@/features/projects/projects.module.js";
import { AI_CLIENT } from "@/shared/ports/ai-client.js";
import { OpenRouterClient } from "@/shared/adapters/open-router/open-router-client.js";
import { MockAiClient } from "@/shared/adapters/mock-ai/mock-ai-client.js";
import { config } from "@/shared/config/index.js";
import { AiCompletion } from "./ai-completion.js";
import { AiService } from "./ai.service.js";
import { AiController, AiProjectController } from "./ai.controller.js";
import { RagChatService } from "./rag-chat.service.js";

@Module({
  imports: [FilesModule, ProjectsModule],
  controllers: [AiController, AiProjectController],
  providers: [
    AiCompletion,
    RagChatService,
    AiService,

    { provide: AI_CLIENT, useFactory: () => (config().ai.mock ? new MockAiClient() : new OpenRouterClient()) },
  ],
  exports: [AiService],
})
export class AiModule {}
