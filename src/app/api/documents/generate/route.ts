import { NextRequest, NextResponse } from "next/server";
import { buildDocumentBinary, verifyDocumentToken } from "@/lib/doc-gen";
import type { DocumentDraftSpec } from "@/lib/types";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  if (!token) {
    return NextResponse.json(
      { error: "Missing document download token" },
      { status: 400 }
    );
  }

  const spec = verifyDocumentToken(token);
  if (!spec) {
    return NextResponse.json(
      { error: "Invalid or expired document token" },
      { status: 400 }
    );
  }

  try {
    const { buffer, contentType, filename } = await buildDocumentBinary(spec);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate document";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<DocumentDraftSpec>;
    if (!body?.title || !Array.isArray(body.sections)) {
      return NextResponse.json(
        { error: "Document title and sections are required" },
        { status: 400 }
      );
    }

    const spec: DocumentDraftSpec = {
      format:
        body.format === "docx" || body.format === "pptx" ? body.format : "pdf",
      filename: body.filename || body.title,
      title: body.title,
      subtitle: body.subtitle,
      author: body.author || "TechnoWiz / ULTRON AI",
      sections: body.sections,
      ...(body.styleTemplate ? { styleTemplate: body.styleTemplate } : {}),
    };

    const { buffer, contentType, filename } = await buildDocumentBinary(spec);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate document";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
