import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

function toPsBase64(text) {
  return Buffer.from(String(text || ""), "utf8").toString("base64");
}

function runPowerShell(script, timeoutMs = 12000) {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      resolve({
        ok: false,
        stdout: "",
        stderr: "Windows PC Control only runs on a Windows host.",
      });
      return;
    }

    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded],
      { windowsHide: true }
    );

    let stdout = "";
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      try {
        child.kill();
      } catch {
        // Ignore kill error
      }
      resolve({
        ok: false,
        stdout: stdout.trim(),
        stderr: "PC command timed out.",
      });
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        stdout: stdout.trim(),
        stderr: err.message,
      });
    });
    child.on("close", (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    });
  });
}

export function getPcHostAvailability() {
  const isWin = process.platform === "win32";
  const isCloud =
    process.env.VERCEL === "1" ||
    Boolean(process.env.VERCEL_ENV) ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);

  return {
    available: isWin && !isCloud,
    platform: process.platform,
    hostname: os.hostname(),
  };
}

const APP_ALIAS_MAP = {
  chrome: "chrome",
  "google chrome": "chrome",
  edge: "msedge",
  "microsoft edge": "msedge",
  brave: "brave",
  firefox: "firefox",
  vscode: "code",
  "vs code": "code",
  "visual studio code": "code",
  code: "code",
  cursor: "cursor",
  notepad: "notepad",
  calculator: "calc",
  calc: "calc",
  paint: "mspaint",
  mspaint: "mspaint",
  cmd: "cmd",
  "command prompt": "cmd",
  powershell: "powershell",
  terminal: "wt",
  "windows terminal": "wt",
  explorer: "explorer",
  "file explorer": "explorer",
  "my computer": "shell:MyComputerFolder",
  "this pc": "shell:MyComputerFolder",
  computer: "shell:MyComputerFolder",
  "recycle bin": "shell:RecycleBinFolder",
  trash: "shell:RecycleBinFolder",
  "task manager": "taskmgr",
  taskmgr: "taskmgr",
  "device manager": "devmgmt.msc",
  settings: "ms-settings:",
  "bluetooth settings": "ms-settings:bluetooth",
  "wifi settings": "ms-settings:network",
  "network settings": "ms-settings:network",
  "display settings": "ms-settings:display",
  "sound settings": "ms-settings:sound",
  "control panel": "control",
  camera: "microsoft.windows.camera:",
  snipping: "ms-screenclip:",
  "snipping tool": "ms-screenclip:",
  word: "winword",
  "ms word": "winword",
  excel: "excel",
  "ms excel": "excel",
  powerpoint: "powerpnt",
  "ms powerpoint": "powerpnt",
  outlook: "outlook",
  vlc: "vlc",
  obs: "obs64",
  "obs studio": "obs64",
};

const CLOSE_ALIAS_MAP = {
  chrome: "chrome",
  "google chrome": "chrome",
  edge: "msedge",
  brave: "brave",
  firefox: "firefox",
  vscode: "Code",
  "vs code": "Code",
  "visual studio code": "Code",
  code: "Code",
  cursor: "Cursor",
  notepad: "notepad",
  calculator: "CalculatorApp",
  calc: "CalculatorApp",
  word: "WINWORD",
  excel: "EXCEL",
  powerpoint: "POWERPNT",
  spotify: "Spotify",
  whatsapp: "WhatsApp",
  vlc: "vlc",
  discord: "Discord",
  telegram: "Telegram",
  obs: "obs64",
};

const PROTECTED_PROCESSES = new Set([
  "explorer",
  "system",
  "idle",
  "csrss",
  "wininit",
  "lsass",
  "services",
  "svchost",
  "dwm",
  "smss",
  "node",
  "powershell",
  "pwsh",
  "cmd",
  "conhost",
  "winlogon",
]);

