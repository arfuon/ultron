"use client";

import React, { useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Maximize2,
  Minimize2,
  Monitor,
  Smartphone,
} from "lucide-react";
import type { UiDesignSpec } from "@/lib/types";

interface Props {
  design: UiDesignSpec;
}

export function UiDesignPreviewCard({ design }: Props) {
  const [viewport, setViewport] = useState<"mobile" | "desktop">(
    design.viewport === "mobile" ? "mobile" : "desktop"
  );
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(design.htmlCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadHtml = () => {
    const slug =
      design.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "technowiz-ui";
    const blob = new Blob([design.htmlCode], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const studioBody = (
    <div
      className={`rounded-xl border border-purple-500/35 bg-zinc-950 overflow-hidden flex flex-col ${
        expanded ? "h-full" : ""
      }`}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-b border-zinc-800 bg-black/90">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono border border-purple-400/40 bg-purple-500/15 text-purple-200">
              UI/UX STUDIO
            </span>
            <span className="text-xs sm:text-sm font-semibold text-white truncate">
              {design.title}
            </span>
          </div>
          {design.summary && (
            <p className="text-[11px] text-zinc-400 truncate mt-0.5">
              {design.summary}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
          <button
            type="button"
            onClick={() => setTab("preview")}
            className={`px-2 py-1 rounded-lg border cursor-pointer flex items-center gap-1 ${
              tab === "preview"
                ? "border-purple-400/60 bg-purple-500/15 text-purple-100"
                : "border-zinc-800 text-zinc-400"
            }`}
          >
            <Eye className="w-3 h-3" />
            Preview
          </button>
          <button
            type="button"
            onClick={() => setTab("code")}
            className={`px-2 py-1 rounded-lg border cursor-pointer flex items-center gap-1 ${
              tab === "code"
                ? "border-purple-400/60 bg-purple-500/15 text-purple-100"
                : "border-zinc-800 text-zinc-400"
            }`}
          >
            <Code2 className="w-3 h-3" />
            HTML
          </button>

          {tab === "preview" && (
            <>
              <button
                type="button"
                onClick={() => setViewport("mobile")}
                aria-label="Mobile viewport"
                className={`p-1.5 rounded-lg border cursor-pointer ${
                  viewport === "mobile"
                    ? "border-[#00e5ff]/60 bg-[#00e5ff]/15 text-cyan-100"
                    : "border-zinc-800 text-zinc-400"
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport("desktop")}
                aria-label="Desktop viewport"
                className={`p-1.5 rounded-lg border cursor-pointer ${
                  viewport === "desktop"
                    ? "border-[#00e5ff]/60 bg-[#00e5ff]/15 text-cyan-100"
                    : "border-zinc-800 text-zinc-400"
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="px-2 py-1 rounded-lg border border-zinc-700 hover:border-purple-400/50 text-zinc-200 cursor-pointer flex items-center gap-1"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                Copy
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadHtml}
            className="px-2 py-1 rounded-lg border border-zinc-700 hover:border-[#00e5ff]/50 text-zinc-200 cursor-pointer flex items-center gap-1"
          >
            <Download className="w-3 h-3" />
            .html
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label="Toggle fullscreen studio"
            className="p-1.5 rounded-lg border border-zinc-700 hover:border-purple-400/60 text-zinc-200 cursor-pointer"
          >
            {expanded ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Body */}
      {tab === "preview" ? (
        <div
          className={`w-full bg-zinc-900/80 flex justify-center p-2 sm:p-3 overflow-auto ${
            expanded ? "flex-1" : "h-[420px]"
          }`}
        >
          <iframe
            title={design.title}
            srcDoc={design.htmlCode}
            sandbox="allow-scripts allow-forms"
            className={`bg-white rounded-xl border border-zinc-700 shadow-xl transition-all ${
              viewport === "mobile"
                ? "w-[375px] max-w-full h-full"
                : "w-full h-full"
            }`}
          />
        </div>
      ) : (
        <pre
          className={`p-3 text-[11px] font-mono text-cyan-100 bg-black overflow-auto ${
            expanded ? "flex-1" : "h-[360px]"
          }`}
        >
          {design.htmlCode}
        </pre>
      )}
    </div>
  );

  if (expanded) {
    return (
      <div className="fixed inset-0 z-50 bg-black/95 p-3 sm:p-6 flex flex-col">
        {studioBody}
      </div>
    );
  }

  return <div className="mt-3">{studioBody}</div>;
}
