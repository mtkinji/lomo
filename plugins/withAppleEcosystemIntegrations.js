// Expo config plugin: adds minimal native iOS foundations for Apple ecosystem surfaces.
//
// This repo ignores `/ios` in git; we therefore inject native source files + entitlements
// at prebuild time instead of committing Xcode project changes.

const {
  withEntitlementsPlist,
  withXcodeProject,
  withAppDelegate,
  withDangerousMod,
} = require('@expo/config-plugins');
const { withBuildSourceFile } = require('@expo/config-plugins/build/ios/XcodeProjectFile');
const { ensureGroupRecursively, addBuildSourceFileToGroup, addResourceFileToGroup, getProjectName } = require('@expo/config-plugins/build/ios/utils/Xcodeproj');
const { mergeContents } = require('@expo/config-plugins/build/utils/generateCode');

const fs = require('fs');
const path = require('path');
const { addWidgetFontResources, copyWidgetFontResources } = require('./appleEcosystem/moneyWidgetResources');
const { getMoneyWidgetSwift } = require('./appleEcosystem/moneyWidgetSwift');
const { getFocusWidgetSwift } = require('./appleEcosystem/focusWidgetSwift');
const { getChatWidgetSwift } = require('./appleEcosystem/chatWidgetSwift');
const { getLauncherWidgetSwift } = require('./appleEcosystem/launcherWidgetSwift');
const {
  buildRestrictionLedgerSwift,
  withScreenTimeShieldExtensions,
} = require('./appleEcosystem/screenTimeShieldExtensions');
const {
  PREREQUISITE_CONFIGURATION_SWIFT,
  PREREQUISITE_EXTERN,
  PREREQUISITE_HELPERS_SWIFT,
  PREREQUISITE_METHODS_SWIFT,
  PREREQUISITE_PROPERTIES_SWIFT,
} = require('./appleEcosystem/screenTimePrerequisiteBridge');

const KWILT_APP_GROUP_FALLBACK = 'group.com.andrewwatanabe.kwilt';

function getAppGroupId(config) {
  const bundleId = config?.ios?.bundleIdentifier;
  if (typeof bundleId === 'string' && bundleId.trim()) {
    return `group.${bundleId.trim()}`;
  }
  return KWILT_APP_GROUP_FALLBACK;
}

const KWILT_APP_GROUP_SWIFT = `import Foundation
import React

@objc(KwiltAppGroup)
class KwiltAppGroup: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  private func userDefaults(for appGroup: String) -> UserDefaults? {
    return UserDefaults(suiteName: appGroup)
  }

  @objc(setString:value:appGroup:resolver:rejecter:)
  func setString(
    _ key: String,
    value: String,
    appGroup: String,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    guard let defaults = userDefaults(for: appGroup) else {
      reject("E_NO_APP_GROUP", "Could not open UserDefaults for App Group '\\(appGroup)'", nil)
      return
    }
    defaults.set(value, forKey: key)
    resolve(true)
  }

  @objc(getString:appGroup:resolver:rejecter:)
  func getString(
    _ key: String,
    appGroup: String,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    guard let defaults = userDefaults(for: appGroup) else {
      reject("E_NO_APP_GROUP", "Could not open UserDefaults for App Group '\\(appGroup)'", nil)
      return
    }
    let value = defaults.string(forKey: key)
    resolve(value)
  }
}
`;

const KWILT_APP_GROUP_EXTERN = `#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(KwiltAppGroup, NSObject)

RCT_EXTERN_METHOD(
  setString:(NSString *)key
  value:(NSString *)value
  appGroup:(NSString *)appGroup
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  getString:(NSString *)key
  appGroup:(NSString *)appGroup
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

@end
`;

const KWILT_SPOTLIGHT_SWIFT = `import Foundation
import React
import CoreSpotlight
import UniformTypeIdentifiers

@objc(KwiltSpotlight)
class KwiltSpotlight: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  @objc(indexActivitiesJson:resolver:rejecter:)
  func indexActivitiesJson(
    _ json: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let data = json.data(using: .utf8) else {
      reject("E_BAD_JSON", "Could not encode JSON string", nil)
      return
    }

    let raw: Any
    do {
      raw = try JSONSerialization.jsonObject(with: data, options: [])
    } catch {
      reject("E_BAD_JSON", "Could not parse JSON", error)
      return
    }

    guard let arr = raw as? [[String: Any]] else {
      reject("E_BAD_JSON", "Expected an array payload", nil)
      return
    }

    let items: [CSSearchableItem] = arr.compactMap { entry in
      guard let id = entry["id"] as? String else { return nil }
      let title = (entry["title"] as? String) ?? "Activity"

      let set = CSSearchableItemAttributeSet(contentType: UTType.item)
      set.title = title
      set.contentDescription = "Kwilt Activity"
      set.contentURL = URL(string: "kwilt://activity/\\(id)")

      return CSSearchableItem(uniqueIdentifier: id, domainIdentifier: "kwilt.activities", attributeSet: set)
    }

    CSSearchableIndex.default().indexSearchableItems(items) { error in
      if let error = error {
        reject("E_INDEX_FAILED", "Failed to index Spotlight items", error)
        return
      }
      resolve(true)
    }
  }

  @objc(clearActivities:rejecter:)
  func clearActivities(
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    CSSearchableIndex.default().deleteSearchableItems(withDomainIdentifiers: ["kwilt.activities"]) { error in
      if let error = error {
        reject("E_CLEAR_FAILED", "Failed to clear Spotlight items", error)
        return
      }
      resolve(true)
    }
  }
}
`;

const KWILT_SPOTLIGHT_EXTERN = `#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(KwiltSpotlight, NSObject)

RCT_EXTERN_METHOD(
  indexActivitiesJson:(NSString *)json
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  clearActivities:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

@end
`;

const KWILT_WIDGET_CENTER_SWIFT = `import Foundation
import React

#if canImport(WidgetKit)
import WidgetKit
#endif

@objc(KwiltWidgetCenter)
class KwiltWidgetCenter: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  @objc(reloadTimelines:resolver:rejecter:)
  func reloadTimelines(
    _ kinds: [String],
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
#if canImport(WidgetKit)
    if #available(iOS 14.0, *) {
      if kinds.isEmpty {
        WidgetCenter.shared.reloadAllTimelines()
        resolve(true)
        return
      }
      kinds.forEach { kind in
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
      }
      resolve(true)
      return
    }
#endif
    resolve(false)
  }
}
`;

const KWILT_WIDGET_CENTER_EXTERN = `#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(KwiltWidgetCenter, NSObject)

RCT_EXTERN_METHOD(
  reloadTimelines:(NSArray<NSString *> *)kinds
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

@end
`;