const PS_KEYBD_HELPER = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class UltronKeys {
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void Tap(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(25);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
  public static void Chord(byte mod, byte vk) {
    keybd_event(mod, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(20);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(30);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
    keybd_event(mod, 0, 2, UIntPtr.Zero);
  }
}
"@
`;

const PS_VOLUME_COM_HELPER = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f0(); int f1(); int f2(); int f3();
  int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
  int f5();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int f7(); int f8(); int f9();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
  int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int clsCtx, IntPtr activationParams, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f0(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}
public static class UltronAudio {
  static IAudioEndpointVolume Ep() {
    var en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    var g = typeof(IAudioEndpointVolume).GUID;
    IAudioEndpointVolume v; dev.Activate(ref g, 1, IntPtr.Zero, out v);
    return v;
  }
  public static int GetVol() { float f; Ep().GetMasterVolumeLevelScalar(out f); return (int)Math.Round(f * 100); }
  public static bool GetMute() { bool m; Ep().GetMute(out m); return m; }
  public static int SetVol(int pct) {
    pct = Math.Max(0, Math.Min(100, pct));
    var ep = Ep();
    ep.SetMute(false, Guid.Empty);
    ep.SetMasterVolumeLevelScalar(pct / 100.0f, Guid.Empty);
    return GetVol();
  }
  public static bool SetMute(bool m) { Ep().SetMute(m, Guid.Empty); return GetMute(); }
}
"@
`;

export async function executePcControl(spec) {
  const host = getPcHostAvailability();
  if (!host.available) {
    return {
      ok: false,
      needsLocalAgent: true,
      message:
        "PC Desktop Control tabhi chalega jab ULTRON aapke Windows PC par local server (`npm run dev`) ya `npm run pc-agent` ke through connected ho.",
    };
  }

  const kind = String(spec?.kind || "").trim();
  const target = String(spec?.target || "").trim().slice(0, 300);
  const value = String(spec?.value || "").trim().slice(0, 1500);
  const num =
    typeof spec?.numericValue === "number" && Number.isFinite(spec.numericValue)
      ? Math.round(spec.numericValue)
      : undefined;

  if (kind === "open_app") {
    const rawName = (target || value || "explorer").trim();
    const lower = rawName.toLowerCase();
    const alias = APP_ALIAS_MAP[lower] || "";
    const nameB64 = toPsBase64(rawName);
    const aliasB64 = toPsBase64(alias);

    const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class UltronFocus {
  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
}
"@
[UltronFocus]::AllowSetForegroundWindow(-1) | Out-Null
$rawName = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${nameB64}'))
$alias = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${aliasB64}'))
$opened = $false
$proc = $null
if ($alias -like "shell:*") {
  try {
    $proc = Start-Process -FilePath "explorer.exe" -ArgumentList $alias -PassThru -ErrorAction Stop
    $opened = $true
  } catch {}
} elseif ($alias -ne "") {
  try {
    $proc = Start-Process -FilePath $alias -PassThru -ErrorAction Stop
    $opened = $true
  } catch {}
}
if (-not $opened) {
  try {
    $app = Get-StartApps | Where-Object { $_.Name -like "*$rawName*" } | Select-Object -First 1
    if ($app -and $app.AppID) {
      $proc = Start-Process -FilePath "explorer.exe" -ArgumentList ("shell:AppsFolder\\" + $app.AppID) -PassThru -ErrorAction Stop
      $opened = $true
    }
  } catch {}
}
if (-not $opened) {
  try {
    $proc = Start-Process -FilePath $rawName -PassThru -ErrorAction Stop
    $opened = $true
  } catch {}
}
if ($opened) {
  Start-Sleep -Milliseconds 320
  if ($proc -and $proc.MainWindowHandle -ne 0) {
    [UltronFocus]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
    [UltronFocus]::BringWindowToTop($proc.MainWindowHandle) | Out-Null
    [UltronFocus]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
  } else {
    $hint = if ($alias -like "shell:*") { "explorer" } elseif ($alias -ne "") { $alias } else { $rawName }
    $cand = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName -like "*$hint*" -or $_.MainWindowTitle -like "*$rawName*" -or $_.MainWindowTitle -like "*This PC*") } | Select-Object -Last 1
    if ($cand) {
      [UltronFocus]::ShowWindow($cand.MainWindowHandle, 9) | Out-Null
      [UltronFocus]::BringWindowToTop($cand.MainWindowHandle) | Out-Null
      [UltronFocus]::SetForegroundWindow($cand.MainWindowHandle) | Out-Null
    }
  }
  Write-Output "OPENED:$rawName"
} else { Write-Error "App not found: $rawName"; exit 1 }
`;
    const res = await runPowerShell(script, 10000);
    return res.ok
      ? { ok: true, message: `PC par ${rawName} open kar diya hai, Boss!` }
      : { ok: false, message: `PC par "${rawName}" launch nahi ho paaya (${res.stderr || "not installed"}).` };
  }

  if (kind === "close_app") {
    const rawName = (target || value || "").trim();
    const lower = rawName.toLowerCase();
    const procGuess = (CLOSE_ALIAS_MAP[lower] || rawName).replace(/\.exe$/i, "");
    if (!procGuess || PROTECTED_PROCESSES.has(procGuess.toLowerCase())) {
      return {
        ok: false,
        message: `Safety ke liye system process "${rawName || "unknown"}" close nahi kar sakti, Boss.`,
      };
    }
    const b64 = toPsBase64(procGuess);
    const script = `
$name = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
$procs = Get-Process | Where-Object { $_.ProcessName -eq $name -or $_.ProcessName -like "*$name*" -or $_.MainWindowTitle -like "*$name*" }
if (-not $procs) { Write-Error "No matching running app"; exit 1 }
$closed = 0
foreach ($p in $procs) {
  if ($p.MainWindowHandle -ne 0) {
    $null = $p.CloseMainWindow()
    $closed++
  }
}
if ($closed -eq 0) {
  foreach ($p in $procs) {
    Stop-Process -Id $p.Id -ErrorAction SilentlyContinue
    $closed++
  }
}
Write-Output "CLOSED:$closed"
`;
    const res = await runPowerShell(script, 8000);
    return res.ok
      ? { ok: true, message: `PC par ${rawName} close kar diya hai, Boss!` }
      : { ok: false, message: `PC par "${rawName}" abhi running nahi mila, Boss.` };
  }

  if (kind === "open_folder") {
    const raw = (target || value || "downloads").trim();
    const b64 = toPsBase64(raw);
    const script = `
$q = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')).ToLower().Trim()
$targetPath = ""
switch -Regex ($q) {
  "^(downloads?|download)$" { $targetPath = Join-Path $env:USERPROFILE "Downloads" }
  "^(documents?|docs)$" { $targetPath = [Environment]::GetFolderPath("MyDocuments") }
  "^(desktop)$" { $targetPath = [Environment]::GetFolderPath("Desktop") }
  "^(pictures?|photos?|images?)$" { $targetPath = [Environment]::GetFolderPath("MyPictures") }
  "^(screenshots?)$" { $targetPath = Join-Path ([Environment]::GetFolderPath("MyPictures")) "Screenshots" }
  "^(music)$" { $targetPath = [Environment]::GetFolderPath("MyMusic") }
  "^(videos?)$" { $targetPath = [Environment]::GetFolderPath("MyVideos") }
  "^(home|profile|user)$" { $targetPath = $env:USERPROFILE }
  "^([a-z]):?(\\s*drive)?$" { $targetPath = ($matches[1].ToUpper() + ":\\") }
  default {
    $cand1 = Join-Path $env:USERPROFILE $q
    if (Test-Path $cand1) { $targetPath = $cand1 }
    elseif (Test-Path $q) { $targetPath = $q }
  }
}
if ($targetPath -and (Test-Path $targetPath)) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class UltronExpFocus {
  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
}
"@
  [UltronExpFocus]::AllowSetForegroundWindow(-1) | Out-Null
  Start-Process "explorer.exe" -ArgumentList ('"' + $targetPath + '"')
  Start-Sleep -Milliseconds 350
  $leaf = Split-Path $targetPath -Leaf
  $exp = Get-Process explorer -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -like "*$leaf*" -or $_.MainWindowTitle -ne "") } | Select-Object -Last 1
  if ($exp) {
    [UltronExpFocus]::ShowWindow($exp.MainWindowHandle, 9) | Out-Null
    [UltronExpFocus]::BringWindowToTop($exp.MainWindowHandle) | Out-Null
    [UltronExpFocus]::SetForegroundWindow($exp.MainWindowHandle) | Out-Null
  }
  Write-Output $targetPath
} else {
  Write-Error "Folder not found: $q"
  exit 1
}
`;
    const res = await runPowerShell(script, 8000);
    return res.ok
      ? { ok: true, message: `PC par folder khol diya hai (${res.stdout}), Boss!` }
      : { ok: false, message: `PC par "${raw}" folder nahi mila, Boss.` };
  }

  if (kind === "volume") {
    const mode = (value || target || "up").toLowerCase();
    const targetPct = typeof num === "number" ? Math.max(0, Math.min(100, num)) : -1;
    const script = `
