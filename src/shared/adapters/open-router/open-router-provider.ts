import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { config } from "@/shared/config/index.js";
import { AiError, type AiModelFactory } from "@/shared/ports/ai-provider.js";

/** สร้าง AiModelFactory ผ่าน @openrouter/ai-sdk-provider — model จาก config().ai.models[action] หรือ override */
export const createOpenRouterModelFactory = (apiKey = process.env.AI_API_KEY): AiModelFactory => {
  if (apiKey === undefined || apiKey === "") {
    return () => {
      throw new AiError({ code: "ai_auth_failed", message: "AI_API_KEY is not set", retryable: false });
    };
  }
  const openrouter = createOpenRouter({ apiKey });
  return (action, model) => {
    const models = config().ai.models;
    const mapped: string | undefined = Object.hasOwn(models, action) ? models[action] : undefined;
    return openrouter(model ?? mapped ?? models.default);
  };
};
