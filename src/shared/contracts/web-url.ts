import { z } from "zod";

/**
 * A link people will click: absolute http(s) only. zod's `.url()` alone also
 * accepts `javascript:`, `data:` and other schemes that run or load content
 * when the link lands in an `href`.
 */
export const isWebUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

/** An optional web link: an http(s) URL, or empty. */
export const webUrlSchema = z
  .string()
  .refine((v) => v === "" || isWebUrl(v), {
    message: "Must be a link starting with http:// or https://",
  });
