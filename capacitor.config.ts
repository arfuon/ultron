import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.ultron.assistant",
  appName: "ULTRON",
  webDir: "mobile-shell",
  server: {
    url: "https://ultron-seven-beta.vercel.app",
    androidScheme: "https",
    cleartext: false,
    allowNavigation: ["ultron-seven-beta.vercel.app"],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
