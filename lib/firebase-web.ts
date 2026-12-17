"use client";

import type { FirebaseApp } from "firebase/app";
import type { Messaging } from "firebase/messaging";
import { getNativeDeviceHeaders, isCapacitorNative, isIosStandalonePwa } from "./native-bridge";

/**
 * Public Firebase Web configuration & VAPID key (client-safe identifiers for FCM only).
 * Server credentials (FIREBASE_SERVICE_ACCOUNT_JSON) remain strictly server-side.
 */
export const FIREBASE_WEB_PUBLIC_CONFIG = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyCuPetVZ6zVzahkdJafFcR-mWMpHjO6IWg",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "aven360-a85f0.firebaseapp.com",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "aven360-a85f0",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "aven360-a85f0.firebasestorage.app",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "730294587870",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:730294587870:web:760d47c7e59d88c3360d4f",
};

export const FIREBASE_WEB_VAPID_KEY =
  process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ||
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
  "BPvtq7Pe33pAxEPi3RzBQ8ack8kWZsVEv9EpyoUXj3yp0lo0VUuOesQtDmqZ-PEfIlsxwbN7VS3tR-3IkFzlER4";

export interface WebPushSupportState {
  supported: boolean;
  isIos: boolean;
  isIosPwa: boolean;
  permission: NotificationPermission | "unsupported";
  reasonCode:
    | "READY"
    | "NATIVE_SHELL"
    | "INSECURE_CONTEXT"
    | "IOS_ADD_TO_HOME_SCREEN_REQUIRED"
    | "BROWSER_UNSUPPORTED"
    | "PERMISSION_DENIED";
  message: string;
}

async function getFirebaseClientApp(): Promise<FirebaseApp> {
  const { getApp, getApps, initializeApp } = await import("firebase/app");
  return getApps().length > 0 ? getApp() : initializeApp(FIREBASE_WEB_PUBLIC_CONFIG);
}

async function getFirebaseClientMessaging(): Promise<Messaging | null> {
  if (typeof window === "undefined" || isCapacitorNative()) return null;
  try {
    const { getMessaging, isSupported } = await import("firebase/messaging");
    const ok = await isSupported();
    if (!ok) return null;
    const app = await getFirebaseClientApp();
    return getMessaging(app);
  } catch {
    return null;
  }
}

export async function detectWebPushEnvironment(): Promise<WebPushSupportState> {
  if (typeof window === "undefined") {
    return {
      supported: false,
      isIos: false,
      isIosPwa: false,
      permission: "unsupported",
      reasonCode: "BROWSER_UNSUPPORTED",
      message: "Browser environment unavailable.",
    };
  }
  if (isCapacitorNative()) {
    return {
      supported: false,
      isIos: false,
      isIosPwa: false,
      permission: "unsupported",
      reasonCode: "NATIVE_SHELL",
      message: "Native shell registers device push tokens directly.",
    };
  }
  const ua = window.navigator?.userAgent || "";
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isIosPwa = isIosStandalonePwa();

  if (!window.isSecureContext) {
    return {
      supported: false,
      isIos,
      isIosPwa,
      permission: "unsupported",
      reasonCode: "INSECURE_CONTEXT",
      message: "Push notifications require HTTPS (or localhost).",
    };
  }

  if (isIos && !isIosPwa) {
    return {
      supported: false,
      isIos: true,
      isIosPwa: false,
      permission: "unsupported",
      reasonCode: "IOS_ADD_TO_HOME_SCREEN_REQUIRED",
      message:
        "On iPhone/iPad, tap Safari Share -> Add to Home Screen first (iOS 16.4+), then open the installed AVEN360 app to enable Push Notifications.",
    };
  }

  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return {
      supported: false,
      isIos,
      isIosPwa,
      permission: "unsupported",
      reasonCode: "BROWSER_UNSUPPORTED",
      message: isIos
        ? "Web Push requires iOS/iPadOS 16.4 or newer opened from the Home Screen PWA icon."
        : "This browser does not support Service Worker Web Push notifications.",
    };
  }

  const { isSupported: isFirebaseMessagingSupported } = await import("firebase/messaging").catch(() => ({ isSupported: async () => false }));
  const sdkSupported = await isFirebaseMessagingSupported().catch(() => false);
  if (!sdkSupported) {
    return {
      supported: false,
      isIos,
      isIosPwa,
      permission: Notification.permission,
      reasonCode: "BROWSER_UNSUPPORTED",
      message: "Firebase Web Messaging is unsupported in this browser mode (e.g., private browsing).",
    };
  }

  if (Notification.permission === "denied") {
    return {
      supported: true,
      isIos,
      isIosPwa,
      permission: "denied",
      reasonCode: "PERMISSION_DENIED",
      message: "Notifications are blocked in browser site settings. Re-enable notifications for this site to receive alerts.",
    };
  }

  return {
    supported: true,
    isIos,
    isIosPwa,
    permission: Notification.permission,
    reasonCode: "READY",
    message:
      Notification.permission === "granted"
        ? "Push notifications enabled cleanly via Firebase Cloud Messaging."
        : "Ready to enable browser push notifications.",
  };
}

