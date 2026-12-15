import { inflateRawSync } from "zlib";

interface ZipEntryMap {
  [entryName: string]: Buffer;
}

/**
 * Lightweight zero-dependency ZIP reader for .xlsx / .docx / .pptx buffers.
 * Reads Central Directory (falling back to Local File Headers) and inflates entries.
 */
function extractZipEntries(zipBuffer: Buffer): ZipEntryMap {
  const entries: ZipEntryMap = {};
  if (!zipBuffer || zipBuffer.length < 22) return entries;

  // Locate End of Central Directory (PK\x05\x06) scanning backwards from end
  let eocdOffset = -1;
  const minScan = Math.max(0, zipBuffer.length - 65557);
  for (let i = zipBuffer.length - 22; i >= minScan; i--) {
    if (
      zipBuffer[i] === 0x50 &&
      zipBuffer[i + 1] === 0x4b &&
      zipBuffer[i + 2] === 0x05 &&
      zipBuffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
    const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
    const cdEnd = Math.min(zipBuffer.length, cdOffset + cdSize);
    let ptr = cdOffset;

    while (ptr + 46 <= cdEnd) {
      if (zipBuffer.readUInt32LE(ptr) !== 0x02014b50) break;
      const compressionMethod = zipBuffer.readUInt16LE(ptr + 10);
      const compressedSize = zipBuffer.readUInt32LE(ptr + 20);
      const fileNameLen = zipBuffer.readUInt16LE(ptr + 28);
      const extraLen = zipBuffer.readUInt16LE(ptr + 30);
      const commentLen = zipBuffer.readUInt16LE(ptr + 32);
      const localHeaderOffset = zipBuffer.readUInt32LE(ptr + 42);
      const name = zipBuffer.toString("utf8", ptr + 46, ptr + 46 + fileNameLen);
      ptr += 46 + fileNameLen + extraLen + commentLen;

      if (
        localHeaderOffset >= 0 &&
        localHeaderOffset + 30 <= zipBuffer.length &&
        zipBuffer.readUInt32LE(localHeaderOffset) === 0x04034b50
      ) {
        const lNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
        const lExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const dataEnd = Math.min(zipBuffer.length, dataStart + compressedSize);
        if (dataEnd >= dataStart) {
          const slice = zipBuffer.subarray(dataStart, dataEnd);
          try {
            if (compressionMethod === 0) {
              entries[name] = Buffer.from(slice);
            } else if (compressionMethod === 8) {
              entries[name] = inflateRawSync(slice);
            }
          } catch {
            // Skip corrupted zip entry cleanly
          }
        }
      }
    }
    return entries;
  }

  return entries;
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
}

function stripXmlTags(xml: string): string {
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, ""));
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siMatches = xml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
  for (const si of siMatches) {
    const tParts = si.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [];
    const combined = tParts.map((t) => stripXmlTags(t)).join("");
    out.push(combined);
  }
  return out;
}

function parseXlsxSheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowMatches = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];

  for (const rowXml of rowMatches) {
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let m: RegExpExecArray | null;
    while ((m = cellRe.exec(rowXml)) !== null) {
      const attrs = m[1] || "";
      const inner = m[2] || "";
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const cellType = typeMatch ? typeMatch[1] : "";
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : cells.length;

      let value = "";
      if (cellType === "inlineStr") {
        const isParts = inner.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [];
        value = isParts.map((p) => stripXmlTags(p)).join("");
      } else {
        const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const rawVal = vMatch ? stripXmlTags(vMatch[1]).trim() : "";
        if (cellType === "s") {
          const idx = Number(rawVal);
          value =
            Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length
              ? sharedStrings[idx]
              : rawVal;
        } else if (cellType === "b") {
          value = rawVal === "1" ? "TRUE" : "FALSE";
        } else {
          value = rawVal;
        }
      }

      while (cells.length < colIdx) cells.push("");
      cells[colIdx] = value.replace(/\r?\n/g, " ").trim();
    }

    if (cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  }
  return rows;
}

