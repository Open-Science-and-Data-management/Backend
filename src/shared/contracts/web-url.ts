import { z } from "zod";

export const isWebUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

export const webUrlSchema = z
  .string()
  .refine((v) => v === "" || isWebUrl(v), {
    message: "Must be a link starting with http:// or https://",
  });
