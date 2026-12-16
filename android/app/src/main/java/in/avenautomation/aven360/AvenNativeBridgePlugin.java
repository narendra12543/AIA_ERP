package in.avenautomation.aven360;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Looper;
import android.provider.ContactsContract;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(
    name = "AvenNativeBridge",
    permissions = {
        @Permission(strings = { Manifest.permission.READ_CONTACTS }, alias = "contacts")
    }
)
public class AvenNativeBridgePlugin extends Plugin {
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String DEVICE_EC_ALIAS = "aven360_device_ecdsa_p256_v1";
    private static final String DEVICE_AES_ALIAS = "aven360_storage_aes_gcm_v1";
    private static final String PREFS_NAME = "aven360_secure_prefs_v1";
    private static final String KEY_INSTALL_ID = "aven_install_uuid";

    private boolean requireTrustedOrigin(PluginCall call) {
        try {
            Activity act = getActivity();
            final String[] currentUrl = new String[1];
            final String localUrl = getBridge() != null ? getBridge().getLocalUrl() : null;
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv == null || act == null) {
                call.reject("UNTRUSTED_BRIDGE_ORIGIN");
                return false;
            }
            if (Looper.myLooper() == Looper.getMainLooper()) {
                currentUrl[0] = wv.getUrl();
            } else {
                CountDownLatch latch = new CountDownLatch(1);
                act.runOnUiThread(() -> {
                    try {
                        currentUrl[0] = wv.getUrl();
                    } finally {
                        latch.countDown();
                    }
                });
                latch.await(1500, TimeUnit.MILLISECONDS);
            }

            String urlStr = currentUrl[0];
            if (urlStr == null || urlStr.isEmpty()) {
                call.reject("UNTRUSTED_BRIDGE_ORIGIN");
                return false;
            }
            Uri uri = Uri.parse(urlStr);
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";

            boolean trusted = false;
            if ("https".equals(scheme) && ("aven360.avenautomation.in".equals(host) || host.endsWith(".avenautomation.in"))) {
                trusted = true;
            } else if (localUrl != null && urlStr.startsWith(localUrl)) {
                trusted = true;
            } else if ("capacitor".equals(scheme) && "localhost".equals(host)) {
                trusted = true;
            } else {
                boolean isDebug = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
                if (isDebug && ("localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host))) {
                    trusted = true;
                }
            }

            if (!trusted) {
                call.reject("UNTRUSTED_BRIDGE_ORIGIN");
                return false;
            }
            return true;
        } catch (Throwable t) {
            call.reject("UNTRUSTED_BRIDGE_ORIGIN");
            return false;
        }
    }

    private boolean isDeviceRootedHeuristic() {
        try {
            String tags = Build.TAGS;
            if (tags != null && tags.contains("test-keys")) return true;
            String[] paths = {
                "/system/bin/su", "/system/xbin/su", "/sbin/su",
                "/system/app/Superuser.apk", "/data/local/xbin/su", "/data/local/bin/su"
            };
            for (String p : paths) {
                if (new File(p).exists()) return true;
            }
        } catch (Throwable ignored) {}
        return false;
    }

    private boolean isEmulatorHeuristic() {
        return Build.FINGERPRINT.startsWith("generic")
            || Build.FINGERPRINT.startsWith("unknown")
            || Build.MODEL.contains("google_sdk")
            || Build.MODEL.contains("Emulator")
            || Build.MODEL.contains("Android SDK built for x86")
            || Build.MANUFACTURER.contains("Genymotion");
    }

    private String getOrCreateInstallId() {
        SharedPreferences sp = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String existing = sp.getString(KEY_INSTALL_ID, null);
        if (existing != null && !existing.isEmpty()) return existing;
        String created = "and_" + UUID.randomUUID().toString().replace("-", "");
        sp.edit().putString(KEY_INSTALL_ID, created).apply();
        return created;
    }

