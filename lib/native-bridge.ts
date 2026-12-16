"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";

export interface NativeContactCandidate {
  id: string;
  name: string;
  phone: string;
  email: string;
}

export interface AvenNativeBridgeInterface {
  getDeviceInfo(): Promise<{
    platform: "android" | "ios";
    deviceManufacturer: string;
    deviceModel: string;
    osVersion: string;
    appVersion: string;
    buildNumber: number;
    installId: string;
    attestationType: string;
    riskFlags: { rootDetected?: boolean; debugBuild?: boolean; emulator?: boolean };
  }>;
  generateDeviceKey(opts?: { rotate?: boolean }): Promise<{
    publicKeySpkiB64: string;
    keyFingerprint: string;
    attestationType: string;
  }>;
  signDeviceChallenge(opts: { payload: string }): Promise<{ signatureB64: string }>;
  setSecureItem(opts: { key: string; value: string }): Promise<{ success: boolean }>;
  getSecureItem(opts: { key: string }): Promise<{ value: string | null }>;
  removeSecureItem(opts: { key: string }): Promise<{ success: boolean }>;
  clearAllSecureAuth(): Promise<{ success: boolean }>;
  authenticateBiometric(opts?: { title?: string; subtitle?: string }): Promise<{
    verified: boolean;
    unavailable?: boolean;
    error?: string;
  }>;
  pickSingleContact(): Promise<{ cancelled: boolean; name?: string; phone?: string; email?: string }>;
  pickMultipleContacts(): Promise<{
    cancelled: boolean;
    permissionDenied?: boolean;
    nativeMultiUi?: boolean;
    contacts?: NativeContactCandidate[];
  }>;
  setPrivacyScreen(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
}

const AvenNativeBridge = registerPlugin<AvenNativeBridgeInterface>("AvenNativeBridge");

export function isCapacitorNative(): boolean {
  try {
    return typeof window !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isIosStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as any;
  const isIos = /iPhone|iPad|iPod/i.test(nav.userAgent || "");
  const standalone = Boolean(nav.standalone) || window.matchMedia?.("(display-mode: standalone)").matches;
  return Boolean(isIos && standalone && !isCapacitorNative());
}

export function getRuntimePlatform(): "android" | "ios" | "ios_pwa" | "web" {
  if (isCapacitorNative()) {
    const p = Capacitor.getPlatform();
    if (p === "android") return "android";
    if (p === "ios") return "ios";
  }
  if (isIosStandalonePwa()) return "ios_pwa";
  return "web";
}

let cachedDeviceMeta: Awaited<ReturnType<AvenNativeBridgeInterface["getDeviceInfo"]>> | null = null;

export async function getNativeDeviceHeaders(): Promise<Record<string, string>> {
  const plat = getRuntimePlatform();
  const headers: Record<string, string> = { "x-aven-client-platform": plat };
  if (!isCapacitorNative()) return headers;

  try {
    if (!cachedDeviceMeta) {
      cachedDeviceMeta = await AvenNativeBridge.getDeviceInfo();
    }
    if (cachedDeviceMeta) {
      headers["x-aven-device-model"] = cachedDeviceMeta.deviceModel;
      headers["x-aven-device-manufacturer"] = cachedDeviceMeta.deviceManufacturer;
      headers["x-aven-os-version"] = cachedDeviceMeta.osVersion;
      headers["x-aven-app-version"] = cachedDeviceMeta.appVersion;
      headers["x-aven-build-number"] = String(cachedDeviceMeta.buildNumber);
      headers["x-aven-install-id"] = cachedDeviceMeta.installId;
      headers["x-aven-risk-flags"] = JSON.stringify(cachedDeviceMeta.riskFlags || {});
    }
    const storedDevTok = await AvenNativeBridge.getSecureItem({ key: "device_token" }).catch(() => null);
    if (storedDevTok?.value) {
      headers["x-aven-device-token"] = storedDevTok.value;
    }
  } catch {}
  return headers;
}

export async function bindNativeDeviceAfterLogin(tabToken?: string): Promise<void> {
  if (!isCapacitorNative()) return;
  try {
    const [devMeta, keyRes] = await Promise.all([
      AvenNativeBridge.getDeviceInfo(),
      AvenNativeBridge.generateDeviceKey({ rotate: false }),
    ]);
    cachedDeviceMeta = devMeta;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "x-aven-client-platform": devMeta.platform,
      "x-aven-device-model": devMeta.deviceModel,
      "x-aven-device-manufacturer": devMeta.deviceManufacturer,
      "x-aven-os-version": devMeta.osVersion,
      "x-aven-app-version": devMeta.appVersion,
      "x-aven-build-number": String(devMeta.buildNumber),
      "x-aven-install-id": devMeta.installId,
    };
    if (tabToken) headers["x-tab-session"] = tabToken;

    const res = await fetch("/api/mobile/devices", {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "challenge",
        purpose: "bind",
        platform: devMeta.platform,
        deviceModel: devMeta.deviceModel,
        deviceManufacturer: devMeta.deviceManufacturer,
        osVersion: devMeta.osVersion,
        appVersion: devMeta.appVersion,
        buildNumber: devMeta.buildNumber,
        installId: devMeta.installId,
        attestationType: devMeta.attestationType,
        riskFlags: devMeta.riskFlags,
      }),
    });
    if (!res.ok) return;
    const chalJson = await res.json().catch(() => ({}));
    if (!chalJson.challengeToken || !chalJson.canonicalPayload) return;