const KWILT_SCREEN_TIME_PROTECTION_SWIFT = `import Foundation
import React

#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
import DeviceActivity
import FamilyControls
import ManagedSettings
import SwiftUI
#endif

#if canImport(UIKit)
import UIKit
#endif

${buildRestrictionLedgerSwift('__KWILT_APP_GROUP_ID__')}
${PREREQUISITE_CONFIGURATION_SWIFT}

@objc(KwiltScreenTimeProtection)
class KwiltScreenTimeProtection: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool {
    return true
  }

#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
  private let selectionKey = "kwilt_screen_time_selection_v1"
  private let appGroupIdentifier = "__KWILT_APP_GROUP_ID__"
  private let shieldReasonKey = "kwilt_screen_time_shield_reason_v1"
  private let shieldUpdatedAtKey = "kwilt_screen_time_shield_updated_at_v1"
  private let reviewRequestedAtKey = "kwilt_screen_time_review_requested_at_v1"
  private let handoffReasonKey = "kwilt_screen_time_handoff_reason_v1"
  private let handoffRestrictionsKey = "kwilt_screen_time_handoff_restrictions_v2"
${PREREQUISITE_PROPERTIES_SWIFT}

  @available(iOS 16.0, *)
  private func selectionId(from json: String) -> String {
    guard let data = json.data(using: .utf8),
          let payload = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any],
          let raw = payload["selectionId"] as? String else { return "default" }
    return selectionIdentifier(raw)
  }

  private func selectionIdentifier(_ raw: String) -> String {
    let allowed = raw.unicodeScalars.filter {
      CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_"
    }
    let normalized = String(String.UnicodeScalarView(allowed)).prefix(64)
    return normalized.isEmpty ? "default" : String(normalized)
  }

  private func selectionStorageKey(for selectionId: String) -> String {
    selectionId == "default" ? selectionKey : "\\(selectionKey).\\(selectionId)"
  }

  @available(iOS 16.0, *)
  private func store(for selectionId: String) -> ManagedSettingsStore {
    let name = selectionId == "default" ? "kwilt.screenTimeProtection" : "kwilt.\\(selectionId)"
    return ManagedSettingsStore(named: ManagedSettingsStore.Name(name))
  }

  @available(iOS 16.0, *)
  private static func statusString() -> String {
    let status = AuthorizationCenter.shared.authorizationStatus
    // iOS 26.4 adds approvedWithDataAccess as raw value 3. Compare the stable
    // raw value so this source also compiles with older Xcode SDKs that do not
    // declare the new enum case yet (including the current EAS image).
    if status.rawValue == 3 {
      return "approved"
    }
    switch status {
    case .notDetermined:
      return "notDetermined"
    case .denied:
      return "denied"
    case .approved:
      return "approved"
    default:
      return "unavailable"
    }
  }

  @available(iOS 16.0, *)
  private func loadSelection(for selectionId: String) -> FamilyActivitySelection {
    guard let data = UserDefaults.standard.data(forKey: selectionStorageKey(for: selectionId)),
          let selection = try? JSONDecoder().decode(FamilyActivitySelection.self, from: data) else {
      return FamilyActivitySelection(includeEntireCategory: true)
    }
    return selection
  }

  @available(iOS 16.0, *)
  private func saveSelection(_ selection: FamilyActivitySelection, for selectionId: String) {
    guard let data = try? JSONEncoder().encode(selection) else { return }
    UserDefaults.standard.set(data, forKey: selectionStorageKey(for: selectionId))
  }

  @available(iOS 16.0, *)
  private func saveShieldReason(from json: String) -> String {
    let data = json.data(using: .utf8)
    let payload = data.flatMap { try? JSONSerialization.jsonObject(with: $0, options: []) as? [String: Any] }
    let reasons = payload?["reasons"] as? [String] ?? []
    let reason: String
    if reasons.contains("focus_session_active") {
      reason = "focus_session_active"
    } else if reasons.contains("meaningful_first_locked") {
      reason = "meaningful_first_locked"
    } else {
      reason = (payload?["reason"] as? String) ?? (payload?["mode"] as? String) ?? "default"
    }
    if let defaults = UserDefaults(suiteName: appGroupIdentifier) {
      defaults.set(reason, forKey: shieldReasonKey)
      defaults.set(Date().timeIntervalSince1970 * 1000.0, forKey: shieldUpdatedAtKey)
    }
    return reason
  }

  @available(iOS 16.0, *)
  private func clearShieldReason() {
    guard let defaults = UserDefaults(suiteName: appGroupIdentifier) else { return }
    defaults.removeObject(forKey: shieldReasonKey)
    defaults.removeObject(forKey: shieldUpdatedAtKey)
  }

  @available(iOS 16.0, *)
  private func selectionPayload(_ selection: FamilyActivitySelection) -> [String: Any] {
    var apps: [[String: Any]] = []
    if !selection.applicationTokens.isEmpty {
      apps.append([
        "token": "native:applications",
        "label": "\\(selection.applicationTokens.count) app\\(selection.applicationTokens.count == 1 ? "" : "s")",
      ])
    }

    var categories: [[String: Any]] = []
    if !selection.categoryTokens.isEmpty {
      categories.append([
        "token": "native:categories",
        "label": "\\(selection.categoryTokens.count) categor\\(selection.categoryTokens.count == 1 ? "y" : "ies")",
      ])
    }

    return [
      "selectedApps": apps,
      "selectedCategories": categories,
    ]
  }

  @available(iOS 16.0, *)
  private func applySelection(_ selection: FamilyActivitySelection, for selectionId: String) {
    let managedStore = store(for: selectionId)
    managedStore.shield.applications = selection.applicationTokens.isEmpty ? nil : selection.applicationTokens
    managedStore.shield.applicationCategories = selection.categoryTokens.isEmpty
      ? nil
      : .specific(selection.categoryTokens, except: Set<ApplicationToken>())
  }

${PREREQUISITE_HELPERS_SWIFT}
#endif

  @objc(getAuthorizationStatus:rejecter:)
  func getAuthorizationStatus(
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
    if #available(iOS 16.0, *) {
      resolve(Self.statusString())
      return
    }
#endif
    resolve("unavailable")
  }

  @objc(consumePendingReviewRequest:rejecter:)
  func consumePendingReviewRequest(
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    guard let defaults = UserDefaults(suiteName: appGroupIdentifier) else {
      resolve(nil)
      return
    }
    let requestedAtMs = defaults.double(forKey: reviewRequestedAtKey)
    let reason = defaults.string(forKey: handoffReasonKey)
    let restrictionsData = defaults.data(forKey: handoffRestrictionsKey)
    let restrictions = restrictionsData
      .flatMap { try? JSONDecoder().decode([KwiltRestrictionLedgerEntry].self, from: $0) }
      ?? []
    defaults.removeObject(forKey: reviewRequestedAtKey)
    defaults.removeObject(forKey: handoffReasonKey)
    defaults.removeObject(forKey: handoffRestrictionsKey)
    guard requestedAtMs > 0 else {
      resolve(nil)
      return
    }
    resolve([
      "requestedAtMs": requestedAtMs,
      "reason": reason ?? "default",
      "restrictions": restrictions.map { entry in
        [
          "restrictionId": entry.id,
          "ruleId": entry.ruleId ?? entry.id,
          "selectionId": entry.selectionId ?? entry.id,
          "reason": entry.reason,
          "label": entry.label ?? "",
          "details": entry.details ?? [],
          "appliedAtMs": entry.appliedAtMs,
        ]
      },
    ])
  }

  @objc(requestAuthorization:resolver:rejecter:)
  func requestAuthorization(
    _ member: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
    if #available(iOS 16.0, *) {
      Task {
        do {
          let requestedMember: FamilyControlsMember = member == "child" ? .child : .individual
          try await AuthorizationCenter.shared.requestAuthorization(for: requestedMember)
          DispatchQueue.main.async { resolve(Self.statusString()) }
        } catch {
          DispatchQueue.main.async { resolve("unavailable") }
        }
      }
      return
    }
#endif
    resolve("unavailable")
  }

  @objc(presentActivityPicker:resolver:rejecter:)
  func presentActivityPicker(
    _ json: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
    if #available(iOS 16.0, *) {
      DispatchQueue.main.async {
        guard self.isAuthorized() else {
          resolve(nil)
          return
        }
        guard let presenter = RCTPresentedViewController() else {
          resolve(nil)
          return
        }

        let selectionId = self.selectionId(from: json)
        let coordinator = KwiltScreenTimePickerCoordinator(
          initialSelection: self.loadSelection(for: selectionId),
          onDone: { [weak self] selection in
            guard let self = self else {
              resolve(nil)
              return
            }
            self.saveSelection(selection, for: selectionId)
            resolve(self.selectionPayload(selection))
          },
          onCancel: {
            resolve(nil)
          }
        )
        coordinator.present(from: presenter)
      }
      return
    }
#endif
    resolve(nil)
  }

  @objc(transferActivitySelection:resolver:rejecter:)
  func transferActivitySelection(
    _ json: String,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
#if canImport(FamilyControls) && canImport(ManagedSettings)
    if #available(iOS 16.0, *) {
      guard let payload = payload(from: json),
            let rawSourceSelectionId = payload["sourceSelectionId"] as? String,
            let rawTargetSelectionId = payload["targetSelectionId"] as? String else {
        resolve(false)
        return
      }
      let sourceSelectionId = selectionIdentifier(rawSourceSelectionId)
      let targetSelectionId = selectionIdentifier(rawTargetSelectionId)
      guard sourceSelectionId != targetSelectionId else {
        resolve(true)
        return
      }
      let sourceSelection = loadSelection(for: sourceSelectionId)
      guard !sourceSelection.applicationTokens.isEmpty
        || !sourceSelection.categoryTokens.isEmpty
        || !sourceSelection.webDomainTokens.isEmpty else {
        resolve(false)
        return
      }
      saveSelection(sourceSelection, for: targetSelectionId)
      resolve(true)
      return
    }
#endif
    resolve(false)
  }

  @objc(applyRestrictions:resolver:rejecter:)
  func applyRestrictions(
    _ json: String,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
    if #available(iOS 16.0, *) {
      guard isAuthorized() else {
        resolve(false)
        return
      }
      let selectionId = selectionId(from: json)
      let selection = loadSelection(for: selectionId)
      if selection.applicationTokens.isEmpty && selection.categoryTokens.isEmpty {
        resolve(false)
        return
      }
      applySelection(selection, for: selectionId)
      let reason = saveShieldReason(from: json)
      let payload = payload(from: json)
      let restrictionLabel = (payload?["restrictionLabel"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      let ruleId = ((payload?["ruleId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? selectionId
      KwiltRestrictionLedger.upsert(
        id: selectionId,
        ruleId: ruleId,
        selectionId: selectionId,
        reason: reason,
        label: restrictionLabel?.isEmpty == false ? restrictionLabel : nil,
        applicationTokenKeys: KwiltRestrictionLedger.tokenKeys(selection.applicationTokens),
        categoryTokenKeys: KwiltRestrictionLedger.tokenKeys(selection.categoryTokens),
        webDomainTokenKeys: KwiltRestrictionLedger.tokenKeys(selection.webDomainTokens)
      )
      resolve(true)
      return
    }
#endif
    resolve(false)
  }

  @objc(clearRestrictions:rejecter:)
  func clearRestrictions(
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
    if #available(iOS 16.0, *) {
      store(for: "default").clearAllSettings()
      KwiltRestrictionLedger.remove(id: "default")
      clearShieldReason()
      resolve(true)
      return
    }
#endif
    resolve(false)
  }

  @objc(clearRestrictionsForSelection:resolver:rejecter:)
  func clearRestrictionsForSelection(
    _ json: String,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
#if canImport(FamilyControls) && canImport(ManagedSettings) && canImport(SwiftUI)
    if #available(iOS 16.0, *) {
      let selectionId = selectionId(from: json)
      store(for: selectionId).clearAllSettings()
      KwiltRestrictionLedger.remove(id: selectionId)
      resolve(true)
      return
    }
#endif
    resolve(false)
  }

${PREREQUISITE_METHODS_SWIFT}
}

#if canImport(FamilyControls) && canImport(SwiftUI)
@available(iOS 16.0, *)
private final class KwiltScreenTimePickerCoordinator {
  private var selection: FamilyActivitySelection
  private let onDone: (FamilyActivitySelection) -> Void
  private let onCancel: () -> Void
  private weak var hostingController: UIViewController?

  init(
    initialSelection: FamilyActivitySelection,
    onDone: @escaping (FamilyActivitySelection) -> Void,
    onCancel: @escaping () -> Void
  ) {
    self.selection = initialSelection
    self.onDone = onDone
    self.onCancel = onCancel
  }

  func present(from presenter: UIViewController) {
    let view = KwiltScreenTimePickerView(
      selection: Binding(
        get: { self.selection },
        set: { self.selection = $0 }
      ),
      onCancel: { [weak self] in
        guard let self = self else { return }
        self.hostingController?.dismiss(animated: true)
        self.onCancel()
      },
      onDone: { [weak self] in
        guard let self = self else { return }
        let selection = self.selection
        self.hostingController?.dismiss(animated: true)
        self.onDone(selection)
      }
    )
    let controller = UIHostingController(rootView: view)
    controller.modalPresentationStyle = .formSheet
    hostingController = controller
    presenter.present(controller, animated: true)
  }
}

@available(iOS 16.0, *)
private struct KwiltScreenTimePickerView: View {
  @Binding var selection: FamilyActivitySelection
  let onCancel: () -> Void
  let onDone: () -> Void

  var body: some View {
    NavigationView {
      FamilyActivityPicker(selection: $selection)
        .navigationTitle("Choose Apps")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel", action: onCancel)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button("Done", action: onDone)
          }
        }
    }
  }
}
#endif
`;

function buildScreenTimeProtectionSwift(appGroupId) {
  return KWILT_SCREEN_TIME_PROTECTION_SWIFT.replaceAll('__KWILT_APP_GROUP_ID__', appGroupId);
}

const KWILT_SCREEN_TIME_PROTECTION_EXTERN = `#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(KwiltScreenTimeProtection, NSObject)

RCT_EXTERN_METHOD(
  getAuthorizationStatus:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  requestAuthorization:(NSString *)member
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  consumePendingReviewRequest:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  presentActivityPicker:(NSString *)json
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  transferActivitySelection:(NSString *)json
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  applyRestrictions:(NSString *)json
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  clearRestrictions:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  clearRestrictionsForSelection:(NSString *)json
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

${PREREQUISITE_EXTERN}

@end
`;

