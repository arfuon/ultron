import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

function buildCmdLauncher(appOrigin: string): string {
  const safeOrigin = /^https?:\/\//i.test(appOrigin)
    ? appOrigin
    : "https://ultron-seven-beta.vercel.app";

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$exeDir = Join-Path $env:LOCALAPPDATA 'ULTRON Desktop'
$exePath = Join-Path $exeDir 'ULTRON-Desktop.exe'
if (-not (Test-Path $exeDir)) { New-Item -ItemType Directory -Path $exeDir -Force | Out-Null }
try {
  Invoke-WebRequest -Uri '${safeOrigin}/downloads/ULTRON-Desktop.exe' -OutFile $exePath -UseBasicParsing -TimeoutSec 20
} catch {}
if (Test-Path $exePath) {
  Start-Process -FilePath $exePath
  exit 0
}
[System.Windows.Forms.MessageBox]::Show('Could not reach ${safeOrigin} to fetch ULTRON-PC-Agent.exe. Please download ULTRON-PC-Agent.exe directly from the ULTRON web app.', 'ULTRON PC Agent', 'OK', 'Warning')
`;

  const encoded = Buffer.from(psScript.trim(), "utf16le").toString("base64");
  return `@echo off\r\ntitle ULTRON PC Control Launcher\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${encoded}\r\nexit /b 0\r\n`;
}

export async function GET(req: NextRequest) {
  const format = (req.nextUrl.searchParams.get("format") || "exe").toLowerCase();

  if (format === "cmd" || format === "bat") {
    const origin = req.nextUrl.origin;
    const scriptText = buildCmdLauncher(origin);
    return new NextResponse(scriptText, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": 'attachment; filename="ULTRON-PC-Agent-Setup.cmd"',
        "Cache-Control": "no-store",
      },
    });
  }

  try {
    const exePath = path.join(
      process.cwd(),
      "public",
      "downloads",
      "ULTRON-Desktop.exe"
    );
    const bytes = await readFile(exePath);
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.microsoft.portable-executable",
        "Content-Disposition": 'attachment; filename="ULTRON-Desktop.exe"',
        "Content-Length": String(bytes.length),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "ULTRON-Desktop.exe package not found on server." },
      { status: 404 }
    );
  }
}