export function extractXlsxAsText(buffer: Buffer): string {
  const entries = extractZipEntries(buffer);
  const sharedStringsXml = entries["xl/sharedStrings.xml"]?.toString("utf8") || "";
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml) : [];

  const workbookXml = entries["xl/workbook.xml"]?.toString("utf8") || "";
  const sheetNames: string[] = [];
  const sheetTagRe = /<sheet\b[^>]*\bname="([^"]+)"/gi;
  let sm: RegExpExecArray | null;
  while ((sm = sheetTagRe.exec(workbookXml)) !== null) {
    sheetNames.push(decodeXmlEntities(sm[1]));
  }

  const sheetPaths = Object.keys(entries)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)/i)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)/i)?.[1] || 0);
      return na - nb;
    });

  if (sheetPaths.length === 0) return "";

  const chunks: string[] = [];
  sheetPaths.forEach((path, idx) => {
    const xml = entries[path]?.toString("utf8") || "";
    const rows = parseXlsxSheetXml(xml, sharedStrings);
    if (rows.length === 0) return;

    const sheetTitle = sheetNames[idx] || `Sheet ${idx + 1}`;
    const headers = rows[0].map((h, i) => h || `Col_${i + 1}`);
    const formattedRows: string[] = [
      `=== SHEET: ${sheetTitle} (${Math.max(0, rows.length - 1)} data rows) ===`,
      `Columns: ${headers.join(" | ")}`,
    ];

    for (let r = 1; r < rows.length && r <= 120; r++) {
      const row = rows[r];
      const kvPairs: string[] = [];
      for (let c = 0; c < Math.max(headers.length, row.length); c++) {
        const val = (row[c] || "").trim();
        if (!val) continue;
        const key = headers[c] || `Col_${c + 1}`;
        kvPairs.push(`${key}: ${val}`);
      }
      if (kvPairs.length > 0) {
        formattedRows.push(`Row ${r}: ${kvPairs.join(" | ")}`);
      }
    }
    chunks.push(formattedRows.join("\n"));
  });

  return chunks.join("\n\n").slice(0, 24000);
}

export interface DocxStyleHints {
  accentHex?: string;
  headerBgHex?: string;
  fontFamily?: string;
  headerTagline?: string;
  footerText?: string;
  tableColumnPatterns?: string[][];
}

function extractParagraphPlainText(pXml: string): string {
  const withBreaks = pXml
    .replace(/<w:br\b[^>]*\/>/g, "\n")
    .replace(/<w:tab\b[^>]*\/>/g, "  ");
  const runs = withBreaks.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g) || [];
  return runs.map((r) => stripXmlTags(r)).join("").trim();
}

function parseDocxParagraphLine(pXml: string): string {
  const txt = extractParagraphPlainText(pXml);
  if (!txt) return "";

  const styleMatch = pXml.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/i);
  const styleVal = (styleMatch?.[1] || "").toLowerCase();

  if (styleVal.includes("title") && !styleVal.includes("subtitle")) {
    return `# ${txt}`;
  }
  if (styleVal.includes("heading1") || styleVal === "h1") {
    return `# ${txt}`;
  }
  if (styleVal.includes("heading2") || styleVal === "h2" || styleVal.includes("subtitle")) {
    return `## ${txt}`;
  }
  if (styleVal.includes("heading3") || styleVal === "h3" || styleVal.includes("heading")) {
    return `### ${txt}`;
  }
  if (/<w:numPr\b/i.test(pXml)) {
    return `- ${txt}`;
  }

  // Detect short bold-only heading lines when author didn't use Heading styles
  if (txt.length <= 70 && !pXml.includes("\n")) {
    const hasBold = /<w:b\b(?:\s+w:val="1"|\s*\/>)/i.test(pXml);
    if (hasBold && !txt.endsWith(".") && !txt.includes(": ")) {
      return `## ${txt}`;
    }
  }
  return txt;
}

