import { Module } from "@nestjs/common";
import { DmpsModule } from "@/features/dmps/dmps.module.js";
import { RDM_CLIENT, type RdmClient } from "@/shared/ports/rdm-client.js";
import { MockRdmClient } from "@/shared/adapters/mock-rdm/mock-rdm-client.js";
import { GrdmClient } from "@/shared/adapters/grdm/grdm-client.js";
import { config } from "@/shared/config/index.js";
import { RdmController } from "./rdm.controller.js";
import { RdmService } from "./rdm.service.js";

/** rdm.mock = true → MockRdmClient (ไม่ยิง network); false → GRDM จริง ต้องมี RDM_TOKEN (fail-fast) */
function rdmClient(): RdmClient {
  const cfg = config().rdm;
  if (cfg.mock) return new MockRdmClient();
  const token = process.env.RDM_TOKEN;
  if (token === undefined || token.length === 0) throw new Error("RDM_TOKEN is required when rdm.mock = false");
  return new GrdmClient({ apiUrl: cfg.apiUrl, filesUrl: cfg.filesUrl, token, timeoutMs: cfg.requestTimeoutMs });
}

@Module({
  imports: [DmpsModule], // DmpsService.get — กฎเห็นแผนชุดเดียวกับ /dmps/{id}
  controllers: [RdmController],
  providers: [RdmService, { provide: RDM_CLIENT, useFactory: rdmClient }],
  exports: [RdmService],
})
export class RdmModule {}