function buildAppIntentsSwift({ appGroupId }) {
  return `import Foundation

#if canImport(AppIntents)
import AppIntents
#endif

#if canImport(UIKit)
import UIKit
#endif

struct GlanceableStateV1: Codable {
  struct NextUp: Codable {
    let activityId: String
  }
  struct FocusSession: Codable {
    let activityId: String
  }
  let version: Int
  let nextUp: NextUp?
  let focusSession: FocusSession?
}

let standaloneFocusActivityId = "kwilt-standalone-focus"

func readGlanceableState() -> GlanceableStateV1? {
  let defaults = UserDefaults(suiteName: "${appGroupId}")
  guard let json = defaults?.string(forKey: "kwilt_glanceable_state_v1") else { return nil }
  guard let data = json.data(using: .utf8) else { return nil }
  return try? JSONDecoder().decode(GlanceableStateV1.self, from: data)
}

@available(iOS 16.0, *)
struct OpenTodayIntent: AppIntent {
  static var title: LocalizedStringResource = "Open Today"
  static var description = IntentDescription("Open Kwilt to your Today canvas.")
  static var openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = URL(string: "kwilt://today") {
      await UIApplication.shared.open(url)
    }
    return .result()
  }
}

@available(iOS 16.0, *)
struct OpenNextUpIntent: AppIntent {
  static var title: LocalizedStringResource = "Open Next Up"
  static var description = IntentDescription("Open your next scheduled Activity in Kwilt.")
  static var openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let state = readGlanceableState(), state.version == 1, let next = state.nextUp {
      if let url = URL(string: "kwilt://activity/\\(next.activityId)") {
        await UIApplication.shared.open(url)
        return .result()
      }
    }
    if let url = URL(string: "kwilt://today") {
      await UIApplication.shared.open(url)
    }
    return .result()
  }
}

@available(iOS 16.0, *)
struct StartFocusIntent: AppIntent {
  static var title: LocalizedStringResource = "Start Focus"
  static var description = IntentDescription("Start a Focus session for an Activity (best-effort).")
  static var openAppWhenRun = true

  @Parameter(title: "Minutes")
  var minutes: Int

  @Parameter(title: "Activity ID")
  var activityId: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Start Focus for \\(\\.$activityId) for \\(\\.$minutes) minutes")
  }

  init() {
    self.minutes = 25
    self.activityId = nil
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    let safeMinutes = max(1, min(180, minutes))
    let explicitId = activityId?.trimmingCharacters(in: .whitespacesAndNewlines)
    let id = (explicitId?.isEmpty == false) ? explicitId : readGlanceableState()?.nextUp?.activityId
    if let id = id, let url = URL(string: "kwilt://activity/\\(id)?autoStartFocus=1&minutes=\\(safeMinutes)") {
      await UIApplication.shared.open(url)
      return .result()
    }
    if let url = URL(string: "kwilt://today?autoStartStandaloneFocus=1&focusMinutes=\\(safeMinutes)&source=shortcut") {
      await UIApplication.shared.open(url)
    }
    return .result()
  }
}

@available(iOS 16.0, *)
struct EndFocusIntent: AppIntent {
  static var title: LocalizedStringResource = "End Focus"
  static var description = IntentDescription("End the current Focus session (best-effort).")
  static var openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let state = readGlanceableState(), state.version == 1, let focus = state.focusSession {
      if focus.activityId == standaloneFocusActivityId,
         let url = URL(string: "kwilt://today?openStandaloneFocus=1&source=shortcut") {
        await UIApplication.shared.open(url)
        return .result()
      }
      if let url = URL(string: "kwilt://activity/\\(focus.activityId)?endFocus=1") {
        await UIApplication.shared.open(url)
        return .result()
      }
    }
    // Fallback: just open the app.
    if let url = URL(string: "kwilt://today") { await UIApplication.shared.open(url) }
    return .result()
  }
}

@available(iOS 16.0, *)
struct KwiltAppShortcutsProvider: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    return [
      AppShortcut(
        intent: OpenTodayIntent(),
        phrases: ["Open Today in \\(.applicationName)", "Open \\(.applicationName) Today"],
        shortTitle: "Today",
        systemImageName: "sun.max"
      ),
      AppShortcut(
        intent: OpenNextUpIntent(),
        phrases: ["Open Next Up in \\(.applicationName)", "Next Up in \\(.applicationName)"],
        shortTitle: "Next Up",
        systemImageName: "calendar"
      ),
      AppShortcut(
        intent: StartFocusIntent(),
        phrases: ["Start Focus in \\(.applicationName)", "Focus in \\(.applicationName)"],
        shortTitle: "Start Focus",
        systemImageName: "timer"
      ),
      AppShortcut(
        intent: EndFocusIntent(),
        phrases: ["End Focus in \\(.applicationName)", "Stop Focus in \\(.applicationName)"],
        shortTitle: "End Focus",
        systemImageName: "stop.circle"
      ),
    ]
  }
}
`;
}

const KWILT_FOCUS_LIVE_ACTIVITY_SHARED_SWIFT = `import Foundation

#if canImport(ActivityKit)
import ActivityKit
#endif

// Shared Live Activity attributes used by both the app target and the Widget extension.
// IMPORTANT: this file must be included in BOTH targets so ActivityKit type identity matches.

#if canImport(ActivityKit)
@available(iOS 16.1, *)
public struct KwiltFocusAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    public var title: String
    public var startedAtMs: Int64
    public var endAtMs: Int64
    public var sessionId: String? = nil
    public var mode: String? = "running"
    public var remainingMs: Int64? = nil
    public var colorKey: String? = "pine"
    public var presentationVersion: String? = nil
  }

  public var activityId: String

  public init(activityId: String) {
    self.activityId = activityId
  }
}
#endif
`;

const KWILT_LIVE_ACTIVITY_MODULE_SWIFT = `import Foundation
import React

#if canImport(ActivityKit)
import ActivityKit
#endif

@objc(KwiltLiveActivity)
class KwiltLiveActivity: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

#if canImport(ActivityKit)
  @available(iOS 16.1, *)
  private static var current: Activity<KwiltFocusAttributes>?

  private var currentPresentationVersion: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown"
  }
#endif

#if canImport(ActivityKit)
  @available(iOS 16.2, *)
  private func makeContent(
    title: String,
    sessionId: String,
    mode: String,
    startedAtMs: NSNumber,
    endAtMs: NSNumber,
    remainingMs: NSNumber,
    colorKey: String
  ) -> ActivityContent<KwiltFocusAttributes.ContentState> {
    let normalizedMode = mode == "paused" ? "paused" : "running"
    let state = KwiltFocusAttributes.ContentState(
      title: title,
      startedAtMs: startedAtMs.int64Value,
      endAtMs: normalizedMode == "running" ? endAtMs.int64Value : 0,
      sessionId: sessionId,
      mode: normalizedMode,
      remainingMs: normalizedMode == "paused" ? remainingMs.int64Value : nil,
      colorKey: colorKey,
      presentationVersion: currentPresentationVersion
    )
    return ActivityContent(state: state, staleDate: nil)
  }

  @available(iOS 16.2, *)
  private func isMatchingSession(
    _ activity: Activity<KwiltFocusAttributes>,
    activityId: String,
    sessionId: String,
    startedAtMs: NSNumber
  ) -> Bool {
    let state = activity.content.state
    guard state.presentationVersion == currentPresentationVersion else { return false }
    if state.sessionId == sessionId {
      return true
    }
    return state.sessionId == nil &&
      activity.attributes.activityId == activityId &&
      state.startedAtMs == startedAtMs.int64Value
  }

  @available(iOS 16.2, *)
  private func payload(for activity: Activity<KwiltFocusAttributes>) -> [String: Any] {
    let state = activity.content.state
    return [
      "id": activity.id,
      "activityId": activity.attributes.activityId,
      "title": state.title,
      "sessionId": state.sessionId ?? "",
      "mode": state.mode ?? "running",
      "startedAtMs": state.startedAtMs,
      "endAtMs": state.endAtMs,
      "remainingMs": state.remainingMs ?? 0,
      "colorKey": state.colorKey ?? "pine",
      "presentationVersion": state.presentationVersion ?? "",
      "activityState": String(describing: activity.activityState),
    ]
  }

  @available(iOS 16.2, *)
  private func endActivities(_ activities: [Activity<KwiltFocusAttributes>]) async -> Int {
    var count = 0
    for activity in activities {
      await activity.end(dismissalPolicy: .immediate)
      count += 1
    }
    return count
  }
#endif

  @objc(start:title:startedAtMs:endAtMs:resolver:rejecter:)
  func start(
    _ activityId: String,
    title: String,
    startedAtMs: NSNumber,
    endAtMs: NSNumber,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
#if canImport(ActivityKit)
    if #available(iOS 16.1, *) {
      Task {
        do {
          if #available(iOS 16.2, *) {
            _ = await self.endActivities(Activity<KwiltFocusAttributes>.activities)
          } else {
            if let existing = KwiltLiveActivity.current {
              await existing.end(dismissalPolicy: .immediate)
              KwiltLiveActivity.current = nil
            }
          }

          let attributes = KwiltFocusAttributes(activityId: activityId)
          let state = KwiltFocusAttributes.ContentState(
            title: title,
            startedAtMs: startedAtMs.int64Value,
            endAtMs: endAtMs.int64Value,
            presentationVersion: self.currentPresentationVersion
          )
          if #available(iOS 16.2, *) {
            let content = ActivityContent(state: state, staleDate: nil)
            KwiltLiveActivity.current = try Activity.request(attributes: attributes, content: content, pushType: nil)
          } else {
            KwiltLiveActivity.current = try Activity.request(attributes: attributes, contentState: state, pushType: nil)
          }
          resolve(true)
        } catch {
          reject("E_LIVE_ACTIVITY_START", "Failed to start Live Activity", error)
        }
      }
      return
    }
#endif
    resolve(false)
  }

  @objc(sync:title:sessionId:mode:startedAtMs:endAtMs:remainingMs:colorKey:resolver:rejecter:)
  func sync(
    _ activityId: String,
    title: String,
    sessionId: String,
    mode: String,
    startedAtMs: NSNumber,
    endAtMs: NSNumber,
    remainingMs: NSNumber,
    colorKey: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
#if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      Task {
        do {
          let activities = Activity<KwiltFocusAttributes>.activities
          if mode == "ended" {
            let ended = await self.endActivities(activities)
            KwiltLiveActivity.current = nil
            resolve([
              "action": "ended",
              "activeCount": 0,
              "staleEndedCount": ended,
              "sessionId": sessionId,
            ])
            return
          }

          let matching = activities.first {
            self.isMatchingSession($0, activityId: activityId, sessionId: sessionId, startedAtMs: startedAtMs)
          }
          let stale = activities.filter { activity in
            if let matching = matching {
              return activity.id != matching.id
            }
            return true
          }
          let staleEndedCount = await self.endActivities(stale)
          let content = self.makeContent(
            title: title,
            sessionId: sessionId,
            mode: mode,
            startedAtMs: startedAtMs,
            endAtMs: endAtMs,
            remainingMs: remainingMs,
            colorKey: colorKey
          )

          let action: String
          if let matching = matching {
            await matching.update(content)
            KwiltLiveActivity.current = matching
            action = "updated"
          } else {
            let attributes = KwiltFocusAttributes(activityId: activityId)
            KwiltLiveActivity.current = try Activity.request(attributes: attributes, content: content, pushType: nil)
            action = "started"
          }

          resolve([
            "action": action,
            "activeCount": Activity<KwiltFocusAttributes>.activities.count,
            "staleEndedCount": staleEndedCount,
            "sessionId": sessionId,
          ])
        } catch {
          reject("E_LIVE_ACTIVITY_SYNC", "Failed to sync Live Activity", error)
        }
      }
      return
    }
#endif
    resolve([
      "action": "unsupported",
      "activeCount": 0,
      "staleEndedCount": 0,
      "sessionId": sessionId,
    ])
  }

  @objc(update:title:startedAtMs:endAtMs:resolver:rejecter:)
  func update(
    _ activityId: String,
    title: String,
    startedAtMs: NSNumber,
    endAtMs: NSNumber,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
#if canImport(ActivityKit)
    if #available(iOS 16.1, *) {
      Task {
        guard let current = KwiltLiveActivity.current else {
          resolve(false)
          return
        }

        if current.attributes.activityId != activityId {
          // If the activityId changed, restart to avoid mismatched state.
          await current.end(dismissalPolicy: .immediate)
          KwiltLiveActivity.current = nil
          resolve(false)
          return
        }

        let state = KwiltFocusAttributes.ContentState(
          title: title,
          startedAtMs: startedAtMs.int64Value,
          endAtMs: endAtMs.int64Value,
          presentationVersion: self.currentPresentationVersion
        )
        if #available(iOS 16.2, *) {
          await current.update(ActivityContent(state: state, staleDate: nil))
        } else {
          await current.update(using: state)
        }
        resolve(true)
      }
      return
    }
#endif
    resolve(false)
  }

  @objc(end:rejecter:)
  func end(
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
#if canImport(ActivityKit)
    if #available(iOS 16.1, *) {
      Task {
        if #available(iOS 16.2, *) {
          _ = await self.endActivities(Activity<KwiltFocusAttributes>.activities)
        } else {
          if let current = KwiltLiveActivity.current {
            await current.end(dismissalPolicy: .immediate)
            KwiltLiveActivity.current = nil
          }
        }
        KwiltLiveActivity.current = nil
        resolve(true)
      }
      return
    }
#endif
    resolve(false)
  }

  @objc(getActiveFocusLiveActivities:rejecter:)
  func getActiveFocusLiveActivities(
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
#if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      let payloads = Activity<KwiltFocusAttributes>.activities.map { payload(for: $0) }
      resolve(payloads)
      return
    }
#endif
    resolve([])
  }
}
`;

