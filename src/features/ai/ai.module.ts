import { Module } from "@nestjs/common";
import { FilesModule } from "@/features/files/files.module.js";
import { ProjectsModule } from "@/features/projects/projects.module.js";
import { AiSharedModule } from "@/shared/ai/ai-shared.module.js";
import { AiCompletion } from "./ai-completion.js";
import { AiService } from "./ai.service.js";
import { AiController, AiProjectController } from "./ai.controller.js";
import { RagChatService } from "./rag-chat.service.js";

@Module({
  imports: [AiSharedModule, FilesModule, ProjectsModule],
  controllers: [AiController, AiProjectController],
  providers: [
    AiCompletion,
RagChatService,
AiService,
],
  exports: [AiService],
})
export class AiModule {}
