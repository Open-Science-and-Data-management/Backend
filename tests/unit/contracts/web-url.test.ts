import { describe, expect, it } from "vitest";
import { distributionSchema, dmpSchema, webUrlSchema } from "@shared/contracts/index.js";

describe("webUrlSchema", () => {
  it.each([
    ["https://example.com", true],
    ["http://example.com", true],
    ["", true],
    ["javascript:alert(1)", false],
    ["JavaScript:alert(1)", false],
    ["data:text/html,<script>alert(1)</script>", false],
    ["ftp://example.com", false],
    ["not-a-url", false],
  ])("%j → %s", (input, ok) => {
    expect(webUrlSchema.safeParse(input).success).toBe(ok);
  });

  it("guards the links a reviewer or reader can click", () => {
    expect(dmpSchema.shape.ethical_issues_report.safeParse("javascript:alert(1)").success).toBe(false);
    expect(distributionSchema.shape.access_url.safeParse("data:text/html,x").success).toBe(false);
  });
});
