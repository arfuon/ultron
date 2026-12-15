import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { gunzipSync, gzipSync } from "zlib";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import PptxGenJS from "pptxgenjs";
import { decryptJson, encryptJson } from "./crypto";
import type { DocumentDraftSpec, DocumentFormat } from "./types";

const TOKEN_MAX_AGE_MS = 2 * 60 * 60 * 1000;

interface SignedDocToken {
  spec?: DocumentDraftSpec;
  gz?: string;
  exp: number;
}

export function sanitizeFilename(raw: string, ext: DocumentFormat): string {
  const base = raw
    .replace(/\.(pdf|docx|pptx)$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  const safeBase = base || `technowiz-${Date.now()}`;
  return `${safeBase}.${ext}`;
}

export function signDocumentSpec(spec: DocumentDraftSpec): string | undefined {
  try {
    const cleanSpec: DocumentDraftSpec = {
      format: spec.format,
      filename: sanitizeFilename(spec.filename || spec.title, spec.format),
      title: spec.title.slice(0, 140),
      subtitle: spec.subtitle?.slice(0, 220),
      author: spec.author?.slice(0, 80) || "TechnoWiz / ULTRON AI",
      sections: spec.sections.slice(0, 45),
      ...(spec.styleTemplate ? { styleTemplate: spec.styleTemplate } : {}),
    };
    const gz = gzipSync(Buffer.from(JSON.stringify(cleanSpec), "utf8")).toString(
      "base64url"
    );
    const token = encryptJson<SignedDocToken>({
      gz,
      exp: Date.now() + TOKEN_MAX_AGE_MS,
    });
    return token.length <= 14000 ? token : undefined;
  } catch {
    return undefined;
  }
}

export function verifyDocumentToken(token: string): DocumentDraftSpec | null {
  const decoded = decryptJson<SignedDocToken>(token);
  if (!decoded || !decoded.exp || Date.now() > decoded.exp) {
    return null;
  }
  if (decoded.spec) return decoded.spec;
  if (decoded.gz) {
    try {
      const jsonStr = gunzipSync(Buffer.from(decoded.gz, "base64url")).toString(
        "utf8"
      );
      return JSON.parse(jsonStr) as DocumentDraftSpec;
    } catch {
      return null;
    }
  }
  return null;
}

/** Sanitize non-WinAnsi glyphs so StandardFonts.Helvetica in pdf-lib never throws */
function toWinAnsiSafe(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2022/g, "*")
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u20B9/g, "INR ")
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, " ")
    .replace(/[ \t]+/g, " ");
}

function wrapTextLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  measure: (t: string, size: number) => number
): string[] {
  const paragraphs = toWinAnsiSafe(text).split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measure(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

async function buildPdfBuffer(spec: DocumentDraftSpec): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(toWinAnsiSafe(spec.title));
  pdfDoc.setAuthor(toWinAnsiSafe(spec.author || "TechnoWiz · ULTRON AI"));

  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 48;
  const contentWidth = pageWidth - marginX * 2;

  const measureBold = (t: string, s: number) => bold.widthOfTextAtSize(t, s);
  const measureReg = (t: string, s: number) => regular.widthOfTextAtSize(t, s);

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight;

  const drawHeaderBanner = () => {
    page.drawRectangle({
      x: 0,
      y: pageHeight - 108,
      width: pageWidth,
      height: 108,
      color: rgb(0.04, 0.06, 0.11),
    });
    page.drawRectangle({
      x: 0,
      y: pageHeight - 111,
      width: pageWidth,
      height: 3,
      color: rgb(0, 0.85, 0.96),
    });
    page.drawText("TECHNOWIZ  //  ULTRON EXECUTIVE DOCUMENT", {
      x: marginX,
      y: pageHeight - 28,
      size: 8.5,
      font: bold,
      color: rgb(0.32, 0.9, 0.98),
    });

    const titleLines = wrapTextLines(spec.title, contentWidth, 18, measureBold);
    let titleY = pageHeight - 52;
    for (const tl of titleLines.slice(0, 2)) {
      page.drawText(tl, {
        x: marginX,
        y: titleY,
        size: 18,
        font: bold,
        color: rgb(0.98, 0.99, 1),
      });
      titleY -= 21;
    }

    if (spec.subtitle) {
      page.drawText(toWinAnsiSafe(spec.subtitle).slice(0, 95), {
        x: marginX,
        y: pageHeight - 96,
        size: 10,
        font: regular,
        color: rgb(0.72, 0.78, 0.86),
      });
    }
    cursorY = pageHeight - 134;
  };

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < 56) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      page.drawRectangle({
        x: 0,
        y: pageHeight - 34,
        width: pageWidth,
        height: 34,
        color: rgb(0.05, 0.07, 0.12),
      });
      page.drawText(toWinAnsiSafe(spec.title).slice(0, 72), {
        x: marginX,
        y: pageHeight - 22,
        size: 9,
        font: bold,
        color: rgb(0.55, 0.88, 0.96),
      });
      cursorY = pageHeight - 58;
    }
  };

  drawHeaderBanner();

  const todayStr = new Date().toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  page.drawText(
    toWinAnsiSafe(`Prepared by ${spec.author || "TechnoWiz / ULTRON"}  |  ${todayStr}`),
    {
      x: marginX,
      y: cursorY,
      size: 9,
      font: regular,
      color: rgb(0.42, 0.46, 0.54),
    }
  );
  cursorY -= 22;

  for (const sec of spec.sections) {
    if (sec.heading) {
      ensureSpace(34);
      const hLines = wrapTextLines(sec.heading, contentWidth, 13, measureBold);
      for (const hl of hLines) {
        page.drawText(hl, {
          x: marginX,
          y: cursorY,
          size: 13,
          font: bold,
          color: rgb(0.06, 0.1, 0.18),
        });
        cursorY -= 17;
      }
      page.drawRectangle({
        x: marginX,
        y: cursorY + 11,
        width: 44,
        height: 2,
        color: rgb(0, 0.72, 0.88),
      });
      cursorY -= 6;
    }

    if (sec.body) {
      const bLines = wrapTextLines(sec.body, contentWidth, 10.5, measureReg);
      for (const bl of bLines) {
        ensureSpace(16);
        if (bl) {
          page.drawText(bl, {
            x: marginX,
            y: cursorY,
            size: 10.5,
            font: regular,
            color: rgb(0.16, 0.19, 0.25),
          });
        }
        cursorY -= 15;
      }
      cursorY -= 4;
    }

    if (Array.isArray(sec.bullets)) {
      for (const bullet of sec.bullets) {
        const bulletLines = wrapTextLines(
          bullet,
          contentWidth - 18,
          10.2,
          measureReg
        );
        for (let i = 0; i < bulletLines.length; i++) {
          ensureSpace(16);
          if (i === 0) {
            page.drawText("-", {
              x: marginX + 4,
              y: cursorY,
              size: 11,
              font: bold,
              color: rgb(0, 0.65, 0.82),
            });
          }
          page.drawText(bulletLines[i], {
            x: marginX + 16,
            y: cursorY,
            size: 10.2,
            font: regular,
            color: rgb(0.18, 0.21, 0.27),
          });
          cursorY -= 15;
        }
      }
      cursorY -= 4;
    }

    if (sec.table?.headers?.length && Array.isArray(sec.table.rows)) {
      const headers = sec.table.headers;
      for (let rIdx = 0; rIdx < sec.table.rows.length; rIdx++) {
        const row = sec.table.rows[rIdx] || [];
        const pairs = headers
          .map((h, ci) => `${h}: ${(row[ci] ?? "").trim()}`)
          .filter((s) => !s.endsWith(":"));
        if (pairs.length === 0) continue;
        const rowBlock = pairs.join("  |  ");
        const rLines = wrapTextLines(rowBlock, contentWidth - 16, 9.5, measureReg);
        ensureSpace(rLines.length * 13 + 8);
        for (const rl of rLines) {
          page.drawText(rl, {
            x: marginX + 8,
            y: cursorY,
            size: 9.5,
            font: regular,
            color: rgb(0.15, 0.18, 0.24),
          });
          cursorY -= 13;
        }
        cursorY -= 6;
      }
      cursorY -= 4;
    }

    if (sec.callout) {
      const cLines = wrapTextLines(
        sec.callout,
        contentWidth - 24,
        10,
        measureBold
      );
      const boxHeight = Math.max(28, cLines.length * 14 + 14);
      ensureSpace(boxHeight + 10);
      page.drawRectangle({
        x: marginX,
        y: cursorY - boxHeight + 12,
        width: contentWidth,
        height: boxHeight,
        color: rgb(0.93, 0.97, 0.99),
        borderColor: rgb(0, 0.72, 0.88),
        borderWidth: 1,
      });
      let cy = cursorY - 4;
      for (const cl of cLines) {
        page.drawText(cl, {
          x: marginX + 12,
          y: cy,
          size: 10,
          font: bold,
          color: rgb(0.05, 0.24, 0.34),
        });
        cy -= 14;
      }
      cursorY -= boxHeight + 8;
    }

    cursorY -= 8;
  }

  const totalPages = pdfDoc.getPageCount();
  for (let i = 0; i < totalPages; i++) {
    const p = pdfDoc.getPage(i);
    p.drawText(
      toWinAnsiSafe(`TechnoWiz Solutions (technowiz.dev)  |  Page ${i + 1} of ${totalPages}`),
      {
        x: marginX,
        y: 26,
        size: 8.5,
        font: regular,
        color: rgb(0.48, 0.52, 0.6),
      }
    );
  }

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