function parseDocxTableMarkdown(
  tblXml: string,
  columnPatterns: string[][]
): string {
  const rowMatches = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
  if (rowMatches.length === 0) return "";
  const tableRows: string[][] = [];

  for (const tr of rowMatches) {
    const cellMatches = tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
    const cells: string[] = [];
    for (const tc of cellMatches) {
      const cellParas = tc.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
      const textParts = cellParas
        .map((p) => extractParagraphPlainText(p))
        .filter(Boolean);
      const cellTxt = textParts
        .join(" / ")
        .replace(/\|/g, "/")
        .replace(/\s+/g, " ")
        .trim();
      cells.push(cellTxt);
    }
    if (cells.some((c) => c.length > 0)) {
      tableRows.push(cells);
    }
  }

  if (tableRows.length === 0) return "";
  const colCount = Math.max(...tableRows.map((r) => r.length));
  const normalizedRows = tableRows.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push("");
    return copy;
  });

  if (normalizedRows[0].some((h) => h.length > 0)) {
    columnPatterns.push(normalizedRows[0]);
  }

  const mdLines: string[] = [
    "[TABLE]",
    `| ${normalizedRows[0].join(" | ")} |`,
    `| ${normalizedRows[0].map(() => "---").join(" | ")} |`,
  ];
  for (let r = 1; r < normalizedRows.length; r++) {
    mdLines.push(`| ${normalizedRows[r].join(" | ")} |`);
  }
  mdLines.push("[/TABLE]");
  return mdLines.join("\n");
}

function isValidHex6(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/^#/, "").trim().toUpperCase();
  if (/^[0-9A-F]{6}$/.test(clean) && clean !== "FFFFFF" && clean !== "000000" && clean !== "AUTO") {
    return clean;
  }
  return undefined;
}

export function extractDocxDetails(buffer: Buffer): {
  structuredText: string;
  styleHints: DocxStyleHints;
} {
  const entries = extractZipEntries(buffer);
  const docXml = entries["word/document.xml"]?.toString("utf8") || "";
  if (!docXml) {
    return { structuredText: "", styleHints: {} };
  }

  const bodyMatch = docXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  const bodyXml = bodyMatch ? bodyMatch[1] : docXml;

  // Walk top-level <w:p> and <w:tbl> elements in exact document order
  const blocks: string[] = [];
  const columnPatterns: string[][] = [];
  let cursor = 0;

  while (cursor < bodyXml.length) {
    const nextP = bodyXml.indexOf("<w:p", cursor);
    const nextTbl = bodyXml.indexOf("<w:tbl", cursor);

    if (nextP < 0 && nextTbl < 0) break;

    const pickTable =
      nextTbl >= 0 && (nextP < 0 || nextTbl <= nextP);

    if (pickTable) {
      // Find matching </w:tbl> tracking nesting depth
      let depth = 0;
      const scan = nextTbl;
      let endIdx = -1;
      const tblTagRe = /<\/?w:tbl\b[^>]*>/g;
      tblTagRe.lastIndex = scan;
      let tm: RegExpExecArray | null;
      while ((tm = tblTagRe.exec(bodyXml)) !== null) {
        if (tm[0].startsWith("</")) {
          depth--;
          if (depth <= 0) {
            endIdx = tm.index + tm[0].length;
            break;
          }
        } else if (!tm[0].endsWith("/>")) {
          depth++;
        }
      }
      if (endIdx < 0) endIdx = Math.min(bodyXml.length, nextTbl + 10000);
      const tblXml = bodyXml.slice(nextTbl, endIdx);
      const mdTbl = parseDocxTableMarkdown(tblXml, columnPatterns);
      if (mdTbl) blocks.push(mdTbl);
      cursor = endIdx;
    } else {
      const endP = bodyXml.indexOf("</w:p>", nextP);
      const pEnd = endP >= 0 ? endP + 6 : Math.min(bodyXml.length, nextP + 2000);
      const pXml = bodyXml.slice(nextP, pEnd);
      const line = parseDocxParagraphLine(pXml);
      if (line) blocks.push(line);
      cursor = pEnd;
    }
  }

  // Extract theme, header/footer & table styling hints
  const styleHints: DocxStyleHints = {};
  if (columnPatterns.length > 0) {
    styleHints.tableColumnPatterns = columnPatterns.slice(0, 4);
  }

  const themeXml = entries["word/theme/theme1.xml"]?.toString("utf8") || "";
  const accentMatch = themeXml.match(
    /<a:accent1\b[\s\S]*?<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/i
  );
  const themeAccent = isValidHex6(accentMatch?.[1]);
  if (themeAccent) styleHints.accentHex = themeAccent;

  const fontThemeMatch = themeXml.match(
    /<a:majorFont\b[\s\S]*?<a:latin\b[^>]*\btypeface="([^"]+)"/i
  );
  const fontRunMatch = docXml.match(/<w:rFonts\b[^>]*\bw:ascii="([^"]+)"/i);
  const detectedFont = fontRunMatch?.[1] || fontThemeMatch?.[1];
  if (detectedFont && detectedFont.trim().length > 1) {
    styleHints.fontFamily = detectedFont.trim();
  }

  const shdMatch = docXml.match(/<w:shd\b[^>]*\bw:fill="([0-9A-Fa-f]{6})"/i);
  const tblFill = isValidHex6(shdMatch?.[1]);
  if (tblFill) {
    styleHints.headerBgHex = tblFill;
    if (!styleHints.accentHex) styleHints.accentHex = tblFill;
  }

  if (!styleHints.accentHex) {
    const colorMatch = docXml.match(/<w:color\b[^>]*\bw:val="([0-9A-Fa-f]{6})"/i);
    const runHex = isValidHex6(colorMatch?.[1]);
    if (runHex) styleHints.accentHex = runHex;
  }

  const headerXml = entries["word/header1.xml"]?.toString("utf8") || "";
  if (headerXml) {
    const hTxt = (headerXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [])
      .map((p) => extractParagraphPlainText(p))
      .filter(Boolean)
      .join(" | ");
    if (hTxt) styleHints.headerTagline = hTxt.slice(0, 140);
  }

  const footerXml = entries["word/footer1.xml"]?.toString("utf8") || "";
  if (footerXml) {
    const fTxt = (footerXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [])
      .map((p) => extractParagraphPlainText(p))
      .filter(Boolean)
      .join(" | ");
    if (fTxt) styleHints.footerText = fTxt.slice(0, 140);
  }

  return {
    structuredText: blocks.join("\n\n").slice(0, 24000),
    styleHints,
  };
}

