import type { CapacitorConfig } from "@capacitor/cli";

const prodOrigin = "https://aven360.avenautomation.in";
const configuredUrl = (process.env.CAPACITOR_SERVER_URL || "").trim();
const serverUrl = configuredUrl || prodOrigin;
const isLocalTestServer = /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/i.test(serverUrl);
const serverHost = (() => {
  try {
    return new URL(serverUrl).hostname;
  } catch {
    return "aven360.avenautomation.in";
  }
})();

const config: CapacitorConfig = {
  appId: "in.avenautomation.aven360",
  appName: "AVEN360 ERP",
  webDir: "mobile/shell",
  server: {
    url: serverUrl,
    cleartext: isLocalTestServer,
    androidScheme: "https",
    allowNavigation: [serverHost, "aven360.avenautomation.in"],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    appendUserAgent: "AVEN360-Android/1.0",
  },
  ios: {
    contentInset: "automatic",
    allowsLinkPreview: false,
    limitsNavigationsToAppBoundDomains: true,
    appendUserAgent: "AVEN360-iOS/1.0",
    scrollEnabled: true,
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },
};

export default config;