async function buildDocxBuffer(spec: DocumentDraftSpec): Promise<Buffer> {
  const st = spec.styleTemplate;
  const accentHex = (st?.accentHex || "0099BB").replace(/^#/, "");
  const headerBgHex = (st?.headerBgHex || "0F172A").replace(/^#/, "");
  const fontFamily = st?.fontFamily?.trim() || undefined;
  const topEyebrow = st?.hideDefaultBrandBanner
    ? st.headerTagline?.trim() || ""
    : "TECHNOWIZ  //  ULTRON AI DOCUMENT";
  const footerLine =
    st?.footerText?.trim() ||
    "TechnoWiz Digital Solutions · https://technowiz.dev · https://technowiz.pythonanywhere.com";

  const children: Array<Paragraph | Table> = [];
  if (topEyebrow) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: topEyebrow,
            bold: true,
            size: 18,
            color: accentHex,
            ...(fontFamily ? { font: fontFamily } : {}),
          }),
        ],
        spacing: { after: 120 },
      })
    );
  }
  children.push(
    new Paragraph({
      text: spec.title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 100 },
    })
  );

  if (spec.subtitle) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: spec.subtitle,
            italics: true,
            size: 24,
            color: "4B5563",
            ...(fontFamily ? { font: fontFamily } : {}),
          }),
        ],
        spacing: { after: 160 },
      })
    );
  }

  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: `Prepared by ${spec.author || "TechnoWiz / ULTRON AI"}  ·  ${new Date().toLocaleDateString("en-IN")}`,
          size: 18,
          color: "6B7280",
          ...(fontFamily ? { font: fontFamily } : {}),
        }),
      ],
      border: {
        bottom: {
          color: accentHex,
          space: 6,
          style: BorderStyle.SINGLE,
          size: 10,
        },
      },
      spacing: { after: 280 },
    })
  );

  for (const sec of spec.sections) {
    if (sec.heading) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: sec.heading,
              bold: true,
              size: 26,
              color: accentHex === "0099BB" ? "0F172A" : accentHex,
              ...(fontFamily ? { font: fontFamily } : {}),
            }),
          ],
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 120 },
        })
      );
    }

    if (sec.body) {
      for (const para of sec.body.split(/\r?\n/)) {
        const clean = para.trim();
        if (!clean) continue;
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: clean,
                size: 22,
                color: "1F2937",
                ...(fontFamily ? { font: fontFamily } : {}),
              }),
            ],
            spacing: { after: 120 },
          })
        );
      }
    }

    if (Array.isArray(sec.bullets)) {
      for (const bullet of sec.bullets) {
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: bullet,
                size: 21,
                color: "1F2937",
                ...(fontFamily ? { font: fontFamily } : {}),
              }),
            ],
            bullet: { level: 0 },
            spacing: { after: 80 },
          })
        );
      }
    }

    if (sec.table?.headers?.length && Array.isArray(sec.table.rows)) {
      const colCount = Math.max(1, sec.table.headers.length);
      const tblBorders = {
        top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
        insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
      };

      const colWidthsPct = sec.table.headers.map((h) => {
        const hl = h.toLowerCase();
        if (hl.includes("body") || hl.includes("message") || hl.includes("email body") || hl.includes("proposal")) {
          return 44;
        }
        if (hl.includes("subject")) return 22;
        if (hl.includes("mail") || hl.includes("to")) return 18;
        return Math.max(10, Math.floor(100 / colCount));
      });
      const pctSum = colWidthsPct.reduce((a, b) => a + b, 0) || 100;

      const headerCells = sec.table.headers.map(
        (h, ci) =>
          new TableCell({
            width: {
              size: Math.round((colWidthsPct[ci] / pctSum) * 10000),
              type: WidthType.DXA,
            },
            shading: {
              type: ShadingType.CLEAR,
              color: "auto",
              fill: headerBgHex,
            },
            margins: { top: 100, bottom: 100, left: 110, right: 110 },
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: String(h || ""),
                    bold: true,
                    size: 19,
                    color: "FFFFFF",
                    ...(fontFamily ? { font: fontFamily } : {}),
                  }),
                ],
              }),
            ],
          })
      );

      const dataRows = sec.table.rows.map((row, rIdx) => {
        const bg = rIdx % 2 === 1 ? "F8FAFC" : "FFFFFF";
        const rowCells = sec.table!.headers.map((_, ci) => {
          const rawCell = String(row?.[ci] ?? "");
          const lines = rawCell.split(/\r?\n/);
          const cellParas = lines
            .filter((l, idx) => l.trim().length > 0 || idx === 0)
            .map(
              (line) =>
                new Paragraph({
                  children: [
                    new TextRun({
                      text: line,
                      size: 18,
                      color: "1E293B",
                      ...(fontFamily ? { font: fontFamily } : {}),
                    }),
                  ],
                  spacing: { after: 55 },
                })
            );
          return new TableCell({
            width: {
              size: Math.round((colWidthsPct[ci] / pctSum) * 10000),
              type: WidthType.DXA,
            },
            shading: {
              type: ShadingType.CLEAR,
              color: "auto",
              fill: bg,
            },
            margins: { top: 90, bottom: 90, left: 110, right: 110 },
            children: cellParas.length > 0 ? cellParas : [new Paragraph("")],
          });
        });
        return new TableRow({ children: rowCells });
      });

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: tblBorders,
          rows: [
            new TableRow({ tableHeader: true, children: headerCells }),
            ...dataRows,
          ],
        })
      );
      children.push(new Paragraph({ text: "", spacing: { after: 140 } }));
    }

    if (sec.callout) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: sec.callout,
              bold: true,
              size: 21,
              color: "0C4A6E",
              ...(fontFamily ? { font: fontFamily } : {}),
            }),
          ],
          shading: {
            type: ShadingType.CLEAR,
            color: "auto",
            fill: "ECFEFF",
          },
          spacing: { before: 120, after: 200 },
        })
      );
    }
  }

  if (footerLine) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            text: footerLine,
            size: 17,
            color: "6B7280",
            ...(fontFamily ? { font: fontFamily } : {}),
          }),
        ],
        spacing: { before: 320 },
      })
    );
  }

  const doc = new Document({
    creator: spec.author || "ULTRON AI",
    title: spec.title,
    sections: [
      {
        properties: {
          page: {
            margin: { top: 720, bottom: 720, left: 720, right: 720 },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

async function buildPptxBuffer(spec: DocumentDraftSpec): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.author = spec.author || "TechnoWiz / ULTRON AI";
  pptx.title = spec.title;

  // Cover Slide
  const cover = pptx.addSlide();
  cover.background = { color: "090D16" };
  cover.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 10,
    h: 0.14,
    fill: { color: "00E5FF" },
  });
  cover.addText("TECHNOWIZ  //  ULTRON PRESENTATION DECK", {
    x: 0.7,
    y: 1.0,
    w: 8.6,
    h: 0.4,
    fontSize: 11,
    bold: true,
    color: "00E5FF",
    fontFace: "Arial",
  });
  cover.addText(spec.title, {
    x: 0.7,
    y: 1.7,
    w: 8.6,
    h: 1.5,
    fontSize: 32,
    bold: true,
    color: "FFFFFF",
    fontFace: "Arial",
  });
  if (spec.subtitle) {
    cover.addText(spec.subtitle, {
      x: 0.7,
      y: 3.35,
      w: 8.6,
      h: 0.8,
      fontSize: 16,
      color: "CBD5E1",
      fontFace: "Arial",
    });
  }
  cover.addText(
    `Prepared by ${spec.author || "TechnoWiz & ULTRON"}  ·  technowiz.dev`,
    {
      x: 0.7,
      y: 4.9,
      w: 8.6,
      h: 0.4,
      fontSize: 11,
      color: "94A3B8",
      fontFace: "Arial",
    }
  );

  // Content Slides (one per section)
  const totalSlides = spec.sections.length + 1;
  spec.sections.forEach((sec, idx) => {
    const slide = pptx.addSlide();
    slide.background = { color: "0B101B" };

    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 10,
      h: 0.9,
      fill: { color: "111827" },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0.9,
      w: 10,
      h: 0.04,
      fill: { color: "00E5FF" },
    });

    slide.addText(sec.heading || `Section ${idx + 1}`, {
      x: 0.65,
      y: 0.18,
      w: 8.7,
      h: 0.55,
      fontSize: 21,
      bold: true,
      color: "FFFFFF",
      fontFace: "Arial",
    });

    let currentY = 1.2;
    if (sec.body) {
      slide.addText(sec.body, {
        x: 0.65,
        y: currentY,
        w: 8.7,
        h: 1.4,
        fontSize: 14,
        color: "E2E8F0",
        fontFace: "Arial",
        valign: "top",
      });
      currentY += 1.45;
    }

    if (Array.isArray(sec.bullets) && sec.bullets.length > 0) {
      slide.addText(
        sec.bullets.map((b) => ({
          text: b,
          options: { bullet: true, breakLine: true },
        })),
        {
          x: 0.75,
          y: currentY,
          w: 8.5,
          h: 2.6,
          fontSize: 13.5,
          color: "CBD5E1",
          fontFace: "Arial",
          valign: "top",
        }
      );
      currentY += 2.3;
    }

    if (sec.table?.headers?.length && Array.isArray(sec.table.rows)) {
      const tableRows = [
        sec.table.headers.map((h) => ({
          text: String(h || ""),
          options: { bold: true, fill: { color: "0F172A" }, color: "FFFFFF", fontSize: 10 },
        })),
        ...sec.table.rows.slice(0, 8).map((r) =>
          sec.table!.headers.map((_, ci) => ({
            text: String(r?.[ci] ?? "").slice(0, 140),
            options: { fill: { color: "1E293B" }, color: "E2E8F0", fontSize: 9.5 },
          }))
        ),
      ];
      slide.addTable(tableRows, {
        x: 0.65,
        y: Math.min(currentY, 1.5),
        w: 8.7,
        fontFace: "Arial",
        border: { type: "solid", pt: 0.5, color: "334155" },
      });
      currentY += 2.6;
    }

    if (sec.callout) {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.65,
        y: Math.min(currentY, 4.45),
        w: 8.7,
        h: 0.65,
        fill: { color: "083344" },
        line: { color: "00E5FF", width: 1 },
      });
      slide.addText(sec.callout, {
        x: 0.85,
        y: Math.min(currentY, 4.45) + 0.12,
        w: 8.3,
        h: 0.42,
        fontSize: 12,
        bold: true,
        color: "A5F3FC",
        fontFace: "Arial",
      });
    }

    slide.addText(`TechnoWiz · Slide ${idx + 2} / ${totalSlides}`, {
      x: 0.65,
      y: 5.2,
      w: 8.7,
      h: 0.3,
      fontSize: 9.5,
      color: "64748B",
      fontFace: "Arial",
    });
  });

  const output = await pptx.write({ outputType: "nodebuffer" });
  return Buffer.isBuffer(output) ? output : Buffer.from(output as Uint8Array);
}

export async function buildDocumentBinary(spec: DocumentDraftSpec): Promise<{
  buffer: Buffer;
  contentType: string;
  filename: string;
}> {
  const format: DocumentFormat =
    spec.format === "docx" || spec.format === "pptx" ? spec.format : "pdf";
  const filename = sanitizeFilename(spec.filename || spec.title, format);

  if (format === "docx") {
    return {
      buffer: await buildDocxBuffer(spec),
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename,
    };
  }

  if (format === "pptx") {
    return {
      buffer: await buildPptxBuffer(spec),
      contentType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      filename,
    };
  }

  return {
    buffer: await buildPdfBuffer(spec),
    contentType: "application/pdf",
    filename,
  };
}
