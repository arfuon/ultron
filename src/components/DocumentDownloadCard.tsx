"use client";

import React, { useState } from "react";
import { CheckCircle2, Download, FileSpreadsheet, FileText, Loader2, Presentation } from "lucide-react";
import {
  isAndroidApkRuntime,
  openExternalFileUrl,
  saveNativeDocumentFile,
} from "@/lib/native-bridge";
import type { DocumentDraftSpec } from "@/lib/types";

interface Props {
  doc: DocumentDraftSpec;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function DocumentDownloadCard({ doc }: Props) {
  const [downloading, setDownloading] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const formatMeta =
    doc.format === "pptx"
      ? {
          badge: "POWERPOINT (.PPTX)",
          color: "border-amber-400/40 bg-amber-500/10 text-amber-200",
          Icon: Presentation,
        }
      : doc.format === "docx"
        ? {
            badge: "WORD (.DOCX)",
            color: "border-sky-400/40 bg-sky-500/10 text-sky-200",
            Icon: FileSpreadsheet,
          }
        : {
            badge: "PDF DOCUMENT",
            color: "border-[#ff3046]/45 bg-[#ff3046]/10 text-red-200",
            Icon: FileText,
          };

  const Icon = formatMeta.Icon;

  const handleDownload = async () => {
    setError(null);
    setSavedPath(null);
    setDownloading(true);
    try {
      const resp = await fetch("/api/documents/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(doc),
      });

      if (!resp.ok) {
        const j = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error || `Export failed (${resp.status})`);
      }

      const filename = doc.filename || `ultron-document.${doc.format}`;
      const mimeType =
        resp.headers.get("content-type") ||
        (doc.format === "docx"
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : doc.format === "pptx"
            ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            : "application/pdf");

      // On Android APK WebView, <a download href="blob:..."> is ignored by WebView.
      // Save directly via native MediaStore.Downloads (works for any size doc) with URL fallback!
      if (isAndroidApkRuntime()) {
        const buf = await resp.arrayBuffer();
        const base64Data = arrayBufferToBase64(buf);
        const nativeSave = await saveNativeDocumentFile({
          filename,
          mimeType,
          base64Data,
        });
        if (nativeSave?.saved) {
          setSavedPath(nativeSave.location || `Downloads/ULTRON/${filename}`);
          setDownloading(false);
          return;
        }
        if (doc.downloadToken) {
          const openedNatively = await openExternalFileUrl(
            `/api/documents/generate?token=${encodeURIComponent(doc.downloadToken)}`
          );
          if (openedNatively) {
            setDownloading(false);
            return;
          }
        }
        throw new Error(nativeSave?.error || "Could not save file to device Downloads.");
      }

      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-zinc-800 bg-black/85 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono text-[10px] ${formatMeta.color}`}
            >
              <Icon className="w-3 h-3" />
              {formatMeta.badge}
            </span>
            <span className="font-mono text-[10px] text-zinc-500">
              {doc.sections.length}{" "}
              {doc.format === "pptx" ? "slides" : "sections"}
            </span>
          </div>
          <div className="text-sm font-semibold text-white truncate">
            {doc.title}
          </div>
          {doc.subtitle && (
            <div className="text-xs text-zinc-400 line-clamp-2">
              {doc.subtitle}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={downloading}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 border border-[#00e5ff]/45 text-cyan-100 text-[11px] font-mono cursor-pointer disabled:opacity-50 shrink-0"
        >
          {downloading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Building...
            </>
          ) : (
            <>
              <Download className="w-3.5 h-3.5" />
              Download .{doc.format}
            </>
          )}
        </button>
      </div>

      {savedPath && (
        <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-200 bg-emerald-500/10 border border-emerald-500/35 rounded-lg px-2.5 py-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
          <span className="truncate">Saved: {savedPath}</span>
        </div>
      )}

      {error && (
        <div className="text-[11px] font-mono text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-1.5">
          {error}
        </div>
      )}
    </div>
  );
}