    const sig = await AvenNativeBridge.signDeviceChallenge({ payload: String(chalJson.canonicalPayload) });
    if (!sig?.signatureB64) return;

    const regRes = await fetch("/api/mobile/devices", {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "register_native_device",
        platform: devMeta.platform,
        deviceModel: devMeta.deviceModel,
        deviceManufacturer: devMeta.deviceManufacturer,
        osVersion: devMeta.osVersion,
        appVersion: devMeta.appVersion,
        buildNumber: devMeta.buildNumber,
        installId: devMeta.installId,
        attestationType: devMeta.attestationType,
        riskFlags: devMeta.riskFlags,
        publicKeySpkiB64: keyRes.publicKeySpkiB64,
        challengeToken: chalJson.challengeToken,
        signatureB64: sig.signatureB64,
      }),
    });
    if (regRes.ok) {
      const json = await regRes.json().catch(() => ({}));
      if (json.refreshToken) {
        await AvenNativeBridge.setSecureItem({ key: "refresh_token", value: String(json.refreshToken) });
      }
      if (json.deviceId) {
        await AvenNativeBridge.setSecureItem({ key: "device_id", value: String(json.deviceId) });
      }
    }
  } catch {}
}

export async function verifyNativeDeviceChallenge(tabToken?: string): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  try {
    const devHeaders = await getNativeDeviceHeaders();
    const headers: Record<string, string> = { "Content-Type": "application/json", ...devHeaders };
    if (tabToken) headers["x-tab-session"] = tabToken;
    const chalRes = await fetch("/api/mobile/devices", {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "challenge", purpose: "auth" }),
    });
    if (!chalRes.ok) return false;
    const chal = await chalRes.json().catch(() => ({}));
    if (!chal.challengeToken || !chal.canonicalPayload) return false;
    const sig = await AvenNativeBridge.signDeviceChallenge({ payload: String(chal.canonicalPayload) });
    if (!sig?.signatureB64) return false;
    const verRes = await fetch("/api/mobile/devices", {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "verify_challenge",
        challengeToken: chal.challengeToken,
        signatureB64: sig.signatureB64,
      }),
    });
    return verRes.ok;
  } catch {
    return false;
  }
}

export async function openExternalSecureUrl(url: string): Promise<void> {
  if (!url) return;
  if (isCapacitorNative() && /^https?:\/\//i.test(url)) {
    try {
      const { Browser } = await import("@capacitor/browser");
      await Browser.open({ url, presentationStyle: "popover" });
      return;
    } catch {}
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function triggerHaptic(kind: "light" | "medium" | "success" | "error" = "light"): Promise<void> {
  if (isCapacitorNative()) {
    try {
      const { Haptics, ImpactStyle, NotificationType } = await import("@capacitor/haptics");
      if (kind === "success") await Haptics.notification({ type: NotificationType.Success });
      else if (kind === "error") await Haptics.notification({ type: NotificationType.Error });
      else await Haptics.impact({ style: kind === "medium" ? ImpactStyle.Medium : ImpactStyle.Light });
      return;
    } catch {}
  }
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(kind === "medium" ? 18 : 10);
    }
  } catch {}
}