    private SecretKey getOrCreateAesKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (!ks.containsAlias(DEVICE_AES_ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
            kg.init(new KeyGenParameterSpec.Builder(
                DEVICE_AES_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            return kg.generateKey();
        }
        return (SecretKey) ks.getKey(DEVICE_AES_ALIAS, null);
    }

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        try {
            Context ctx = getContext();
            PackageInfo pkg = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            int buildNumber = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? (int) pkg.getLongVersionCode()
                : pkg.versionCode;
            boolean isDebuggable = (ctx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;

            JSObject risk = new JSObject();
            risk.put("rootDetected", isDeviceRootedHeuristic());
            risk.put("debugBuild", isDebuggable);
            risk.put("emulator", isEmulatorHeuristic());

            JSObject res = new JSObject();
            res.put("platform", "android");
            res.put("deviceManufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "Android");
            res.put("deviceModel", Build.MODEL != null ? Build.MODEL : "Device");
            res.put("osVersion", "Android " + (Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : String.valueOf(Build.VERSION.SDK_INT)));
            res.put("appVersion", pkg.versionName != null ? pkg.versionName : "1.0.0");
            res.put("buildNumber", buildNumber);
            res.put("installId", getOrCreateInstallId());
            res.put("attestationType", "android_keystore_ecdsa");
            res.put("riskFlags", risk);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to collect Android device metadata: " + e.getMessage());
        }
    }

    @PluginMethod
    public void generateDeviceKey(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        try {
            boolean forceRotate = Boolean.TRUE.equals(call.getBoolean("rotate", false));
            KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
            ks.load(null);
            if (forceRotate && ks.containsAlias(DEVICE_EC_ALIAS)) {
                ks.deleteEntry(DEVICE_EC_ALIAS);
            }
            if (!ks.containsAlias(DEVICE_EC_ALIAS)) {
                KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE);
                kpg.initialize(new KeyGenParameterSpec.Builder(
                    DEVICE_EC_ALIAS,
                    KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY
                )
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .build());
                KeyPair pair = kpg.generateKeyPair();
                PublicKey pub = pair.getPublic();
                resolvePublicKey(call, pub);
                return;
            }
            PublicKey pub = ks.getCertificate(DEVICE_EC_ALIAS).getPublicKey();
            resolvePublicKey(call, pub);
        } catch (Exception e) {
            call.reject("Android Keystore key generation failed: " + e.getMessage());
        }
    }

    private void resolvePublicKey(PluginCall call, PublicKey pub) throws Exception {
        byte[] encoded = pub.getEncoded();
        String spkiB64 = Base64.encodeToString(encoded, Base64.NO_WRAP);
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        byte[] digest = sha.digest(encoded);
        StringBuilder hex = new StringBuilder();
        for (byte b : digest) hex.append(String.format("%02x", b));

        JSObject out = new JSObject();
        out.put("publicKeySpkiB64", spkiB64);
        out.put("keyFingerprint", hex.toString());
        out.put("attestationType", "android_keystore_ecdsa");
        call.resolve(out);
    }

    @PluginMethod
    public void signDeviceChallenge(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        String challenge = call.getString("payload");
        if (challenge == null || challenge.isEmpty()) {
            call.reject("Missing challenge payload.");
            return;
        }
        try {
            KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
            ks.load(null);
            PrivateKey priv = (PrivateKey) ks.getKey(DEVICE_EC_ALIAS, null);
            if (priv == null) {
                call.reject("Android Keystore key not found; enroll device key first.");
                return;
            }
            Signature sig = Signature.getInstance("SHA256withECDSA");
            sig.initSign(priv);
            sig.update(challenge.getBytes(StandardCharsets.UTF_8));
            byte[] signed = sig.sign();

            JSObject out = new JSObject();
            out.put("signatureB64", Base64.encodeToString(signed, Base64.NO_WRAP));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Challenge signing failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setSecureItem(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty() || value == null) {
            call.reject("Both key and value are required.");
            return;
        }
        try {
            SecretKey aes = getOrCreateAesKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, aes);
            byte[] iv = cipher.getIV();
            byte[] enc = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String stored = Base64.encodeToString(iv, Base64.NO_WRAP) + "." + Base64.encodeToString(enc, Base64.NO_WRAP);
            getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putString("sec_" + key, stored).apply();
            call.resolve(new JSObject().put("success", true));
        } catch (Exception e) {
            call.reject("Secure storage write failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getSecureItem(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Key is required.");
            return;
        }
        try {
            String raw = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString("sec_" + key, null);
            if (raw == null || !raw.contains(".")) {
                call.resolve(new JSObject().put("value", (Object) null));
                return;
            }
            String[] parts = raw.split("\\.", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] enc = Base64.decode(parts[1], Base64.NO_WRAP);
            SecretKey aes = getOrCreateAesKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, aes, new GCMParameterSpec(128, iv));
            String plain = new String(cipher.doFinal(enc), StandardCharsets.UTF_8);
            call.resolve(new JSObject().put("value", plain));
        } catch (Exception e) {
            call.resolve(new JSObject().put("value", (Object) null));
        }
    }

    @PluginMethod
    public void removeSecureItem(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        String key = call.getString("key");
        if (key != null && !key.isEmpty()) {
            getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().remove("sec_" + key).apply();
        }
        call.resolve(new JSObject().put("success", true));
    }

    @PluginMethod
    public void clearAllSecureAuth(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        try {
            SharedPreferences sp = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String installId = sp.getString(KEY_INSTALL_ID, null);
            sp.edit().clear().apply();
            if (installId != null) {
                sp.edit().putString(KEY_INSTALL_ID, installId).apply();
            }
        } catch (Throwable ignored) {}
        call.resolve(new JSObject().put("success", true));
    }

    @PluginMethod
    public void authenticateBiometric(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        FragmentActivity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable.");
            return;
        }
        String title = call.getString("title", "Unlock AVEN360 ERP");
        String subtitle = call.getString("subtitle", "Verify your identity to resume ERP access");

        BiometricManager bm = BiometricManager.from(activity);
        int authenticators = BiometricManager.Authenticators.BIOMETRIC_WEAK
            | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        if (bm.canAuthenticate(authenticators) != BiometricManager.BIOMETRIC_SUCCESS) {
            call.resolve(new JSObject().put("verified", false).put("unavailable", true));
            return;
        }

        activity.runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(
                activity,
                ContextCompat.getMainExecutor(activity),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        call.resolve(new JSObject().put("verified", true));
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        call.resolve(new JSObject().put("verified", false).put("error", errString.toString()));
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        // System prompt allows retry; keep waiting cleanly
                    }
                }
            );
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setAllowedAuthenticators(authenticators)
                .build();
            prompt.authenticate(info);
        });
    }

    @PluginMethod
    public void pickSingleContact(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        try {
            Intent intent = new Intent(Intent.ACTION_PICK, ContactsContract.Contacts.CONTENT_URI);
            startActivityForResult(call, intent, "handleContactPicked");
        } catch (Exception e) {
            call.reject("Unable to launch Android contact picker: " + e.getMessage());
        }
    }

    @PluginMethod
    public void pickMultipleContacts(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            requestPermissionForAlias("contacts", call, "handleContactsPermission");
            return;
        }
        readLocalSelectableContacts(call);
    }

    @PermissionCallback
    private void handleContactsPermission(PluginCall call) {
        if (getPermissionState("contacts") == PermissionState.GRANTED) {
            readLocalSelectableContacts(call);
        } else {
            call.resolve(new JSObject().put("cancelled", true).put("permissionDenied", true));
        }
    }

    private void readLocalSelectableContacts(PluginCall call) {
        // Explicit user-initiated read capped at 250 local entries for manual checkbox selection (never auto-uploaded)
        final int maxContacts = 250;
        Map<String, JSObject> byId = new HashMap<>();
        try {
            try (Cursor pc = getContext().getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[]{
                    ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER
                },
                null,
                null,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC"
            )) {
                if (pc != null) {
                    int idIdx = pc.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID);
                    int nameIdx = pc.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                    int numIdx = pc.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                    while (pc.moveToNext() && byId.size() < maxContacts) {
                        String cid = idIdx >= 0 ? pc.getString(idIdx) : null;
                        String cname = nameIdx >= 0 ? pc.getString(nameIdx) : "";
                        String num = numIdx >= 0 ? pc.getString(numIdx) : "";
                        if (cid == null || cname == null || cname.trim().isEmpty()) continue;
                        JSObject existing = byId.get(cid);
                        if (existing == null) {
                            JSObject item = new JSObject();
                            item.put("id", cid);
                            item.put("name", cname.trim());
                            item.put("phone", num != null ? num.trim() : "");
                            item.put("email", "");
                            byId.put(cid, item);
                        } else if (existing.getString("phone", "").isEmpty() && num != null) {
                            existing.put("phone", num.trim());
                        }
                    }
                }
            }

            try (Cursor ec = getContext().getContentResolver().query(
                ContactsContract.CommonDataKinds.Email.CONTENT_URI,
                new String[]{
                    ContactsContract.CommonDataKinds.Email.CONTACT_ID,
                    ContactsContract.CommonDataKinds.Email.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Email.ADDRESS
                },
                null,
                null,
                ContactsContract.CommonDataKinds.Email.DISPLAY_NAME + " ASC"
            )) {
                if (ec != null) {
                    int idIdx = ec.getColumnIndex(ContactsContract.CommonDataKinds.Email.CONTACT_ID);
                    int nameIdx = ec.getColumnIndex(ContactsContract.CommonDataKinds.Email.DISPLAY_NAME);
                    int addrIdx = ec.getColumnIndex(ContactsContract.CommonDataKinds.Email.ADDRESS);
                    while (ec.moveToNext()) {
                        String cid = idIdx >= 0 ? ec.getString(idIdx) : null;
                        String cname = nameIdx >= 0 ? ec.getString(nameIdx) : "";
                        String addr = addrIdx >= 0 ? ec.getString(addrIdx) : "";
                        if (cid == null) continue;
                        JSObject existing = byId.get(cid);
                        if (existing != null) {
                            if (existing.getString("email", "").isEmpty() && addr != null) {
                                existing.put("email", addr.trim());
                            }
                        } else if (byId.size() < maxContacts && cname != null && !cname.trim().isEmpty()) {
                            JSObject item = new JSObject();
                            item.put("id", cid);
                            item.put("name", cname.trim());
                            item.put("phone", "");
                            item.put("email", addr != null ? addr.trim() : "");
                            byId.put(cid, item);
                        }
                    }
                }
            }

            JSArray arr = new JSArray();
            for (JSObject obj : byId.values()) {
                arr.put(obj);
            }
            call.resolve(new JSObject().put("cancelled", false).put("contacts", arr).put("nativeMultiUi", false));
        } catch (Exception e) {
            call.reject("Could not read selectable contacts: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void handleContactPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri contactUri = result.getData().getData();
        String name = "";
        String phone = "";
        String email = "";
        try (Cursor c = getContext().getContentResolver().query(contactUri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idIdx = c.getColumnIndex(ContactsContract.Contacts._ID);
                int nameIdx = c.getColumnIndex(ContactsContract.Contacts.DISPLAY_NAME);
                String contactId = idIdx >= 0 ? c.getString(idIdx) : null;
                if (nameIdx >= 0) name = c.getString(nameIdx);
                if (contactId != null) {
                    try (Cursor pc = getContext().getContentResolver().query(
                        ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                        null,
                        ContactsContract.CommonDataKinds.Phone.CONTACT_ID + " = ?",
                        new String[]{contactId},
                        null
                    )) {
                        if (pc != null && pc.moveToFirst()) {
                            int pIdx = pc.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                            if (pIdx >= 0) phone = pc.getString(pIdx);
                        }
                    }
                    try (Cursor ec = getContext().getContentResolver().query(
                        ContactsContract.CommonDataKinds.Email.CONTENT_URI,
                        null,
                        ContactsContract.CommonDataKinds.Email.CONTACT_ID + " = ?",
                        new String[]{contactId},
                        null
                    )) {
                        if (ec != null && ec.moveToFirst()) {
                            int eIdx = ec.getColumnIndex(ContactsContract.CommonDataKinds.Email.ADDRESS);
                            if (eIdx >= 0) email = ec.getString(eIdx);
                        }
                    }
                }
            }
        } catch (Exception e) {
            call.reject("Could not read selected contact: " + e.getMessage());
            return;
        }
        JSObject out = new JSObject();
        out.put("cancelled", false);
        out.put("name", name != null ? name : "");
        out.put("phone", phone != null ? phone : "");
        out.put("email", email != null ? email : "");
        call.resolve(out);
    }

    @PluginMethod
    public void setPrivacyScreen(PluginCall call) {
        if (!requireTrustedOrigin(call)) return;
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(() -> {
                if (enabled) {
                    act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
            });
        }
        call.resolve(new JSObject().put("enabled", enabled));
    }
}