${PS_VOLUME_COM_HELPER}
$mode = '${mode.replace(/[^a-z_]/g, "")}'
$pct = ${targetPct}
if ($pct -ge 0) {
  $v = [UltronAudio]::SetVol($pct)
  Write-Output "Volume set to $v%"
} elseif ($mode -match "unmute") {
  $null = [UltronAudio]::SetMute($false)
  $v = [UltronAudio]::GetVol()
  Write-Output "Volume unmuted ($v%)"
} elseif ($mode -match "mute") {
  $curM = [UltronAudio]::GetMute()
  $newM = [UltronAudio]::SetMute(-not $curM)
  Write-Output ($(if ($newM) { "PC audio muted" } else { "PC audio unmuted" }))
} elseif ($mode -match "down|kam|low|slow|decrease") {
  $cur = [UltronAudio]::GetVol()
  $v = [UltronAudio]::SetVol($cur - 12)
  Write-Output "Volume lowered to $v%"
} else {
  $cur = [UltronAudio]::GetVol()
  $v = [UltronAudio]::SetVol($cur + 12)
  Write-Output "Volume raised to $v%"
}
`;
    const res = await runPowerShell(script, 8000);
    return res.ok
      ? { ok: true, message: `${res.stdout || "PC volume updated"}, Boss!` }
      : { ok: false, message: `PC volume adjust nahi ho paaya: ${res.stderr}` };
  }

  if (kind === "brightness") {
    const mode = (value || target || "up").toLowerCase();
    const targetPct = typeof num === "number" ? Math.max(5, Math.min(100, num)) : -1;
    const script = `
