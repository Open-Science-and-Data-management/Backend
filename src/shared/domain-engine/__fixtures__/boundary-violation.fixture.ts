import { Injectable } from "@nestjs/common";
import { Pool } from "pg";
import axios from "axios";

const _forbiddenDb: Pool | null = null;
const _forbiddenHttp: typeof axios | null = null;

@Injectable()
export class BoundaryViolation {
  constructor() {
    void _forbiddenDb;
    void _forbiddenHttp;
  }
}
