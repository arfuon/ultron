import { loadMemories, saveMemories } from "./memory";
import type {
  ChatRagEntry,
  ChatRagHit,
  MemoryItem,
  RagDocument,
  RagSearchHit,
} from "./types";

const RAG_VAULT_KEY = "ultron_rag_vault_v1";
const CHAT_RAG_KEY = "ultron_chat_rag_v1";
const MAX_VAULT_DOCS = 20;
const MAX_CHAT_RAG_ENTRIES = 120;

export function loadRagVault(): RagDocument[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RAG_VAULT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as RagDocument[]) : [];
  } catch {
    return [];
  }
}

export function saveRagVault(docs: RagDocument[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      RAG_VAULT_KEY,
      JSON.stringify(docs.slice(0, MAX_VAULT_DOCS))
    );
  } catch {
    // Trim oldest doc if localStorage nears 5MB limit
    try {
      const trimmed = docs.slice(0, Math.max(1, docs.length - 1));
      window.localStorage.setItem(RAG_VAULT_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore unrecoverable storage error
    }
  }
}

export function upsertRagDocument(doc: RagDocument): RagDocument[] {
  const existing = loadRagVault();
  const filtered = existing.filter(
    (d) =>
      d.id !== doc.id &&
      d.fileName.toLowerCase() !== doc.fileName.toLowerCase()
  );
  const next = [doc, ...filtered].slice(0, MAX_VAULT_DOCS);
  saveRagVault(next);
  return next;
}

export function removeRagDocument(docId: string): RagDocument[] {
  const existing = loadRagVault();
  const next = existing.filter((d) => d.id !== docId);
  saveRagVault(next);
  return next;
}

export function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "this",
  "that",
  "from",
  "into",
  "hai",
  "hain",
  "ka",
  "ki",
  "ke",
  "ko",
  "se",
  "me",
  "mein",
  "mai",
  "karo",
  "kro",
  "banao",
  "bana",
  "de",
  "do",
  "file",
  "word",
  "pdf",
  "jaise",
  "waise",
  "isme",
  "boss",
  "ultron",
]);

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

export function scoreChunkLexical(query: string, chunkText: string, docTitle: string): number {
  const qTokens = tokenizeQuery(query);
  if (qTokens.length === 0) return 0;
  const hay = `${docTitle} ${chunkText}`.toLowerCase();
  let hits = 0;
  for (const t of qTokens) {
    if (hay.includes(t)) hits += 1;
  }
  return hits / qTokens.length;
}

/**
 * Selects compact candidate chunks client-side (capped to keep chat payload fast),
 * prioritizing lexically matching docs & recent templates, ready for exact server hybrid ranking.
 */
export function buildRagPayloadForQuery(
  query: string,
  maxDocs = 8,
  maxChunks = 36
): RagDocument[] {
  const vault = loadRagVault();
  if (vault.length === 0) return [];

  const qLower = query.toLowerCase();
  const scoredDocs = vault.map((doc, idx) => {
    const lex = scoreChunkLexical(
      query,
      doc.chunks.map((c) => `${c.heading || ""} ${c.text}`).join(" "),
      `${doc.title} ${doc.fileName}`
    );
    const mentionsFilename =
      qLower.includes(doc.fileName.toLowerCase()) ||
      qLower.includes(doc.title.toLowerCase());
    const recencyBoost = Math.max(0, 0.15 - idx * 0.015);
    return {
      doc,
      score: lex + (mentionsFilename ? 1.5 : 0) + recencyBoost,
    };
  });

  scoredDocs.sort((a, b) => b.score - a.score);
  const selected: RagDocument[] = [];
  let chunkBudget = maxChunks;

  for (const item of scoredDocs.slice(0, maxDocs)) {
    if (chunkBudget <= 0) break;
    const slicedChunks = item.doc.chunks.slice(0, chunkBudget);
    chunkBudget -= slicedChunks.length;
    selected.push({
      ...item.doc,
      chunks: slicedChunks,
    });
  }
  return selected;
}

