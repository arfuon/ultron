import { GoogleGenAI } from "@google/genai";
import type { GroundingSource } from "./types";

const DEPRECATED_PREFIXES = ["gemini-2.5", "gemini-2.0", "gemini-1.5"];

const STANDARD_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-4-carbon",
  "gemini-4-hydrogen",
  "gemma-4-26b-a4b-it",
];

const FAST_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-4-carbon",
  "gemini-4-hydrogen",
  "gemma-4-26b-a4b-it",
];

// Cooldown so exhausted/429 models (like 20-RPD preview quotas) are skipped on subsequent requests
const modelCooldownUntil = new Map<string, number>();
const COOLDOWN_MS = 600_000;

export function getGeminiModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured) return "gemini-3.5-flash-lite";
  const isDeprecated = DEPRECATED_PREFIXES.some((prefix) =>
    configured.toLowerCase().startsWith(prefix)
  );
  return isDeprecated ? "gemini-3.5-flash-lite" : configured;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it to .env.local or Vercel Environment Variables."
    );
  }
  return new GoogleGenAI({ apiKey });
}

export interface InteractionResult {
  id?: string;
  output_text?: string;
  steps?: unknown[];
}

export type UltronContentPart =
  | { type: "text"; text: string }
  | { type: "image"; data?: string; mime_type?: string; uri?: string }
  | { type: "document"; data?: string; mime_type?: string; uri?: string }
  | { type: "video"; data?: string; mime_type?: string; uri?: string }
  | { type: "audio"; data?: string; mime_type?: string; uri?: string };

export interface UltronInteractionParams {
  input: string | UltronContentPart[];
  system_instruction?: string;
  previous_interaction_id?: string;
  tools?: Array<{ type: "google_search" | "url_context" }>;
  generation_config?: {
    thinking_level?: "minimal" | "low" | "medium" | "high" | "xhigh";
    max_output_tokens?: number;
  };
  response_format?: {
    type: "text";
    mime_type: "application/json" | "text/plain";
    schema?: Record<string, unknown>;
  };
  fastMode?: boolean;
}

function getHttpStatusFromError(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "status" in err) {
    const s = (err as { status?: unknown }).status;
    if (typeof s === "number") return s;
  }
  return undefined;
}

function buildParamsForModel(
  params: UltronInteractionParams,
  model: string,
  includeGenConfig = true
) {
  const { fastMode, generation_config, tools, ...base } = params;
  const isGemma = model.startsWith("gemma");
  const supportsTools = !isGemma;
  const effectiveTools = supportsTools && tools ? { tools } : {};

  // Prevent Gemma models from printing visible "Thinking Process:" steps
  const finalBase =
    isGemma && typeof base.system_instruction === "string"
      ? {
          ...base,
          system_instruction: `${base.system_instruction}\nCRITICAL: Output ONLY the final answer directly. Never output "Thinking Process:", step-by-step analysis, or meta-commentary.`,
        }
      : base;

  if (!includeGenConfig) {
    return { ...finalBase, ...effectiveTools, model };
  }

  const supportsMinimalThinking =
    model.startsWith("gemini-3.5") ||
    model.startsWith("gemini-3.1-flash-lite") ||
    model.startsWith("gemini-3.6") ||
    model.startsWith("gemini-3-flash");
  const isGemini4Or38 =
    model.startsWith("gemini-4") || model.startsWith("gemini-3.8");

  let mergedConfig = generation_config ? { ...generation_config } : undefined;
  if (isGemma) {
    if (mergedConfig?.thinking_level) {
      delete mergedConfig.thinking_level;
    }
    if (fastMode) {
      mergedConfig = {
        max_output_tokens: 1200,
        ...mergedConfig,
      };
    }
  } else if (supportsMinimalThinking) {
    mergedConfig = {
      thinking_level: "minimal",
      ...(fastMode ? { max_output_tokens: 1200 } : {}),
      ...mergedConfig,
    };
  } else if (isGemini4Or38) {
    const requestedLevel = mergedConfig?.thinking_level;
    const safeLevel =
      requestedLevel === "minimal" || !requestedLevel ? "low" : requestedLevel;
    mergedConfig = {
      ...(fastMode ? { max_output_tokens: 1200 } : {}),
      ...mergedConfig,
      thinking_level: safeLevel,
    };
  } else if (fastMode) {
    mergedConfig = {
      max_output_tokens: 1200,
      ...mergedConfig,
    };
  }

  return mergedConfig
    ? { ...finalBase, ...effectiveTools, model, generation_config: mergedConfig }
    : { ...finalBase, ...effectiveTools, model };
}

