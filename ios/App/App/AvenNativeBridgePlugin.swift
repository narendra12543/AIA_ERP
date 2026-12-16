import Foundation
import Capacitor
import ContactsUI
import LocalAuthentication
import CryptoKit
import Security
import UIKit

@objc(AvenNativeBridgePlugin)
public class AvenNativeBridgePlugin: CAPPlugin, CAPBridgedPlugin, CNContactPickerDelegate {
    public let identifier = "AvenNativeBridgePlugin"
    public let jsName = "AvenNativeBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getDeviceInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "generateDeviceKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signDeviceChallenge", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSecureItem", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSecureItem", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeSecureItem", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearAllSecureAuth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticateBiometric", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickSingleContact", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickMultipleContacts", returnType: CAPPluginReturnPromise),
    ]

    private let keychainService = "in.avenautomation.aven360.secure"
    private let ecKeyTag = "in.avenautomation.aven360.ecdsa.p256.v1"
    private var pendingContactCall: CAPPluginCall?
    private var multiContactDelegate: MultiContactPickerDelegate?

    private func requireTrustedOrigin(_ call: CAPPluginCall) -> Bool {
        var currentUrl: URL?
        if Thread.isMainThread {
            currentUrl = self.bridge?.webView?.url
        } else {
            DispatchQueue.main.sync {
                currentUrl = self.bridge?.webView?.url
            }
        }
        guard let url = currentUrl else {
            call.reject("UNTRUSTED_BRIDGE_ORIGIN")
            return false
        }
        let scheme = (url.scheme ?? "").lowercased()
        let host = (url.host ?? "").lowercased()
        var trusted = false
        if scheme == "https" && (host == "aven360.avenautomation.in" || host.hasSuffix(".avenautomation.in")) {
            trusted = true
        } else if scheme == "capacitor" && host == "localhost" {
            trusted = true
        } else {
            #if DEBUG
            if host == "localhost" || host == "127.0.0.1" {
                trusted = true
            }
            #endif
        }
        if !trusted {
            call.reject("UNTRUSTED_BRIDGE_ORIGIN")
        }
        return trusted
    }

    private func getOrCreateInstallId() -> String {
        let key = "aven_install_uuid"
        if let existing = readKeychainString(account: key), !existing.isEmpty {
            return existing
        }
        let created = "ios_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        saveKeychainString(account: key, value: created)
        return created
    }

    private func isJailbrokenHeuristic() -> Bool {
        #if targetEnvironment(simulator)
        return false
        #else
        let paths = ["/Applications/Cydia.app", "/Library/MobileSubstrate/MobileSubstrate.dylib", "/bin/bash", "/usr/sbin/sshd", "/etc/apt"]
        for p in paths where FileManager.default.fileExists(atPath: p) {
            return true
        }
        return false
        #endif
    }

    @objc func getDeviceInfo(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
        let buildStr = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        let buildNum = Int(buildStr) ?? 1

        #if targetEnvironment(simulator)
        let isEmulator = true
        #else
        let isEmulator = false
        #endif

        call.resolve([
            "platform": "ios",
            "deviceManufacturer": "Apple",
            "deviceModel": UIDevice.current.model,
            "osVersion": "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
            "appVersion": version,
            "buildNumber": buildNum,
            "installId": getOrCreateInstallId(),
            "attestationType": "ios_keychain_ecdsa",
            "riskFlags": [
                "rootDetected": isJailbrokenHeuristic(),
                "debugBuild": false,
                "emulator": isEmulator,
            ],
        ])
    }

    @objc func generateDeviceKey(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        let tagData = ecKeyTag.data(using: .utf8)!
        let rotate = call.getBool("rotate") ?? false
        if rotate {
            let delQuery: [String: Any] = [
                kSecClass as String: kSecClassKey,
                kSecAttrApplicationTag as String: tagData,
            ]
            SecItemDelete(delQuery as CFDictionary)
        }

        let lookupQuery: [String: Any] = [
            kSecClass as String: kSecClassKey,
            kSecAttrApplicationTag as String: tagData,
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecReturnRef as String: true,
        ]
        var item: CFTypeRef?
        var status = SecItemCopyMatching(lookupQuery as CFDictionary, &item)
        var privateKey: SecKey?
        if status == errSecSuccess, let existing = item {
            privateKey = (existing as! SecKey)
        } else {
            let attrs: [String: Any] = [
                kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
                kSecAttrKeySizeInBits as String: 256,
                kSecPrivateKeyAttrs as String: [
                    kSecAttrIsPermanent as String: true,
                    kSecAttrApplicationTag as String: tagData,
                    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
                ],
            ]
            var err: Unmanaged<CFError>?
            privateKey = SecKeyCreateRandomKey(attrs as CFDictionary, &err)
            if privateKey == nil {
                call.reject("iOS Keychain EC key creation failed.")
                return
            }
        }

        guard let priv = privateKey, let pub = SecKeyCopyPublicKey(priv) else {
            call.reject("Unable to read iOS public key.")
            return
        }
        var expErr: Unmanaged<CFError>?
        guard let x963 = SecKeyCopyExternalRepresentation(pub, &expErr) as Data? else {
            call.reject("Unable to export public key representation.")
            return
        }
        // Prepend standard P-256 SPKI DER header (26 bytes) so Node crypto verifies identically across Android & iOS
        let spkiHeader = Data([
            0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86,
            0x48, 0xCE, 0x3D, 0x02, 0x01, 0x06, 0x08, 0x2A,
            0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03,
            0x42, 0x00
        ])
        let spkiDer = spkiHeader + x963
        let digest = SHA256.hash(data: spkiDer)
        let fpHex = digest.map { String(format: "%02x", $0) }.joined()
        call.resolve([
            "publicKeySpkiB64": spkiDer.base64EncodedString(),
            "keyFingerprint": fpHex,
            "attestationType": "ios_keychain_ecdsa",
        ])
    }

    @objc func signDeviceChallenge(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        guard let payload = call.getString("payload"), let payloadData = payload.data(using: .utf8) else {
            call.reject("Missing challenge payload.")
            return
        }
        let lookupQuery: [String: Any] = [
            kSecClass as String: kSecClassKey,
            kSecAttrApplicationTag as String: ecKeyTag.data(using: .utf8)!,
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecReturnRef as String: true,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(lookupQuery as CFDictionary, &item)
        guard status == errSecSuccess, let priv = item else {
            call.reject("iOS Keychain key not enrolled.")
            return
        }
        var err: Unmanaged<CFError>?
        guard let sig = SecKeyCreateSignature(priv as! SecKey, .ecdsaSignatureMessageX962SHA256, payloadData as CFData, &err) as Data? else {
            call.reject("iOS ECDSA signature failed.")
            return
        }
        call.resolve(["signatureB64": sig.base64EncodedString()])
    }

    @objc func setSecureItem(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        guard let key = call.getString("key"), let value = call.getString("value") else {
            call.reject("Key and value required.")
            return
        }
        saveKeychainString(account: "sec_" + key, value: value)
        call.resolve(["success": true])
    }

    @objc func getSecureItem(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        guard let key = call.getString("key") else {
            call.reject("Key required.")
            return
        }
        call.resolve(["value": readKeychainString(account: "sec_" + key) ?? NSNull()])
    }

    @objc func removeSecureItem(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        if let key = call.getString("key") {
            let del: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: keychainService,
                kSecAttrAccount as String: "sec_" + key,
            ]
            SecItemDelete(del as CFDictionary)
        }
        call.resolve(["success": true])
    }

    @objc func clearAllSecureAuth(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        let installId = getOrCreateInstallId()
        let del: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
        ]
        SecItemDelete(del as CFDictionary)
        saveKeychainString(account: "aven_install_uuid", value: installId)
        call.resolve(["success": true])
    }

    @objc func authenticateBiometric(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else {
            call.resolve(["verified": false, "unavailable": true])
            return
        }
        let subtitle = call.getString("subtitle") ?? "Verify your identity to unlock AVEN360 ERP"
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: subtitle) { success, authErr in
            DispatchQueue.main.async {
                if success {
                    call.resolve(["verified": true])
                } else {
                    call.resolve(["verified": false, "error": authErr?.localizedDescription ?? "Cancelled"])
                }
            }
        }
    }

    @objc func pickSingleContact(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else {
                call.reject("ViewController unavailable.")
                return
            }
            self.pendingContactCall = call
            let picker = CNContactPickerViewController()
            picker.delegate = self
            vc.present(picker, animated: true)
        }
    }

    @objc func pickMultipleContacts(_ call: CAPPluginCall) {
        guard requireTrustedOrigin(call) else { return }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else {
                call.reject("ViewController unavailable.")
                return
            }
            let delegate = MultiContactPickerDelegate(call: call) { [weak self] in
                self?.multiContactDelegate = nil
            }
            self.multiContactDelegate = delegate
            let picker = CNContactPickerViewController()
            picker.delegate = delegate
            vc.present(picker, animated: true)
        }
    }

    public func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        pendingContactCall?.resolve(["cancelled": true])
        pendingContactCall = nil
    }

    public func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
        let name = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
        let phone = contact.phoneNumbers.first?.value.stringValue ?? ""
        let email = (contact.emailAddresses.first?.value as String?) ?? ""
        pendingContactCall?.resolve([
            "cancelled": false,
            "name": name,
            "phone": phone,
            "email": email,
        ])
        pendingContactCall = nil
    }

    private func saveKeychainString(account: String, value: String) {
        let del: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(del as CFDictionary)
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
            kSecValueData as String: value.data(using: .utf8) ?? Data(),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        SecItemAdd(add as CFDictionary, nil)
    }

    private func readKeychainString(account: String) -> String? {
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }
}

private final class MultiContactPickerDelegate: NSObject, CNContactPickerDelegate {
    private var call: CAPPluginCall?
    private let onComplete: () -> Void

    init(call: CAPPluginCall, onComplete: @escaping () -> Void) {
        self.call = call
        self.onComplete = onComplete
    }

    func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        call?.resolve(["cancelled": true])
        call = nil
        onComplete()
    }

    func contactPicker(_ picker: CNContactPickerViewController, didSelect contacts: [CNContact]) {
        let items: [[String: Any]] = contacts.map { contact in
            let name = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
            let phone = contact.phoneNumbers.first?.value.stringValue ?? ""
            let email = (contact.emailAddresses.first?.value as String?) ?? ""
            return [
                "id": contact.identifier,
                "name": name,
                "phone": phone,
                "email": email,
            ]
        }
        call?.resolve([
            "cancelled": false,
            "contacts": items,
            "nativeMultiUi": true,
        ])
        call = nil
        onComplete()
    }
}