export async function authenticateNativeBiometric(title?: string, subtitle?: string) {
  if (!isCapacitorNative()) return { verified: false, unavailable: true };
  try {
    return await AvenNativeBridge.authenticateBiometric({ title, subtitle });
  } catch (err: any) {
    return { verified: false, error: err?.message || "Biometric check unavailable" };
  }
}

export async function pickNativeContact(): Promise<{ cancelled: boolean; name?: string; phone?: string; email?: string }> {
  if (isCapacitorNative()) {
    return await AvenNativeBridge.pickSingleContact();
  }
  try {
    const nav: any = navigator;
    if (nav?.contacts?.select) {
      const picked = await nav.contacts.select(["name", "email", "tel"], { multiple: false });
      const first = picked?.[0];
      if (!first) return { cancelled: true };
      return {
        cancelled: false,
        name: Array.isArray(first.name) ? first.name[0] || "" : "",
        phone: Array.isArray(first.tel) ? first.tel[0] || "" : "",
        email: Array.isArray(first.email) ? first.email[0] || "" : "",
      };
    }
  } catch {}
  return { cancelled: true };
}

export async function pickMultipleNativeContacts(): Promise<{
  cancelled: boolean;
  permissionDenied?: boolean;
  nativeMultiUi?: boolean;
  contacts: NativeContactCandidate[];
}> {
  if (isCapacitorNative()) {
    try {
      const res = await AvenNativeBridge.pickMultipleContacts();
      return {
        cancelled: Boolean(res?.cancelled),
        permissionDenied: Boolean(res?.permissionDenied),
        nativeMultiUi: Boolean(res?.nativeMultiUi),
        contacts: Array.isArray(res?.contacts) ? res.contacts : [],
      };
    } catch {
      return { cancelled: true, contacts: [] };
    }
  }
  try {
    const nav: any = navigator;
    if (nav?.contacts?.select) {
      const picked = await nav.contacts.select(["name", "email", "tel"], { multiple: true });
      if (!Array.isArray(picked) || picked.length === 0) return { cancelled: true, contacts: [] };
      const mapped: NativeContactCandidate[] = picked.map((item: any, idx: number) => ({
        id: `webc_${idx}_${Date.now()}`,
        name: Array.isArray(item.name) ? item.name[0] || "" : "",
        phone: Array.isArray(item.tel) ? item.tel[0] || "" : "",
        email: Array.isArray(item.email) ? item.email[0] || "" : "",
      }));
      return { cancelled: false, nativeMultiUi: true, contacts: mapped };
    }
  } catch {}
  return { cancelled: true, contacts: [] };
}

