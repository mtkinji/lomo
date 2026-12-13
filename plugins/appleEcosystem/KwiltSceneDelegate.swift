import CoreSpotlight
import React
import UIKit

final class KwiltSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate? { UIApplication.shared.delegate as? AppDelegate }

  static func spotlightURL(for activity: NSUserActivity) -> URL? {
    guard activity.activityType == CSSearchableItemActionType,
          let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String else { return nil }
    return URL(string: "kwilt://activity/\(id)")
  }

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene, let appDelegate,
          let factory = appDelegate.reactNativeFactory else { return }

    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window = window

    // Linking.getInitialURL reads launch options before JS subscribes to warm link events.
    var launchOptions = appDelegate.initialLaunchOptions ?? [:]
    appDelegate.initialLaunchOptions = nil
    if let url = options.urlContexts.first?.url ?? options.userActivities.compactMap({ activity in
      activity.activityType == NSUserActivityTypeBrowsingWeb ? activity.webpageURL : Self.spotlightURL(for: activity)
    }).first {
      launchOptions[.url] = url
    }
    factory.startReactNative(withModuleName: "main", in: window, launchOptions: launchOptions)
    self.scene(scene, openURLContexts: options.urlContexts)
    for activity in options.userActivities { self.scene(scene, continue: activity) }
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    for context in contexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
      options[.sourceApplication] = context.options.sourceApplication
      options[.annotation] = context.options.annotation
      _ = appDelegate?.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate?.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  func sceneDidBecomeActive(_ scene: UIScene) { appDelegate?.applicationDidBecomeActive(.shared) }
  func sceneWillResignActive(_ scene: UIScene) { appDelegate?.applicationWillResignActive(.shared) }
  func sceneWillEnterForeground(_ scene: UIScene) { appDelegate?.applicationWillEnterForeground(.shared) }
  func sceneDidEnterBackground(_ scene: UIScene) { appDelegate?.applicationDidEnterBackground(.shared) }

  func sceneDidDisconnect(_ scene: UIScene) {
    if appDelegate?.window === window { appDelegate?.window = nil }
    window = nil
  }
}