$curObj = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
$meth = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1
$cur = [int]$curObj.CurrentBrightness
$next = $cur
$pct = ${targetPct}
if ($pct -ge 0) { $next = $pct }
elseif ('${mode.replace(/[^a-z_]/g, "")}' -match "down|kam|low|dim") { $next = [Math]::Max(5, $cur - 15) }
else { $next = [Math]::Min(100, $cur + 15) }
$meth.WmiSetBrightness(1, $next) | Out-Null
Write-Output "Brightness set to $next%"
`;
    const res = await runPowerShell(script, 8000);
    return res.ok
      ? { ok: true, message: `${res.stdout || "PC brightness updated"}, Boss!` }
      : { ok: false, message: "Monitor WMI brightness support nahi mila (laptop display par kaam karta hai)." };
  }

  if (kind === "media") {
    const mode = (value || target || "play_pause").toLowerCase();
    let vk = "0xB3";
    let label = "Play/Pause toggled";
    if (mode.includes("next")) {
      vk = "0xB0";
      label = "Skipped to next track";
    } else if (mode.includes("prev")) {
      vk = "0xB1";
      label = "Switched to previous track";
    } else if (mode.includes("stop")) {
      vk = "0xB2";
      label = "Media stopped";
    }
    const script = `
${PS_KEYBD_HELPER}
[UltronKeys]::Tap(${vk})
Write-Output "${label}"
`;
    const res = await runPowerShell(script, 6000);
    return res.ok
      ? { ok: true, message: `PC par ${label}, Boss!` }
      : { ok: false, message: `PC media control error: ${res.stderr}` };
  }

  if (kind === "window") {
    const op = (value || target || "minimize_all").toLowerCase();
    let body = `[UltronKeys]::Chord(0x5B, 0x44)`; // Win+D
    let label = "Desktop shown / all windows minimized";
    if (op.includes("switch") || op.includes("alt_tab")) {
      body = `[UltronKeys]::Chord(0x12, 0x09)`; // Alt+Tab
      label = "Switched active window";
    } else if (op.includes("close_tab")) {
      body = `[UltronKeys]::Chord(0x11, 0x57)`; // Ctrl+W
      label = "Closed current browser tab";
    } else if (op.includes("new_tab")) {
      body = `[UltronKeys]::Chord(0x11, 0x54)`; // Ctrl+T
      label = "Opened new browser tab";
    } else if (op.includes("close")) {
      body = `[UltronKeys]::Chord(0x12, 0x73)`; // Alt+F4
      label = "Closed active window";
    } else if (op.includes("maximize")) {
      body = `[UltronKeys]::Chord(0x5B, 0x26)`; // Win+Up
      label = "Maximized active window";
    } else if (op.includes("minimize_win") || op === "minimize") {
      body = `[UltronKeys]::Chord(0x5B, 0x28)`; // Win+Down
      label = "Minimized active window";
    } else if (op.includes("snap_left")) {
      body = `[UltronKeys]::Chord(0x5B, 0x25)`;
      label = "Snapped window left";
    } else if (op.includes("snap_right")) {
      body = `[UltronKeys]::Chord(0x5B, 0x27)`;
      label = "Snapped window right";
    } else if (op.includes("scroll_down")) {
      body = `[UltronKeys]::Tap(0x22)`; // PgDn
      label = "Scrolled down";
    } else if (op.includes("scroll_up")) {
      body = `[UltronKeys]::Tap(0x21)`; // PgUp
      label = "Scrolled up";
    } else if (op.includes("copy")) {
      body = `[UltronKeys]::Chord(0x11, 0x43)`;
      label = "Copied selection (Ctrl+C)";
    } else if (op.includes("paste")) {
      body = `[UltronKeys]::Chord(0x11, 0x56)`;
      label = "Pasted clipboard (Ctrl+V)";
    } else if (op.includes("undo")) {
      body = `[UltronKeys]::Chord(0x11, 0x5A)`;
      label = "Undid last action (Ctrl+Z)";
    } else if (op.includes("save")) {
      body = `[UltronKeys]::Chord(0x11, 0x53)`;
      label = "Saved active file (Ctrl+S)";
    } else if (op.includes("enter")) {
      body = `[UltronKeys]::Tap(0x0D)`;
      label = "Pressed Enter";
    } else if (op.includes("escape")) {
      body = `[UltronKeys]::Tap(0x1B)`;
      label = "Pressed Escape";
    }

    const script = `