const KWILT_LIVE_ACTIVITY_MODULE_EXTERN = `#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(KwiltLiveActivity, NSObject)

RCT_EXTERN_METHOD(
  start:(NSString *)activityId
  title:(NSString *)title
  startedAtMs:(nonnull NSNumber *)startedAtMs
  endAtMs:(nonnull NSNumber *)endAtMs
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  update:(NSString *)activityId
  title:(NSString *)title
  startedAtMs:(nonnull NSNumber *)startedAtMs
  endAtMs:(nonnull NSNumber *)endAtMs
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  sync:(NSString *)activityId
  title:(NSString *)title
  sessionId:(NSString *)sessionId
  mode:(NSString *)mode
  startedAtMs:(nonnull NSNumber *)startedAtMs
  endAtMs:(nonnull NSNumber *)endAtMs
  remainingMs:(nonnull NSNumber *)remainingMs
  colorKey:(NSString *)colorKey
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  end:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  getActiveFocusLiveActivities:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

@end
`;

module.exports = function withAppleEcosystemIntegrations(config) {
  const enableAppGroups = String(process.env.KWILT_ENABLE_APP_GROUPS || '0') === '1';
  const enableWidgets = String(process.env.KWILT_ENABLE_WIDGETS || '0') === '1';
  const enableScreenTime = String(process.env.KWILT_ENABLE_SCREEN_TIME || '0') === '1';
  // Widgets require App Groups to exchange data with the host app.
  // Make this implicit so local builds don't accidentally create a widget target
  // that can never read any state.
  const enableAppGroupsEffective = enableAppGroups || enableWidgets || enableScreenTime;
  const appGroupId = getAppGroupId(config);
  // 1) App Group entitlement (shared state for widgets/live activities later)
  if (enableAppGroupsEffective) {
    config = withEntitlementsPlist(config, (config) => {
      const entitlements = config.modResults;
      const existing = entitlements['com.apple.security.application-groups'];
      const next = Array.isArray(existing) ? existing.slice() : [];
      if (!next.includes(appGroupId)) next.push(appGroupId);
      entitlements['com.apple.security.application-groups'] = next;
      config.modResults = entitlements;
      return config;
    });
  }

  if (enableScreenTime) {
    config = withEntitlementsPlist(config, (config) => {
      const entitlements = config.modResults;
      entitlements['com.apple.developer.family-controls'] = true;
      config.modResults = entitlements;
      return config;
    });
  }

  // 2) Native source files (bridged modules + App Intents)
  config = withBuildSourceFile(config, {
    filePath: 'KwiltAppGroup.swift',
    contents: KWILT_APP_GROUP_SWIFT,
    overwrite: false,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltAppGroup.m',
    contents: KWILT_APP_GROUP_EXTERN,
    overwrite: false,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltSpotlight.swift',
    contents: KWILT_SPOTLIGHT_SWIFT,
    overwrite: false,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltSpotlight.m',
    contents: KWILT_SPOTLIGHT_EXTERN,
    overwrite: false,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltWidgetCenter.swift',
    contents: KWILT_WIDGET_CENTER_SWIFT,
    overwrite: false,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltWidgetCenter.m',
    contents: KWILT_WIDGET_CENTER_EXTERN,
    overwrite: false,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltScreenTimeProtection.swift',
    contents: buildScreenTimeProtectionSwift(appGroupId),
    overwrite: true,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltScreenTimeProtection.m',
    contents: KWILT_SCREEN_TIME_PROTECTION_EXTERN,
    overwrite: true,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltAppIntents.swift',
    contents: buildAppIntentsSwift({ appGroupId }),
    overwrite: true,
  });

  // Shared ActivityAttributes used by both the app and widget extension.
  config = withBuildSourceFile(config, {
    filePath: 'KwiltFocusLiveActivity.swift',
    contents: KWILT_FOCUS_LIVE_ACTIVITY_SHARED_SWIFT,
    overwrite: true,
  });

  // ActivityKit bridge (start/update/end Live Activity from JS).
  config = withBuildSourceFile(config, {
    filePath: 'KwiltLiveActivity.swift',
    contents: KWILT_LIVE_ACTIVITY_MODULE_SWIFT,
    overwrite: true,
  });
  config = withBuildSourceFile(config, {
    filePath: 'KwiltLiveActivity.m',
    contents: KWILT_LIVE_ACTIVITY_MODULE_EXTERN,
    overwrite: true,
  });

  config = withBuildSourceFile(config, {
    filePath: 'KwiltSceneDelegate.swift',
    contents: fs.readFileSync(path.join(__dirname, 'appleEcosystem', 'KwiltSceneDelegate.swift'), 'utf8'),
    overwrite: true,
  });

  // Spotlight open routing: selecting a Spotlight result often launches the app via NSUserActivity
  // (CSSearchableItemActionType) instead of a URL. Translate this to a deep link so we always land
  // in the existing shell/canvas (Activity detail).
  config = withAppDelegate(config, (config) => {
    if (config.modResults.language !== 'swift') {
      throw new Error(
        `Cannot setup Spotlight user activity handling because AppDelegate is not Swift: ${config.modResults.language}`,
      );
    }

    // SDK 56 creates an unattached app-level window. UIKit now supplies a window scene.
    const legacyStartup = /#if os\(iOS\) \|\| os\(tvOS\)\s+window = UIWindow\(frame: UIScreen\.main\.bounds\)\s+factory\.startReactNative\([\s\S]*?launchOptions: launchOptions\)\s+#endif/;
    const sceneStartup = '    self.initialLaunchOptions = launchOptions';
    let source = config.modResults.contents;
    if (!source.includes(sceneStartup)) {
      if (!legacyStartup.test(source) || !source.includes('var window: UIWindow?')) {
        throw new Error('Review the Expo AppDelegate template before installing the Kwilt scene delegate.');
      }
      source = source.replace(legacyStartup, sceneStartup).replace(
        'var window: UIWindow?',
        'var window: UIWindow?\n  var initialLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?',
      );
    }
    config.modResults.contents = source;

    const handlerSrc = `
if let url = KwiltSceneDelegate.spotlightURL(for: userActivity) {
  // Route Spotlight opens through the standard RN Linking path.
  let handled = RCTLinkingManager.application(application, open: url, options: [:])
  if handled { return true }
}
`.trim();

    const handlerAnchor = /let result = RCTLinkingManager\.application/;
    config.modResults.contents = mergeContents({
      src: config.modResults.contents,
      newSrc: handlerSrc,
      tag: 'kwilt_spotlight_open',
      anchor: handlerAnchor,
      offset: 0,
      comment: '//',
    }).contents;

    return config;
  });

  // 2.5) Podfile signing fix for EAS / Xcode 14+:
  // Resource bundle targets may be signed by default, which can fail in CI unless a team is set
  // (or signing is disabled). Since `/ios` is gitignored, we patch the GENERATED Podfile at prebuild.
  if (enableAppGroups || enableWidgets || enableScreenTime) {
    config = withDangerousMod(config, [
      'ios',
      async (config) => {
        const podfilePath = path.join(config.modRequest.platformProjectRoot, 'Podfile');
        if (!fs.existsSync(podfilePath)) return config;
        let contents = fs.readFileSync(podfilePath, 'utf8');
        if (contents.includes('kwilt_eas_bundle_signing_fix')) return config;

        const postInstallAnchor = 'post_install do |installer|';
        const startIdx = contents.indexOf(postInstallAnchor);
        if (startIdx === -1) return config;

        const endMarker = '\n  end\nend';
        const endIdx = contents.indexOf(endMarker, startIdx);
        if (endIdx === -1) return config;

        const teamId = config?.ios?.appleTeamId || process.env.APPLE_TEAM_ID || 'BK3N7YXHN7';
        const rubyPatch = `

    # kwilt_eas_bundle_signing_fix
    # Starting from Xcode 14, resource bundles may be code signed by default.
    # Ensure a team is set and disable signing for .bundle targets to avoid CI failures.
    team_id = ENV['APPLE_TEAM_ID'] || '${teamId}'
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build_config|
        build_config.build_settings['DEVELOPMENT_TEAM'] = team_id
        # Xcode 27 rejects older pod deployment targets, including resource bundles.
        minimum_ios = podfile_properties['ios.deploymentTarget'] || '16.4'
        deployment_target = build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        if deployment_target && deployment_target.match?(/\\A\\d+(\\.\\d+)*\\z/) &&
           Gem::Version.new(deployment_target) < Gem::Version.new(minimum_ios)
          build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = minimum_ios
        end
        if target.respond_to?(:product_type) && target.product_type == 'com.apple.product-type.bundle'
          build_config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
          build_config.build_settings['CODE_SIGNING_REQUIRED'] = 'NO'
          build_config.build_settings['CODE_SIGNING_IDENTITY'] = ''
          build_config.build_settings['EXPANDED_CODE_SIGN_IDENTITY'] = ''
          build_config.build_settings['CODE_SIGNING_IDENTITY[sdk=iphoneos*]'] = ''
          build_config.build_settings['EXPANDED_CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = ''
        end
      end
    end

    # Also ensure the user Xcode project targets (app + extensions) have a team set.
    installer.aggregate_targets
             .map(&:user_project)
             .compact
             .uniq
             .each do |project|
      project.targets.each do |target|
        target.build_configurations.each do |build_config|
          build_config.build_settings['DEVELOPMENT_TEAM'] = team_id

          if target.respond_to?(:product_type) && target.product_type == 'com.apple.product-type.bundle'
            build_config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
            build_config.build_settings['CODE_SIGNING_REQUIRED'] = 'NO'
            build_config.build_settings['CODE_SIGNING_IDENTITY'] = ''
            build_config.build_settings['EXPANDED_CODE_SIGN_IDENTITY'] = ''
            build_config.build_settings['CODE_SIGNING_IDENTITY[sdk=iphoneos*]'] = ''
            build_config.build_settings['EXPANDED_CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = ''
          end
        end
      end
      project.save
    end
`.replace(/^\n/, '');

        contents = contents.slice(0, endIdx) + rubyPatch + contents.slice(endIdx);
        fs.writeFileSync(podfilePath, contents);
        return config;
      },
    ]);
  }

  // 3) Screen Time shield extensions (custom "blocked by Kwilt" system screen).
  // These are separate app-extension targets because iOS renders shields outside the host app.
  if (enableScreenTime) config = withScreenTimeShieldExtensions(config);

  // 3) WidgetKit extension target (Lock Screen widget + Live Activity UI shell).
  // NOTE: this repo ignores `/ios`, so we create the target and files during prebuild.
  if (enableWidgets) config = withXcodeProject(config, (config) => {
    let project = config.modResults;
    const projectName = getProjectName(config.modRequest.projectRoot);
    const bundleIdRaw = config?.ios?.bundleIdentifier;
    const bundleId = typeof bundleIdRaw === 'string' ? bundleIdRaw.trim() : '';
    if (!bundleId) {
      throw new Error(
        [
          '[withAppleEcosystemIntegrations] KWILT_ENABLE_WIDGETS=1 requires a valid `ios.bundleIdentifier`.',
          'This is needed to create a WidgetKit extension whose bundle identifier is correctly prefixed by the parent app.',
          'Fix: ensure `ios.bundleIdentifier` is present in `app.config.ts` (and as a fallback in `app.json` if CI ever fails to evaluate the dynamic config).',
        ].join(' '),
      );
    }
    const appGroupId = getAppGroupId(config);

    const targetName = `${projectName}Widgets`;
    const targetSubfolder = targetName;
    const targetBundleId = `${bundleId}.widgets`;

    // Idempotency: skip if the target already exists.
    const nativeTargets = project.pbxNativeTargetSection?.() || {};
    const existingTargetKey = Object.keys(nativeTargets).find((k) => {
      const t = nativeTargets[k];
      if (!t || typeof t !== 'object') return false;
      const name = String(t.name || '').replace(/^"|"$/g, '');
      return name === targetName;
    });

    let targetUuid = existingTargetKey;
    if (!targetUuid) {
      const added = project.addTarget(targetName, 'app_extension', targetSubfolder, targetBundleId);
      targetUuid = added?.uuid;
    }
    if (!targetUuid) {
      return config;
    }

    // Ensure the extension target has a valid SWIFT_VERSION set (Xcode errors if empty).
    const ensureSwiftVersionForBundleId = (bundleIdentifier, swiftVersion = '5.0') => {
      const section = project.pbxXCBuildConfigurationSection?.() || {};
      Object.keys(section).forEach((key) => {
        const cfg = section[key];
        if (!cfg || cfg.isa !== 'XCBuildConfiguration') return;
        const buildSettings = cfg.buildSettings || {};
        const prodBundle = String(buildSettings.PRODUCT_BUNDLE_IDENTIFIER || '').replace(/^"|"$/g, '');
        if (prodBundle !== bundleIdentifier) return;
        const current = String(buildSettings.SWIFT_VERSION ?? '').replace(/^"|"$/g, '').trim();
        if (!current) {
          buildSettings.SWIFT_VERSION = `"${swiftVersion}"`;
        }
        cfg.buildSettings = buildSettings;
        section[key] = cfg;
      });
    };
    ensureSwiftVersionForBundleId(targetBundleId, '5.0');

    // For v1 of widget configuration, we use AppIntentConfiguration which requires iOS 17+.
    // Set the widget extension's deployment target accordingly.
    const ensureDeploymentTargetForBundleId = (bundleIdentifier, deploymentTarget = '16.4') => {
      const section = project.pbxXCBuildConfigurationSection?.() || {};
      Object.keys(section).forEach((key) => {
        const cfg = section[key];
        if (!cfg || cfg.isa !== 'XCBuildConfiguration') return;
        const buildSettings = cfg.buildSettings || {};
        const prodBundle = String(buildSettings.PRODUCT_BUNDLE_IDENTIFIER || '').replace(/^"|"$/g, '');
        if (prodBundle !== bundleIdentifier) return;
        buildSettings.IPHONEOS_DEPLOYMENT_TARGET = `"${deploymentTarget}"`;
        cfg.buildSettings = buildSettings;
        section[key] = cfg;
      });
    };
    ensureDeploymentTargetForBundleId(targetBundleId, '17.0');

    const ensureVersionForBundleId = (bundleIdentifier, version, buildNumber) => {
      if (!version && !buildNumber) return;
      const section = project.pbxXCBuildConfigurationSection?.() || {};
      Object.keys(section).forEach((key) => {
        const cfg = section[key];
        if (!cfg || cfg.isa !== 'XCBuildConfiguration') return;
        const buildSettings = cfg.buildSettings || {};
        const prodBundle = String(buildSettings.PRODUCT_BUNDLE_IDENTIFIER || '').replace(/^"|"$/g, '');
        if (prodBundle !== bundleIdentifier) return;
        if (version) {
          buildSettings.MARKETING_VERSION = `"${version}"`;
        }
        if (buildNumber) {
          buildSettings.CURRENT_PROJECT_VERSION = `"${buildNumber}"`;
        }
        cfg.buildSettings = buildSettings;
        section[key] = cfg;
      });
    };
    const appVersion = typeof config?.version === 'string' ? config.version.trim() : '';
    const buildNumberRaw = typeof config?.ios?.buildNumber === 'string' ? config.ios.buildNumber.trim() : '';
    const appVersionFinal = appVersion || '1.0.0';
    const buildNumberFinal = buildNumberRaw || '1';
    ensureVersionForBundleId(targetBundleId, appVersionFinal, buildNumberFinal);

    // IMPORTANT:
    // `xcode.addTarget(..., 'app_extension', ...)` creates a target WITHOUT build phases.
    // The xcode library will then "fall back" to the first app target's build phases when
    // adding files, which can accidentally compile widget sources into the main app target.
    // We must ensure the extension target has its own Sources/Resources/Frameworks phases.
    const ensureBuildPhase = (phaseName, isa) => {
      try {
        const existing = project.buildPhase(phaseName, targetUuid);
        if (!existing) {
          project.addBuildPhase([], isa, phaseName, targetUuid, 'app_extension');
        }
      } catch {
        // If anything goes wrong, don't block the build; worst case EAS will surface it.
      }
    };
    ensureBuildPhase('Sources', 'PBXSourcesBuildPhase');
    ensureBuildPhase('Resources', 'PBXResourcesBuildPhase');
    ensureBuildPhase('Frameworks', 'PBXFrameworksBuildPhase');

    // Ensure the PBXGroup exists so file linking doesn't throw.
    ensureGroupRecursively(project, targetSubfolder);

    const iosRoot = config.modRequest.platformProjectRoot;
    const targetRootAbs = path.join(iosRoot, targetSubfolder);
    if (!fs.existsSync(targetRootAbs)) {
      fs.mkdirSync(targetRootAbs, { recursive: true });
    }

    const infoPlistRel = `${targetSubfolder}/${targetSubfolder}-Info.plist`;
    const infoPlistAbs = path.join(iosRoot, infoPlistRel);
    if (!fs.existsSync(infoPlistAbs)) {
      fs.writeFileSync(
        infoPlistAbs,
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>XPC!</string>
  <key>CFBundleShortVersionString</key>
  <string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key>
  <string>$(CURRENT_PROJECT_VERSION)</string>
  <key>CFBundleDisplayName</key>
  <string>${targetName}</string>
  <key>UIAppFonts</key>
  <array>
    <string>Inter_500Medium.ttf</string>
    <string>Inter_600SemiBold.ttf</string>
    <string>Inter_900Black.ttf</string>
  </array>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionAttributes</key>
    <dict>
      <key>WKAppBundleIdentifier</key>
      <string>${bundleId}</string>
    </dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
`,
        'utf8',
      );
    }
    // Ensure required Info.plist keys exist for an app extension bundle.
    // If missing, Apple validation and/or Xcode embedded validation may treat them as (null)
    // and reject the archive at upload time.
    try {
      const raw = fs.readFileSync(infoPlistAbs, 'utf8');
      const ensureKey = (input, key, value) => {
        if (input.includes(`<key>${key}</key>`)) return input;
        return input.replace(
          /<dict>\\s*/m,
          `<dict>\\n  <key>${key}</key>\\n  <string>${value}</string>\\n`,
        );
      };
      const ensureExtensionAttributes = (input, appBundleId) => {
        if (input.includes('<key>NSExtensionAttributes</key>')) return input;
        return input.replace(
          /<key>NSExtension<\/key>\s*<dict>/m,
          `<key>NSExtension</key>\n  <dict>\n    <key>NSExtensionAttributes</key>\n    <dict>\n      <key>WKAppBundleIdentifier</key>\n      <string>${appBundleId}</string>\n    </dict>`,
        );
      };

      let patched = raw.replace(/\\n/g, '\n');
      patched = ensureKey(patched, 'CFBundleDevelopmentRegion', '$(DEVELOPMENT_LANGUAGE)');
      patched = ensureKey(patched, 'CFBundleExecutable', '$(EXECUTABLE_NAME)');
      patched = ensureKey(patched, 'CFBundleIdentifier', '$(PRODUCT_BUNDLE_IDENTIFIER)');
      patched = ensureKey(patched, 'CFBundleInfoDictionaryVersion', '6.0');
      patched = ensureKey(patched, 'CFBundleName', '$(PRODUCT_NAME)');
      patched = ensureKey(patched, 'CFBundlePackageType', 'XPC!');
      patched = ensureKey(patched, 'CFBundleShortVersionString', '$(MARKETING_VERSION)');
      patched = ensureKey(patched, 'CFBundleVersion', '$(CURRENT_PROJECT_VERSION)');
      if (!patched.includes('<key>UIAppFonts</key>')) {
        patched = patched.replace(
          /<key>NSExtension<\/key>/m,
          '<key>UIAppFonts</key>\n  <array>\n    <string>Inter_500Medium.ttf</string>\n    <string>Inter_600SemiBold.ttf</string>\n    <string>Inter_900Black.ttf</string>\n  </array>\n  <key>NSExtension</key>',
        );
      }
      patched = ensureExtensionAttributes(patched, bundleId);
      // WidgetKit extensions should not declare NSExtensionPrincipalClass.
      patched = patched.replace(
        /\s*<key>NSExtensionPrincipalClass<\/key>\s*<string>[^<]*<\/string>\s*/m,
        '\n    ',
      );

      if (patched !== raw) fs.writeFileSync(infoPlistAbs, patched, 'utf8');
    } catch {
      // Non-fatal; if this fails, Xcode will surface a clear error during archive validation.
    }

    const entitlementsRel = `${targetSubfolder}/${targetSubfolder}.entitlements`;
    const entitlementsAbs = path.join(iosRoot, entitlementsRel);
    fs.writeFileSync(
      entitlementsAbs,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array>
    <string>${appGroupId}</string>
  </array>
</dict>
</plist>
`,
      'utf8',
    );

    const widgetSwiftRel = `${targetSubfolder}/${targetSubfolder}.swift`;
    const widgetSwiftAbs = path.join(iosRoot, widgetSwiftRel);

    // Copy a small, white Kwilt mark into the extension bundle so we can render it in the widget header.
    // We keep it as a plain PNG resource (not an asset catalog) for simplicity.
    const logoSourceAbs = path.join(config.modRequest.projectRoot, 'assets', 'logo-white.png');
    const logoRel = `${targetSubfolder}/KwiltLogoWhite.png`;
    const logoAbs = path.join(iosRoot, logoRel);
    try {
      if (fs.existsSync(logoSourceAbs)) {
        fs.copyFileSync(logoSourceAbs, logoAbs);
      }
    } catch {
      // best-effort
    }
    const widgetFontResources = copyWidgetFontResources({ fs, path, projectRoot: config.modRequest.projectRoot, iosRoot, targetSubfolder });

    fs.writeFileSync(
      widgetSwiftAbs,
      `import WidgetKit
import SwiftUI
import Foundation
#if canImport(AppIntents)
import AppIntents
#endif
#if canImport(ActivityKit)
import ActivityKit
#endif

// Widgets should preserve the app shell/canvas by deep-linking into existing screens.
// We keep WidgetKit data minimal and read a single JSON blob from the App Group:
// key = "kwilt_glanceable_state_v1" (written by startGlanceableStateSync() in the app).

struct GlanceableStateV1: Codable {
  struct WidgetItem: Codable {
    let activityId: String
  let title: String
    let scheduledAtMs: Double?
    let estimateMinutes: Double?
  }

  struct Suggested: Codable { let items: [WidgetItem] }
  struct Schedule: Codable { let items: [WidgetItem] }

  struct Momentum: Codable {
    let completedToday: Int
    let completedThisWeek: Int
    let showUpStreakDays: Int?
  }

  struct NextUp: Codable {
    let activityId: String
    let title: String
    let scheduledAtMs: Double?
    let estimateMinutes: Double?
  }

  struct TodaySummary: Codable {
    struct Top3: Codable { let activityId: String; let title: String }
    let top3: [Top3]
    let completedCount: Int
  }

  struct ActivityViewSummary: Codable {
    let id: String
    let name: String
    let isSystem: Bool?
  }

  struct ActivitiesWidgetRow: Codable {
    let activityId: String
    let title: String
    let scheduledAtMs: Double?
    let status: String?
    let meta: String?
  }

  struct ActivitiesWidgetPayload: Codable {
    let viewId: String
    let viewName: String
    let totalCount: Int
    let rows: [ActivitiesWidgetRow]
    let updatedAtMs: Double
  }

  struct FocusSession: Codable {
    let id: String
    let mode: String
    let startedAtMs: Double
    let endAtMs: Double?
    let remainingMs: Double?
    let activityId: String
    let title: String
  }

  struct Money: Codable {
    struct FlexibleMoney: Codable {
      let state: String
      let amountCents: Double?
      let flexibleCapacityCents: Double?
      let countedFlexibleSpendCents: Double?
      let deepLink: String
    }

    struct Category: Codable {
      let id: String
      let name: String
      let percentUsed: Int
      let periodElapsedPercent: Int
      let paceSentiment: String
      let status: String
      let plannedCents: Double?
      let spentCents: Double?
      let remainingCents: Double?
      let deepLink: String
    }

    let periodLabel: String
    let percentUsed: Int
    let needsReviewCount: Int
    let flexibleMoney: FlexibleMoney?
    let categories: [Category]
  }

  let version: Int
  let updatedAtMs: Double
  let nextUp: NextUp?
  let todaySummary: TodaySummary?
  let suggested: Suggested?
  let schedule: Schedule?
  let momentum: Momentum?
  let activityViews: [ActivityViewSummary]?
  let activitiesWidgetByViewId: [String: ActivitiesWidgetPayload]?
  let money: Money?
  let focusSession: FocusSession?
}

func readGlanceableState() -> GlanceableStateV1? {
  let defaults = UserDefaults(suiteName: "${appGroupId}")
  guard let json = defaults?.string(forKey: "kwilt_glanceable_state_v1") else { return nil }
  guard let data = json.data(using: .utf8) else { return nil }
  return try? JSONDecoder().decode(GlanceableStateV1.self, from: data)
}

func deepLinkToday() -> URL? {
  return URL(string: "kwilt://today?source=widget")
}

func deepLinkQuickAdd() -> URL? {
  return URL(string: "kwilt://todos?openQuickAdd=1&source=widget")
}

func deepLinkActivity(_ activityId: String) -> URL? {
  return URL(string: "kwilt://activity/\\(activityId)?source=widget")
}

func deepLinkActivities(viewId: String?) -> URL? {
  if let viewId = viewId, !viewId.isEmpty {
    return URL(string: "kwilt://activities?viewId=\\(viewId)&source=widget")
  }
  return URL(string: "kwilt://activities?source=widget")
}

let standaloneFocusActivityId = "kwilt-standalone-focus"

func deepLinkConfigureStandaloneFocus() -> URL {
  return URL(string: "kwilt://focus?source=widget")!
}

func deepLinkFocusControls(_ focus: GlanceableStateV1.FocusSession) -> URL {
  if focus.activityId == standaloneFocusActivityId {
    return URL(string: "kwilt://today?openStandaloneFocus=1&source=widget")!
  }
  return URL(string: "kwilt://activity/\\(focus.activityId)?openFocus=1&source=widget")!
}

struct KwiltPalette {
  static let pine: Color = Color(red: 49/255, green: 85/255, blue: 69/255)
  static let sumi: Color = Color(red: 28/255, green: 26/255, blue: 25/255)
  static let shellAlt: Color = Color(red: 245/255, green: 245/255, blue: 244/255)
  static let border: Color = Color(red: 228/255, green: 228/255, blue: 231/255)
  static let gray300: Color = Color(red: 212/255, green: 212/255, blue: 216/255)
  static let gray50: Color = Color(red: 250/255, green: 250/255, blue: 249/255)
  static let gray800: Color = Color(red: 41/255, green: 37/255, blue: 36/255)
}

enum KwiltWidgetTypography {
  static let label = Font.custom("Inter-SemiBold", size: 12, relativeTo: .caption)
  static let title = Font.custom("Inter-Black", size: 27, relativeTo: .title2)
  static let launcherTitle = Font.custom("Inter-Black", fixedSize: 18)
  static let value = Font.custom("Inter-Black", size: 30, relativeTo: .title)
  static let categoryValue = Font.custom("Inter-Black", size: 27, relativeTo: .title2)
  static let currencySymbol = Font.custom("Inter-SemiBold", size: 17, relativeTo: .headline)
  static let body = Font.custom("Inter-Medium", size: 12, relativeTo: .caption)
  static let meta = Font.custom("Inter-Medium", size: 10, relativeTo: .caption2)
  static let action = Font.custom("Inter-SemiBold", size: 12, relativeTo: .caption)
  static let sectionTitle = Font.custom("Inter-SemiBold", size: 17, relativeTo: .headline)
  static let emphasis = Font.custom("Inter-SemiBold", size: 15, relativeTo: .subheadline)
  static let rowTitle = Font.custom("Inter-Medium", size: 15, relativeTo: .subheadline)
  static let compactValue = Font.custom("Inter-Black", size: 20, relativeTo: .title3)
  static let timer = Font.custom("Inter-SemiBold", size: 20, relativeTo: .title3)
  static let compactTimer = Font.custom("Inter-SemiBold", fixedSize: 14)
}

struct WidgetFormatters {
  static let time: DateFormatter = {
    let df = DateFormatter()
    df.locale = Locale.autoupdatingCurrent
    df.dateStyle = .none
    df.timeStyle = .short
    return df
  }()

  static let relative: RelativeDateTimeFormatter = {
    let rf = RelativeDateTimeFormatter()
    rf.locale = Locale.autoupdatingCurrent
    rf.unitsStyle = .abbreviated
    return rf
  }()

  static let currency: NumberFormatter = {
    let formatter = NumberFormatter()
    formatter.locale = Locale.autoupdatingCurrent
    formatter.numberStyle = .currency
    formatter.minimumFractionDigits = 2
    formatter.maximumFractionDigits = 2
    return formatter
  }()
}

func formatCurrency(cents: Double?) -> String? {
  guard let cents = cents, cents.isFinite else { return nil }
  return WidgetFormatters.currency.string(from: NSNumber(value: cents / 100.0))
}

func formatTimeLabel(ms: Double?) -> String? {
  guard let ms = ms else { return nil }
  let date = Date(timeIntervalSince1970: ms / 1000.0)
  return WidgetFormatters.time.string(from: date)
}

func formatRelativeLabel(ms: Double?) -> String? {
  guard let ms = ms else { return nil }
  let date = Date(timeIntervalSince1970: ms / 1000.0)
  return WidgetFormatters.relative.localizedString(for: date, relativeTo: Date())
}

func isLockScreenFamily(_ family: WidgetFamily) -> Bool {
  return family == .accessoryCircular || family == .accessoryRectangular || family == .accessoryInline
}

#if canImport(UIKit)
func kwiltLogoImage() -> Image? {
  if let ui = UIImage(named: "KwiltLogoWhite") { return Image(uiImage: ui) }
  if let ui = UIImage(named: "KwiltLogoWhite.png") { return Image(uiImage: ui) }
  return nil
}
#endif

@ViewBuilder
func widgetContainer<Content: View>(@ViewBuilder content: () -> Content) -> some View {
  if #available(iOS 17.0, *) {
    content().containerBackground(.fill.tertiary, for: .widget)
    } else {
    content()
  }
}

@ViewBuilder
func whiteWidgetContainer<Content: View>(@ViewBuilder content: () -> Content) -> some View {
  if #available(iOS 17.0, *) {
    content().containerBackground(Color.white, for: .widget)
  } else {
    content().background(Color.white)
  }
}

// MARK: - To-dos widget

struct ActivitiesEntry: TimelineEntry {
  struct Row { let activityId: String; let title: String }

  let date: Date
  let rows: [Row]
}

struct ActivitiesWidgetProvider: TimelineProvider {
  func placeholder(in context: Context) -> ActivitiesEntry {
    ActivitiesEntry(
      date: Date(),
      rows: [
        .init(activityId: "one", title: "Review the grocery list"),
        .init(activityId: "two", title: "Pick meals for Friday"),
        .init(activityId: "three", title: "Call Mom"),
      ]
    )
  }

  func getSnapshot(in context: Context, completion: @escaping (ActivitiesEntry) -> Void) {
    completion(buildEntry())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<ActivitiesEntry>) -> Void) {
    let entry = buildEntry()
    let refresh = Date().addingTimeInterval(15 * 60)
    completion(Timeline(entries: [entry], policy: .after(refresh)))
  }

  private func buildEntry() -> ActivitiesEntry {
    let state = readGlanceableState()
    let rows = (state?.suggested?.items ?? []).prefix(3).map { ActivitiesEntry.Row(activityId: $0.activityId, title: $0.title) }
    return ActivitiesEntry(date: Date(), rows: rows)
  }
}

struct ActivitiesWidgetView: View {
  let entry: ActivitiesEntry

  var body: some View {
    let rows = Array(entry.rows.prefix(3))

    whiteWidgetContainer {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 8) {
          Link(destination: deepLinkToday()!) {
            HStack(spacing: 7) {
              if let logo = kwiltLogoImage() {
                logo
                  .resizable()
                  .renderingMode(.template)
                  .scaledToFit()
                  .foregroundStyle(KwiltPalette.pine)
                  .frame(width: 21, height: 21)
              }

              Text("To-dos")
                .font(KwiltWidgetTypography.launcherTitle)
                .foregroundStyle(KwiltPalette.gray800)
                .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
          }

          Spacer()

          Link(destination: deepLinkQuickAdd()!) {
            Image(systemName: "plus")
              .font(.system(size: 18, weight: .semibold))
              .foregroundStyle(KwiltPalette.gray800)
              .frame(width: 28, height: 24, alignment: .trailing)
              .contentShape(Rectangle())
          }
        }
        .buttonStyle(.plain)
        .padding(.bottom, 5)

        if rows.isEmpty {
          Spacer()
          VStack(alignment: .leading, spacing: 3) {
            Text("Nothing here")
              .font(KwiltWidgetTypography.emphasis)
              .foregroundStyle(.primary)
            Text("Open Kwilt to add a to-do.")
              .font(KwiltWidgetTypography.body)
              .foregroundStyle(.secondary)
          }
          Spacer()
        } else {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \\.offset) { index, row in
              Link(destination: deepLinkActivity(row.activityId)!) {
                HStack(alignment: .center, spacing: 8) {
                  Text("#\\(index + 1)")
                    .font(Font.custom("Inter-SemiBold", fixedSize: 12))
                    .foregroundStyle(KwiltPalette.gray50)
                    .padding(.horizontal, 6)
                    .frame(minWidth: 27, minHeight: 20)
                    .background(KwiltPalette.gray800, in: RoundedRectangle(cornerRadius: 4, style: .continuous))

                  Text(row.title)
                    .font(KwiltWidgetTypography.rowTitle)
                    .foregroundStyle(KwiltPalette.gray800)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
              .frame(maxHeight: .infinity)

              if index < rows.count - 1 {
                Divider()
                  .padding(.leading, 35)
              }
            }
          }
          .frame(maxHeight: .infinity)
        }

        HStack {
          Spacer()
          Link(destination: deepLinkToday()!) {
            HStack(spacing: 4) {
              Text("See all")
              Image(systemName: "arrow.right")
            }
            .font(KwiltWidgetTypography.action)
            .foregroundStyle(KwiltPalette.gray800)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
        }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 10)
    }
  }
}

@available(iOS 17.0, *)
struct KwiltActivitiesWidget: Widget {
  let kind: String = "${targetName}.activities"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: ActivitiesWidgetProvider()) { entry in
      ActivitiesWidgetView(entry: entry)
    }
    .configurationDisplayName("To-dos")
    .description("See and open your top three to-dos.")
    .supportedFamilies([.systemMedium])
    .contentMarginsDisabled()
  }
}

${getFocusWidgetSwift(targetName)}

${getChatWidgetSwift(targetName)}

${getLauncherWidgetSwift(targetName)}

// ---------------------------------------------------------------------------
// Lock Screen Widgets (W1)
// ---------------------------------------------------------------------------

@available(iOS 17.0, *)
struct LockScreenEntry: TimelineEntry {
  let date: Date
  let streak: Int
  let completedToday: Int
  let nextUpTitle: String?
}

@available(iOS 17.0, *)
struct LockScreenProvider: TimelineProvider {
  typealias Entry = LockScreenEntry

  func placeholder(in context: Context) -> LockScreenEntry {
    LockScreenEntry(date: Date(), streak: 7, completedToday: 3, nextUpTitle: "Review goals")
  }

  func getSnapshot(in context: Context, completion: @escaping (LockScreenEntry) -> Void) {
    let state = readGlanceableState()
    completion(LockScreenEntry(
      date: Date(),
      streak: state?.momentum?.showUpStreakDays ?? 0,
      completedToday: state?.momentum?.completedToday ?? 0,
      nextUpTitle: state?.nextUp?.title
    ))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<LockScreenEntry>) -> Void) {
    let state = readGlanceableState()
    let entry = LockScreenEntry(
      date: Date(),
      streak: state?.momentum?.showUpStreakDays ?? 0,
      completedToday: state?.momentum?.completedToday ?? 0,
      nextUpTitle: state?.nextUp?.title
    )
    completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(15 * 60))))
  }
}

@available(iOS 17.0, *)
struct LockScreenCircularView: View {
  let entry: LockScreenEntry

  var body: some View {
    Gauge(value: Double(min(entry.streak, 30)), in: 0...30) {
      Text("\\(entry.streak)")
        .font(KwiltWidgetTypography.compactValue)
    }
    .gaugeStyle(.accessoryCircularCapacity)
    .tint(KwiltPalette.pine)
    .widgetURL(deepLinkToday())
  }
}

@available(iOS 17.0, *)
struct LockScreenRectangularView: View {
  let entry: LockScreenEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 4) {
        Image(systemName: "flame.fill")
          .foregroundStyle(KwiltPalette.pine)
        Text("\\(entry.streak)-day streak")
          .font(KwiltWidgetTypography.sectionTitle)
          .lineLimit(1)
      }
      if let next = entry.nextUpTitle {
        Text("Next: \\(next)")
          .font(KwiltWidgetTypography.body)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      } else {
        Text("\\(entry.completedToday) done today")
          .font(KwiltWidgetTypography.body)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
    }
    .widgetURL(deepLinkToday())
  }
}

@available(iOS 17.0, *)
struct LockScreenInlineView: View {
  let entry: LockScreenEntry

  var body: some View {
    Group {
      if entry.streak > 0 {
        Text("\\(Image(systemName: "flame.fill")) \\(entry.streak)-day streak")
      } else if let next = entry.nextUpTitle {
        Text("\\(Image(systemName: "arrow.right")) \\(next)")
      } else {
        Text("\\(Image(systemName: "checkmark")) \\(entry.completedToday) done today")
      }
    }
    .font(KwiltWidgetTypography.body)
  }
}

@available(iOS 17.0, *)
struct LockScreenWidgetView: View {
  let entry: LockScreenEntry
  @Environment(\\.widgetFamily) var family

  var body: some View {
    switch family {
    case .accessoryCircular:
      LockScreenCircularView(entry: entry)
    case .accessoryRectangular:
      LockScreenRectangularView(entry: entry)
    case .accessoryInline:
      LockScreenInlineView(entry: entry)
    default:
      LockScreenCircularView(entry: entry)
    }
  }
}

@available(iOS 17.0, *)
struct KwiltLockScreenWidget: Widget {
  let kind: String = "${targetName}.lockscreen"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: LockScreenProvider()) { entry in
      LockScreenWidgetView(entry: entry)
    }
    .configurationDisplayName("Kwilt Streak")
    .description("Your streak and next activity at a glance.")
    .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
  }
}

// ---------------------------------------------------------------------------
// Small Home Screen Widget (W2) — streak-focused
// ---------------------------------------------------------------------------

@available(iOS 17.0, *)
struct SmallHomeEntry: TimelineEntry {
  let date: Date
  let streak: Int
  let completedToday: Int
  let nextUpTitle: String?
}

@available(iOS 17.0, *)
struct SmallHomeProvider: TimelineProvider {
  typealias Entry = SmallHomeEntry

  func placeholder(in context: Context) -> SmallHomeEntry {
    SmallHomeEntry(date: Date(), streak: 7, completedToday: 3, nextUpTitle: "Review goals")
  }

  func getSnapshot(in context: Context, completion: @escaping (SmallHomeEntry) -> Void) {
    let state = readGlanceableState()
    completion(SmallHomeEntry(
      date: Date(),
      streak: state?.momentum?.showUpStreakDays ?? 0,
      completedToday: state?.momentum?.completedToday ?? 0,
      nextUpTitle: state?.nextUp?.title
    ))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SmallHomeEntry>) -> Void) {
    let state = readGlanceableState()
    let entry = SmallHomeEntry(
      date: Date(),
      streak: state?.momentum?.showUpStreakDays ?? 0,
      completedToday: state?.momentum?.completedToday ?? 0,
      nextUpTitle: state?.nextUp?.title
    )
    completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(15 * 60))))
  }
}

@available(iOS 17.0, *)
struct SmallHomeWidgetView: View {
  let entry: SmallHomeEntry

  var body: some View {
    widgetContainer {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 6) {
#if canImport(UIKit)
          if let logo = kwiltLogoImage() {
            logo
              .resizable()
              .renderingMode(.original)
              .aspectRatio(contentMode: .fit)
              .frame(width: 18, height: 18)
          }
#endif
          Text("Kwilt")
            .font(KwiltWidgetTypography.label)
            .foregroundStyle(.white)
        }
        .padding(.horizontal, 12)
        .padding(.top, 10)
        .padding(.bottom, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(KwiltPalette.pine)
        .clipShape(UnevenRoundedRectangle(cornerRadii: .init(topLeading: 22, topTrailing: 22)))

        VStack(alignment: .leading, spacing: 6) {
          HStack(spacing: 4) {
            Image(systemName: "flame.fill")
              .foregroundStyle(entry.streak > 0 ? .orange : .secondary)
              .font(.title2)
            Text("\\(entry.streak)")
              .font(KwiltWidgetTypography.value)
          }
          Text(entry.streak == 1 ? "day streak" : "day streak")
            .font(KwiltWidgetTypography.body)
            .foregroundStyle(.secondary)

          Spacer()

          if let next = entry.nextUpTitle {
            Text(next)
              .font(KwiltWidgetTypography.meta)
              .foregroundStyle(.secondary)
              .lineLimit(2)
          } else {
            Text("\\(entry.completedToday) done today")
              .font(KwiltWidgetTypography.meta)
              .foregroundStyle(.secondary)
          }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 10)
      }
      .widgetURL(deepLinkToday())
    }
  }
}

@available(iOS 17.0, *)
struct KwiltStreakWidget: Widget {
  let kind: String = "${targetName}.streak"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: SmallHomeProvider()) { entry in
      SmallHomeWidgetView(entry: entry)
    }
    .configurationDisplayName("Streak")
    .description("Your show-up streak and today's progress.")
    .supportedFamilies([.systemSmall])
  }
}

${getMoneyWidgetSwift(targetName)}

// ---------------------------------------------------------------------------
// Focus Live Activities (W3) — ActivityConfiguration
// ---------------------------------------------------------------------------

@available(iOS 16.2, *)
struct KwiltFocusPalette {
  let background: Color
  let primary: Color
  let progressTrack: Color

  static func forKey(_ rawKey: String?) -> KwiltFocusPalette {
    let background: Color
    switch rawKey ?? "pine" {
    case "madder":
      background = Color(red: 148/255, green: 76/255, blue: 61/255)
    case "orange":
      background = Color(red: 138/255, green: 78/255, blue: 26/255)
    case "turmeric":
      background = Color(red: 140/255, green: 90/255, blue: 24/255)
    case "blue":
      background = Color(red: 50/255, green: 73/255, blue: 102/255)
    case "indigo":
      background = Color(red: 20/255, green: 28/255, blue: 40/255)
    case "violet":
      background = Color(red: 78/255, green: 63/255, blue: 116/255)
    default:
      background = KwiltPalette.pine
    }

    return KwiltFocusPalette(
      background: background,
      primary: Color(red: 250/255, green: 247/255, blue: 237/255),
      progressTrack: Color.white.opacity(0.22)
    )
  }
}

@available(iOS 16.2, *)
struct KwiltFocusTimerLabel: View {
  let context: ActivityViewContext<KwiltFocusAttributes>
  let palette: KwiltFocusPalette

  var startedAt: Date { Date(timeIntervalSince1970: Double(context.state.startedAtMs) / 1000.0) }
  var endAt: Date? {
    let ms = context.state.endAtMs
    return ms > 0 ? Date(timeIntervalSince1970: Double(ms) / 1000.0) : nil
  }
  var isPaused: Bool { (context.state.mode ?? "running") == "paused" }
  var remainingMinutesText: String {
    let remaining = max(0, context.state.remainingMs ?? 0)
    let minutes = max(1, Int(ceil(Double(remaining) / 60000.0)))
    return "\\(minutes) min"
  }

  var body: some View {
    if isPaused {
      HStack(spacing: 5) {
        Image(systemName: "pause.fill")
          .font(.caption2.weight(.semibold))
        Text(remainingMinutesText)
          .font(KwiltWidgetTypography.sectionTitle)
          .monospacedDigit()
      }
      .foregroundStyle(palette.primary)
    } else if let end = endAt {
      Text(timerInterval: startedAt...end, countsDown: true)
        .font(KwiltWidgetTypography.timer)
        .monospacedDigit()
        .foregroundStyle(palette.primary)
    } else {
      Text(startedAt, style: .timer)
        .font(KwiltWidgetTypography.timer)
        .foregroundStyle(palette.primary)
    }
  }
}

@available(iOS 16.2, *)
struct KwiltFocusLiveActivityView: View {
  let context: ActivityViewContext<KwiltFocusAttributes>

  var startedAt: Date { Date(timeIntervalSince1970: Double(context.state.startedAtMs) / 1000.0) }
  var endAt: Date? {
    let ms = context.state.endAtMs
    return ms > 0 ? Date(timeIntervalSince1970: Double(ms) / 1000.0) : nil
  }
  var isPaused: Bool { (context.state.mode ?? "running") == "paused" }
  var palette: KwiltFocusPalette { KwiltFocusPalette.forKey(context.state.colorKey) }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 12) {
        if let logo = kwiltLogoImage() {
          logo
            .resizable()
            .scaledToFit()
            .frame(width: 30, height: 30)
        }

        Text(context.state.title)
          .font(KwiltWidgetTypography.sectionTitle)
          .foregroundStyle(palette.primary)
          .lineLimit(2)

        Spacer(minLength: 8)
        KwiltFocusTimerLabel(context: context, palette: palette)
          .fixedSize(horizontal: true, vertical: false)
          .frame(minWidth: 88, alignment: .trailing)
          .layoutPriority(1)
      }

      Group {
        if !isPaused, let end = endAt {
          ProgressView(timerInterval: startedAt...end, countsDown: true)
            .progressViewStyle(.linear)
            .labelsHidden()
            .tint(palette.primary)
            .background(palette.progressTrack)
            .clipShape(Capsule())
        } else {
          Capsule()
            .fill(palette.progressTrack)
        }
      }
      .frame(height: 4)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 12)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

@available(iOS 16.2, *)
struct KwiltFocusDynamicIslandExpandedView: View {
  let context: ActivityViewContext<KwiltFocusAttributes>

  var palette: KwiltFocusPalette { KwiltFocusPalette.forKey(context.state.colorKey) }

  var body: some View {
    Text(context.state.title)
      .font(KwiltWidgetTypography.sectionTitle)
      .foregroundStyle(palette.primary)
      .lineLimit(2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 4)
      .padding(.top, 4)
      .padding(.bottom, 2)
  }
}

@available(iOS 16.2, *)
struct KwiltFocusCompactTrailingView: View {
  let context: ActivityViewContext<KwiltFocusAttributes>

  var startedAt: Date { Date(timeIntervalSince1970: Double(context.state.startedAtMs) / 1000.0) }
  var endAt: Date? {
    let ms = context.state.endAtMs
    return ms > 0 ? Date(timeIntervalSince1970: Double(ms) / 1000.0) : nil
  }
  var isPaused: Bool { (context.state.mode ?? "running") == "paused" }

  var body: some View {
    Group {
      if isPaused {
        Image(systemName: "pause.fill")
          .font(.system(size: 14, weight: .semibold))
      } else if let end = endAt {
        Text(timerInterval: startedAt...end, countsDown: true)
          .monospacedDigit()
          .font(KwiltWidgetTypography.compactTimer)
      } else {
        Text(Date(timeIntervalSince1970: Double(context.state.startedAtMs) / 1000.0), style: .timer)
          .monospacedDigit()
          .font(KwiltWidgetTypography.compactTimer)
      }
    }
    .foregroundStyle(KwiltFocusPalette.forKey(context.state.colorKey).primary)
    .frame(width: 48, alignment: .trailing)
    .padding(.trailing, 2)
  }
}

@available(iOS 16.2, *)
struct KwiltFocusLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: KwiltFocusAttributes.self) { context in
      KwiltFocusLiveActivityView(context: context)
        .activityBackgroundTint(KwiltFocusPalette.forKey(context.state.colorKey).background)
        .activitySystemActionForegroundColor(KwiltFocusPalette.forKey(context.state.colorKey).primary)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          if let logo = kwiltLogoImage() {
            logo
              .resizable()
              .scaledToFit()
              .frame(width: 28, height: 28)
              .padding(.leading, 4)
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          KwiltFocusTimerLabel(
            context: context,
            palette: KwiltFocusPalette.forKey(context.state.colorKey)
          )
          .padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.bottom) {
          KwiltFocusDynamicIslandExpandedView(context: context)
        }
      } compactLeading: {
        if let logo = kwiltLogoImage() {
            logo
              .resizable()
              .scaledToFit()
              .frame(width: 20, height: 20)
              .padding(.leading, 3)
        }
      } compactTrailing: {
        KwiltFocusCompactTrailingView(context: context)
      } minimal: {
        if let logo = kwiltLogoImage() {
            logo
              .resizable()
              .scaledToFit()
              .frame(width: 18, height: 18)
        }
      }
      .keylineTint(KwiltFocusPalette.forKey(context.state.colorKey).background)
    }
  }
}

@main
struct ${targetName}Bundle: WidgetBundle {
  var body: some Widget {
    if #available(iOS 17.0, *) {
      KwiltActivitiesWidget()
      KwiltLockScreenWidget()
      KwiltStreakWidget()
      KwiltFocusWidget()
      KwiltChatWidget()
      KwiltLauncherWidget()
      KwiltFlexibleMoneyWidget()
      KwiltMoneyCategoryWidget()
    }
    if #available(iOS 16.2, *) {
      KwiltFocusLiveActivity()
    }
  }
}
`,
      'utf8',
    );

    // Ensure widget source is compiled ONLY in the extension target (and not in the main app target).
    const ensureSourceInTarget = (relPath, groupName, target) => {
      // Ensure file exists in the PBXFileReference section (create if missing).
      addBuildSourceFileToGroup({
        filepath: relPath,
        groupName,
        project,
        targetUuid: target,
      });

      // Find existing fileRef UUID.
      const fileRefs = project.pbxFileReferenceSection?.() || {};
      const fileRefKey = Object.keys(fileRefs).find((key) => {
        if (key.endsWith('_comment')) return false;
        const entry = fileRefs[key];
        const p = String(entry?.path || '').replace(/^"|"$/g, '');
        return p === relPath;
      });
      if (!fileRefKey) return;

      // Ensure it's included in the target's Sources build phase.
      const sources = project.pbxSourcesBuildPhaseObj?.(target);
      const base = path.basename(relPath);
      const already = Array.isArray(sources?.files) && sources.files.some((f) => String(f?.comment || '').includes(base));
      if (already) return;

      const PbxFile = require('xcode/lib/pbxFile');
      const f = new PbxFile(relPath);
      f.fileRef = fileRefKey;
      f.uuid = project.generateUuid();
      f.target = target;
      project.addToPbxBuildFileSection(f);
      project.addToPbxSourcesBuildPhase(f);
    };

    const removeSourceFromTargetByRelPath = (target, relPath) => {
      const sources = project.pbxSourcesBuildPhaseObj?.(target);
      if (!sources || !Array.isArray(sources.files)) return;

      const buildFiles = project.pbxBuildFileSection?.() || {};
      const fileRefs = project.pbxFileReferenceSection?.() || {};

      const fileRefUuid = Object.keys(fileRefs).find((key) => {
        if (key.endsWith('_comment')) return false;
        const entry = fileRefs[key];
        const p = String(entry?.path || '').replace(/^"|"$/g, '');
        return p === relPath;
      });

      sources.files = sources.files.filter((entry) => {
        const buildFileUuid = entry?.value;
        if (!buildFileUuid) return true;

        const bf = buildFiles[buildFileUuid];
        const bfFileRef = bf?.fileRef;
        if (fileRefUuid && bfFileRef === fileRefUuid) {
          delete buildFiles[buildFileUuid];
          delete buildFiles[`${buildFileUuid}_comment`];
          return false;
        }

        // Fallback: remove by matching the comment (covers older generated projects).
        const comment = String(entry?.comment || '');
        const base = path.basename(relPath);
        if (comment.includes(base)) {
          delete buildFiles[buildFileUuid];
          delete buildFiles[`${buildFileUuid}_comment`];
          return false;
        }

        return true;
      });
    };

    const appTargetUuid = project.getTarget?.('com.apple.product-type.application')?.uuid || project.getFirstTarget?.()?.uuid;
    if (appTargetUuid) {
      // Defensive: some historical generated projects accidentally compiled widget sources in the app target.
      removeSourceFromTargetByRelPath(appTargetUuid, widgetSwiftRel);
    }
    ensureSourceInTarget(widgetSwiftRel, targetSubfolder, targetUuid);

    // Ensure the shared ActivityAttributes file is compiled into the extension target too
    // (required for `KwiltFocusAttributes` used by the Live Activity widget).
    const sharedRel = `${projectName}/KwiltFocusLiveActivity.swift`;
    ensureGroupRecursively(project, projectName);
    ensureSourceInTarget(sharedRel, projectName, targetUuid);
    // And ensure it's compiled into the main app target too (required by `KwiltLiveActivity.swift`).
    if (appTargetUuid) {
      ensureSourceInTarget(sharedRel, projectName, appTargetUuid);
    }

    // Link files into the extension target.
    project = addResourceFileToGroup({
      filepath: infoPlistRel,
      groupName: targetSubfolder,
      isBuildFile: false,
      project,
      targetUuid,
    });
    project = addBuildSourceFileToGroup({
      filepath: widgetSwiftRel,
      groupName: targetSubfolder,
      project,
      targetUuid,
    });
    // Include the Kwilt logo mark in the extension bundle.
    if (fs.existsSync(logoAbs)) {
      project = addResourceFileToGroup({
        filepath: logoRel,
        groupName: targetSubfolder,
        isBuildFile: true,
        project,
        targetUuid,
      });
    }
    project = addWidgetFontResources({ addResourceFileToGroup, resources: widgetFontResources, project, targetSubfolder, targetUuid });
    // Extra defensive cleanup: certain Xcodeproj mutation paths can still attach the widget
    // source file to the main app target. Ensure it is NOT compiled there.
    if (appTargetUuid) {
      removeSourceFromTargetByRelPath(appTargetUuid, widgetSwiftRel);
    }

    // Point the extension target at its entitlements file.
    const section = project.pbxXCBuildConfigurationSection?.() || {};
    Object.keys(section).forEach((key) => {
      const cfg = section[key];
      if (!cfg || cfg.isa !== 'XCBuildConfiguration') return;
      const buildSettings = cfg.buildSettings || {};
      if (String(buildSettings.PRODUCT_BUNDLE_IDENTIFIER || '').replace(/^"|"$/g, '') !== targetBundleId) return;
      buildSettings.CODE_SIGN_ENTITLEMENTS = `"${entitlementsRel}"`;
      cfg.buildSettings = buildSettings;
      section[key] = cfg;
    });

    config.modResults = project;
    return config;
  });

  return config;
};

module.exports.buildScreenTimeProtectionSwift = buildScreenTimeProtectionSwift;
