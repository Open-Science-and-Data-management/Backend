// rdm controller — บาง; สถานะ/ส่งใหม่ของแผนไป GakuNin RDM (SPEC-rdm-sync)
import { Controller, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import type { AccessClaims } from "@/features/auth/jwt.js";
import { CurrentUser } from "@/features/auth/session.js";
import { RdmService } from "./rdm.service.js";

@Controller("dmps/:dmpId/rdm")
export class RdmController {
  constructor(@Inject(RdmService) private readonly rdm: RdmService) {}

  @Get()
  status(@CurrentUser() user: AccessClaims, @Param("dmpId") dmpId: string) {
    return this.rdm.status(user, dmpId);
  }

  @Post("sync")
  @HttpCode(202)
  resync(@CurrentUser() user: AccessClaims, @Param("dmpId") dmpId: string) {
    return this.rdm.resync(user, dmpId);
  }
}