${PS_KEYBD_HELPER}
${body}
Write-Output "${label}"
`;
    const res = await runPowerShell(script, 6000);
    return res.ok
      ? { ok: true, message: `${label}, Boss!` }
      : { ok: false, message: `Window command failed: ${res.stderr}` };
  }

  if (kind === "type_text") {
    const textToType = (value || target || "").trim();
    if (!textToType) {
      return { ok: false, message: "Kya type karna hai PC par, Boss?" };
    }
    const b64 = toPsBase64(textToType);
    const script = `
Add-Type -AssemblyName System.Windows.Forms
${PS_KEYBD_HELPER}
$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
[System.Windows.Forms.Clipboard]::SetText($txt)
Start-Sleep -Milliseconds 60
[UltronKeys]::Chord(0x11, 0x56)
Write-Output "TYPED"
`;
    const res = await runPowerShell(script, 8000);
    return res.ok
      ? { ok: true, message: `PC par active window mein "${textToType.slice(0, 60)}" type kar diya hai, Boss!` }
      : { ok: false, message: `Typing failed: ${res.stderr}` };
  }

  if (kind === "screenshot") {
    const shotsDir = path.join(os.homedir(), "Pictures", "Screenshots");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const outFile = path.join(shotsDir, `ULTRON_${stamp}.png`);
    const outB64 = toPsBase64(outFile);
    const dirB64 = toPsBase64(shotsDir);

    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$dir = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${dirB64}'))
$out = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${outB64}'))
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output $out
`;
    const res = await runPowerShell(script, 10000);
    return res.ok
      ? {
          ok: true,
          message: `PC screenshot save ho gaya hai: ${res.stdout}`,
          data: { path: res.stdout },
        }
      : { ok: false, message: `Screenshot fail hua: ${res.stderr}` };
  }

  if (kind === "lock") {
    const res = await runPowerShell(
      `Start-Process "rundll32.exe" -ArgumentList "user32.dll,LockWorkStation"`,
      5000
    );
    return res.ok
      ? { ok: true, message: "PC screen lock kar diya hai, Boss!" }
      : { ok: false, message: `PC lock fail hua: ${res.stderr}` };
  }

  if (kind === "sleep") {
    const res = await runPowerShell(
      `Start-Process "powershell.exe" -ArgumentList "-NoProfile -WindowStyle Hidden -Command Start-Sleep -Seconds 1; rundll32.exe powrprof.dll,SetSuspendState 0,1,0" -WindowStyle Hidden`,
      5000
    );
    return res.ok
      ? { ok: true, message: "PC sleep mode mein ja raha hai, Boss!" }
      : { ok: false, message: `Sleep mode command failed: ${res.stderr}` };
  }

  if (kind === "system_stats") {
    const totalGb = Number((os.totalmem() / (1024 ** 3)).toFixed(1));
    const usedGb = Number(((os.totalmem() - os.freemem()) / (1024 ** 3)).toFixed(1));
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class UltronWinTitle {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  public static string Active() {
    var sb = new StringBuilder(256);
    var h = GetForegroundWindow();
    if (h == IntPtr.Zero) return "";
    GetWindowText(h, sb, 256);
    return sb.ToString();
  }
}
"@
$cpu = 0
try {
  $cpuVal = (Get-CimInstance Win32_Processor -ErrorAction Stop | Measure-Object -Property LoadPercentage -Average).Average
  if ($null -ne $cpuVal) { $cpu = [Math]::Round($cpuVal) }
} catch {}
$ps = [System.Windows.Forms.SystemInformation]::PowerStatus
$batTxt = if ($ps.BatteryChargeStatus -band [System.Windows.Forms.BatteryChargeStatus]::NoSystemBattery) {
  "AC/Desktop"
} else {
  $pct = [Math]::Round($ps.BatteryLifePercent * 100)
  $chg = if ($ps.PowerLineStatus -eq [System.Windows.Forms.PowerLineStatus]::Online) { " (Charging)" } else { "" }
  "$pct%$chg"
}
$active = [UltronWinTitle]::Active()
@{ cpu = $cpu; battery = $batTxt; activeWindow = $active } | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(script, 10000);
    let cpu = 0;
    let battery = "N/A";
    let activeWindow = "";
    if (res.ok && res.stdout) {
      try {
        const parsed = JSON.parse(res.stdout);
        cpu = Number(parsed.cpu || 0);
        battery = String(parsed.battery || "N/A");
        activeWindow = String(parsed.activeWindow || "");
      } catch {
        // Ignore parse fallback
      }
    }
    const summary = `PC Live Status — CPU: ${cpu}% | RAM: ${usedGb}/${totalGb} GB | Battery: ${battery}${
      activeWindow ? ` | Active Window: "${activeWindow}"` : ""
    }`;
    return {
      ok: true,
      message: summary,
      data: { cpu, usedRamGb: usedGb, totalRamGb: totalGb, battery, activeWindow },
    };
  }

  if (kind === "list_windows") {
    const script = `
$wins = Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } | Select-Object -First 12 @{N='app';E={$_.ProcessName}}, @{N='title';E={$_.MainWindowTitle}}
if (-not $wins) { Write-Output "[]"; exit 0 }
$wins | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(script, 8000);
    if (!res.ok) {
      return { ok: false, message: `Open windows check nahi ho paaye: ${res.stderr}` };
    }
    if (!res.stdout || res.stdout === "[]") {
      return { ok: true, message: "PC par abhi koi visible app window open nahi hai, Boss." };
    }
    try {
      const raw = JSON.parse(res.stdout);
      const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
      if (list.length === 0) {
        return { ok: true, message: "PC par abhi koi visible app window open nahi hai, Boss." };
      }
      const formatted = list
        .map((w, i) => `${i + 1}. ${w.app} (${String(w.title || "").slice(0, 48)})`)
        .join(" | ");
      return {
        ok: true,
        message: `PC par abhi yeh open hai: ${formatted}`,
        data: { windows: list },
      };
    } catch {
      return { ok: true, message: res.stdout };
    }
  }

  if (kind === "find_file") {
    const q = (target || value || "").trim();
    if (!q) {
      return { ok: false, message: "Kaunsi file dhundhni hai PC par, Boss?" };
    }
    const b64 = toPsBase64(q);
    const shouldOpen = String(value || "").toLowerCase() === "open" ? "$true" : "$false";
    const script = `
$q = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
$roots = @(
  (Join-Path $env:USERPROFILE "Desktop"),
  ([Environment]::GetFolderPath("MyDocuments")),
  (Join-Path $env:USERPROFILE "Downloads")
) | Where-Object { Test-Path $_ }
$hits = @()
foreach ($r in $roots) {
  $found = Get-ChildItem -Path $r -Filter "*$q*" -Depth 3 -ErrorAction SilentlyContinue | Select-Object -First 4 FullName
  if ($found) { $hits += $found.FullName }
}
$hits = $hits | Select-Object -Unique -First 6
if ($hits.Count -eq 0) { Write-Output "NONE"; exit 0 }
if (${shouldOpen}) {
  Start-Process -FilePath $hits[0]
}
$hits | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(script, 10000);
    if (!res.ok) {
      return { ok: false, message: `File search fail hua: ${res.stderr}` };
    }
    if (res.stdout === "NONE" || !res.stdout) {
      return {
        ok: true,
        message: `Desktop, Documents aur Downloads mein "${q}" naam ki file nahi mili, Boss.`,
      };
    }
    try {
      const raw = JSON.parse(res.stdout);
      const list = Array.isArray(raw) ? raw : [raw];
      return {
        ok: true,
        message: `${shouldOpen === "$true" ? "Open kar diya" : "PC par files mili"}: ${list
          .slice(0, 4)
          .join(" | ")}`,
        data: { files: list },
      };
    } catch {
      return { ok: true, message: res.stdout };
    }
  }

  return { ok: false, message: `Unsupported PC action: ${kind}` };
}
