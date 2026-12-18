using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Management;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;
using Microsoft.Win32;

namespace UltronPcAgent
{
    internal static class NativeWin32
    {
        public const int MOD_ALT = 0x0001;
        public const int MOD_CONTROL = 0x0002;
        public const int WM_HOTKEY = 0x0312;

        public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP = 0x0004;
        public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        public const uint MOUSEEVENTF_RIGHTUP = 0x0010;

        [DllImport("user32.dll")]
        public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

        [DllImport("user32.dll")]
        public static extern bool SetCursorPos(int x, int y);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out Point lpPoint);

        [DllImport("user32.dll")]
        public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool AllowSetForegroundWindow(int dwProcessId);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("user32.dll")]
        public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll")]
        public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        [DllImport("user32.dll")]
        public static extern bool LockWorkStation();

        [DllImport("powrprof.dll", SetLastError = true)]
        public static extern bool SetSuspendState(bool hibernate, bool forceCritical, bool disableWakeEvent);

        [StructLayout(LayoutKind.Sequential)]
        public struct MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

        [DllImport("winmm.dll", CharSet = CharSet.Unicode)]
        public static extern int mciSendString(string command, StringBuilder buffer, int bufferSize, IntPtr hwndCallback);

        [StructLayout(LayoutKind.Sequential)]
        public struct WAVEFORMATEX
        {
            public ushort wFormatTag;
            public ushort nChannels;
            public uint nSamplesPerSec;
            public uint nAvgBytesPerSec;
            public ushort nBlockAlign;
            public ushort wBitsPerSample;
            public ushort cbSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct WAVEHDR
        {
            public IntPtr lpData;
            public uint dwBufferLength;
            public uint dwBytesRecorded;
            public IntPtr dwUser;
            public uint dwFlags;
            public uint dwLoops;
            public IntPtr lpNext;
            public IntPtr reserved;
        }

        [DllImport("winmm.dll")]
        public static extern uint waveInGetNumDevs();

        [DllImport("winmm.dll")]
        public static extern int waveInOpen(out IntPtr hWaveIn, uint uDeviceID, ref WAVEFORMATEX lpFormat, IntPtr dwCallback, IntPtr dwInstance, uint dwFlags);

        [DllImport("winmm.dll")]
        public static extern int waveInPrepareHeader(IntPtr hWaveIn, IntPtr lpWaveHdr, int uSize);

        [DllImport("winmm.dll")]
        public static extern int waveInUnprepareHeader(IntPtr hWaveIn, IntPtr lpWaveHdr, int uSize);

        [DllImport("winmm.dll")]
        public static extern int waveInAddBuffer(IntPtr hWaveIn, IntPtr lpWaveHdr, int uSize);

        [DllImport("winmm.dll")]
        public static extern int waveInStart(IntPtr hWaveIn);

        [DllImport("winmm.dll")]
        public static extern int waveInStop(IntPtr hWaveIn);

        [DllImport("winmm.dll")]
        public static extern int waveInReset(IntPtr hWaveIn);

        [DllImport("winmm.dll")]
        public static extern int waveInClose(IntPtr hWaveIn);

        public static volatile bool AbortRequested = false;

        public static void ForceForegroundWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return;
            try
            {
                AllowSetForegroundWindow(-1);
                IntPtr fg = GetForegroundWindow();
                uint fgPid;
                uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
                uint curThread = GetCurrentThreadId();
                if (fgThread != 0 && fgThread != curThread)
                {
                    AttachThreadInput(curThread, fgThread, true);
                }
                ShowWindow(hWnd, 9);
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
                if (fgThread != 0 && fgThread != curThread)
                {
                    AttachThreadInput(curThread, fgThread, false);
                }
            }
            catch { }
        }

        public static void TapKey(byte vk)
        {
            keybd_event(vk, 0, 0, UIntPtr.Zero);
            Thread.Sleep(25);
            keybd_event(vk, 0, 2, UIntPtr.Zero);
        }

        public static void ChordKeys(byte mod, byte vk)
        {
            keybd_event(mod, 0, 0, UIntPtr.Zero);
            Thread.Sleep(20);
            keybd_event(vk, 0, 0, UIntPtr.Zero);
            Thread.Sleep(30);
            keybd_event(vk, 0, 2, UIntPtr.Zero);
            keybd_event(mod, 0, 2, UIntPtr.Zero);
        }

        public static void MultiKeyCombo(List<byte> mods, byte mainVk)
        {
            for (int i = 0; i < mods.Count; i++)
            {
                keybd_event(mods[i], 0, 0, UIntPtr.Zero);
                Thread.Sleep(15);
            }
            keybd_event(mainVk, 0, 0, UIntPtr.Zero);
            Thread.Sleep(30);
            keybd_event(mainVk, 0, 2, UIntPtr.Zero);
            for (int i = mods.Count - 1; i >= 0; i--)
            {
                keybd_event(mods[i], 0, 2, UIntPtr.Zero);
                Thread.Sleep(15);
            }
        }

        public static void SmoothMove(int targetX, int targetY)
        {
            Point start;
            GetCursorPos(out start);
            int steps = 12;
            for (int i = 1; i <= steps; i++)
            {
                if (AbortRequested) return;
                double t = (double)i / steps;
                double ease = 1.0 - Math.Pow(1.0 - t, 2.0);
                int nx = (int)Math.Round(start.X + (targetX - start.X) * ease);
                int ny = (int)Math.Round(start.Y + (targetY - start.Y) * ease);
                SetCursorPos(nx, ny);
                Thread.Sleep(12);
            }
            SetCursorPos(targetX, targetY);
        }

        public static string GetActiveWindowTitle()
        {
            StringBuilder sb = new StringBuilder(256);
            IntPtr h = GetForegroundWindow();
            if (h == IntPtr.Zero) return "";
            GetWindowText(h, sb, 256);
            return sb.ToString();
        }
    }

    internal static class EndpointAudio
    {
        [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioEndpointVolume
        {
            int f0(); int f1(); int f2(); int f3();
            int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
            int f5();
            int GetMasterVolumeLevelScalar(out float pfLevel);
            int f7(); int f8(); int f9();
            int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
            int GetMute(out bool pbMute);
        }

        [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            int Activate(ref Guid id, int clsCtx, IntPtr activationParams, out IAudioEndpointVolume aev);
        }

        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            int f0();
            int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
        }

        [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        private class MMDeviceEnumeratorCom { }

        private static IAudioEndpointVolume GetEndpoint()
        {
            IMMDeviceEnumerator en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
            IMMDevice dev;
            en.GetDefaultAudioEndpoint(0, 1, out dev);
            Guid g = typeof(IAudioEndpointVolume).GUID;
            IAudioEndpointVolume ep;
            dev.Activate(ref g, 1, IntPtr.Zero, out ep);
            return ep;
        }

        public static int GetVolume()
        {
            float lvl;
            GetEndpoint().GetMasterVolumeLevelScalar(out lvl);
            return (int)Math.Round(lvl * 100);
        }

        public static bool GetMute()
        {
            bool m;
            GetEndpoint().GetMute(out m);
            return m;
        }

        public static int SetVolume(int pct)
        {
            if (pct < 0) pct = 0;
            if (pct > 100) pct = 100;
            IAudioEndpointVolume ep = GetEndpoint();
            ep.SetMute(false, Guid.Empty);
            ep.SetMasterVolumeLevelScalar(pct / 100.0f, Guid.Empty);
            return GetVolume();
        }

        public static bool SetMute(bool m)
        {
            GetEndpoint().SetMute(m, Guid.Empty);
            return GetMute();
        }
    }

    internal sealed class OverlayHudForm : Form
    {
        private static OverlayHudForm _instance;
        private Rectangle _targetRect = Rectangle.Empty;
        private bool _hasTarget = false;
        private bool _isRing = true;
        private string _label = "";
        private string _pillText = "";
        private double _phase = 0.0;
        private double _slideProgress = 0.0;
        private bool _closingPill = false;
        private bool _isVoiceActive = false;
        private System.Windows.Forms.Timer _hideTimer;
        private System.Windows.Forms.Timer _animTimer;

        private OverlayHudForm()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            BackColor = Color.FromArgb(1, 1, 2);
            TransparencyKey = Color.FromArgb(1, 1, 2);
            StartPosition = FormStartPosition.Manual;
            Bounds = Screen.PrimaryScreen.Bounds;
            DoubleBuffered = true;
            Visible = false;

            _animTimer = new System.Windows.Forms.Timer();
            _animTimer.Interval = 30;
            _animTimer.Tick += delegate
            {
                _phase += 0.24;
                if (_closingPill)
                {
                    _slideProgress = Math.Max(0.0, _slideProgress - 0.18);
                    if (_slideProgress <= 0.01)
                    {
                        _closingPill = false;
                        _pillText = "";
                        _hasTarget = false;
                        _animTimer.Stop();
                        Visible = false;
                        return;
                    }
                }
                else if (_slideProgress < 1.0)
                {
                    _slideProgress = Math.Min(1.0, _slideProgress + 0.18);
                }
                Invalidate();
            };

            _hideTimer = new System.Windows.Forms.Timer();
            _hideTimer.Tick += delegate
            {
                _hideTimer.Stop();
                _hasTarget = false;
                if (!string.IsNullOrEmpty(_pillText))
                {
                    _closingPill = true;
                }
                else
                {
                    _animTimer.Stop();
                    Visible = false;
                }
            };
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x08000000;
                return cp;
            }
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        public static void EnsureInitializedOnUiThread()
        {
            if (_instance == null)
            {
                _instance = new OverlayHudForm();
                IntPtr forceHandle = _instance.Handle;
            }
        }

        private static GraphicsPath CreateRoundedRectPath(Rectangle bounds, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = Math.Min(Math.Min(bounds.Width, bounds.Height), Math.Max(2, radius * 2));
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        public static void ShowActionPill(string text, int durationMs = 2400)
        {
            if (_instance == null || string.IsNullOrEmpty(text)) return;
            try
            {
                _instance.BeginInvoke((MethodInvoker)delegate
                {
                    bool wasVisible = _instance.Visible && !_instance._closingPill;
                    _instance._pillText = text;
                    _instance._closingPill = false;
                    _instance._isVoiceActive = text.IndexOf("Listening", StringComparison.OrdinalIgnoreCase) >= 0
                        || text.IndexOf("Speaking", StringComparison.OrdinalIgnoreCase) >= 0
                        || text.IndexOf("Thinking", StringComparison.OrdinalIgnoreCase) >= 0;
                    if (!wasVisible) _instance._slideProgress = 0.08;
                    _instance.Bounds = Screen.PrimaryScreen.Bounds;
                    _instance.Visible = true;
                    _instance._animTimer.Start();
                    _instance.Invalidate();
                    _instance._hideTimer.Stop();
                    _instance._hideTimer.Interval = durationMs;
                    _instance._hideTimer.Start();
                });
            }
            catch { }
        }

        public static void HideActionPill()
        {
            if (_instance == null) return;
            try
            {
                _instance.BeginInvoke((MethodInvoker)delegate
                {
                    if (_instance.Visible && !string.IsNullOrEmpty(_instance._pillText))
                    {
                        _instance._hideTimer.Stop();
                        _instance._closingPill = true;
                        _instance._animTimer.Start();
                    }
                });
            }
            catch { }
        }

        public static void FlashClickRing(int x, int y, string pillLabel = "")
        {
            if (_instance == null) return;
            try
            {
                _instance.BeginInvoke((MethodInvoker)delegate
                {
                    _instance._hasTarget = true;
                    _instance._isRing = true;
                    _instance._targetRect = new Rectangle(x - 30, y - 30, 60, 60);
                    _instance._label = "ULTRON";
                    _instance._closingPill = false;
                    if (!string.IsNullOrEmpty(pillLabel))
                    {
                        _instance._pillText = pillLabel;
                        _instance._isVoiceActive = false;
                        if (!_instance.Visible) _instance._slideProgress = 0.1;
                    }
                    _instance.Bounds = Screen.PrimaryScreen.Bounds;
                    _instance.Visible = true;
                    _instance._animTimer.Start();
                    _instance.Invalidate();
                    _instance._hideTimer.Stop();
                    _instance._hideTimer.Interval = 950;
                    _instance._hideTimer.Start();
                });
            }
            catch { }
        }

        public static void ShowHighlightBox(int x, int y, int w, int h, string label)
        {
            if (_instance == null) return;
            try
            {
                _instance.BeginInvoke((MethodInvoker)delegate
                {
                    _instance._hasTarget = true;
                    _instance._isRing = false;
                    _instance._targetRect = new Rectangle(x, y, Math.Max(40, w), Math.Max(28, h));
                    _instance._label = string.IsNullOrEmpty(label) ? "Look Here (ULTRON)" : label;
                    _instance._pillText = "ULTRON • " + _instance._label;
                    _instance._closingPill = false;
                    _instance._isVoiceActive = false;
                    if (!_instance.Visible) _instance._slideProgress = 0.1;
                    _instance.Bounds = Screen.PrimaryScreen.Bounds;
                    _instance.Visible = true;
                    _instance._animTimer.Start();
                    _instance.Invalidate();
                    _instance._hideTimer.Stop();
                    _instance._hideTimer.Interval = 3600;
                    _instance._hideTimer.Start();
                });
            }
            catch { }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            e.Graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            e.Graphics.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            if (!string.IsNullOrEmpty(_pillText))
            {
                double t = Math.Max(0.0, Math.Min(1.0, _slideProgress));
                double ease = 1.0 - Math.Pow(1.0 - t, 3.0);
                using (Font pf = new Font("Segoe UI Semibold", 10.5f, FontStyle.Bold))
                {
                    SizeF psz = e.Graphics.MeasureString(_pillText, pf);
                    int pw = Math.Max(220, (int)Math.Ceiling(psz.Width) + 78);
                    int ph = 42;
                    int px = (Width - pw) / 2;
                    int py = (int)Math.Round(-ph - 12 + (18 + ph + 12) * ease);

                    Rectangle glowOuter = new Rectangle(px - 4, py - 3, pw + 8, ph + 6);
                    Rectangle glowMid = new Rectangle(px - 2, py - 1, pw + 4, ph + 2);
                    Rectangle pillRect = new Rectangle(px, py, pw, ph);

                    Color accentColor = _isVoiceActive ? Color.FromArgb(255, 62, 88) : Color.FromArgb(0, 229, 255);
                    Color accentSecondary = _isVoiceActive ? Color.FromArgb(0, 229, 255) : Color.FromArgb(56, 189, 248);

                    using (GraphicsPath outerPath = CreateRoundedRectPath(glowOuter, ph / 2 + 3))
                    using (GraphicsPath midPath = CreateRoundedRectPath(glowMid, ph / 2 + 1))
                    using (GraphicsPath pillPath = CreateRoundedRectPath(pillRect, ph / 2))
                    using (Pen gPenOuter = new Pen(Color.FromArgb(55, accentColor.R, accentColor.G, accentColor.B), 3f))
                    using (Pen gPenMid = new Pen(Color.FromArgb(120, accentSecondary.R, accentSecondary.G, accentSecondary.B), 2f))
                    using (LinearGradientBrush bgBrush = new LinearGradientBrush(
                        pillRect,
                        Color.FromArgb(10, 15, 28),
                        Color.FromArgb(16, 24, 42),
                        LinearGradientMode.Horizontal))
                    using (Pen borderPen = new Pen(Color.FromArgb(220, accentColor.R, accentColor.G, accentColor.B), 1.6f))
                    using (Brush textBrush = new SolidBrush(Color.FromArgb(245, 250, 255)))
                    {
                        e.Graphics.DrawPath(gPenOuter, outerPath);
                        e.Graphics.DrawPath(gPenMid, midPath);
                        e.Graphics.FillPath(bgBrush, pillPath);
                        e.Graphics.DrawPath(borderPen, pillPath);

                        double pulse = 0.5 + 0.5 * Math.Sin(_phase * 1.4);
                        int dotX = px + 18;
                        int dotY = py + ph / 2;
                        int haloR = 8 + (int)Math.Round(pulse * 5);
                        using (Brush haloBrush = new SolidBrush(Color.FromArgb((int)(85 - pulse * 45), accentColor)))
                        using (Brush coreBrush = new SolidBrush(accentColor))
                        {
                            e.Graphics.FillEllipse(haloBrush, dotX - haloR, dotY - haloR, haloR * 2, haloR * 2);
                            e.Graphics.FillEllipse(coreBrush, dotX - 5, dotY - 5, 10, 10);
                        }

                        for (int b = 0; b < 4; b++)
                        {
                            double wave = 0.5 + 0.5 * Math.Sin(_phase * 2.1 + b * 1.15);
                            int barH = _isVoiceActive ? (6 + (int)Math.Round(wave * 14)) : (5 + (int)Math.Round(wave * 7));
                            int barX = px + pw - 36 + b * 5;
                            int barY = py + (ph - barH) / 2;
                            using (Brush barBrush = new SolidBrush(b % 2 == 0 ? accentColor : accentSecondary))
                            {
                                e.Graphics.FillRectangle(barBrush, barX, barY, 3, barH);
                            }
                        }

                        float tx = px + 36;
                        float ty = py + (ph - psz.Height) / 2f;
                        e.Graphics.DrawString(_pillText, pf, textBrush, tx, ty);
                    }
                }
            }

            if (!_hasTarget || _targetRect.IsEmpty) return;

            if (_isRing)
            {
                double wave = 0.5 + 0.5 * Math.Sin(_phase * 2.2);
                int pad = (int)Math.Round(wave * 8);
                Rectangle outer = new Rectangle(_targetRect.X - pad, _targetRect.Y - pad, _targetRect.Width + pad * 2, _targetRect.Height + pad * 2);
                using (Pen outerPen = new Pen(Color.FromArgb(0, 229, 255), 3.5f))
                using (Pen innerPen = new Pen(Color.FromArgb(255, 62, 88), 2f))
                {
                    e.Graphics.DrawEllipse(outerPen, outer);
                    Rectangle inner = new Rectangle(_targetRect.X + 12, _targetRect.Y + 12, _targetRect.Width - 24, _targetRect.Height - 24);
                    e.Graphics.DrawEllipse(innerPen, inner);
                }
            }
            else
            {
                using (GraphicsPath rPath = CreateRoundedRectPath(_targetRect, 12))
                using (Pen boxPen = new Pen(Color.FromArgb(0, 229, 255), 3.5f))
                {
                    e.Graphics.DrawPath(boxPen, rPath);
                }

                using (Font f = new Font("Segoe UI Semibold", 9.5f, FontStyle.Bold))
                using (Brush bg = new SolidBrush(Color.FromArgb(10, 15, 28)))
                using (Brush fg = new SolidBrush(Color.FromArgb(0, 229, 255)))
                {
                    SizeF sz = e.Graphics.MeasureString(_label, f);
                    int pillY = Math.Max(66, _targetRect.Y - (int)sz.Height - 16);
                    Rectangle pill = new Rectangle(_targetRect.X, pillY, (int)sz.Width + 22, (int)sz.Height + 10);
                    using (GraphicsPath lblPath = CreateRoundedRectPath(pill, pill.Height / 2))
                    using (Pen bp = new Pen(Color.FromArgb(0, 229, 255), 1.6f))
                    {
                        e.Graphics.FillPath(bg, lblPath);
                        e.Graphics.DrawPath(bp, lblPath);
                    }
                    e.Graphics.DrawString(_label, f, fg, pill.X + 11, pill.Y + 5);
                }
            }
        }
    }

    /**
     * Pure background Windows voice + neural TTS + AI agent (zero 90s WinForms UI, mirrors Android BackgroundListenService).
     */
    internal sealed class UltronBackgroundEngine : Form
    {
        public static UltronBackgroundEngine Instance;

        private readonly string _backendBaseUrl;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly List<Dictionary<string, string>> _bgHistory = new List<Dictionary<string, string>>();
        private string _prevInteractionId = null;
        private bool _voiceRepliesOn = true;
        private bool _wakeListeningOn = false;
        private bool _awaitingCommandAfterWake = false;
        private DateTime _wakeExpireUtc = DateTime.MinValue;
        private bool _busy = false;
        private volatile bool _probingWake = false;
        private volatile bool _isSpeaking = false;
        private int _speechSeq = 0;
        private string _activeMciAlias = null;
        private readonly object _speechLock = new object();
        private string _wakeWord = "Ultron";
        private IntPtr _waveInHandle = IntPtr.Zero;
        private Thread _waveThread = null;
        private volatile bool _waveLoopRunning = false;
        private System.Windows.Forms.Timer _followUpResetTimer;

        public bool VoiceRepliesEnabled
        {
            get { return _voiceRepliesOn; }
            set
            {
                _voiceRepliesOn = value;
                if (!_voiceRepliesOn) StopActiveSpeech();
            }
        }

        public bool WakeListeningEnabled
        {
            get { return _wakeListeningOn; }
        }

        public UltronBackgroundEngine(string backendBaseUrl)
        {
            Instance = this;
            _backendBaseUrl = backendBaseUrl;
            _json.MaxJsonLength = 10485760;

            ShowInTaskbar = false;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Minimized;
            Size = new Size(0, 0);
            IntPtr forceHandle = Handle;

            _followUpResetTimer = new System.Windows.Forms.Timer();
            _followUpResetTimer.Interval = 9000;
            _followUpResetTimer.Tick += delegate
            {
                _followUpResetTimer.Stop();
                _awaitingCommandAfterWake = false;
            };
        }

        public void SetWakeListening(bool enable)
        {
            if (IsDisposed) return;
            BeginInvoke((MethodInvoker)delegate
            {
                if (enable && !_wakeListeningOn) StartWakeListenerAuto();
                else if (!enable && _wakeListeningOn) StopWakeListener();
            });
        }

        public void StartWakeListenerAuto()
        {
            if (_waveLoopRunning) return;
            try
            {
                if (NativeWin32.waveInGetNumDevs() == 0)
                {
                    _wakeListeningOn = false;
                    OverlayHudForm.ShowActionPill("ULTRON • No Microphone Found", 3500);
                    return;
                }

                NativeWin32.WAVEFORMATEX fmt = new NativeWin32.WAVEFORMATEX();
                fmt.wFormatTag = 1;
                fmt.nChannels = 1;
                fmt.nSamplesPerSec = 16000;
                fmt.wBitsPerSample = 16;
                fmt.nBlockAlign = 2;
                fmt.nAvgBytesPerSec = 32000;
                fmt.cbSize = 0;

                IntPtr hWave;
                int openRes = NativeWin32.waveInOpen(out hWave, 0xFFFFFFFF, ref fmt, IntPtr.Zero, IntPtr.Zero, 0);
                if (openRes != 0 || hWave == IntPtr.Zero)
                {
                    _wakeListeningOn = false;
                    OverlayHudForm.ShowActionPill("ULTRON • Check Windows Mic Permission", 3800);
                    return;
                }

                _waveInHandle = hWave;
                _waveLoopRunning = true;
                _wakeListeningOn = true;

                _waveThread = new Thread(delegate() { RunWaveInCaptureLoop(hWave); });
                _waveThread.IsBackground = true;
                _waveThread.Start();
            }
            catch { _wakeListeningOn = false; }
        }

        public void StopWakeListener()
        {
            _waveLoopRunning = false;
            _wakeListeningOn = false;
            _awaitingCommandAfterWake = false;
        }

        public void TriggerDirectListen()
        {
            if (IsDisposed) return;
            StopActiveSpeech();
            _awaitingCommandAfterWake = true;
            _wakeExpireUtc = DateTime.UtcNow.AddSeconds(9.0);
            BeginInvoke((MethodInvoker)delegate
            {
                _followUpResetTimer.Stop();
                _followUpResetTimer.Interval = 9000;
                _followUpResetTimer.Start();
                OverlayHudForm.ShowActionPill("ULTRON • Listening, Boss...", 8500);
            });
            ThreadPool.QueueUserWorkItem(delegate { try { Console.Beep(880, 70); } catch { } });
        }

        private static double ComputePcm16Rms(byte[] pcm, int len)
        {
            if (pcm == null || len < 4) return 0.0;
            int samples = len / 2;
            double sum = 0.0;
            for (int i = 0; i < samples; i++)
            {
                short s = (short)(pcm[i * 2] | (pcm[i * 2 + 1] << 8));
                double v = s;
                sum += v * v;
            }
            return Math.Sqrt(sum / samples);
        }

        private static byte[] BuildWavFromPcm16(byte[] pcm, int sampleRate)
        {
            using (MemoryStream ms = new MemoryStream(44 + pcm.Length))
            using (BinaryWriter bw = new BinaryWriter(ms))
            {
                bw.Write(Encoding.ASCII.GetBytes("RIFF"));
                bw.Write(36 + pcm.Length);
                bw.Write(Encoding.ASCII.GetBytes("WAVE"));
                bw.Write(Encoding.ASCII.GetBytes("fmt "));
                bw.Write(16);
                bw.Write((short)1);
                bw.Write((short)1);
                bw.Write(sampleRate);
                bw.Write(sampleRate * 2);
                bw.Write((short)2);
                bw.Write((short)16);
                bw.Write(Encoding.ASCII.GetBytes("data"));
                bw.Write(pcm.Length);
                bw.Write(pcm);
                return ms.ToArray();
            }
        }

        private void RunWaveInCaptureLoop(IntPtr hWave)
        {
            const int numBufs = 4;
            const int chunkBytes = 3200; // 100ms @ 16kHz 16-bit mono
            int hdrSize = Marshal.SizeOf(typeof(NativeWin32.WAVEHDR));
            IntPtr[] hdrPtrs = new IntPtr[numBufs];
            byte[][] rawBufs = new byte[numBufs][];
            GCHandle[] pins = new GCHandle[numBufs];

            try
            {
                for (int i = 0; i < numBufs; i++)
                {
                    rawBufs[i] = new byte[chunkBytes];
                    pins[i] = GCHandle.Alloc(rawBufs[i], GCHandleType.Pinned);
                    hdrPtrs[i] = Marshal.AllocHGlobal(hdrSize);

                    NativeWin32.WAVEHDR hdr = new NativeWin32.WAVEHDR();
                    hdr.lpData = pins[i].AddrOfPinnedObject();
                    hdr.dwBufferLength = (uint)chunkBytes;
                    hdr.dwFlags = 0;
                    Marshal.StructureToPtr(hdr, hdrPtrs[i], false);

                    NativeWin32.waveInPrepareHeader(hWave, hdrPtrs[i], hdrSize);
                    NativeWin32.waveInAddBuffer(hWave, hdrPtrs[i], hdrSize);
                }

                NativeWin32.waveInStart(hWave);

                Queue<byte[]> preRoll = new Queue<byte[]>();
                MemoryStream speechPcm = new MemoryStream();
                bool inSpeech = false;
                int voiceStreak = 0;
                int silenceChunks = 0;
                int activeChunks = 0;
                double noiseFloor = 35.0;

                while (_waveLoopRunning)
                {
                    bool processedAny = false;
                    for (int i = 0; i < numBufs; i++)
                    {
                        if (!_waveLoopRunning) break;
                        NativeWin32.WAVEHDR hdr = (NativeWin32.WAVEHDR)Marshal.PtrToStructure(hdrPtrs[i], typeof(NativeWin32.WAVEHDR));
                        if ((hdr.dwFlags & 1) != 0)
                        {
                            processedAny = true;
                            int recorded = (int)Math.Min(chunkBytes, hdr.dwBytesRecorded);
                            byte[] copy = null;
                            if (recorded > 0)
                            {
                                copy = new byte[recorded];
                                Buffer.BlockCopy(rawBufs[i], 0, copy, 0, recorded);
                            }

                            NativeWin32.waveInUnprepareHeader(hWave, hdrPtrs[i], hdrSize);
                            hdr.dwFlags = 0;
                            hdr.dwBytesRecorded = 0;
                            Marshal.StructureToPtr(hdr, hdrPtrs[i], false);
                            NativeWin32.waveInPrepareHeader(hWave, hdrPtrs[i], hdrSize);
                            NativeWin32.waveInAddBuffer(hWave, hdrPtrs[i], hdrSize);

                            if (copy == null || copy.Length < 4) continue;

                            double rms = ComputePcm16Rms(copy, copy.Length);
                            if (!inSpeech)
                            {
                                noiseFloor = Math.Max(22.0, Math.Min(900.0, noiseFloor * 0.90 + Math.Min(rms, noiseFloor * 2.5) * 0.10));
                            }

                            double baseThresh = Math.Max(78.0, noiseFloor * 2.25);
                            double thresh = _isSpeaking ? Math.Max(950.0, noiseFloor * 4.5) : baseThresh;

                            if (!inSpeech)
                            {
                                if (rms >= thresh)
                                {
                                    voiceStreak++;
                                    if (voiceStreak >= 2)
                                    {
                                        inSpeech = true;
                                        activeChunks = 2;
                                        silenceChunks = 0;
                                        speechPcm.SetLength(0);
                                        while (preRoll.Count > 0)
                                        {
                                            byte[] pr = preRoll.Dequeue();
                                            speechPcm.Write(pr, 0, pr.Length);
                                        }
                                        speechPcm.Write(copy, 0, copy.Length);
                                        continue;
                                    }
                                }
                                else
                                {
                                    voiceStreak = 0;
                                }

                                preRoll.Enqueue(copy);
                                while (preRoll.Count > 7) preRoll.Dequeue();
                            }
                            else
                            {
                                speechPcm.Write(copy, 0, copy.Length);
                                if (rms >= thresh * 0.78)
                                {
                                    silenceChunks = 0;
                                    activeChunks++;
                                }
                                else
                                {
                                    silenceChunks++;
                                }

                                if (silenceChunks >= 6 || speechPcm.Length >= 32000 * 7)
                                {
                                    byte[] rawPcm = speechPcm.ToArray();
                                    bool validSpeech = activeChunks >= 2 && rawPcm.Length >= 9600;
                                    inSpeech = false;
                                    voiceStreak = 0;
                                    silenceChunks = 0;
                                    activeChunks = 0;
                                    speechPcm.SetLength(0);
                                    preRoll.Clear();

                                    if (validSpeech)
                                    {
                                        byte[] wav = BuildWavFromPcm16(rawPcm, 16000);
                                        ThreadPool.QueueUserWorkItem(delegate(object _) { HandleCapturedSpeechWav(wav); });
                                    }
                                }
                            }
                        }
                    }

                    if (!processedAny) Thread.Sleep(25);
                }
            }
            catch { }
            finally
            {
                try { NativeWin32.waveInStop(hWave); } catch { }
                try { NativeWin32.waveInReset(hWave); } catch { }
                for (int i = 0; i < numBufs; i++)
                {
                    try { if (hdrPtrs[i] != IntPtr.Zero) NativeWin32.waveInUnprepareHeader(hWave, hdrPtrs[i], hdrSize); } catch { }
                    try { if (hdrPtrs[i] != IntPtr.Zero) Marshal.FreeHGlobal(hdrPtrs[i]); } catch { }
                    try { if (pins[i].IsAllocated) pins[i].Free(); } catch { }
                }
                try { NativeWin32.waveInClose(hWave); } catch { }
                _waveInHandle = IntPtr.Zero;
            }
        }

        private static bool ContainsWakeWord(string text, out string strippedCommand)
        {
            strippedCommand = "";
            if (string.IsNullOrWhiteSpace(text)) return false;
            Match m = Regex.Match(text.Trim(), @"(?:^|\b)(?:hey|hi|hello|ok|okay|suno|oye)?\s*(?:ultron|altron|oltron|eltron|all\s*drawn|ultra\s*on|alter\s*on)\b[,:.!\s]*(.*)$", RegexOptions.IgnoreCase);
            if (m.Success)
            {
                strippedCommand = (m.Groups[1].Value ?? "").Trim();
                return true;
            }
            return false;
        }

        private void HandleCapturedSpeechWav(byte[] wavBytes)
        {
            if (wavBytes == null || wavBytes.Length < 4000) return;

            bool isFollowUpWindow = _awaitingCommandAfterWake && DateTime.UtcNow <= _wakeExpireUtc;
            if (isFollowUpWindow)
            {
                StopActiveSpeech();
                _awaitingCommandAfterWake = false;
                BeginInvoke((MethodInvoker)delegate
                {
                    _followUpResetTimer.Stop();
                    OverlayHudForm.ShowActionPill("ULTRON • Thinking...", 8000);
                    SendVoiceAudioToUltron("", wavBytes);
                });
                return;
            }

            if (_probingWake || _busy || _isSpeaking) return;
            _probingWake = true;
            try
            {
                Dictionary<string, object> payload = new Dictionary<string, object>();
                payload["audioBase64"] = Convert.ToBase64String(wavBytes);
                payload["audioMimeType"] = "audio/wav";
                payload["wakeWord"] = _wakeWord;
                payload["wakeProbe"] = true;

                string bodyJson = _json.Serialize(payload);
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_backendBaseUrl.TrimEnd('/') + "/api/chat");
                req.Method = "POST";
                req.ContentType = "application/json; charset=utf-8";
                req.Timeout = 10000;
                byte[] bytes = Encoding.UTF8.GetBytes(bodyJson);
                req.ContentLength = bytes.Length;
                using (Stream s = req.GetRequestStream())
                {
                    s.Write(bytes, 0, bytes.Length);
                }

                string respText;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    respText = sr.ReadToEnd();
                }

                Dictionary<string, object> parsed = _json.Deserialize<Dictionary<string, object>>(respText);
                if (parsed == null) return;

                if (parsed.ContainsKey("wakeProbeHandled") && parsed["wakeProbeHandled"] is bool && (bool)parsed["wakeProbeHandled"])
                {
                    bool heardWake = parsed.ContainsKey("heardWake") && parsed["heardWake"] is bool && (bool)parsed["heardWake"];
                    if (!heardWake) return;

                    bool onlyWake = parsed.ContainsKey("onlyWake") && parsed["onlyWake"] is bool && (bool)parsed["onlyWake"];
                    string cmd = parsed.ContainsKey("command") && parsed["command"] != null ? parsed["command"].ToString().Trim() : "";
                    if (onlyWake || string.IsNullOrEmpty(cmd))
                    {
                        TriggerDirectListen();
                        return;
                    }

                    StopActiveSpeech();
                    BeginInvoke((MethodInvoker)delegate
                    {
                        _followUpResetTimer.Stop();
                        OverlayHudForm.ShowActionPill("ULTRON • " + (cmd.Length > 34 ? cmd.Substring(0, 34) + "..." : cmd), 5000);
                        SendVoiceAudioToUltron(cmd, null);
                    });
                    return;
                }

                if (parsed.ContainsKey("onlyWake") && parsed["onlyWake"] is bool && (bool)parsed["onlyWake"])
                {
                    TriggerDirectListen();
                    return;
                }

                string tr = parsed.ContainsKey("transcript") && parsed["transcript"] != null ? parsed["transcript"].ToString().Trim() : "";
                string strippedCmd;
                if (ContainsWakeWord(tr, out strippedCmd))
                {
                    if (string.IsNullOrWhiteSpace(strippedCmd)) TriggerDirectListen();
                    else
                    {
                        StopActiveSpeech();
                        BeginInvoke((MethodInvoker)delegate { SendVoiceAudioToUltron(strippedCmd, null); });
                    }
                }
            }
            catch { }
            finally
            {
                _probingWake = false;
            }
        }

        private void StopActiveSpeech()
        {
            Interlocked.Increment(ref _speechSeq);
            lock (_speechLock)
            {
                if (!string.IsNullOrEmpty(_activeMciAlias))
                {
                    try
                    {
                        NativeWin32.mciSendString("stop " + _activeMciAlias, null, 0, IntPtr.Zero);
                        NativeWin32.mciSendString("close " + _activeMciAlias, null, 0, IntPtr.Zero);
                    }
                    catch { }
                    _activeMciAlias = null;
                }
            }
            _isSpeaking = false;
        }

        /**
         * Pure Neural Edge/Gemini TTS from /api/tts — zero robotic SAPI fallback.
         */
        private void SpeakNeural(string text)
        {
            if (!_voiceRepliesOn || string.IsNullOrWhiteSpace(text)) return;
            int seq = Interlocked.Increment(ref _speechSeq);
            ThreadPool.QueueUserWorkItem(delegate
            {
                string tmpMp3 = null;
                string alias = "ultron_tts_" + seq;
                try
                {
                    _isSpeaking = true;
                    Dictionary<string, object> reqObj = new Dictionary<string, object>();
                    reqObj["text"] = text;
                    reqObj["voiceGender"] = "female";
                    reqObj["preferNatural"] = true;
                    string bodyJson = _json.Serialize(reqObj);

                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_backendBaseUrl.TrimEnd('/') + "/api/tts");
                    req.Method = "POST";
                    req.ContentType = "application/json; charset=utf-8";
                    req.Timeout = 10000;
                    byte[] bodyBytes = Encoding.UTF8.GetBytes(bodyJson);
                    req.ContentLength = bodyBytes.Length;
                    using (Stream s = req.GetRequestStream())
                    {
                        s.Write(bodyBytes, 0, bodyBytes.Length);
                    }

                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        if ((int)resp.StatusCode != 200 || seq != Interlocked.CompareExchange(ref _speechSeq, 0, 0)) return;
                        tmpMp3 = Path.Combine(Path.GetTempPath(), "ultron_tts_" + seq + "_" + Guid.NewGuid().ToString("N") + ".mp3");
                        using (Stream rs = resp.GetResponseStream())
                        using (FileStream fs = File.Create(tmpMp3))
                        {
                            byte[] buf = new byte[8192];
                            int read;
                            while ((read = rs.Read(buf, 0, buf.Length)) > 0)
                            {
                                if (seq != Interlocked.CompareExchange(ref _speechSeq, 0, 0)) return;
                                fs.Write(buf, 0, read);
                            }
                        }
                    }

                    if (!File.Exists(tmpMp3) || new FileInfo(tmpMp3).Length < 256 || seq != Interlocked.CompareExchange(ref _speechSeq, 0, 0))
                    {
                        return;
                    }

                    lock (_speechLock)
                    {
                        if (seq != Interlocked.CompareExchange(ref _speechSeq, 0, 0)) return;
                        _activeMciAlias = alias;
                        int openErr = NativeWin32.mciSendString("open \"" + tmpMp3 + "\" type mpegvideo alias " + alias, null, 0, IntPtr.Zero);
                        if (openErr != 0)
                        {
                            _activeMciAlias = null;
                            return;
                        }
                    }

                    OverlayHudForm.ShowActionPill("ULTRON • Speaking...", 12000);
                    NativeWin32.mciSendString("play " + alias + " wait", null, 0, IntPtr.Zero);
                }
                catch { }
                finally
                {
                    lock (_speechLock)
                    {
                        if (_activeMciAlias == alias)
                        {
                            try { NativeWin32.mciSendString("close " + alias, null, 0, IntPtr.Zero); } catch { }
                            _activeMciAlias = null;
                        }
                    }
                    if (!string.IsNullOrEmpty(tmpMp3))
                    {
                        try { File.Delete(tmpMp3); } catch { }
                    }
                    if (seq == Interlocked.CompareExchange(ref _speechSeq, 0, 0))
                    {
                        _isSpeaking = false;
                        OverlayHudForm.HideActionPill();
                    }
                }
            });
        }

        private void SendVoiceAudioToUltron(string promptText, byte[] wavBytes)
        {
            if (_busy) return;
            _busy = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    Dictionary<string, object> screen = PcExecutor.CaptureScreenSnapshot();
                    Dictionary<string, object> payload = new Dictionary<string, object>();
                    payload["message"] = promptText ?? "";
                    if (wavBytes != null && wavBytes.Length > 250 && wavBytes.Length < 1200000)
                    {
                        payload["audioBase64"] = Convert.ToBase64String(wavBytes);
                        payload["audioMimeType"] = "audio/wav";
                    }
                    payload["pcScreen"] = screen;
                    payload["clientPlatform"] = "desktop";
                    payload["wakeWord"] = _wakeWord;
                    payload["voiceGender"] = "female";
                    if (!string.IsNullOrEmpty(_prevInteractionId)) payload["previousInteractionId"] = _prevInteractionId;
                    if (_bgHistory.Count > 0) payload["history"] = _bgHistory;

                    string bodyJson = _json.Serialize(payload);
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_backendBaseUrl.TrimEnd('/') + "/api/chat");
                    req.Method = "POST";
                    req.ContentType = "application/json; charset=utf-8";
                    req.Timeout = 28000;
                    byte[] bytes = Encoding.UTF8.GetBytes(bodyJson);
                    req.ContentLength = bytes.Length;
                    using (Stream s = req.GetRequestStream())
                    {
                        s.Write(bytes, 0, bytes.Length);
                    }

                    string respText;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        respText = sr.ReadToEnd();
                    }

                    Dictionary<string, object> parsed = _json.Deserialize<Dictionary<string, object>>(respText);
                    if (parsed == null) return;

                    if (parsed.ContainsKey("interactionId") && parsed["interactionId"] != null)
                    {
                        _prevInteractionId = parsed["interactionId"].ToString();
                    }

                    string heardPrompt = parsed.ContainsKey("transcript") && parsed["transcript"] != null
                        ? parsed["transcript"].ToString().Trim()
                        : (promptText ?? "");
                    string reply = parsed.ContainsKey("reply") && parsed["reply"] != null ? parsed["reply"].ToString() : "Done, Boss!";
                    string ttsText = parsed.ContainsKey("ttsText") && parsed["ttsText"] != null ? parsed["ttsText"].ToString().Trim() : "";
                    if (string.IsNullOrEmpty(ttsText)) ttsText = reply;

                    if (!string.IsNullOrEmpty(heardPrompt))
                    {
                        Dictionary<string, string> uTurn = new Dictionary<string, string>();
                        uTurn["role"] = "user";
                        uTurn["text"] = heardPrompt;
                        Dictionary<string, string> aTurn = new Dictionary<string, string>();
                        aTurn["role"] = "assistant";
                        aTurn["text"] = reply;
                        _bgHistory.Add(uTurn);
                        _bgHistory.Add(aTurn);
                        while (_bgHistory.Count > 8) _bgHistory.RemoveAt(0);
                    }

                    bool silentExec = false;
                    if (parsed.ContainsKey("deviceAction") && parsed["deviceAction"] is Dictionary<string, object>)
                    {
                        Dictionary<string, object> dev = (Dictionary<string, object>)parsed["deviceAction"];
                        if (dev.ContainsKey("silentExecution") && dev["silentExecution"] is bool)
                        {
                            silentExec = (bool)dev["silentExecution"];
                        }
                        PcExecutor.ExecuteFullDeviceAction(dev);
                    }

                    if (!silentExec)
                    {
                        SpeakNeural(ttsText);
                    }
                    else
                    {
                        OverlayHudForm.ShowActionPill("ULTRON • " + reply, 2000);
                    }
                }
                catch
                {
                    OverlayHudForm.ShowActionPill("ULTRON • Connection error", 2400);
                }
                finally
                {
                    _busy = false;
                }
            });
        }
    }

    internal static class PcExecutor
    {
        private static readonly Dictionary<string, string> AppAliasMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { "chrome", "chrome" },
            { "google chrome", "chrome" },
            { "edge", "msedge" },
            { "microsoft edge", "msedge" },
            { "brave", "brave" },
            { "firefox", "firefox" },
            { "vscode", "code" },
            { "vs code", "code" },
            { "visual studio code", "code" },
            { "code", "code" },
            { "cursor", "cursor" },
            { "notepad", "notepad" },
            { "calculator", "calc" },
            { "calc", "calc" },
            { "paint", "mspaint" },
            { "mspaint", "mspaint" },
            { "cmd", "cmd" },
            { "command prompt", "cmd" },
            { "powershell", "powershell" },
            { "terminal", "wt" },
            { "windows terminal", "wt" },
            { "explorer", "explorer" },
            { "file explorer", "explorer" },
            { "my computer", "shell:MyComputerFolder" },
            { "this pc", "shell:MyComputerFolder" },
            { "computer", "shell:MyComputerFolder" },
            { "recycle bin", "shell:RecycleBinFolder" },
            { "trash", "shell:RecycleBinFolder" },
            { "task manager", "taskmgr" },
            { "taskmgr", "taskmgr" },
            { "device manager", "devmgmt.msc" },
            { "settings", "ms-settings:" },
            { "bluetooth settings", "ms-settings:bluetooth" },
            { "wifi settings", "ms-settings:network" },
            { "network settings", "ms-settings:network" },
            { "display settings", "ms-settings:display" },
            { "sound settings", "ms-settings:sound" },
            { "control panel", "control" },
            { "camera", "microsoft.windows.camera:" },
            { "snipping", "ms-screenclip:" },
            { "snipping tool", "ms-screenclip:" },
            { "word", "winword" },
            { "ms word", "winword" },
            { "excel", "excel" },
            { "ms excel", "excel" },
            { "powerpoint", "powerpnt" },
            { "ms powerpoint", "powerpnt" },
            { "outlook", "outlook" },
            { "vlc", "vlc" },
            { "obs", "obs64" },
            { "obs studio", "obs64" },
            { "whatsapp", "whatsapp" },
            { "spotify", "spotify" }
        };

        private static readonly Dictionary<string, string> CloseAliasMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { "chrome", "chrome" },
            { "google chrome", "chrome" },
            { "edge", "msedge" },
            { "brave", "brave" },
            { "firefox", "firefox" },
            { "vscode", "Code" },
            { "vs code", "Code" },
            { "visual studio code", "Code" },
            { "code", "Code" },
            { "cursor", "Cursor" },
            { "notepad", "notepad" },
            { "calculator", "CalculatorApp" },
            { "calc", "CalculatorApp" },
            { "word", "WINWORD" },
            { "excel", "EXCEL" },
            { "powerpoint", "POWERPNT" },
            { "spotify", "Spotify" },
            { "whatsapp", "WhatsApp" },
            { "vlc", "vlc" },
            { "discord", "Discord" },
            { "telegram", "Telegram" },
            { "obs", "obs64" }
        };

        private static readonly HashSet<string> ProtectedProcs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "explorer", "system", "idle", "csrss", "wininit", "lsass", "services",
            "svchost", "dwm", "smss", "node", "powershell", "pwsh", "cmd", "conhost",
            "winlogon", "ultron-desktop", "ultron-pc-agent"
        };

        private static readonly Dictionary<string, byte> KeyNameMap = new Dictionary<string, byte>(StringComparer.OrdinalIgnoreCase)
        {
            { "ctrl", 0x11 }, { "control", 0x11 }, { "alt", 0x12 }, { "shift", 0x10 },
            { "win", 0x5B }, { "windows", 0x5B }, { "enter", 0x0D }, { "return", 0x0D },
            { "tab", 0x09 }, { "esc", 0x1B }, { "escape", 0x1B }, { "space", 0x20 },
            { "backspace", 0x08 }, { "delete", 0x2E }, { "del", 0x2E },
            { "up", 0x26 }, { "down", 0x28 }, { "left", 0x25 }, { "right", 0x27 },
            { "pgup", 0x21 }, { "pgdn", 0x22 }, { "home", 0x24 }, { "end", 0x23 },
            { "f1", 0x70 }, { "f2", 0x71 }, { "f3", 0x72 }, { "f4", 0x73 }, { "f5", 0x74 },
            { "f11", 0x7A }, { "f12", 0x7B }
        };

        private static string RunPsEncoded(string script)
        {
            string b64 = Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
            ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -STA -EncodedCommand " + b64);
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            using (Process p = Process.Start(psi))
            {
                string stdout = p.StandardOutput.ReadToEnd();
                p.WaitForExit(8000);
                return (stdout ?? "").Trim();
            }
        }

        private static string RunStaAction(Func<string> work)
        {
            string result = "";
            Exception err = null;
            Thread t = new Thread(delegate()
            {
                try { result = work(); }
                catch (Exception ex) { err = ex; }
            });
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            t.Join(6000);
            if (err != null) throw err;
            return result;
        }

        private static int ReadInt(Dictionary<string, object> spec, string key, int fallback)
        {
            if (!spec.ContainsKey(key) || spec[key] == null) return fallback;
            double d;
            if (double.TryParse(spec[key].ToString(), out d)) return (int)Math.Round(d);
            return fallback;
        }

        private static int? ReadNullableInt(Dictionary<string, object> spec, string key)
        {
            if (!spec.ContainsKey(key) || spec[key] == null) return null;
            double d;
            if (double.TryParse(spec[key].ToString(), out d)) return (int)Math.Round(d);
            return null;
        }

        public static void ExecuteFullDeviceAction(Dictionary<string, object> dev)
        {
            if (dev == null) return;
            string actionType = dev.ContainsKey("actionType") && dev["actionType"] != null ? dev["actionType"].ToString() : "";
            string targetName = dev.ContainsKey("targetName") && dev["targetName"] != null ? dev["targetName"].ToString() : "";
            string appHint = dev.ContainsKey("appHint") && dev["appHint"] != null ? dev["appHint"].ToString() : "";
            string url = dev.ContainsKey("url") && dev["url"] != null ? dev["url"].ToString() : "";
            string query = dev.ContainsKey("query") && dev["query"] != null ? dev["query"].ToString() : "";
            string mediaCmd = dev.ContainsKey("mediaCommand") && dev["mediaCommand"] != null ? dev["mediaCommand"].ToString() : "";

            if (dev.ContainsKey("pcSteps") && dev["pcSteps"] is System.Collections.ArrayList)
            {
                System.Collections.ArrayList steps = (System.Collections.ArrayList)dev["pcSteps"];
                foreach (object stObj in steps)
                {
                    if (NativeWin32.AbortRequested) break;
                    if (stObj is Dictionary<string, object>)
                    {
                        Execute((Dictionary<string, object>)stObj);
                        Thread.Sleep(180);
                    }
                }
                return;
            }
            if (dev.ContainsKey("pcControl") && dev["pcControl"] is Dictionary<string, object>)
            {
                Execute((Dictionary<string, object>)dev["pcControl"]);
                return;
            }
            if (actionType == "media_control" && !string.IsNullOrEmpty(mediaCmd))
            {
                HandleMedia(mediaCmd);
                return;
            }
            if (actionType == "open_app")
            {
                string chosen = !string.IsNullOrEmpty(appHint) ? appHint : targetName;
                if (chosen.Equals("youtube", StringComparison.OrdinalIgnoreCase) && string.IsNullOrEmpty(url))
                {
                    HandleOpenUrl("https://www.youtube.com/", "YouTube");
                    return;
                }
                HandleOpenApp(chosen);
                return;
            }
            if (!string.IsNullOrEmpty(url))
            {
                HandleOpenUrl(url, string.IsNullOrEmpty(targetName) ? appHint : targetName);
                return;
            }
            if (actionType == "play_music")
            {
                string q = !string.IsNullOrEmpty(query) ? query : targetName;
                HandleOpenUrl("https://www.youtube.com/results?search_query=" + Uri.EscapeDataString(q), q);
                return;
            }
            if (actionType == "search_web")
            {
                string q = !string.IsNullOrEmpty(query) ? query : targetName;
                HandleOpenUrl("https://www.google.com/search?q=" + Uri.EscapeDataString(q), q);
                return;
            }
            if (!string.IsNullOrEmpty(targetName))
            {
                HandleOpenApp(targetName);
            }
        }

        public static Dictionary<string, object> CaptureScreenSnapshot()
        {
            Rectangle bounds = Screen.PrimaryScreen.Bounds;
            Point cursor;
            NativeWin32.GetCursorPos(out cursor);
            string activeWin = NativeWin32.GetActiveWindowTitle();

            string imgB64 = "";
            using (Bitmap full = new Bitmap(bounds.Width, bounds.Height))
            {
                using (Graphics g = Graphics.FromImage(full))
                {
                    g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
                }

                int maxW = 1280;
                int scaledW = bounds.Width > maxW ? maxW : bounds.Width;
                int scaledH = bounds.Width > maxW ? (int)Math.Round(bounds.Height * ((double)maxW / bounds.Width)) : bounds.Height;

                using (Bitmap resized = new Bitmap(scaledW, scaledH))
                {
                    using (Graphics rg = Graphics.FromImage(resized))
                    {
                        rg.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        rg.DrawImage(full, 0, 0, scaledW, scaledH);
                    }
                    using (MemoryStream ms = new MemoryStream())
                    {
                        ImageCodecInfo jpgEncoder = GetJpegEncoder();
                        if (jpgEncoder != null)
                        {
                            EncoderParameters eps = new EncoderParameters(1);
                            eps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 72L);
                            resized.Save(ms, jpgEncoder, eps);
                        }
                        else
                        {
                            resized.Save(ms, ImageFormat.Jpeg);
                        }
                        imgB64 = Convert.ToBase64String(ms.ToArray());
                    }
                }
            }

            List<Dictionary<string, object>> uiList = CollectForegroundUiElements(42);
            Dictionary<string, object> snap = new Dictionary<string, object>();
            snap["ok"] = true;
            snap["imageBase64"] = imgB64;
            snap["width"] = bounds.Width;
            snap["height"] = bounds.Height;
            snap["cursorX"] = cursor.X;
            snap["cursorY"] = cursor.Y;
            snap["activeWindow"] = activeWin;
            snap["uiElements"] = uiList;
            return snap;
        }

        private static ImageCodecInfo GetJpegEncoder()
        {
            foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageDecoders())
            {
                if (codec.FormatID == ImageFormat.Jpeg.Guid) return codec;
            }
            return null;
        }

        private static List<Dictionary<string, object>> CollectForegroundUiElements(int maxItems)
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            try
            {
                IntPtr fg = NativeWin32.GetForegroundWindow();
                if (fg == IntPtr.Zero) return list;
                AutomationElement root = AutomationElement.FromHandle(fg);
                if (root == null) return list;

                Queue<AutomationElement> queue = new Queue<AutomationElement>();
                queue.Enqueue(root);
                TreeWalker walker = TreeWalker.ControlViewWalker;
                int visited = 0;

                while (queue.Count > 0 && list.Count < maxItems && visited < 220)
                {
                    AutomationElement el = queue.Dequeue();
                    visited++;
                    try
                    {
                        ControlType ct = el.Current.ControlType;
                        string name = (el.Current.Name ?? "").Trim();
                        System.Windows.Rect r = el.Current.BoundingRectangle;

                        bool interactive = ct == ControlType.Button || ct == ControlType.Edit || ct == ControlType.Hyperlink
                            || ct == ControlType.MenuItem || ct == ControlType.TabItem || ct == ControlType.ComboBox
                            || ct == ControlType.CheckBox || ct == ControlType.RadioButton || ct == ControlType.ListItem;

                        if (interactive && !string.IsNullOrEmpty(name) && !r.IsEmpty && r.Width >= 8 && r.Height >= 8 && !el.Current.IsOffscreen)
                        {
                            Dictionary<string, object> item = new Dictionary<string, object>();
                            item["name"] = name.Length > 60 ? name.Substring(0, 60) : name;
                            item["role"] = ct.ProgrammaticName.Replace("ControlType.", "");
                            item["x"] = (int)Math.Round(r.Left + r.Width / 2.0);
                            item["y"] = (int)Math.Round(r.Top + r.Height / 2.0);
                            item["w"] = (int)Math.Round(r.Width);
                            item["h"] = (int)Math.Round(r.Height);
                            list.Add(item);
                        }

                        AutomationElement child = walker.GetFirstChild(el);
                        int childGuard = 0;
                        while (child != null && childGuard < 40 && visited + queue.Count < 240)
                        {
                            queue.Enqueue(child);
                            child = walker.GetNextSibling(child);
                            childGuard++;
                        }
                    }
                    catch { }
                }
            }
            catch { }
            return list;
        }

        public static Dictionary<string, object> Execute(Dictionary<string, object> spec)
        {
            if (NativeWin32.AbortRequested) return Fail("Aborted by user (Esc).");

            string kind = spec.ContainsKey("kind") && spec["kind"] != null ? spec["kind"].ToString().Trim() : "";
            string target = spec.ContainsKey("target") && spec["target"] != null ? spec["target"].ToString().Trim() : "";
            string value = spec.ContainsKey("value") && spec["value"] != null ? spec["value"].ToString().Trim() : "";
            string button = spec.ContainsKey("button") && spec["button"] != null ? spec["button"].ToString().Trim() : "left";
            string label = spec.ContainsKey("label") && spec["label"] != null ? spec["label"].ToString().Trim() : "";
            string keys = spec.ContainsKey("keys") && spec["keys"] != null ? spec["keys"].ToString().Trim() : "";
            int? numVal = ReadNullableInt(spec, "numericValue");

            try
            {
                if (kind == "open_url") return HandleOpenUrl(string.IsNullOrEmpty(target) ? value : target, label);
                if (kind == "open_app") return HandleOpenApp(string.IsNullOrEmpty(target) ? value : target);
                if (kind == "close_app") return HandleCloseApp(string.IsNullOrEmpty(target) ? value : target);
                if (kind == "open_folder") return HandleOpenFolder(string.IsNullOrEmpty(target) ? value : target);
                if (kind == "wait")
                {
                    int ms = numVal.HasValue ? Math.Max(50, Math.Min(4000, numVal.Value)) : 650;
                    Thread.Sleep(ms);
                    return Ok("Waited " + ms + "ms.");
                }
                if (kind == "volume") return HandleVolume(string.IsNullOrEmpty(value) ? target : value, numVal);
                if (kind == "brightness") return HandleBrightness(string.IsNullOrEmpty(value) ? target : value, numVal);
                if (kind == "media") return HandleMedia(string.IsNullOrEmpty(value) ? target : value);
                if (kind == "window") return HandleWindow(string.IsNullOrEmpty(value) ? target : value);
                if (kind == "type_text") return HandleTypeText(string.IsNullOrEmpty(value) ? target : value);
                if (kind == "screenshot") return HandleScreenshot();
                if (kind == "lock")
                {
                    OverlayHudForm.ShowActionPill("ULTRON • Locking PC");
                    NativeWin32.LockWorkStation();
                    return Ok("PC screen lock kar diya hai, Boss!");
                }
                if (kind == "sleep")
                {
                    OverlayHudForm.ShowActionPill("ULTRON • Sleep Mode");
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        Thread.Sleep(700);
                        NativeWin32.SetSuspendState(false, false, false);
                    });
                    return Ok("PC sleep mode mein ja raha hai, Boss!");
                }
                if (kind == "system_stats") return HandleSystemStats();
                if (kind == "list_windows") return HandleListWindows();
                if (kind == "find_file") return HandleFindFile(target, value);

                if (kind == "mouse_move")
                {
                    int x = ReadInt(spec, "x", 0);
                    int y = ReadInt(spec, "y", 0);
                    NativeWin32.SmoothMove(x, y);
                    OverlayHudForm.FlashClickRing(x, y, string.Format("ULTRON • Move ({0}, {1})", x, y));
                    return Ok(string.Format("Cursor ({0}, {1}) par move kiya, Boss!", x, y));
                }
                if (kind == "mouse_click")
                {
                    int x = ReadInt(spec, "x", 0);
                    int y = ReadInt(spec, "y", 0);
                    return HandleMouseClick(x, y, button);
                }
                if (kind == "mouse_drag")
                {
                    int x1 = ReadInt(spec, "x", 0);
                    int y1 = ReadInt(spec, "y", 0);
                    int x2 = ReadInt(spec, "x2", x1);
                    int y2 = ReadInt(spec, "y2", y1);
                    OverlayHudForm.ShowActionPill(string.Format("ULTRON • Dragging ({0},{1}) -> ({2},{3})", x1, y1, x2, y2));
                    NativeWin32.SmoothMove(x1, y1);
                    NativeWin32.mouse_event(NativeWin32.MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
                    Thread.Sleep(80);
                    NativeWin32.SmoothMove(x2, y2);
                    NativeWin32.mouse_event(NativeWin32.MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
                    OverlayHudForm.FlashClickRing(x2, y2);
                    return Ok(string.Format("Drag ({0},{1}) -> ({2},{3}) complete!", x1, y1, x2, y2));
                }
                if (kind == "highlight_box")
                {
                    int x = ReadInt(spec, "x", 100);
                    int y = ReadInt(spec, "y", 100);
                    int w = ReadInt(spec, "width", 140);
                    int h = ReadInt(spec, "height", 50);
                    OverlayHudForm.ShowHighlightBox(x, y, w, h, string.IsNullOrEmpty(label) ? target : label);
                    return Ok("Screen par area highlight kar diya hai, Boss!");
                }
                if (kind == "focus_window") return HandleFocusWindow(string.IsNullOrEmpty(target) ? value : target);
                if (kind == "hotkey") return HandleHotkey(string.IsNullOrEmpty(keys) ? (string.IsNullOrEmpty(value) ? target : value) : keys);
                if (kind == "ui_click") return HandleUiClick(string.IsNullOrEmpty(target) ? value : target);

                return Fail("Unsupported PC command: " + kind);
            }
            catch (Exception ex)
            {
                return Fail("PC action error: " + ex.Message);
            }
        }

        private static string ResolveKnownExePath(string cmd)
        {
            if (string.IsNullOrEmpty(cmd)) return null;
            string c = cmd.Trim().ToLowerInvariant();
            string pf64 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] candidates = null;
            if (c == "chrome" || c == "google chrome")
            {
                candidates = new string[] {
                    Path.Combine(pf64, @"Google\Chrome\Application\chrome.exe"),
                    Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                    Path.Combine(local, @"Google\Chrome\Application\chrome.exe")
                };
            }
            else if (c == "msedge" || c == "edge")
            {
                candidates = new string[] {
                    Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                    Path.Combine(pf64, @"Microsoft\Edge\Application\msedge.exe")
                };
            }
            else if (c == "brave")
            {
                candidates = new string[] {
                    Path.Combine(pf64, @"BraveSoftware\Brave-Browser\Application\brave.exe"),
                    Path.Combine(local, @"BraveSoftware\Brave-Browser\Application\brave.exe")
                };
            }
            else if (c == "firefox")
            {
                candidates = new string[] {
                    Path.Combine(pf64, @"Mozilla Firefox\firefox.exe"),
                    Path.Combine(pf86, @"Mozilla Firefox\firefox.exe")
                };
            }
            else if (c == "code" || c == "vscode")
            {
                candidates = new string[] {
                    Path.Combine(local, @"Programs\Microsoft VS Code\Code.exe"),
                    Path.Combine(pf64, @"Microsoft VS Code\Code.exe")
                };
            }
            else if (c == "cursor")
            {
                candidates = new string[] { Path.Combine(local, @"Programs\cursor\Cursor.exe") };
            }
            else if (c == "spotify")
            {
                candidates = new string[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Spotify\Spotify.exe") };
            }
            else if (c == "telegram")
            {
                candidates = new string[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Telegram Desktop\Telegram.exe") };
            }

            if (candidates != null)
            {
                for (int i = 0; i < candidates.Length; i++)
                {
                    if (File.Exists(candidates[i])) return candidates[i];
                }
            }
            return null;
        }

        private static Dictionary<string, object> HandleOpenUrl(string url, string label)
        {
            if (string.IsNullOrWhiteSpace(url)) return Fail("Invalid URL.");
            string title = string.IsNullOrEmpty(label) ? url : label;
            OverlayHudForm.ShowActionPill("ULTRON • Opening " + title);
            string chromeExe = ResolveKnownExePath("chrome");
            Process p = null;
            if (chromeExe != null)
            {
                p = Process.Start(new ProcessStartInfo(chromeExe, "\"" + url + "\"") { UseShellExecute = true });
            }
            else
            {
                p = Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            YieldAndFocusLaunched(p, chromeExe != null ? "chrome" : "msedge");
            return Ok("Opened " + title);
        }

        private static void YieldAndFocusLaunched(Process proc, string hintTitleOrProc)
        {
            Thread.Sleep(380);
            if (proc != null)
            {
                try
                {
                    proc.Refresh();
                    if (proc.MainWindowHandle != IntPtr.Zero)
                    {
                        NativeWin32.ForceForegroundWindow(proc.MainWindowHandle);
                        return;
                    }
                }
                catch { }
            }
            if (!string.IsNullOrEmpty(hintTitleOrProc))
            {
                string q = hintTitleOrProc.ToLowerInvariant();
                IntPtr best = IntPtr.Zero;
                foreach (Process p in Process.GetProcesses())
                {
                    try
                    {
                        if (p.MainWindowHandle == IntPtr.Zero || string.IsNullOrWhiteSpace(p.MainWindowTitle)) continue;
                        string pn = p.ProcessName.ToLowerInvariant();
                        string wt = p.MainWindowTitle.ToLowerInvariant();
                        if (wt.Contains(q) || pn.Contains(q) || (q == "this pc" && (wt.Contains("this pc") || pn == "explorer")) || (q == "downloads" && wt.Contains("download")))
                        {
                            best = p.MainWindowHandle;
                        }
                    }
                    catch { }
                }
                if (best != IntPtr.Zero) NativeWin32.ForceForegroundWindow(best);
            }
        }

        private static Dictionary<string, object> HandleMouseClick(int x, int y, string button)
        {
            OverlayHudForm.FlashClickRing(x, y, string.Format("ULTRON • Clicking ({0}, {1})", x, y));
            NativeWin32.SmoothMove(x, y);
            Thread.Sleep(35);
            string b = (button ?? "left").ToLowerInvariant();
            if (b == "right")
            {
                NativeWin32.mouse_event(NativeWin32.MOUSEEVENTF_RIGHTDOWN | NativeWin32.MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
                return Ok(string.Format("Right-click at ({0}, {1}), Boss!", x, y));
            }
            if (b == "double")
            {
                NativeWin32.mouse_event(NativeWin32.MOUSEEVENTF_LEFTDOWN | NativeWin32.MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
                Thread.Sleep(60);
                NativeWin32.mouse_event(NativeWin32.MOUSEEVENTF_LEFTDOWN | NativeWin32.MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
                return Ok(string.Format("Double-click at ({0}, {1}), Boss!", x, y));
            }
            NativeWin32.mouse_event(NativeWin32.MOUSEEVENTF_LEFTDOWN | NativeWin32.MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            return Ok(string.Format("Clicked at ({0}, {1}), Boss!", x, y));
        }

        private static Dictionary<string, object> HandleUiClick(string elementName)
        {
            if (string.IsNullOrEmpty(elementName)) return Fail("Kis button/element par click karna hai, Boss?");
            List<Dictionary<string, object>> ui = CollectForegroundUiElements(60);
            string q = elementName.ToLowerInvariant();
            Dictionary<string, object> best = null;
            foreach (Dictionary<string, object> item in ui)
            {
                string name = item["name"].ToString().ToLowerInvariant();
                if (name == q) { best = item; break; }
                if (best == null && name.Contains(q)) { best = item; }
            }
            if (best == null) return Fail("Active window mein \"" + elementName + "\" button/element nahi mila, Boss.");
            int cx = Convert.ToInt32(best["x"]);
            int cy = Convert.ToInt32(best["y"]);
            HandleMouseClick(cx, cy, "left");
            OverlayHudForm.ShowActionPill("ULTRON • Clicked \"" + best["name"] + "\"");
            return Ok("\"" + best["name"] + "\" par click kar diya hai, Boss!");
        }

        private static Dictionary<string, object> HandleFocusWindow(string query)
        {
            if (string.IsNullOrEmpty(query)) return Fail("Kaunsi window focus karni hai?");
            string q = query.ToLowerInvariant();
            foreach (Process p in Process.GetProcesses())
            {
                try
                {
                    if (p.MainWindowHandle == IntPtr.Zero || string.IsNullOrWhiteSpace(p.MainWindowTitle)) continue;
                    if (p.ProcessName.ToLowerInvariant().Contains(q) || p.MainWindowTitle.ToLowerInvariant().Contains(q))
                    {
                        NativeWin32.ForceForegroundWindow(p.MainWindowHandle);
                        OverlayHudForm.ShowActionPill("ULTRON • Focused " + p.ProcessName);
                        return Ok("Focus shifted to " + p.ProcessName + " (" + p.MainWindowTitle + "), Boss!");
                    }
                }
                catch { }
            }
            return Fail("\"" + query + "\" open window mein nahi mila, Boss.");
        }

        private static Dictionary<string, object> HandleHotkey(string combo)
        {
            if (string.IsNullOrEmpty(combo)) return Fail("Kaunsa shortcut press karna hai?");
            string[] parts = combo.ToLowerInvariant().Split(new char[] { '+', ' ', '-' }, StringSplitOptions.RemoveEmptyEntries);
            List<byte> mods = new List<byte>();
            byte mainVk = 0;

            for (int i = 0; i < parts.Length; i++)
            {
                string tok = parts[i].Trim();
                if (tok == "ctrl" || tok == "control" || tok == "alt" || tok == "shift" || tok == "win" || tok == "windows")
                {
                    mods.Add(KeyNameMap[tok]);
                }
                else if (KeyNameMap.ContainsKey(tok))
                {
                    mainVk = KeyNameMap[tok];
                }
                else if (tok.Length == 1)
                {
                    mainVk = (byte)char.ToUpperInvariant(tok[0]);
                }
            }

            if (mainVk == 0 && mods.Count > 0)
            {
                mainVk = mods[mods.Count - 1];
                mods.RemoveAt(mods.Count - 1);
            }
            if (mainVk == 0) return Fail("Unknown shortcut: " + combo);

            NativeWin32.MultiKeyCombo(mods, mainVk);
            OverlayHudForm.ShowActionPill("ULTRON • Hotkey " + combo.ToUpperInvariant());
            return Ok("Shortcut " + combo.ToUpperInvariant() + " execute kar diya, Boss!");
        }

        private static Dictionary<string, object> Ok(string msg, object data = null)
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            res["ok"] = true;
            res["message"] = msg;
            if (data != null) res["data"] = data;
            return res;
        }

        private static Dictionary<string, object> Fail(string msg)
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            res["ok"] = false;
            res["message"] = msg;
            return res;
        }

        private static Dictionary<string, object> HandleOpenApp(string rawName)
        {
            if (string.IsNullOrEmpty(rawName)) rawName = "explorer";
            OverlayHudForm.ShowActionPill("ULTRON • Opening " + rawName);
            string alias;
            string cmd = AppAliasMap.TryGetValue(rawName, out alias) ? alias : rawName;

            if (cmd.StartsWith("shell:", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    Process p = Process.Start(new ProcessStartInfo("explorer.exe", cmd) { UseShellExecute = true });
                    YieldAndFocusLaunched(p, rawName);
                    return Ok(rawName + " opened.");
                }
                catch { }
            }

            string resolvedPath = ResolveKnownExePath(cmd) ?? ResolveKnownExePath(rawName);
            try
            {
                Process p = Process.Start(new ProcessStartInfo(resolvedPath ?? cmd) { UseShellExecute = true });
                YieldAndFocusLaunched(p, cmd == "msedge" ? "msedge" : rawName);
                return Ok(rawName + " opened.");
            }
            catch
            {
                string b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(rawName));
                string ps = "$n = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('" + b64 + "'));"
                    + "$a = Get-StartApps | Where-Object { $_.Name -like \"*$n*\" } | Select-Object -First 1;"
                    + "if ($a -and $a.AppID) { Start-Process 'explorer.exe' -ArgumentList ('shell:AppsFolder\\' + $a.AppID); Write-Output 'OK' }";
                string outStr = RunPsEncoded(ps);
                if (outStr == "OK")
                {
                    YieldAndFocusLaunched(null, rawName);
                    return Ok(rawName + " opened.");
                }

                // Deep fallback: search Start Menu shortcuts, Desktop, Program Files & drive roots for game/app .lnk/.exe or folder
                string foundMatch = FindMatchingFileOrFolder(rawName, true);
                if (!string.IsNullOrEmpty(foundMatch))
                {
                    Process fp = Process.Start(new ProcessStartInfo(foundMatch) { UseShellExecute = true });
                    YieldAndFocusLaunched(fp, rawName);
                    return Ok(rawName + " opened.");
                }
                return Fail("PC par \"" + rawName + "\" launch nahi ho paaya, Boss.");
            }
        }

        private static Dictionary<string, object> HandleCloseApp(string rawName)
        {
            OverlayHudForm.ShowActionPill("ULTRON • Closing " + rawName);
            string alias;
            string procGuess = (CloseAliasMap.TryGetValue(rawName, out alias) ? alias : rawName).Replace(".exe", "");
            if (string.IsNullOrEmpty(procGuess) || ProtectedProcs.Contains(procGuess))
            {
                return Fail("Safety ke liye system process \"" + rawName + "\" close nahi kar sakti, Boss.");
            }
            int closed = 0;
            foreach (Process p in Process.GetProcesses())
            {
                try
                {
                    bool match = string.Equals(p.ProcessName, procGuess, StringComparison.OrdinalIgnoreCase)
                        || p.ProcessName.IndexOf(procGuess, StringComparison.OrdinalIgnoreCase) >= 0
                        || (!string.IsNullOrEmpty(p.MainWindowTitle) && p.MainWindowTitle.IndexOf(rawName, StringComparison.OrdinalIgnoreCase) >= 0);
                    if (!match || ProtectedProcs.Contains(p.ProcessName)) continue;
                    if (p.MainWindowHandle != IntPtr.Zero)
                    {
                        p.CloseMainWindow();
                        closed++;
                    }
                }
                catch { }
            }
            return closed > 0
                ? Ok("Closed " + rawName + ".")
                : Fail("PC par \"" + rawName + "\" abhi running nahi mila, Boss.");
        }

        private static Dictionary<string, object> HandleOpenFolder(string raw)
        {
            string trimmed = (raw ?? "downloads").Trim();
            string q = trimmed.ToLowerInvariant();
            string path = "";
            string profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string pf64 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);

            if (Directory.Exists(trimmed)) path = trimmed;
            else if (q.StartsWith("download")) path = Path.Combine(profile, "Downloads");
            else if (q.StartsWith("document") || q == "docs") path = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            else if (q == "desktop") path = Environment.GetFolderPath(Environment.SpecialFolder.Desktop);
            else if (q.StartsWith("picture") || q.StartsWith("photo") || q.StartsWith("image")) path = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
            else if (q.StartsWith("screenshot")) path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures), "Screenshots");
            else if (q == "music") path = Environment.GetFolderPath(Environment.SpecialFolder.MyMusic);
            else if (q.StartsWith("video")) path = Environment.GetFolderPath(Environment.SpecialFolder.MyVideos);
            else if (q == "program files (x86)" || q == "program files x86" || q.Contains("x86")) path = pf86;
            else if (q == "program files" || q == "programfiles" || q == "c:\\program files") path = pf64;
            else if (q == "windows" || q == "c:\\windows") path = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
            else if (q == "appdata") path = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            else if (q == "home" || q == "profile" || q == "user") path = profile;
            else if (q.Length >= 1 && q.Length <= 3 && char.IsLetter(q[0])) path = char.ToUpper(q[0]) + ":\\";
            else
            {
                string cand = Path.Combine(profile, trimmed);
                if (Directory.Exists(cand)) path = cand;
                else
                {
                    string[] driveCands = new string[] { @"C:\", @"D:\", @"E:\" };
                    for (int i = 0; i < driveCands.Length; i++)
                    {
                        string dc = Path.Combine(driveCands[i], trimmed);
                        if (Directory.Exists(dc)) { path = dc; break; }
                    }
                    if (string.IsNullOrEmpty(path))
                    {
                        path = FindMatchingFolder(trimmed);
                    }
                }
            }

            if (!string.IsNullOrEmpty(path) && Directory.Exists(path))
            {
                OverlayHudForm.ShowActionPill("ULTRON • Opening " + (Path.GetFileName(path.TrimEnd('\\')) ?? path));
                Process p = Process.Start(new ProcessStartInfo("explorer.exe", "\"" + path + "\"") { UseShellExecute = true });
                YieldAndFocusLaunched(p, Path.GetFileName(path.TrimEnd('\\')));
                return Ok("Opened folder: " + path);
            }
            return Fail("PC par \"" + raw + "\" folder nahi mila, Boss.");
        }

        private static string FindMatchingFolder(string query)
        {
            if (string.IsNullOrWhiteSpace(query)) return null;
            string q = query.Trim().ToLowerInvariant();
            string[] roots = new string[]
            {
                @"C:\", @"D:\", @"E:\",
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
                Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads")
            };
            for (int r = 0; r < roots.Length; r++)
            {
                if (!Directory.Exists(roots[r])) continue;
                try
                {
                    foreach (string dir in Directory.GetDirectories(roots[r]))
                    {
                        string name = Path.GetFileName(dir).ToLowerInvariant();
                        if (name == q || name.Contains(q)) return dir;
                    }
                }
                catch { }
            }
            return null;
        }

        private static string FindMatchingFileOrFolder(string query, bool preferExecutable)
        {
            if (string.IsNullOrWhiteSpace(query)) return null;
            string q = query.Trim().ToLowerInvariant();
            string[] roots = new string[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Start Menu\Programs"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), @"Microsoft\Windows\Start Menu\Programs"),
                @"C:\", @"D:\", @"E:\",
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)
            };
            List<string> hits = new List<string>();
            for (int r = 0; r < roots.Length; r++)
            {
                if (!Directory.Exists(roots[r])) continue;
                SearchDirSafe(roots[r], q, 0, 2, hits);
                if (hits.Count > 0)
                {
                    if (preferExecutable)
                    {
                        foreach (string h in hits)
                        {
                            string ext = Path.GetExtension(h).ToLowerInvariant();
                            if (ext == ".lnk" || ext == ".exe" || ext == ".url") return h;
                        }
                    }
                    return hits[0];
                }
            }
            return FindMatchingFolder(query);
        }

        private static Dictionary<string, object> HandleVolume(string mode, int? pct)
        {
            string msg = RunStaAction(delegate
            {
                if (pct.HasValue)
                {
                    int v = EndpointAudio.SetVolume(pct.Value);
                    OverlayHudForm.ShowActionPill("ULTRON • Volume " + v + "%");
                    return "Volume set to " + v + "%.";
                }
                string m = (mode ?? "up").ToLowerInvariant();
                if (m.Contains("unmute"))
                {
                    EndpointAudio.SetMute(false);
                    int uv = EndpointAudio.GetVolume();
                    OverlayHudForm.ShowActionPill("ULTRON • Unmuted (" + uv + "%)");
                    return "Unmuted (" + uv + "%).";
                }
                if (m.Contains("mute"))
                {
                    EndpointAudio.SetMute(true);
                    OverlayHudForm.ShowActionPill("ULTRON • Muted");
                    return "Audio muted.";
                }
                if (m.Contains("max") || m.Contains("full"))
                {
                    int mv = EndpointAudio.SetVolume(100);
                    OverlayHudForm.ShowActionPill("ULTRON • Volume " + mv + "%");
                    return "Volume 100%.";
                }
                int cur = EndpointAudio.GetVolume();
                int next = m.Contains("down") ? Math.Max(0, cur - 10) : Math.Min(100, cur + 10);
                int fv = EndpointAudio.SetVolume(next);
                OverlayHudForm.ShowActionPill("ULTRON • Volume " + fv + "%");
                return "Volume " + fv + "%.";
            });
            return Ok(msg);
        }

        private static Dictionary<string, object> HandleBrightness(string mode, int? pct)
        {
            string ps;
            if (pct.HasValue)
            {
                int v = Math.Max(5, Math.Min(100, pct.Value));
                ps = "$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue | Select-Object -First 1;"
                    + "if ($m) { $m.WmiSetBrightness(1, " + v + "); Write-Output '" + v + "' }";
            }
            else
            {
                bool down = (mode ?? "up").ToLowerInvariant().Contains("down");
                int delta = down ? -15 : 15;
                ps = "$cur = (Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1).CurrentBrightness;"
                    + "if ($null -ne $cur) { $next = [Math]::Max(5, [Math]::Min(100, [int]$cur + (" + delta + ")));"
                    + "(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1).WmiSetBrightness(1, $next); Write-Output $next }";
            }
            string outStr = RunPsEncoded(ps);
            int val;
            if (int.TryParse(outStr, out val))
            {
                OverlayHudForm.ShowActionPill("ULTRON • Brightness " + val + "%");
                return Ok("Brightness set to " + val + "%.");
            }
            return Fail("Monitor WMI brightness control available nahi hai (laptop screen par kaam karta hai).");
        }

        private static Dictionary<string, object> HandleMedia(string mode)
        {
            string m = (mode ?? "play_pause").ToLowerInvariant();
            byte vk = 0xB3;
            string label = "Play/Pause";
            if (m.Contains("next")) { vk = 0xB0; label = "Next Track"; }
            else if (m.Contains("prev")) { vk = 0xB1; label = "Previous Track"; }
            else if (m.Contains("stop")) { vk = 0xB2; label = "Media Stopped"; }
            NativeWin32.TapKey(vk);
            OverlayHudForm.ShowActionPill("ULTRON • " + label);
            return Ok(label + ".");
        }

        private static Dictionary<string, object> HandleWindow(string op)
        {
            string o = (op ?? "minimize_all").ToLowerInvariant();
            string label = "Desktop shown";
            if (o.Contains("switch") || o.Contains("alt_tab")) { NativeWin32.ChordKeys(0x12, 0x09); label = "Switched window"; }
            else if (o.Contains("close_tab")) { NativeWin32.ChordKeys(0x11, 0x57); label = "Closed tab"; }
            else if (o.Contains("new_tab")) { NativeWin32.ChordKeys(0x11, 0x54); label = "New tab"; }
            else if (o.Contains("close")) { NativeWin32.ChordKeys(0x12, 0x73); label = "Closed window"; }
            else if (o.Contains("maximize")) { NativeWin32.ChordKeys(0x5B, 0x26); label = "Window maximized"; }
            else if (o.Contains("minimize_win") || o == "minimize") { NativeWin32.ChordKeys(0x5B, 0x28); label = "Window minimized"; }
            else if (o.Contains("snap_left")) { NativeWin32.ChordKeys(0x5B, 0x25); label = "Snapped left"; }
            else if (o.Contains("snap_right")) { NativeWin32.ChordKeys(0x5B, 0x27); label = "Snapped right"; }
            else if (o.Contains("scroll_down")) { NativeWin32.TapKey(0x22); label = "Scrolled down"; }
            else if (o.Contains("scroll_up")) { NativeWin32.TapKey(0x21); label = "Scrolled up"; }
            else if (o.Contains("copy")) { NativeWin32.ChordKeys(0x11, 0x43); label = "Copied"; }
            else if (o.Contains("paste")) { NativeWin32.ChordKeys(0x11, 0x56); label = "Pasted"; }
            else if (o.Contains("undo")) { NativeWin32.ChordKeys(0x11, 0x5A); label = "Undo"; }
            else if (o.Contains("save")) { NativeWin32.ChordKeys(0x11, 0x53); label = "Saved"; }
            else if (o.Contains("enter")) { NativeWin32.TapKey(0x0D); label = "Enter"; }
            else if (o.Contains("escape")) { NativeWin32.TapKey(0x1B); label = "Escape"; }
            else { NativeWin32.ChordKeys(0x5B, 0x44); }
            OverlayHudForm.ShowActionPill("ULTRON • " + label);
            return Ok(label + ".");
        }

        private static Dictionary<string, object> HandleTypeText(string text)
        {
            if (string.IsNullOrEmpty(text)) return Fail("Kya type karna hai PC par, Boss?");
            RunStaAction(delegate
            {
                Clipboard.SetText(text);
                Thread.Sleep(50);
                NativeWin32.ChordKeys(0x11, 0x56);
                return "OK";
            });
            string preview = text.Length > 42 ? text.Substring(0, 42) + "..." : text;
            OverlayHudForm.ShowActionPill("ULTRON • Typed: " + preview);
            return Ok("Typed \"" + preview + "\".");
        }

        private static Dictionary<string, object> HandleScreenshot()
        {
            string shotsDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures), "Screenshots");
            Directory.CreateDirectory(shotsDir);
            string stamp = DateTime.Now.ToString("yyyy-MM-dd_HH-mm-ss");
            string outFile = Path.Combine(shotsDir, "ULTRON_" + stamp + ".png");

            Rectangle bounds = Screen.PrimaryScreen.Bounds;
            using (Bitmap bmp = new Bitmap(bounds.Width, bounds.Height))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
                }
                bmp.Save(outFile, ImageFormat.Png);
            }
            OverlayHudForm.ShowActionPill("ULTRON • Screenshot Saved");
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["path"] = outFile;
            return Ok("Screenshot saved: " + outFile, d);
        }

        private static Dictionary<string, object> HandleSystemStats()
        {
            NativeWin32.MEMORYSTATUSEX mem = new NativeWin32.MEMORYSTATUSEX();
            mem.dwLength = (uint)Marshal.SizeOf(typeof(NativeWin32.MEMORYSTATUSEX));
            NativeWin32.GlobalMemoryStatusEx(ref mem);
            double totalGb = Math.Round(mem.ullTotalPhys / (1024.0 * 1024.0 * 1024.0), 1);
            double usedGb = Math.Round((mem.ullTotalPhys - mem.ullAvailPhys) / (1024.0 * 1024.0 * 1024.0), 1);

            int cpu = 0;
            try
            {
                using (ManagementObjectSearcher s = new ManagementObjectSearcher("SELECT LoadPercentage FROM Win32_Processor"))
                {
                    int sum = 0;
                    int cnt = 0;
                    foreach (ManagementObject mo in s.Get())
                    {
                        if (mo["LoadPercentage"] != null) { sum += Convert.ToInt32(mo["LoadPercentage"]); cnt++; }
                    }
                    if (cnt > 0) cpu = sum / cnt;
                }
            }
            catch { }

            PowerStatus ps = SystemInformation.PowerStatus;
            string bat = ps.BatteryChargeStatus == BatteryChargeStatus.NoSystemBattery
                ? "AC Desktop"
                : string.Format("{0}% ({1})", Math.Round(ps.BatteryLifePercent * 100), ps.PowerLineStatus == PowerLineStatus.Online ? "Charging" : "Battery");

            OverlayHudForm.ShowActionPill(string.Format("CPU {0}% • RAM {1}/{2}GB • {3}", cpu, usedGb, totalGb, bat), 3000);
            return Ok(string.Format("PC Stats -> CPU: {0}% | RAM: {1}/{2} GB | Battery: {3}", cpu, usedGb, totalGb, bat));
        }

        private static Dictionary<string, object> HandleListWindows()
        {
            List<string> items = new List<string>();
            foreach (Process p in Process.GetProcesses())
            {
                try
                {
                    if (p.MainWindowHandle != IntPtr.Zero && !string.IsNullOrWhiteSpace(p.MainWindowTitle))
                    {
                        items.Add(p.ProcessName + ": " + p.MainWindowTitle);
                    }
                }
                catch { }
            }
            if (items.Count == 0) return Ok("PC par abhi koi visible app window open nahi hai, Boss.");
            return Ok("PC par abhi yeh open hai: " + string.Join(" | ", items.ToArray()));
        }

        private static Dictionary<string, object> HandleFindFile(string query, string mode)
        {
            if (string.IsNullOrEmpty(query)) return Fail("Kaunsi file dhundhni hai PC par, Boss?");
            string[] roots = new string[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
                Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads")
            };
            List<string> hits = new List<string>();
            string qLower = query.ToLowerInvariant();
            foreach (string root in roots)
            {
                if (!Directory.Exists(root)) continue;
                SearchDirSafe(root, qLower, 0, 2, hits);
                if (hits.Count >= 6) break;
            }
            if (hits.Count == 0) return Ok("Desktop, Documents aur Downloads mein \"" + query + "\" naam ki file nahi mili, Boss.");
            bool shouldOpen = string.Equals(mode, "open", StringComparison.OrdinalIgnoreCase);
            if (shouldOpen)
            {
                Process p = Process.Start(new ProcessStartInfo(hits[0]) { UseShellExecute = true });
                YieldAndFocusLaunched(p, Path.GetFileNameWithoutExtension(hits[0]));
            }
            return Ok((shouldOpen ? "Open kar diya" : "PC par files mili") + ": " + string.Join(" | ", hits.ToArray()));
        }

        private static void SearchDirSafe(string dir, string qLower, int depth, int maxDepth, List<string> hits)
        {
            if (hits.Count >= 6 || depth > maxDepth) return;
            try
            {
                foreach (string f in Directory.GetFiles(dir))
                {
                    if (Path.GetFileName(f).ToLowerInvariant().Contains(qLower))
                    {
                        hits.Add(f);
                        if (hits.Count >= 6) return;
                    }
                }
                if (depth < maxDepth)
                {
                    foreach (string sub in Directory.GetDirectories(dir))
                    {
                        SearchDirSafe(sub, qLower, depth + 1, maxDepth, hits);
                        if (hits.Count >= 6) return;
                    }
                }
            }
            catch { }
        }
    }

    internal sealed class HotkeyWindow : Form
    {
        private const int HOTKEY_ID = 0x4789;
        private const int HOTKEY_LISTEN_ID = 0x478A;
        private Action _onTrigger;
        private Action _onListen;

        public HotkeyWindow(Action onTrigger, Action onListen)
        {
            _onTrigger = onTrigger;
            _onListen = onListen;
            ShowInTaskbar = false;
            WindowState = FormWindowState.Minimized;
            FormBorderStyle = FormBorderStyle.None;
            Size = new Size(0, 0);
            IntPtr h = Handle;
            NativeWin32.RegisterHotKey(h, HOTKEY_ID, (uint)(NativeWin32.MOD_CONTROL | NativeWin32.MOD_ALT), (uint)Keys.U);
            NativeWin32.RegisterHotKey(h, HOTKEY_LISTEN_ID, (uint)(NativeWin32.MOD_CONTROL | NativeWin32.MOD_ALT), (uint)Keys.Space);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeWin32.WM_HOTKEY)
            {
                int id = m.WParam.ToInt32();
                if (id == HOTKEY_ID && _onTrigger != null) _onTrigger();
                else if (id == HOTKEY_LISTEN_ID && _onListen != null) _onListen();
            }
            base.WndProc(ref m);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            try { NativeWin32.UnregisterHotKey(Handle, HOTKEY_ID); } catch { }
            try { NativeWin32.UnregisterHotKey(Handle, HOTKEY_LISTEN_ID); } catch { }
            base.OnFormClosing(e);
        }
    }

    internal static class Program
    {
        private const int Port = 4789;
        private const string RunKeyPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValueName = "UltronDesktopAgent";
        private const string CloudUltronUrl = "https://ultron-seven-beta.vercel.app";
        private static Process _desktopAppProc = null;

        private static string ResolveAppUrl()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:3000/");
                req.Timeout = 280;
                req.Method = "HEAD";
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)resp.StatusCode < 500) return "http://127.0.0.1:3000";
                }
            }
            catch { }
            return CloudUltronUrl;
        }

        private static void ReplaceExistingAgentInstances()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Port + "/shutdown");
                req.Method = "POST";
                req.Timeout = 500;
                req.ContentLength = 0;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) { }
                Thread.Sleep(250);
            }
            catch { }

            try
            {
                int currentPid = Process.GetCurrentProcess().Id;
                Process[] all = Process.GetProcesses();
                for (int i = 0; i < all.Length; i++)
                {
                    Process p = all[i];
                    try
                    {
                        if (p.Id == currentPid) continue;
                        string name = p.ProcessName ?? "";
                        if (name.StartsWith("ULTRON-Desktop", StringComparison.OrdinalIgnoreCase) ||
                            name.StartsWith("ULTRON-PC-Agent", StringComparison.OrdinalIgnoreCase))
                        {
                            try { p.CloseMainWindow(); } catch { }
                            if (!p.WaitForExit(400))
                            {
                                try { p.Kill(); p.WaitForExit(1500); } catch { }
                            }
                        }
                    }
                    catch { }
                    finally { try { p.Dispose(); } catch { } }
                }
            }
            catch { }
        }

        [STAThread]
        private static void Main(string[] args)
        {
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768 | SecurityProtocolType.Tls;
                ServicePointManager.DefaultConnectionLimit = 12;
            }
            catch { }

            bool startHiddenTray = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "--tray", StringComparison.OrdinalIgnoreCase)) startHiddenTray = true;
            }

            bool createdNew;
            Mutex mutex = new Mutex(true, @"Local\ULTRON_PC_AGENT_MUTEX_4789", out createdNew);
            if (!createdNew)
            {
                if (startHiddenTray) { mutex.Close(); return; }
                try { mutex.Close(); } catch { }
                ReplaceExistingAgentInstances();
                Thread.Sleep(350);
                mutex = new Mutex(true, @"Local\ULTRON_PC_AGENT_MUTEX_4789", out createdNew);
                if (!createdNew)
                {
                    try { createdNew = mutex.WaitOne(1500); }
                    catch (AbandonedMutexException) { createdNew = true; }
                    catch { createdNew = false; }
                }
            }

            using (mutex)
            {
                if (!createdNew)
                {
                    MessageBox.Show("ULTRON Desktop pehle se running hai — System Tray mein check karein.", "ULTRON Desktop", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }

                try
                {
                    string appUrl = ResolveAppUrl();
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);

                    string installedExe = EnsureSelfInstalledAndShortcuts();

                    OverlayHudForm.EnsureInitializedOnUiThread();
                    UltronBackgroundEngine bgEngine = new UltronBackgroundEngine(appUrl);
                    HotkeyWindow hotkeyWin = new HotkeyWindow(
                        delegate { LaunchDesktopAppWindow(appUrl, false); },
                        delegate { bgEngine.TriggerDirectListen(); }
                    );

                    HttpListener listener = null;
                    for (int attempt = 0; attempt < 5; attempt++)
                    {
                        try
                        {
                            listener = new HttpListener();
                            listener.Prefixes.Add("http://127.0.0.1:" + Port + "/");
                            listener.Start();
                            break;
                        }
                        catch
                        {
                            listener = null;
                            Thread.Sleep(300);
                        }
                    }

                    if (listener != null)
                    {
                        Thread serverThread = new Thread(delegate() { RunServer(listener); });
                        serverThread.IsBackground = true;
                        serverThread.Start();
                    }

                    NotifyIcon tray = new NotifyIcon();
                    tray.Icon = SystemIcons.Shield;
                    tray.Text = "ULTRON Desktop — 'Hey Ultron' Active";
                    tray.Visible = true;
                    tray.DoubleClick += delegate { LaunchDesktopAppWindow(appUrl, false); };

                    ContextMenuStrip menu = new ContextMenuStrip();
                    ToolStripMenuItem headerItem = new ToolStripMenuItem("ULTRON AI Desktop Service");
                    headerItem.Enabled = false;
                    menu.Items.Add(headerItem);
                    menu.Items.Add(new ToolStripSeparator());

                    ToolStripMenuItem openUiItem = new ToolStripMenuItem("Open ULTRON Web App (Ctrl+Alt+U)");
                    openUiItem.Click += delegate { LaunchDesktopAppWindow(appUrl, false); };
                    menu.Items.Add(openUiItem);

                    ToolStripMenuItem listenNowItem = new ToolStripMenuItem("Speak Command Now (Ctrl+Alt+Space)");
                    listenNowItem.Click += delegate { bgEngine.TriggerDirectListen(); };
                    menu.Items.Add(listenNowItem);

                    menu.Items.Add(new ToolStripSeparator());

                    ToolStripMenuItem wakeItem = new ToolStripMenuItem("Home-Screen Wake ('Hey Ultron')");
                    wakeItem.Checked = true;
                    wakeItem.Click += delegate
                    {
                        bool next = !bgEngine.WakeListeningEnabled;
                        bgEngine.SetWakeListening(next);
                        wakeItem.Checked = next;
                    };
                    menu.Items.Add(wakeItem);

                    ToolStripMenuItem ttsItem = new ToolStripMenuItem("Neural Voice Replies");
                    ttsItem.Checked = bgEngine.VoiceRepliesEnabled;
                    ttsItem.Click += delegate
                    {
                        bgEngine.VoiceRepliesEnabled = !bgEngine.VoiceRepliesEnabled;
                        ttsItem.Checked = bgEngine.VoiceRepliesEnabled;
                    };
                    menu.Items.Add(ttsItem);

                    ToolStripMenuItem startupItem = new ToolStripMenuItem("Auto-Start on Windows Boot (--tray)");
                    startupItem.Checked = IsStartupEnabled();
                    startupItem.Click += delegate
                    {
                        bool next = !startupItem.Checked;
                        SetStartupEnabled(next, installedExe);
                        startupItem.Checked = IsStartupEnabled();
                        tray.ShowBalloonTip(2500, "ULTRON Desktop",
                            startupItem.Checked ? "Auto-Start enabled! Say 'Hey Ultron' right after Windows boot." : "Auto-Start disabled.",
                            ToolTipIcon.Info);
                    };
                    menu.Items.Add(startupItem);

                    menu.Items.Add(new ToolStripSeparator());
                    ToolStripMenuItem exitItem = new ToolStripMenuItem("Stop & Exit ULTRON Desktop");
                    exitItem.Click += delegate
                    {
                        bgEngine.StopWakeListener();
                        try { if (listener != null) listener.Stop(); } catch { }
                        try { hotkeyWin.Close(); } catch { }
                        tray.Visible = false;
                        Application.Exit();
                    };
                    menu.Items.Add(exitItem);

                    tray.ContextMenuStrip = menu;

                    bgEngine.StartWakeListenerAuto();
                    if (!startHiddenTray)
                    {
                        LaunchDesktopAppWindow(appUrl, false);
                        OverlayHudForm.ShowActionPill("ULTRON Ready • Say 'Hey Ultron'", 2500);
                    }
                    else
                    {
                        OverlayHudForm.ShowActionPill("ULTRON Listening • Say 'Hey Ultron'", 2200);
                    }
                    Application.Run();
                }
                catch (Exception ex)
                {
                    MessageBox.Show("ULTRON startup error: " + ex.Message, "ULTRON Desktop", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
        }

        private static string EnsureSelfInstalledAndShortcuts()
        {
            string currentExe = Application.ExecutablePath;
            string installDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ULTRON Desktop");
            string targetExe = Path.Combine(installDir, "ULTRON-Desktop.exe");
            try
            {
                Directory.CreateDirectory(installDir);
                if (!string.Equals(Path.GetFullPath(currentExe), Path.GetFullPath(targetExe), StringComparison.OrdinalIgnoreCase))
                {
                    for (int attempt = 0; attempt < 4; attempt++)
                    {
                        try { File.Copy(currentExe, targetExe, true); break; }
                        catch
                        {
                            if (attempt == 3) throw;
                            Thread.Sleep(250);
                        }
                    }
                }
                else
                {
                    targetExe = currentExe;
                }
                CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "ULTRON Desktop.lnk"), targetExe, installDir);
                string startMenuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs");
                CreateShortcut(Path.Combine(startMenuDir, "ULTRON Desktop.lnk"), targetExe, installDir);
            }
            catch { targetExe = currentExe; }
            return targetExe;
        }

        private static void CreateShortcut(string shortcutPath, string targetExe, string workingDir)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                object shell = Activator.CreateInstance(shellType);
                object lnk = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type lnkType = lnk.GetType();
                lnkType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, lnk, new object[] { targetExe });
                lnkType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, lnk, new object[] { workingDir });
                lnkType.InvokeMember("Description", BindingFlags.SetProperty, null, lnk, new object[] { "ULTRON Desktop AI Assistant" });
                lnkType.InvokeMember("Save", BindingFlags.InvokeMethod, null, lnk, null);
            }
            catch { }
        }

        public static bool LaunchDesktopAppWindow(string baseUrl, bool quickListen)
        {
            try
            {
                if (_desktopAppProc != null && !_desktopAppProc.HasExited)
                {
                    _desktopAppProc.Refresh();
                    if (_desktopAppProc.MainWindowHandle != IntPtr.Zero)
                    {
                        NativeWin32.ForceForegroundWindow(_desktopAppProc.MainWindowHandle);
                        return true;
                    }
                }

                string url = baseUrl;
                if (quickListen) url += (url.Contains("?") ? "&" : "?") + "quickListen=1";

                Rectangle wa = Screen.PrimaryScreen.WorkingArea;
                int winW = Math.Min(500, Math.Max(420, wa.Width / 3));
                int winH = Math.Min(880, wa.Height - 28);
                int posX = wa.Right - winW - 14;
                int posY = wa.Top + 14;

                string chrome64 = @"C:\Program Files\Google\Chrome\Application\chrome.exe";
                string chrome86 = @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe";
                string edge86 = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
                string edge64 = @"C:\Program Files\Microsoft\Edge\Application\msedge.exe";

                string browser = File.Exists(chrome64) ? chrome64 : File.Exists(chrome86) ? chrome86 : File.Exists(edge86) ? edge86 : File.Exists(edge64) ? edge64 : null;
                if (browser != null)
                {
                    bool isChrome = browser.IndexOf("chrome", StringComparison.OrdinalIgnoreCase) >= 0;
                    string userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ULTRON Desktop", isChrome ? "ChromeAppProfile" : "WebProfile");
                    Directory.CreateDirectory(userData);
                    string args = string.Format("--app=\"{0}\" --user-data-dir=\"{1}\" --window-size={2},{3} --window-position={4},{5}",
                        url, userData, winW, winH, posX, posY);
                    _desktopAppProc = Process.Start(new ProcessStartInfo(browser, args) { UseShellExecute = false });
                    return true;
                }
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                return false;
            }
            catch { return false; }
        }

        public static bool IsStartupEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false))
                {
                    return key != null && key.GetValue(RunValueName) != null;
                }
            }
            catch { return false; }
        }

        public static void SetStartupEnabled(bool enable, string exePath)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKeyPath, true))
                {
                    if (key == null) return;
                    if (enable) key.SetValue(RunValueName, "\"" + exePath + "\" --tray");
                    else key.DeleteValue(RunValueName, false);
                }
            }
            catch { }
        }

        private static void RunServer(HttpListener listener)
        {
            JavaScriptSerializer json = new JavaScriptSerializer();
            json.MaxJsonLength = 10485760;
            while (listener.IsListening)
            {
                HttpListenerContext ctx = null;
                try { ctx = listener.GetContext(); }
                catch { break; }

                ThreadPool.QueueUserWorkItem(delegate(object state)
                {
                    HttpListenerContext c = (HttpListenerContext)state;
                    try
                    {
                        string origin = c.Request.Headers["Origin"];
                        c.Response.Headers["Access-Control-Allow-Origin"] = string.IsNullOrEmpty(origin) ? "*" : origin;
                        c.Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
                        c.Response.Headers["Access-Control-Allow-Headers"] = "Content-Type";
                        c.Response.Headers["Access-Control-Allow-Private-Network"] = "true";
                        c.Response.Headers["Vary"] = "Origin";

                        if (c.Request.HttpMethod == "OPTIONS")
                        {
                            c.Response.StatusCode = 204;
                            c.Response.Close();
                            return;
                        }

                        string path = (c.Request.Url.AbsolutePath ?? "/").TrimEnd('/');
                        if (string.IsNullOrEmpty(path)) path = "/";

                        if (c.Request.HttpMethod == "GET" && (path == "/" || path == "/status"))
                        {
                            Dictionary<string, object> st = new Dictionary<string, object>();
                            st["available"] = true;
                            st["mode"] = "local_agent";
                            st["platform"] = "win32";
                            st["hostname"] = Environment.MachineName;
                            st["capabilities"] = new string[] { "vision", "mouse", "ui_automation", "hud_overlay", "hotkey", "native_window", "wake_word" };
                            WriteJson(c.Response, 200, json.Serialize(st));
                            return;
                        }

                        if (c.Request.HttpMethod == "GET" && path == "/screen")
                        {
                            Dictionary<string, object> snap = PcExecutor.CaptureScreenSnapshot();
                            WriteJson(c.Response, 200, json.Serialize(snap));
                            return;
                        }

                        if (c.Request.HttpMethod == "POST" && path == "/abort")
                        {
                            NativeWin32.AbortRequested = true;
                            WriteJson(c.Response, 200, "{\"ok\":true,\"aborted\":true}");
                            return;
                        }

                        if (c.Request.HttpMethod == "POST" && path == "/shutdown")
                        {
                            WriteJson(c.Response, 200, "{\"ok\":true,\"shuttingDown\":true}");
                            ThreadPool.QueueUserWorkItem(delegate
                            {
                                Thread.Sleep(120);
                                try { listener.Stop(); } catch { }
                                try { Environment.Exit(0); } catch { }
                            });
                            return;
                        }

                        if (c.Request.HttpMethod == "POST" && path == "/execute")
                        {
                            NativeWin32.AbortRequested = false;
                            string body;
                            using (StreamReader sr = new StreamReader(c.Request.InputStream, Encoding.UTF8))
                            {
                                body = sr.ReadToEnd();
                            }
                            Dictionary<string, object> spec = json.Deserialize<Dictionary<string, object>>(string.IsNullOrEmpty(body) ? "{}" : body);
                            Dictionary<string, object> result = PcExecutor.Execute(spec ?? new Dictionary<string, object>());
                            int code = (result.ContainsKey("ok") && result["ok"] is bool && (bool)result["ok"]) ? 200 : 400;
                            WriteJson(c.Response, code, json.Serialize(result));
                            return;
                        }

                        WriteJson(c.Response, 404, "{\"ok\":false,\"message\":\"Not found\"}");
                    }
                    catch (Exception ex)
                    {
                        try
                        {
                            Dictionary<string, object> err = new Dictionary<string, object>();
                            err["ok"] = false;
                            err["message"] = ex.Message;
                            WriteJson(c.Response, 500, json.Serialize(err));
                        }
                        catch { }
                    }
                }, ctx);
            }
        }

        private static void WriteJson(HttpListenerResponse resp, int status, string payload)
        {
            byte[] buf = Encoding.UTF8.GetBytes(payload);
            resp.StatusCode = status;
            resp.ContentType = "application/json; charset=utf-8";
            resp.ContentLength64 = buf.Length;
            resp.OutputStream.Write(buf, 0, buf.Length);
            resp.Close();
        }
    }
}