export function rankRagHits(params: {
  query: string;
  queryEmbedding?: number[];
  docs: RagDocument[];
  topK?: number;
}): RagSearchHit[] {
  const { query, queryEmbedding, docs, topK = 5 } = params;
  const hits: RagSearchHit[] = [];

  for (const doc of docs) {
    const qLower = query.toLowerCase();
    const docNameMatch =
      qLower.includes(doc.fileName.toLowerCase()) ||
      qLower.includes(doc.title.toLowerCase())
        ? 0.35
        : 0;

    for (const chunk of doc.chunks || []) {
      const vecScore =
        queryEmbedding && chunk.embedding
          ? cosineSimilarity(queryEmbedding, chunk.embedding)
          : 0;
      const lexScore = scoreChunkLexical(
        query,
        `${chunk.heading || ""} ${chunk.text}`,
        `${doc.title} ${doc.fileName}`
      );
      const hybridScore =
        (queryEmbedding && chunk.embedding ? vecScore * 0.72 + lexScore * 0.28 : lexScore) +
        docNameMatch;

      hits.push({
        docId: doc.id,
        docTitle: doc.title,
        fileName: doc.fileName,
        heading: chunk.heading,
        text: chunk.text,
        score: Number(hybridScore.toFixed(4)),
        styleTemplate: doc.styleTemplate,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK);
}

export function loadChatRagEntries(): ChatRagEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CHAT_RAG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ChatRagEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveChatRagEntries(entries: ChatRagEntry[]): void {
  if (typeof window === "undefined") return;
  const clipped = entries.slice(0, MAX_CHAT_RAG_ENTRIES);
  try {
    window.localStorage.setItem(CHAT_RAG_KEY, JSON.stringify(clipped));
  } catch {
    try {
      window.localStorage.setItem(
        CHAT_RAG_KEY,
        JSON.stringify(clipped.slice(0, Math.max(20, Math.floor(clipped.length / 2))))
      );
    } catch {
      // Ignore storage quota failure gracefully
    }
  }
}

export function clearChatRagEntries(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CHAT_RAG_KEY);
  } catch {
    // Ignore storage error
  }
}

function chatTurnSignature(userText: string, assistantText: string): string {
  return `${userText.trim().toLowerCase().slice(0, 100)}||${assistantText
    .trim()
    .toLowerCase()
    .slice(0, 100)}`;
}

export function upsertChatRagEntries(newEntries: ChatRagEntry[]): ChatRagEntry[] {
  if (newEntries.length === 0) return loadChatRagEntries();
  const existing = loadChatRagEntries();
  const bySig = new Map<string, ChatRagEntry>();

  for (const item of existing) {
    bySig.set(chatTurnSignature(item.userText, item.assistantText), item);
  }
  for (const item of newEntries) {
    const sig = chatTurnSignature(item.userText, item.assistantText);
    const prev = bySig.get(sig);
    bySig.set(sig, {
      ...(prev || {}),
      ...item,
      embedding: item.embedding?.length ? item.embedding : prev?.embedding,
    });
  }

  const merged = Array.from(bySig.values()).sort((a, b) =>
    b.createdAtIso.localeCompare(a.createdAtIso)
  );
  const clipped = merged.slice(0, MAX_CHAT_RAG_ENTRIES);
  saveChatRagEntries(clipped);
  return clipped;
}

export function buildChatRagPayloadForQuery(
  query: string,
  excludeRecentUserTexts?: Set<string>,
  maxEntries = 42
): ChatRagEntry[] {
  const all = loadChatRagEntries();
  if (all.length === 0) return [];

  const filtered = excludeRecentUserTexts?.size
    ? all.filter(
        (e) => !excludeRecentUserTexts.has(e.userText.trim().toLowerCase().slice(0, 120))
      )
    : all;

  if (filtered.length <= maxEntries) return filtered;

  const scored = filtered.map((entry, idx) => {
    const lex = scoreChunkLexical(query, entry.summaryText, "");
    const hasVec = Array.isArray(entry.embedding) && entry.embedding.length > 0 ? 0.15 : 0;
    const recency = Math.max(0, 0.12 - idx * 0.002);
    return { entry, score: lex + hasVec + recency };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxEntries).map((s) => s.entry);
}

export function rankChatRagHits(params: {
  query: string;
  queryEmbedding?: number[];
  entries: ChatRagEntry[];
  topK?: number;
}): ChatRagHit[] {
  const { query, queryEmbedding, entries, topK = 5 } = params;
  const hits: ChatRagHit[] = [];

  for (const entry of entries) {
    const hasVec = Boolean(queryEmbedding?.length && entry.embedding?.length);
    const vecScore = hasVec
      ? cosineSimilarity(queryEmbedding, entry.embedding)
      : 0;
    const lexScore = scoreChunkLexical(query, entry.summaryText, "");
    const hybridScore = hasVec ? vecScore * 0.76 + lexScore * 0.24 : lexScore;

    if ((hasVec && hybridScore >= 0.24) || (!hasVec && lexScore >= 0.25)) {
      hits.push({
        id: entry.id,
        summaryText: entry.summaryText,
        createdAtIso: entry.createdAtIso,
        score: Number(hybridScore.toFixed(4)),
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK);
}

export function rankMemoriesHybrid(params: {
  query: string;
  queryEmbedding?: number[];
  memories: MemoryItem[];
  limit?: number;
}): MemoryItem[] {
  const { query, queryEmbedding, memories, limit = 10 } = params;
  if (memories.length <= limit) return memories;

  const scored = memories.map((mem) => {
    let base = 0;
    if (mem.category === "name") base += 0.45;
    else if (mem.category === "preferences") base += 0.16;
    else if (mem.category === "goals") base += 0.12;
    else if (mem.category === "tasks") base += 0.1;

    const hasVec = Boolean(queryEmbedding?.length && mem.embedding?.length);
    const vecScore = hasVec ? cosineSimilarity(queryEmbedding, mem.embedding) : 0;
    const lexScore = scoreChunkLexical(query, `${mem.key} ${mem.value}`, mem.category);
    const ageHours =
      (Date.now() - new Date(mem.updatedAt).getTime()) / (1000 * 60 * 60);
    const freshBoost = !Number.isNaN(ageHours) && ageHours < 24 ? 0.05 : 0;

    const score =
      base +
      (hasVec ? vecScore * 0.72 + lexScore * 0.28 : lexScore * 0.65) +
      freshBoost;

    return { mem, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.mem);
}

/**
 * Stores completed user+assistant exchanges in Chat RAG immediately and attaches
 * Gemini 256-dim embeddings asynchronously in the background without blocking replies.
 */
export async function embedChatTurnsAndSave(
  turns: Array<{ userText: string; assistantText: string; createdAtIso?: string }>,
  onCountUpdated?: (count: number) => void
): Promise<void> {
  const validTurns = turns.filter(
    (t) =>
      t.userText.trim().length >= 5 || t.assistantText.trim().length >= 35
  );
  if (validTurns.length === 0) return;

  const prepared: ChatRagEntry[] = validTurns.map((t, idx) => {
    const cleanUser = t.userText.trim().slice(0, 280);
    const cleanAssistant = t.assistantText.trim().slice(0, 360);
    return {
      id: `chatrag_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      userText: cleanUser,
      assistantText: cleanAssistant,
      summaryText: `Boss: ${cleanUser}\nUltron: ${cleanAssistant}`,
      createdAtIso: t.createdAtIso || new Date().toISOString(),
    };
  });

  const savedImmediate = upsertChatRagEntries(prepared);
  onCountUpdated?.(savedImmediate.length);

  try {
    const resp = await fetch("/api/rag/embed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        texts: prepared.map((p) => p.summaryText),
        taskType: "RETRIEVAL_DOCUMENT",
      }),
    });
    if (!resp.ok) return;
    const data = (await resp.json().catch(() => ({}))) as {
      embeddings?: Array<number[] | null>;
    };
    const vectors = Array.isArray(data.embeddings) ? data.embeddings : [];
    const withEmbeddings = prepared.map((p, i) => ({
      ...p,
      ...(Array.isArray(vectors[i]) && vectors[i]!.length > 0
        ? { embedding: vectors[i]! }
        : {}),
    }));
    const updated = upsertChatRagEntries(withEmbeddings);
    onCountUpdated?.(updated.length);
  } catch {
    // Lexical Chat RAG entry is already saved locally
  }
}

/**
 * Generates and persists 256-dim embeddings for personal MemoryItems lacking vectors.
 */
export async function embedMemoriesInBackground(
  onMemoriesUpdated?: (updated: MemoryItem[]) => void
): Promise<number> {
  const current = loadMemories();
  const missing = current
    .filter((m) => !Array.isArray(m.embedding) || m.embedding.length === 0)
    .slice(0, 24);
  if (missing.length === 0) return 0;

  try {
    const resp = await fetch("/api/rag/embed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        texts: missing.map((m) => `[${m.category}] ${m.key}: ${m.value}`),
        taskType: "RETRIEVAL_DOCUMENT",
      }),
    });
    if (!resp.ok) return 0;
    const data = (await resp.json().catch(() => ({}))) as {
      embeddings?: Array<number[] | null>;
    };
    const vectors = Array.isArray(data.embeddings) ? data.embeddings : [];
    const vecMap = new Map<string, number[]>();
    missing.forEach((m, i) => {
      if (Array.isArray(vectors[i]) && vectors[i]!.length > 0) {
        vecMap.set(m.id, vectors[i]!);
      }
    });
    if (vecMap.size === 0) return 0;

    const latest = loadMemories();
    const patched = latest.map((m) => {
      const vec = vecMap.get(m.id);
      return vec ? { ...m, embedding: vec } : m;
    });
    saveMemories(patched);
    onMemoriesUpdated?.(patched);
    return vecMap.size;
  } catch {
    return 0;
  }
}