function hasRichMediaInput(input: UltronInteractionParams["input"]): boolean {
  return Array.isArray(input) && input.some((p) => p.type !== "text");
}

function getCandidateModels(
  fastMode?: boolean,
  input?: UltronInteractionParams["input"]
): string[] {
  const configuredPrimary = getGeminiModel();
  const baseOrder = fastMode
    ? FAST_MODELS
    : [configuredPrimary, ...STANDARD_MODELS];
  let allCandidates = Array.from(new Set(baseOrder));
  if (input && hasRichMediaInput(input)) {
    const geminiOnly = allCandidates.filter((m) => !m.startsWith("gemma"));
    if (geminiOnly.length > 0) allCandidates = geminiOnly;
  }
  const now = Date.now();
  const activeModels = allCandidates.filter(
    (m) => (modelCooldownUntil.get(m) ?? 0) <= now
  );
  return activeModels.length > 0 ? activeModels : allCandidates;
}

/**
 * Calls Gemini Interactions API with `{ retries: { strategy: "none" } }` to avoid
 * @google/genai's Node 22 Request.clone() "TypeError: unusable" retry bug.
 */
export async function createInteractionWithFallback(
  params: UltronInteractionParams
): Promise<InteractionResult> {
  const ai = getGeminiClient();
  const models = getCandidateModels(params.fastMode, params.input);

  let lastError: unknown;

  for (const model of models) {
    try {
      const payload = buildParamsForModel(params, model, true);
      const result = await ai.interactions.create(
        payload as unknown as Parameters<typeof ai.interactions.create>[0],
        { retries: { strategy: "none" } }
      );
      return result as InteractionResult;
    } catch (err) {
      lastError = err;
      const status = getHttpStatusFromError(err);

      if (status === 400 || status === 404) {
        try {
          const rest = { ...params };
          delete rest.previous_interaction_id;
          delete rest.tools;
          const retryPayload = buildParamsForModel(rest, model, true);
          const retryResult = await ai.interactions.create(
            retryPayload as unknown as Parameters<typeof ai.interactions.create>[0],
            { retries: { strategy: "none" } }
          );
          return retryResult as InteractionResult;
        } catch {
          try {
            const rest = { ...params };
            delete rest.previous_interaction_id;
            delete rest.tools;
            const retryPayload = buildParamsForModel(rest, model, false);
            const retryResult = await ai.interactions.create(
              retryPayload as unknown as Parameters<typeof ai.interactions.create>[0],
              { retries: { strategy: "none" } }
            );
            return retryResult as InteractionResult;
          } catch (retryErr) {
            lastError = retryErr;
          }
        }
      } else if (status === 429 && params.tools && params.tools.length > 0) {
        // Free-tier Google Search grounding can hit 429 independently of the base model quota
        try {
          const rest = { ...params };
          delete rest.tools;
          const retryPayload = buildParamsForModel(rest, model, true);
          const retryResult = await ai.interactions.create(
            retryPayload as unknown as Parameters<typeof ai.interactions.create>[0],
            { retries: { strategy: "none" } }
          );
          return retryResult as InteractionResult;
        } catch (retryErr) {
          lastError = retryErr;
        }
      }

      const retryableStatus = getHttpStatusFromError(lastError);
      if (
        retryableStatus === 503 ||
        retryableStatus === 500 ||
        retryableStatus === 429 ||
        retryableStatus === 404
      ) {
        modelCooldownUntil.set(model, Date.now() + COOLDOWN_MS);
        continue;
      }

      throw lastError;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All Gemini models are currently unavailable.");
}

export interface StreamEventLike {
  event_type?: string;
  delta?: {
    type?: string;
    text?: string;
    annotations?: Array<{
      type?: string;
      url?: string;
      title?: string;
    }>;
  };
  interaction?: {
    id?: string;
    steps?: unknown[];
  };
}

/**
 * Streams Gemini Interactions API text deltas with automatic fallback across models.
 */
export async function streamInteractionWithFallback(
  params: UltronInteractionParams
): Promise<AsyncIterable<StreamEventLike>> {
  const ai = getGeminiClient();
  const models = getCandidateModels(params.fastMode, params.input);

  let lastError: unknown;

  for (const model of models) {
    try {
      const payload = {
        ...buildParamsForModel(params, model, true),
        stream: true,
      };
      const stream = await ai.interactions.create(
        payload as unknown as Parameters<typeof ai.interactions.create>[0],
        { retries: { strategy: "none" } }
      );
      return stream as AsyncIterable<StreamEventLike>;
    } catch (err) {
      lastError = err;
      const status = getHttpStatusFromError(err);

      if (status === 400 || status === 404) {
        try {
          const rest = { ...params };
          delete rest.previous_interaction_id;
          delete rest.tools;
          const retryPayload = {
            ...buildParamsForModel(rest, model, true),
            stream: true,
          };
          const retryStream = await ai.interactions.create(
            retryPayload as unknown as Parameters<typeof ai.interactions.create>[0],
            { retries: { strategy: "none" } }
          );
          return retryStream as AsyncIterable<StreamEventLike>;
        } catch {
          try {
            const rest = { ...params };
            delete rest.previous_interaction_id;
            delete rest.tools;
            const retryPayload = {
              ...buildParamsForModel(rest, model, false),
              stream: true,
            };
            const retryStream = await ai.interactions.create(
              retryPayload as unknown as Parameters<typeof ai.interactions.create>[0],
              { retries: { strategy: "none" } }
            );
            return retryStream as AsyncIterable<StreamEventLike>;
          } catch (retryErr) {
            lastError = retryErr;
          }
        }
      } else if (status === 429 && params.tools && params.tools.length > 0) {
        try {
          const rest = { ...params };
          delete rest.tools;
          const retryPayload = {
            ...buildParamsForModel(rest, model, true),
            stream: true,
          };
          const retryStream = await ai.interactions.create(
            retryPayload as unknown as Parameters<typeof ai.interactions.create>[0],
            { retries: { strategy: "none" } }
          );
          return retryStream as AsyncIterable<StreamEventLike>;
        } catch (retryErr) {
          lastError = retryErr;
        }
      }

      const retryableStatus = getHttpStatusFromError(lastError);
      if (
        retryableStatus === 503 ||
        retryableStatus === 500 ||
        retryableStatus === 429 ||
        retryableStatus === 404
      ) {
        modelCooldownUntil.set(model, Date.now() + COOLDOWN_MS);
        continue;
      }

      throw lastError;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All Gemini models are currently unavailable.");
}

interface InteractionStepLike {
  type?: string;
  content?: Array<{
    type?: string;
    text?: string;
    annotations?: Array<{
      type?: string;
      url?: string;
      title?: string;
    }>;
  }>;
}

export function extractGroundingSources(interaction: {
  steps?: unknown[];
}): GroundingSource[] {
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const rawStep of interaction.steps || []) {
    const step = rawStep as InteractionStepLike;
    if (step?.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const part of step.content) {
      if (!Array.isArray(part.annotations)) continue;
      for (const ann of part.annotations) {
        if (ann.type === "url_citation" && ann.url && !seen.has(ann.url)) {
          seen.add(ann.url);
          sources.push({
            url: ann.url,
            title: ann.title || ann.url,
          });
        }
      }
    }
  }

  return sources;
}

export function safeParseJsonFromText<T>(
  rawText: string | undefined | null
): T | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        return null;
      }
    }
    const braceStart = trimmed.indexOf("{");
    const braceEnd = trimmed.lastIndexOf("}");
    if (braceStart >= 0 && braceEnd > braceStart) {
      try {
        return JSON.parse(trimmed.slice(braceStart, braceEnd + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}