export function extractDocxAsText(buffer: Buffer): string {
  return extractDocxDetails(buffer).structuredText;
}

export function extractPptxAsText(buffer: Buffer): string {
  const entries = extractZipEntries(buffer);
  const slidePaths = Object.keys(entries)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)/i)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)/i)?.[1] || 0);
      return na - nb;
    });

  const slidesOut: string[] = [];
  slidePaths.forEach((path, idx) => {
    const xml = entries[path]?.toString("utf8") || "";
    const textRuns = xml.match(/<a:t\b[^>]*>[\s\S]*?<\/a:t>/g) || [];
    const slideText = textRuns
      .map((t) => stripXmlTags(t).trim())
      .filter(Boolean)
      .join(" ");
    if (slideText) {
      slidesOut.push(`Slide ${idx + 1}: ${slideText}`);
    }
  });
  return slidesOut.join("\n").slice(0, 24000);
}

export function extractOfficeAttachmentDetails(
  filename: string,
  mimeType: string,
  base64Data: string
): { text: string; styleHints?: DocxStyleHints } {
  try {
    const rawB64 = base64Data.replace(/^data:[^;]+;base64,/, "").trim();
    if (!rawB64) return { text: "" };
    const buf = Buffer.from(rawB64, "base64");
    const lowerName = (filename || "").toLowerCase();
    const lowerMime = (mimeType || "").toLowerCase();

    if (
      lowerName.endsWith(".xlsx") ||
      lowerMime.includes("spreadsheetml") ||
      lowerMime.includes("ms-excel")
    ) {
      return { text: extractXlsxAsText(buf) };
    }
    if (
      lowerName.endsWith(".docx") ||
      lowerMime.includes("wordprocessingml")
    ) {
      const details = extractDocxDetails(buf);
      return { text: details.structuredText, styleHints: details.styleHints };
    }
    if (
      lowerName.endsWith(".pptx") ||
      lowerMime.includes("presentationml")
    ) {
      return { text: extractPptxAsText(buf) };
    }
  } catch {
    return { text: "" };
  }
  return { text: "" };
}

export function extractOfficeAttachmentText(
  filename: string,
  mimeType: string,
  base64Data: string
): string {
  return extractOfficeAttachmentDetails(filename, mimeType, base64Data).text;
}
