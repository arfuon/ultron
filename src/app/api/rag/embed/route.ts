import { NextRequest, NextResponse } from "next/server";
import { embedTexts } from "@/lib/rag-server";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      texts?: string[];
      taskType?: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";
    };

    const rawTexts = Array.isArray(body.texts) ? body.texts : [];
    const texts = rawTexts
      .slice(0, 32)
      .map((t) => (typeof t === "string" ? t.trim().slice(0, 2000) : ""))
      .filter(Boolean);

    if (texts.length === 0) {
      return NextResponse.json({ embeddings: [] });
    }

    const taskType =
      body.taskType === "RETRIEVAL_QUERY"
        ? "RETRIEVAL_QUERY"
        : "RETRIEVAL_DOCUMENT";
    const vectors = await embedTexts(texts, taskType);

    return NextResponse.json({
      embeddings: vectors.map((v) => v ?? null),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate embeddings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
