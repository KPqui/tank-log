// Developer-only on-device AI test (S1). Wraps Apple's Foundation Models framework.
// Lives in CapacitorView.swift's target via the custom bridge controller below; the normal app never calls it.
import Foundation
import UIKit
import Capacitor
#if canImport(FoundationModels)
import FoundationModels
#endif

@objc(OnDeviceAIPlugin)
public class OnDeviceAIPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OnDeviceAIPlugin"
    public let jsName = "OnDeviceAI"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "generate", returnType: CAPPluginReturnPromise)
    ]

    private func hardware() -> String {
        var s = utsname(); uname(&s)
        return withUnsafePointer(to: &s.machine) { $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) } }
    }

    @objc func status(_ call: CAPPluginCall) {
        var r: [String: Any] = [
            "platform": "ios",
            "engine": "Apple Foundation Models (on-device)",
            "device": hardware(),
            "os": "iOS " + UIDevice.current.systemVersion
        ]
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            switch SystemLanguageModel.default.availability {
            case .available:
                r["status"] = "available"
            case .unavailable(let reason):
                r["status"] = "unavailable"
                r["reason"] = String(describing: reason)
            @unknown default:
                r["status"] = "unknown"
            }
            if #available(iOS 27.0, *) { r["imageInput"] = true } else { r["imageInput"] = false }
        } else {
            r["status"] = "unavailable"; r["reason"] = "needs iOS 26+ (images: iOS 27+)"
        }
        #else
        r["status"] = "unavailable"; r["reason"] = "built without the FoundationModels SDK"
        #endif
        call.resolve(r)
    }

    @objc func download(_ call: CAPPluginCall) {
        call.resolve(["result": "not needed on iOS (Apple Intelligence downloads the model; check Settings > Apple Intelligence)"])
    }

    @objc func generate(_ call: CAPPluginCall) {
        let prompt = call.getString("prompt") ?? ""
        let imageB64 = call.getString("image")
        let t0 = Date()
        #if canImport(FoundationModels)
        guard #available(iOS 26.0, *) else {
            call.resolve(["outcome": "error", "error": "iOS 26+ needed", "ms": 0]); return
        }
        Task {
            var r: [String: Any] = [:]
            do {
                let session = LanguageModelSession()
                if let b64 = imageB64, !b64.isEmpty {
                    guard #available(iOS 27.0, *) else { throw NSError(domain: "ff", code: 1, userInfo: [NSLocalizedDescriptionKey: "image input needs iOS 27"]) }
                    guard let data = Data(base64Encoded: b64), let cg = UIImage(data: data)?.cgImage else {
                        throw NSError(domain: "ff", code: 2, userInfo: [NSLocalizedDescriptionKey: "could not decode image"])
                    }
                    let resp = try await session.respond {
                        prompt
                        Attachment(cg)
                    }
                    r["text"] = resp.content
                } else {
                    let resp = try await session.respond(to: prompt)
                    r["text"] = resp.content
                }
                r["outcome"] = "ok"
            } catch let e as LanguageModelSession.GenerationError {
                switch e {
                case .guardrailViolation: r["outcome"] = "guardrail"
                case .refusal: r["outcome"] = "refusal"
                default: r["outcome"] = "error"
                }
                r["error"] = String(describing: e)
            } catch {
                r["outcome"] = "error"; r["error"] = String(describing: error)
            }
            r["ms"] = Int(Date().timeIntervalSince(t0) * 1000)
            call.resolve(r)
        }
        #else
        call.resolve(["outcome": "error", "error": "built without FoundationModels", "ms": 0])
        #endif
    }
}
