"use client";

const DB_NAME = "aven360_device_keystore_v1";
const STORE_NAME = "keys";
const DB_VERSION = 1;

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open device keystore"));
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function putKey(id: string, key: CryptoKey): Promise<void> {
  return openKeyDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(key, id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error || new Error("Key save failed"));
        };
      })
  );
}

function getKey(id: string): Promise<CryptoKey | null> {
  return openKeyDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => {
          db.close();
          resolve((req.result as CryptoKey) || null);
        };
        req.onerror = () => {
          db.close();
          reject(req.error || new Error("Key lookup failed"));
        };
      })
  );
}

export function isWebCryptoDeviceKeySupported(): boolean {
  return Boolean(
    typeof window !== "undefined" &&
      window.isSecureContext &&
      window.crypto?.subtle &&
      window.indexedDB
  );
}

/**
 * Generates an ECDSA P-256 non-extractable keypair in browser keystore.
 * The private key can never be exported via JavaScript.
 */
export async function generateNonExtractableDeviceKey(): Promise<{
  privateKey: CryptoKey;
  publicKeySpkiB64: string;
}> {
  if (!isWebCryptoDeviceKeySupported()) {
    throw new Error("Cryptographic device keys require HTTPS/WebCrypto and IndexedDB support.");
  }
  const keyPair = await window.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"]
  );
  const spki = await window.crypto.subtle.exportKey("spki", keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKeySpkiB64: bytesToBase64(new Uint8Array(spki)),
  };
}

export async function bindLocalDeviceKey(credentialId: string, privateKey: CryptoKey): Promise<void> {
  await putKey(credentialId, privateKey);
}

export async function hasLocalDeviceKey(credentialId: string): Promise<boolean> {
  if (!isWebCryptoDeviceKeySupported() || !credentialId) return false;
  try {
    const k = await getKey(credentialId);
    return Boolean(k);
  } catch {
    return false;
  }
}

export async function signDeviceAuthChallenge(
  credentialId: string,
  canonicalPayload: string
): Promise<string> {
  if (!isWebCryptoDeviceKeySupported()) {
    throw new Error("WebCrypto keystore is unavailable in this browser.");
  }
  const key = await getKey(credentialId);
  if (!key) {
    throw new Error("Local cryptographic device key not found on this browser.");
  }
  const data = new TextEncoder().encode(canonicalPayload);
  const sig = await window.crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    data
  );
  return bytesToBase64(new Uint8Array(sig));
}

export async function removeLocalDeviceKey(credentialId: string): Promise<void> {
  if (typeof window === "undefined" || !window.indexedDB || !credentialId) return;
  const db = await openKeyDb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(credentialId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      resolve();
    };
  });
}
