import { NextRequest, NextResponse } from "next/server";
import { createInteractionWithFallback } from "@/lib/gemini";
import { extractOfficeAttachmentDetails } from "@/lib/office-extract";
import { chunkDocumentText, embedTexts } from "@/lib/rag-server";
import type { DocxStyleTemplate, RagDocument } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      fileName?: string;
      mimeType?: string;
      title?: string;
      textContent?: string;
      dataBase64?: string;
    };

    const fileName = (body.fileName || "document.txt").trim();
    const mimeType = (body.mimeType || "text/plain").trim();
    const title = (
      body.title || fileName.replace(/\.[a-z0-9]+$/i, "")
    ).trim();

    let extractedText = (body.textContent || "").trim();
    let styleTemplate: DocxStyleTemplate | undefined;

    if (!extractedText && body.dataBase64) {
      const office = extractOfficeAttachmentDetails(
        fileName,
        mimeType,
        body.dataBase64
      );
      extractedText = office.text.trim();
      if (office.styleHints) {
        styleTemplate = {
          ...(office.styleHints.accentHex
            ? { accentHex: office.styleHints.accentHex }
            : {}),
          ...(office.styleHints.headerBgHex
            ? { headerBgHex: office.styleHints.headerBgHex }
            : {}),
          ...(office.styleHints.fontFamily
            ? { fontFamily: office.styleHints.fontFamily }
            : {}),
          ...(office.styleHints.headerTagline
            ? { headerTagline: office.styleHints.headerTagline }
            : {}),
          ...(office.styleHints.footerText
            ? { footerText: office.styleHints.footerText }
            : {}),
          hideDefaultBrandBanner: true,
        };
      }

      // Extract text & structure from PDF attachments via Gemini when indexing into RAG Vault
      if (
        !extractedText &&
        (mimeType.toLowerCase().includes("pdf") ||
          fileName.toLowerCase().endsWith(".pdf"))
      ) {
        const cleanB64 = body.dataBase64.replace(/^data:[^;]+;base64,/, "").trim();
        if (cleanB64) {
          const res = await createInteractionWithFallback({
            input: [
              {
                type: "text",
                text: "Extract ALL headings, bullet lists, tables (as markdown tables), and text content verbatim from this PDF so it can be indexed for RAG retrieval.",
              },
              {
                type: "document",
                data: cleanB64,
                mime_type: "application/pdf",
              },
            ],
            fastMode: true,
            generation_config: { max_output_tokens: 4500 },
          });
          extractedText = (res.output_text || "").trim();
        }
      }
    }

    if (!extractedText) {
      return NextResponse.json(
        {
          error:
            "Could not extract readable text from this file. Supported formats: .docx, .xlsx, .pptx, .pdf, .csv, .txt, .md.",
        },
        { status: 400 }
      );
    }

    const baseChunks = chunkDocumentText(extractedText, 950, 120);
    if (baseChunks.length === 0) {
      return NextResponse.json(
        { error: "File did not contain indexable text sections." },
        { status: 400 }
      );
    }

    const embeddings = await embedTexts(
      baseChunks.map((c) => `${title}${c.heading ? ` - ${c.heading}` : ""}\n${c.text}`),
      "RETRIEVAL_DOCUMENT"
    );

    const doc: RagDocument = {
      id: `rag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: title.slice(0, 120),
      fileName,
      mimeType,
      charCount: extractedText.length,
      ...(styleTemplate && Object.keys(styleTemplate).length > 0
        ? { styleTemplate }
        : {}),
      chunks: baseChunks.map((c, i) => ({
        ...c,
        ...(embeddings[i] ? { embedding: embeddings[i] } : {}),
      })),
      createdAtIso: new Date().toISOString(),
    };

    return NextResponse.json({ doc });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to index document";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