export async function registerFirebaseWebPushToken(params: {
  tabToken?: string;
  interactive?: boolean;
}): Promise<{
  supported: boolean;
  subscribed: boolean;
  permission: NotificationPermission | "unsupported";
  reason?: string;
}> {
  const env = await detectWebPushEnvironment();
  if (!env.supported) {
    return { supported: false, subscribed: false, permission: env.permission, reason: env.message };
  }
  if (env.reasonCode === "PERMISSION_DENIED") {
    return { supported: true, subscribed: false, permission: "denied", reason: env.message };
  }

  if (Notification.permission !== "granted") {
    if (!params.interactive) {
      return {
        supported: true,
        subscribed: false,
        permission: Notification.permission,
        reason: "Notification permission has not been granted yet.",
      };
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      return {
        supported: true,
        subscribed: false,
        permission: perm,
        reason: perm === "denied" ? "Notifications were blocked by the browser." : "Notification prompt was dismissed.",
      };
    }
  }

  try {
    const reg =
      (await navigator.serviceWorker.getRegistration("/sw.js")) ||
      (await navigator.serviceWorker.register("/sw.js")) ||
      (await navigator.serviceWorker.ready);
    await navigator.serviceWorker.ready;

    const messaging = await getFirebaseClientMessaging();
    if (!messaging) {
      return {
        supported: false,
        subscribed: false,
        permission: Notification.permission,
        reason: "Firebase Messaging SDK unavailable in this browser context.",
      };
    }

    const { getToken } = await import("firebase/messaging");
    const fcmToken = await getToken(messaging, {
      vapidKey: FIREBASE_WEB_VAPID_KEY,
      serviceWorkerRegistration: reg,
    });
    if (!fcmToken || fcmToken.startsWith("{")) {
      return {
        supported: true,
        subscribed: false,
        permission: Notification.permission,
        reason: "Unable to obtain a valid FCM registration token.",
      };
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(await getNativeDeviceHeaders()),
    };
    if (params.tabToken) headers["x-tab-session"] = params.tabToken;

    const res = await fetch("/api/mobile/push/register", {
      method: "POST",
      headers,
      body: JSON.stringify({
        token: fcmToken,
        platform: "web_push",
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        supported: true,
        subscribed: false,
        permission: Notification.permission,
        reason: err.error || "Server rejected Web Push token registration.",
      };
    }

    return { supported: true, subscribed: true, permission: "granted" };
  } catch (err: any) {
    return {
      supported: true,
      subscribed: false,
      permission: typeof Notification !== "undefined" ? Notification.permission : "unsupported",
      reason: err?.message || "Firebase Web Push registration failed.",
    };
  }
}

export async function revokeFirebaseWebPushClientToken(): Promise<void> {
  if (typeof window === "undefined" || isCapacitorNative()) return;
  try {
    const messaging = await getFirebaseClientMessaging();
    if (messaging) {
      const { deleteToken } = await import("firebase/messaging");
      await deleteToken(messaging).catch(() => {});
    }
  } catch {}
}

const recentForegroundNotifIds = new Set<string>();

export async function listenForegroundFirebaseMessages(
  onAlert: (msg: {
    title: string;
    body: string;
    tag: string;
    linkView?: string;
    linkRef?: string;
    recordRef?: string;
  }) => void
): Promise<() => void> {
  const messaging = await getFirebaseClientMessaging();
  if (!messaging) return () => {};
  const { onMessage } = await import("firebase/messaging");
  return onMessage(messaging, (payload) => {
    const data = payload?.data || {};
    const tag = String(data.tag || data.notifId || `${data.module || "erp"}_${data.recordRef || ""}`);
    if (tag && recentForegroundNotifIds.has(tag)) return;
    if (tag) {
      recentForegroundNotifIds.add(tag);
      if (recentForegroundNotifIds.size > 100) {
        const first = recentForegroundNotifIds.values().next().value;
        if (first) recentForegroundNotifIds.delete(first);
      }
    }
    onAlert({
      title: String(payload?.notification?.title || "AVEN360 Workspace"),
      body: String(payload?.notification?.body || "Open AVEN360 to view your update."),
      tag,
      linkView: typeof data.linkView === "string" ? data.linkView : undefined,
      linkRef: typeof data.linkRef === "string" ? data.linkRef : undefined,
      recordRef: typeof data.recordRef === "string" ? data.recordRef : undefined,
    });
  });
}