export async function captureOrPickNativeMedia(mode: "camera" | "photos" = "camera"): Promise<File | null> {
  if (!isCapacitorNative()) return null;
  try {
    const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
    const photo = await Camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: CameraResultType.Base64,
      source: mode === "photos" ? CameraSource.Photos : CameraSource.Camera,
    });
    if (!photo?.base64String) return null;
    const ext = (photo.format || "jpeg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpeg";
    const mime = `image/${ext === "jpg" ? "jpeg" : ext}`;
    const bin = atob(photo.base64String);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], `aven360_capture_${Date.now()}.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

export async function shareNativeBlobOrFile(params: {
  title: string;
  text?: string;
  fileName: string;
  blob: Blob;
}): Promise<boolean> {
  if (isCapacitorNative()) {
    try {
      const { Filesystem, Directory } = await import("@capacitor/filesystem");
      const { Share } = await import("@capacitor/share");
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = String(reader.result || "");
          resolve(res.includes(",") ? res.split(",")[1] : res);
        };
        reader.onerror = reject;
        reader.readAsDataURL(params.blob);
      });
      const safeName = params.fileName.replace(/[^\w.\-()]/g, "_");
      const saved = await Filesystem.writeFile({
        path: safeName,
        data: b64,
        directory: Directory.Cache,
      });
      await Share.share({
        title: params.title,
        text: params.text || params.title,
        url: saved.uri,
        dialogTitle: `Share ${params.fileName}`,
      });
      return true;
    } catch {}
  }

  try {
    const file = new File([params.blob], params.fileName, { type: params.blob.type || "application/pdf" });
    if (typeof navigator !== "undefined" && (navigator as any).canShare?.({ files: [file] })) {
      await (navigator as any).share({ title: params.title, text: params.text, files: [file] });
      return true;
    }
  } catch {}
  return false;
}

export async function registerNativePushNotifications(tabToken?: string): Promise<void> {
  if (!isCapacitorNative()) return;
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === "prompt") {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== "granted") return;

    await PushNotifications.removeAllListeners();
    PushNotifications.addListener("registration", async (token) => {
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (tabToken) headers["x-tab-session"] = tabToken;
        const devHeaders = await getNativeDeviceHeaders();
        Object.assign(headers, devHeaders);
        await fetch("/api/mobile/push/register", {
          method: "POST",
          headers,
          body: JSON.stringify({
            token: token.value,
            platform: Capacitor.getPlatform() === "ios" ? "ios_apns" : "android_fcm",
          }),
        });
      } catch {}
    });
    await PushNotifications.register();
  } catch {}
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerWebPushNotifications(tabToken?: string): Promise<{
  supported: boolean;
  configured: boolean;
  subscribed: boolean;
  reason?: string;
}> {
  if (typeof window === "undefined" || isCapacitorNative()) {
    return { supported: false, configured: false, subscribed: false, reason: "Native shell uses FCM/APNs directly." };
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { supported: false, configured: false, subscribed: false, reason: "Web Push unsupported (on iPhone/iPad, install to Home Screen on iOS 16.4+ first)." };
  }
  const vapidPublicKey = String(
    process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || ""
  ).trim();
  if (!vapidPublicKey) {
    return { supported: true, configured: false, subscribed: false, reason: "NEXT_PUBLIC_FIREBASE_VAPID_KEY / NEXT_PUBLIC_VAPID_PUBLIC_KEY not configured." };
  }
  try {
    const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (perm !== "granted") {
      return { supported: true, configured: true, subscribed: false, reason: "Notification permission denied by browser." };
    }
    const reg = await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as unknown as BufferSource,
      }));
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(await getNativeDeviceHeaders()),
    };
    if (tabToken) headers["x-tab-session"] = tabToken;
    const res = await fetch("/api/mobile/push/register", {
      method: "POST",
      headers,
      body: JSON.stringify({
        token: JSON.stringify(sub),
        platform: "web_push",
      }),
    });
    return { supported: true, configured: true, subscribed: res.ok };
  } catch (err: any) {
    return { supported: true, configured: true, subscribed: false, reason: err?.message || "Subscription failed" };
  }
}

export async function clearSensitiveMobileState(tabToken?: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: "AVEN_PURGE_AUTH_CACHES" });
  }
  if (!isCapacitorNative()) return;
  try {
    if (tabToken) {
      await fetch("/api/mobile/push/register", {
        method: "DELETE",
        headers: { "x-tab-session": tabToken },
      }).catch(() => {});
    }
    await AvenNativeBridge.clearAllSecureAuth();
  } catch {}
}

let blobInterceptorInstalled = false;

export function installNativeBlobDownloadInterceptor(): void {
  if (blobInterceptorInstalled || !isCapacitorNative() || typeof window === "undefined") return;
  blobInterceptorInstalled = true;
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function interceptedClick(this: HTMLAnchorElement, ...args: any[]) {
    try {
      const href = String(this.href || "");
      const dl = String(this.download || "").trim();
      if (dl && href.startsWith("blob:")) {
        void (async () => {
          try {
            const resp = await fetch(href);
            const blob = await resp.blob();
            const ok = await shareNativeBlobOrFile({
              title: dl,
              text: `AVEN360 Document: ${dl}`,
              fileName: dl,
              blob,
            });
            if (!ok) {
              origClick.apply(this, args as any);
            }
          } catch {
            origClick.apply(this, args as any);
          }
        })();
        return;
      }
    } catch {}
    return origClick.apply(this, args as any);
  };
}

export { AvenNativeBridge };
