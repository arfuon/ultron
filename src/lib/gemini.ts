import { GoogleGenAI } from "@google/genai";
import type { GroundingSource } from "./types";

const DEPRECATED_PREFIXES = ["gemini-2.5", "gemini-2.0", "gemini-1.5"];

const STANDARD_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

const FAST_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-3.1-flash-lite",
];

// Short in-memory cooldown so temporary 503/429 models are skipped immediately on subsequent requests
const modelCooldownUntil = new Map<string, number>();
const COOLDOWN_MS = 120_000;

export function getGeminiModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured) return "gemini-4-hydrogen";
  const isDeprecated = DEPRECATED_PREFIXES.some((prefix) =>
    configured.toLowerCase().startsWith(prefix)
  );
  return isDeprecated ? "gemini-4-hydrogen" : configured;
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

export interface UltronInteractionParams {
  input: string;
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
  const { fastMode: _fastMode, generation_config, ...base } = params;
  void _fastMode;
  if (!includeGenConfig) {
    return { ...base, model };
  }

  // Only Gemini 4 models support thinking_level: "minimal"; 3.x models default to fast execution without it
  const isGemini4 = model.startsWith("gemini-4");
  const mergedConfig = isGemini4
    ? { thinking_level: "minimal" as const, ...generation_config }
    : generation_config;

  return mergedConfig
    ? { ...base, model, generation_config: mergedConfig }
    : { ...base, model };
}

/**
 * Calls Gemini Interactions API with `{ retries: { strategy: "none" } }` to avoid
 * @google/genai's Node 22 Request.clone() "TypeError: unusable" retry bug,
 * caches temporary 503/429 cooldowns for fast subsequent routing, and uses
 * low-latency model ordering when fastMode is enabled.
 */
export async function createInteractionWithFallback(
  params: UltronInteractionParams
): Promise<InteractionResult> {
  const ai = getGeminiClient();
  const configuredPrimary = getGeminiModel();
  const baseOrder = params.fastMode
    ? FAST_MODELS
    : [configuredPrimary, ...STANDARD_MODELS];
  const allCandidates = Array.from(new Set(baseOrder));

  const now = Date.now();
  const activeModels = allCandidates.filter(
    (m) => (modelCooldownUntil.get(m) ?? 0) <= now
  );
  const models = activeModels.length > 0 ? activeModels : allCandidates;

  let lastError: unknown;

  for (const model of models) {
    try {
      const result = await ai.interactions.create(
        buildParamsForModel(params, model, true),
        { retries: { strategy: "none" } }
      );
      return result as InteractionResult;
    } catch (err) {
      lastError = err;
      const status = getHttpStatusFromError(err);

      // Retry same model without previous_interaction_id or generation_config if 400/404
      if (status === 400 || status === 404) {
        try {
          const rest = { ...params };
          delete rest.previous_interaction_id;
          const retryResult = await ai.interactions.create(
            buildParamsForModel(rest, model, false),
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
