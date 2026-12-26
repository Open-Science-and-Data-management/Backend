import { Module } from "@nestjs/common";
import { ProjectsModule } from "@/features/projects/projects.module.js";
import { FILE_STORAGE } from "@/shared/ports/file-storage.js";
import { DiskStorage } from "@/shared/adapters/disk-storage/disk-storage.js";
import { EMBEDDING } from "@/shared/ports/embedding.js";
import { TransformersEmbedding } from "@/shared/adapters/embedding/transformers-embedding.js";
import { AiSharedModule } from "@/shared/ai/ai-shared.module.js";
import { FilesController } from "./files.controller.js";
import { FilesService } from "./files.service.js";

@Module({
  imports: [ProjectsModule, AiSharedModule],
  controllers: [FilesController],
  providers: [
    FilesService,
    { provide: FILE_STORAGE, useClass: DiskStorage },
    { provide: EMBEDDING, useClass: TransformersEmbedding },
  ],
  exports: [FilesService],
})
export class FilesModule {}
