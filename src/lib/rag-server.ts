import { getGeminiClient } from "./gemini";
import type { RagChunk } from "./types";

const EMBED_MODELS = ["gemini-embedding-001", "text-embedding-004"];
const OUTPUT_DIMS = 256;

function roundEmbedding(values: number[]): number[] {
  return values.map((v) => Math.round(v * 10000) / 10000);
}

/**
 * Generates compact 256-dim Matryoshka embeddings via Gemini SDK.
 * Returns null entries cleanly on offline/quota failure so lexical RAG still works.
 */
export async function embedTexts(
  texts: string[],
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" = "RETRIEVAL_DOCUMENT"
): Promise<Array<number[] | undefined>> {
  if (!texts || texts.length === 0) return [];
  const cleanInputs = texts.map((t) => t.trim().slice(0, 6000) || "empty");

  let ai;
  try {
    ai = getGeminiClient();
  } catch {
    return cleanInputs.map(() => undefined);
  }

  for (const model of EMBED_MODELS) {
    try {
      const resp = await ai.models.embedContent({
        model,
        contents: cleanInputs,
        config: {
          outputDimensionality: OUTPUT_DIMS,
          taskType,
        },
      });
      const embeddings = resp.embeddings || [];
      if (embeddings.length > 0) {
        return cleanInputs.map((_, idx) => {
          const vals = embeddings[idx]?.values;
          return Array.isArray(vals) && vals.length > 0
            ? roundEmbedding(vals)
            : undefined;
        });
      }
    } catch {
      // Try next embedding model or fall back to lexical-only chunks
    }
  }

  return cleanInputs.map(() => undefined);
}

export async function embedSingleQuery(query: string): Promise<number[] | undefined> {
  const clean = query.trim();
  if (!clean) return undefined;
  const res = await embedTexts([clean], "RETRIEVAL_QUERY");
  return res[0];
}

/**
 * Splits structured extracted text into heading- & table-aware RAG chunks.
 */
export function chunkDocumentText(
  rawText: string,
  maxChunkChars = 950,
  overlapChars = 120
): Array<Omit<RagChunk, "embedding">> {
  const text = rawText.trim();
  if (!text) return [];

  // Split by Markdown heading boundaries or [TABLE]...[/TABLE] blocks first
  const segments: Array<{ heading?: string; body: string }> = [];
  const lines = text.split(/\r?\n/);
  let currentHeading = "";
  let buffer: string[] = [];

  const flushBuffer = () => {
    const joined = buffer.join("\n").trim();
    if (joined) {
      segments.push({
        ...(currentHeading ? { heading: currentHeading } : {}),
        body: joined,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushBuffer();
      currentHeading = headingMatch[2].trim();
      buffer.push(line);
      continue;
    }
    if (line.trim() === "[TABLE]") {
      flushBuffer();
      buffer.push(line);
      continue;
    }
    buffer.push(line);
    if (line.trim() === "[/TABLE]") {
      flushBuffer();
    }
  }
  flushBuffer();

  const chunks: Array<Omit<RagChunk, "embedding">> = [];
  let idx = 0;

  for (const seg of segments) {
    const body = seg.body;
    if (body.length <= maxChunkChars) {
      chunks.push({
        id: `chk_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        index: idx,
        ...(seg.heading ? { heading: seg.heading } : {}),
        text: body,
      });
      idx++;
      continue;
    }

    let pos = 0;
    while (pos < body.length) {
      const end = Math.min(body.length, pos + maxChunkChars);
      const slice = body.slice(pos, end).trim();
      if (slice) {
        chunks.push({
          id: `chk_${idx}_${Math.random().toString(36).slice(2, 7)}`,
          index: idx,
          ...(seg.heading ? { heading: seg.heading } : {}),
          text: slice,
        });
        idx++;
      }
      if (end >= body.length) break;
      pos = Math.max(pos + 1, end - overlapChars);
    }
  }

  return chunks.slice(0, 60);
}
