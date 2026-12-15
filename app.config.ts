// @ts-nocheck
const { config: loadEnv } = require('dotenv');
const { existsSync } = require('fs');
const path = require('path');

const ENV_FILE_ENV = process.env.APP_ENV ?? process.env.NODE_ENV ?? 'development';
const projectRoot = __dirname;
const widgetsEnabled = (process.env.KWILT_ENABLE_WIDGETS ?? '').trim() === '1';
const screenTimeEnabled = (process.env.KWILT_ENABLE_SCREEN_TIME ?? '').trim() === '1';
const appGroupId = 'group.com.andrewwatanabe.kwilt';
const microphoneUsageDescription =
  'Kwilt uses the microphone when you choose voice input or conversation mode in Chat, record an audio note, or speak an answer in Games.';
const appFunctionality = 'NSPrivacyCollectedDataTypePurposeAppFunctionality';
const analytics = 'NSPrivacyCollectedDataTypePurposeAnalytics';
const personalization = 'NSPrivacyCollectedDataTypePurposeProductPersonalization';
const developerMarketing = 'NSPrivacyCollectedDataTypePurposeDeveloperAdvertising';
const privacyDataType = (type, purposes) => ({
  NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: purposes,
});
const privacyManifests = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [
    privacyDataType('Name', [appFunctionality, personalization]),
    privacyDataType('EmailAddress', [appFunctionality, developerMarketing]),
    privacyDataType('PhoneNumber', [appFunctionality]),
    privacyDataType('Health', [appFunctionality, personalization]),
    privacyDataType('Fitness', [appFunctionality, personalization]),
    privacyDataType('OtherFinancialInfo', [appFunctionality, personalization]),
    privacyDataType('PreciseLocation', [appFunctionality, personalization]),
    privacyDataType('CoarseLocation', [appFunctionality, personalization]),
    privacyDataType('EmailsOrTextMessages', [appFunctionality]),
    privacyDataType('PhotosorVideos', [appFunctionality, personalization]),
    privacyDataType('AudioData', [appFunctionality, personalization]),
    privacyDataType('GameplayContent', [appFunctionality]),
    privacyDataType('CustomerSupport', [appFunctionality]),
    privacyDataType('OtherUserContent', [appFunctionality, personalization]),
    privacyDataType('SearchHistory', [appFunctionality, personalization]),
    privacyDataType('UserID', [appFunctionality, analytics, personalization]),
    privacyDataType('DeviceID', [appFunctionality, analytics]),
    privacyDataType('PurchaseHistory', [appFunctionality, analytics]),
    privacyDataType('ProductInteraction', [appFunctionality, analytics, personalization]),
    privacyDataType('OtherUsageData', [appFunctionality, analytics]),
    privacyDataType('PerformanceData', [appFunctionality, analytics]),
    privacyDataType('OtherDiagnosticData', [appFunctionality, analytics]),
  ],
};
const screenTimeEntitlements = {
  'com.apple.developer.family-controls': true,
  'com.apple.security.application-groups': [appGroupId],
};

const iosAppExtensions = [
  ...(widgetsEnabled
    ? [
        {
          targetName: 'KwiltWidgets',
          bundleIdentifier: 'com.andrewwatanabe.kwilt.widgets',
          entitlements: { 'com.apple.security.application-groups': [appGroupId] },
        },
      ]
    : []),
  ...(screenTimeEnabled
    ? [
        {
          targetName: 'KwiltShieldConfiguration',
          bundleIdentifier: 'com.andrewwatanabe.kwilt.shield-configuration',
          entitlements: screenTimeEntitlements,
        },
        {
          targetName: 'KwiltShieldAction',
          bundleIdentifier: 'com.andrewwatanabe.kwilt.shield-action',
          entitlements: screenTimeEntitlements,
        },
        {
          targetName: 'KwiltDeviceActivityMonitor',
          bundleIdentifier: 'com.andrewwatanabe.kwilt.device-activity-monitor',
          entitlements: screenTimeEntitlements,
        },
      ]
    : []),
];

/**
 * @param {string | undefined} value
 * @returns {string | undefined}
 */
function clean(value) {
  const normalized = value?.trim().toLowerCase();
  return normalized ? normalized : undefined;
}

/**
 * @param {string} name
 * @param {string} value
 * @returns {'development' | 'preview' | 'production' | 'test'}
 */
function parseExplicitAppEnvironment(name, value) {
  if (['development', 'preview', 'production', 'test'].includes(value)) {
    return value;
  }
  throw new Error(
    `Unsupported ${name}="${value}". Expected development, preview, production, or test.`,
  );
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {'development' | 'preview' | 'production' | 'test'}
 */
function resolveAppEnvironment(env = process.env) {
  const kwiltAppEnv = clean(env.KWILT_APP_ENV);
  if (kwiltAppEnv) {
    return parseExplicitAppEnvironment('KWILT_APP_ENV', kwiltAppEnv);
  }

  const publicKwiltAppEnv = clean(env.EXPO_PUBLIC_KWILT_APP_ENV);
  if (publicKwiltAppEnv) {
    return parseExplicitAppEnvironment('EXPO_PUBLIC_KWILT_APP_ENV', publicKwiltAppEnv);
  }

  const easBuildProfile = clean(env.EAS_BUILD_PROFILE);
  if (easBuildProfile?.startsWith('production')) {
    return 'production';
  }
  if (easBuildProfile?.startsWith('preview')) {
    return 'preview';
  }
  if (easBuildProfile?.startsWith('development')) {
    return 'development';
  }

  const appEnv = clean(env.APP_ENV);
  if (appEnv) {
    return parseExplicitAppEnvironment('APP_ENV', appEnv);
  }

  const nodeEnv = clean(env.NODE_ENV);
  if (['development', 'preview', 'production', 'test'].includes(nodeEnv)) {
    return nodeEnv;
  }
  return 'development';
}

const APP_ENVIRONMENT = resolveAppEnvironment(process.env);

// Silence noisy dotenv tips when loading multiple files.
if (!process.env.DOTENV_CONFIG_QUIET) {
  process.env.DOTENV_CONFIG_QUIET = 'true';
}

const envFiles = [
  '.env',
  `.env.${ENV_FILE_ENV}`,
  '.env.local',
  `.env.${ENV_FILE_ENV}.local`,
];

envFiles.forEach((file) => {
  const fullPath = path.resolve(projectRoot, file);
  if (existsSync(fullPath)) {
    loadEnv({ path: fullPath, override: true });
  }
});

// EAS store artifacts must use the same backend checked before release. Evaluate
// after dotenv so an environment file cannot silently redirect the built app.
if (['production', 'production-widgets', 'testflight', 'testflight-widgets'].includes(process.env.EAS_BUILD_PROFILE)) {
  const releaseBackend = process.env.SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (releaseBackend !== 'https://auth.kwilt.app') {
    throw new Error('Release backend does not match the checked Kwilt backend.');
  }
}

const config = {
  name: 'Kwilt',
  // Custom URL schemes for current Kwilt links and installed Kwilt Games invites.
  scheme: ['kwilt', 'kwiltgames'],
  // Ensure this project is owned/billed under the Kwilt organization in Expo.
  // (You still need to transfer the existing project in the Expo dashboard.)
  owner: 'kwilt',
  // Expo project slug (used for URLs and EAS) – keep lowercase.
  slug: 'kwilt',
  // Marketing version (visible in the App Store / Settings).
  version: '2.0.2',
  // Games temporarily unlocks orientation for shared-table play and restores
  // portrait when leaving an active table.
  orientation: 'default',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  // NOTE: SDK 55 requires the New Architecture. Guard against native SVG crashes by
  // optionally shimming `react-native-svg` at bundle time via `KWILT_SVG_SHIM=1`
  // (see `metro.config.js`).
  splash: {
    // No image - just a solid color that matches the in-app LaunchScreen.
    // This avoids a brief "flash" of a different logo before the JS LaunchScreen loads.
    backgroundColor: '#315545', // Pine 700 (official Kwilt green)
  },
  ios: {
    // Native layered source for iOS 26+ and build-time fallbacks on earlier iOS.
    // The solid white background and pine mark remain separate in Icon Composer.
    icon: './assets/icon-composer/AppIcon.icon',
    supportsTablet: true,
    // New bundle identifier for the fresh kwilt app.
    bundleIdentifier: 'com.andrewwatanabe.kwilt',
    // Required for signing additional targets created at prebuild time (e.g. widgets).
    appleTeamId: 'BK3N7YXHN7',
    // Preserve the existing Apple Developer capability so EAS does not try to remove it.
    usesAppleSignIn: true,
    entitlements:
      screenTimeEnabled || widgetsEnabled
        ? {
            ...(screenTimeEnabled ? { 'com.apple.developer.family-controls': true } : {}),
            'com.apple.security.application-groups': [appGroupId],
          }
        : undefined,
    // Internal build number for TestFlight/App Store (must be monotonically increasing).
    buildNumber: '141',
    // App-owned disclosures are source-controlled here because ios/ is generated.
    // Third-party SDK manifests are merged by Xcode into the archive privacy report.
    privacyManifests,
    // iOS app extensions are only declared for profiles that enable them.
    // This prevents production builds without those surfaces from requiring extension credentials.
    // NOTE: ExpoConfig's `ios` type may not include this field yet; keep the runtime config anyway.
    appExtensions: iosAppExtensions.length > 0 ? iosAppExtensions : undefined,
    // Universal Links (deep link from https://go.kwilt.app/* and https://kwilt.app/*).
    // Requires `apple-app-site-association` to be served from those domains.
    associatedDomains: ['applinks:go.kwilt.app', 'applinks:kwilt.app', 'applinks:app.kwilt.app', 'applinks:games.kwilt.app'],
    infoPlist: {
      UIApplicationSceneManifest: {
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: {
          UIWindowSceneSessionRoleApplication: [{
            UISceneConfigurationName: 'Kwilt',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).KwiltSceneDelegate',
          }],
        },
      },
      ITSAppUsesNonExemptEncryption: false,
      // Enable Live Activities for Focus countdown (ActivityKit).
      NSSupportsLiveActivities: true,
      // Allow `Linking.canOpenURL('ms-outlook://...')` to detect Outlook installs.
      LSApplicationQueriesSchemes: ['ms-outlook'],
      // Needed for soundscapes and explicitly chosen Explore recording modes to continue when locked.
      // Explore uses explicit background recording; task-linked Places remain optional geofences.
      UIBackgroundModes: ['audio', 'fetch', 'remote-notification', 'location'],
      // Location offers (geofence enter/exit) permission strings.
      NSLocationWhenInUseUsageDescription:
        'Your location reveals places and paths in your private Explore history and powers maps and optional to-do places you choose.',
      NSLocationAlwaysUsageDescription:
        'Background location adds walks, drives, errands, and trips to your private Explore history when Automatic Exploring is on, and powers optional arrive/leave reminders you choose.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Background location adds walks, drives, errands, and trips to your private Explore history when Automatic Exploring is on, and powers optional arrive/leave reminders you choose.',
      // ExpoCalendar: required usage strings. Without these, iOS can crash at runtime
      // when the Calendar module initializes.
      NSCalendarsFullAccessUsageDescription:
        'Kwilt uses calendar access to show availability and schedule to-dos you choose to add.',
      NSCalendarsUsageDescription:
        'Kwilt uses your calendar to schedule to-dos you choose to add.',
      NSRemindersFullAccessUsageDescription:
        'Kwilt uses reminders only if you choose to add to-dos as reminders.',
      NSRemindersUsageDescription:
        'Kwilt uses reminders only if you choose to add to-dos as reminders.',
      NSHealthShareUsageDescription:
        'Kwilt reads Apple Health summaries for movement, workouts, sleep, and mindfulness to show them in your Weekly Chapters and help interpret your week.',
      NSHealthUpdateUsageDescription:
        'Kwilt does not write Apple Health data.',
      NSMicrophoneUsageDescription: microphoneUsageDescription,
      NSLocalNetworkUsageDescription:
        'Kwilt uses your local network only while you open or join a nearby private game table.',
      NSBonjourServices: ['_kwilt-table._tcp'],
    },
  },
  android: {
    // New Android applicationId / package for kwilt.
    package: 'com.andrewwatanabe.kwilt',
    // Must be monotonically increasing for Play uploads.
      versionCode: 134,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#ffffff',
    },
    predictiveBackGestureEnabled: false,
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      // Required for geofence triggers to work reliably in the background on Android 10+.
      'ACCESS_BACKGROUND_LOCATION',
    ],
    // Android App Links (deep link from https://go.kwilt.app/* and https://kwilt.app/*).
    // Requires `/.well-known/assetlinks.json` to be served from those domains.
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [
          { scheme: 'https', host: 'go.kwilt.app', pathPrefix: '/i/' },
          { scheme: 'https', host: 'go.kwilt.app', pathPrefix: '/r/' },
          { scheme: 'https', host: 'kwilt.app', pathPrefix: '/i/' },
          { scheme: 'https', host: 'kwilt.app', pathPrefix: '/r/' },
          { scheme: 'https', host: 'games.kwilt.app', pathPrefix: '/join/' },
        ],
      },
    ],
  },
  web: {
    favicon: './assets/favicon.png',
  },
  plugins: [
    '@config-plugins/react-native-webrtc',
    'expo-asset',
    'expo-background-task',
    'expo-web-browser',
    'expo-video',
    'expo-font',
    ['expo-speech-recognition', {
      microphonePermission: microphoneUsageDescription,
      speechRecognitionPermission: 'Kwilt recognizes spoken game answers on this device so it can keep score.',
    }],
    'expo-secure-store',
    [
      'expo-audio',
      {
        microphonePermission: microphoneUsageDescription,
        recordAudioAndroid: true,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission:
          'Kwilt uses your photo library so you can attach images to a to-do or pick a hero image for an Arc or Goal; for example, choosing a vacation photo as the cover for a travel Arc.',
        cameraPermission:
          'Kwilt uses the camera so you can take a photo to attach to a to-do; for example, snapping a receipt to log an expense or a finished workout as proof of show-up.',
      },
    ],
    [
      'expo-notifications',
      {
        // Use a flat, monochrome logo for the small status-bar icon on Android.
        // This should be a white glyph on a transparent background.
        icon: './assets/notification-icon.png',
        color: '#315545',
      },
    ],
    'expo-localization',
    [
      'expo-location',
      {
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
        locationAlwaysAndWhenInUsePermission:
          'Background location adds walks, drives, errands, and trips to your private Explore history when Automatic Exploring is on, and powers optional arrive/leave reminders you choose.',
      },
    ],
    [
      'expo-local-authentication',
      {
        faceIDPermission: 'Allow Kwilt to use Face ID to protect private account details and caregiver access.',
      },
    ],
    [
      '@kingstinct/react-native-healthkit',
      {
        NSHealthShareUsageDescription:
          'Kwilt reads Apple Health summaries for movement, workouts, sleep, and mindfulness to show them in your Weekly Chapters and help interpret your week.',
        NSHealthUpdateUsageDescription:
          'Kwilt does not write Apple Health data.',
      },
    ],
    './plugins/withAttachmentQuickLook',
    './plugins/withAppleEcosystemIntegrations',
  ],
  extra: {
    eas: {
      // Linked EAS project for the kwilt app (added manually for dynamic config).
      projectId: '7717f04d-8327-47a9-8bb4-84c21dc8214f',
      // Experimental: declare iOS app extension targets only for widget-enabled builds
      // so production (non-widgets) doesn't request widget provisioning.
      build: {
        experimental: {
          ios: {
            appExtensions: iosAppExtensions.length > 0 ? iosAppExtensions : undefined,
          },
        },
      },
    },
    // EAS build profile name (e.g. "development", "preview", "production").
    // Useful at runtime to hide internal tooling in store builds while still
    // allowing it in internal distributions.
    easBuildProfile: process.env.EAS_BUILD_PROFILE,
    // Standalone durable Chat. The workbench is a credential-free web surface;
    // native Kwilt retains auth, persistence, AI calls, and navigation.
    unifiedChatEnabled:
      (process.env.UNIFIED_CHAT_ENABLED ?? process.env.EXPO_PUBLIC_UNIFIED_CHAT_ENABLED) === '1',
    unifiedChatWorkbenchUrl:
      process.env.UNIFIED_CHAT_WORKBENCH_URL ??
      process.env.EXPO_PUBLIC_UNIFIED_CHAT_WORKBENCH_URL,
    // AI proxy base URL (no OpenAI keys in the client).
    // Example (Supabase Edge Functions): https://<project-ref>.functions.supabase.co/functions/v1/ai-chat
    // Local (Supabase CLI): http://localhost:54321/functions/v1/ai-chat
    aiProxyBaseUrl: process.env.AI_PROXY_BASE_URL ?? process.env.EXPO_PUBLIC_AI_PROXY_BASE_URL,
    // Supabase API key used ONLY to satisfy the Edge Functions gateway when JWT verification is enabled.
    // Safe to embed: use the project's publishable/anon key (never service_role).
    supabasePublishableKey:
      process.env.SUPABASE_PUBLISHABLE_KEY ??
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
      process.env.SUPABASE_ANON_KEY ??
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    // Supabase project URL (safe to embed). Required for Supabase Auth + shared goals.
    // Example: https://<project-ref>.supabase.co
    supabaseUrl: process.env.SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL,
    // Optional: brand domain used for the iOS OAuth confirmation sheet.
    // Only used to rewrite the `/auth/v1/authorize` OAuth start URL host.
    authBrandOrigin: process.env.AUTH_BRAND_ORIGIN ?? process.env.EXPO_PUBLIC_AUTH_BRAND_ORIGIN,
    giphyApiKey: process.env.GIPHY_API_KEY,
    amazonAssociatesTag:
      process.env.AMAZON_ASSOCIATES_TAG ?? process.env.EXPO_PUBLIC_AMAZON_ASSOCIATES_TAG,
    amazonMobileAffiliateApproved:
      (process.env.AMAZON_MOBILE_AFFILIATE_APPROVED ?? process.env.EXPO_PUBLIC_AMAZON_MOBILE_AFFILIATE_APPROVED) === 'true',
    // Whole-list Amazon preparation remains off until its provider boundary is deployed.
    amazonBatchPreparationEnabled:
      (process.env.AMAZON_BATCH_PREPARATION_ENABLED ?? process.env.EXPO_PUBLIC_AMAZON_BATCH_PREPARATION_ENABLED) === 'true',
    // Internal product-link testing is deliberately separate from commercial approval.
    // Development/preview default on; store production remains off unless an explicit
    // test-only EAS profile enables it.
    affiliateRetailerTestingEnabled:
      process.env.AFFILIATE_RETAILER_TESTING === '1' ||
      ['development', 'preview', 'test'].includes(APP_ENVIRONMENT),
    walmartAffiliateSurfaceApproved:
      (process.env.WALMART_AFFILIATE_SURFACE_APPROVED ?? process.env.EXPO_PUBLIC_WALMART_AFFILIATE_SURFACE_APPROVED) === 'true',
    walmartAffiliateSearchTemplate:
      process.env.WALMART_AFFILIATE_SEARCH_TEMPLATE ?? process.env.EXPO_PUBLIC_WALMART_AFFILIATE_SEARCH_TEMPLATE,
    // Unsplash Access Key (Client ID). Support a few common env var names so
    // local/dev setups don't silently break.
    unsplashAccessKey:
      process.env.UNSPLASH_ACCESS_KEY ??
      process.env.EXPO_PUBLIC_UNSPLASH_ACCESS_KEY ??
      process.env.UNSPLASH_API_KEY,
    // RevenueCat (iOS subscriptions)
    revenueCatApiKey:
      process.env.REVENUECAT_API_KEY ??
      process.env.EXPO_PUBLIC_REVENUECAT_API_KEY ??
      process.env.REVENUE_CAT_API_KEY,
    // PostHog (analytics)
    // Recommended host values:
    // - US Cloud: https://us.i.posthog.com
    // - EU Cloud: https://eu.i.posthog.com
    posthogApiKey:
      process.env.POSTHOG_API_KEY ??
      process.env.EXPO_PUBLIC_POSTHOG_API_KEY ??
      process.env.POSTHOG_PROJECT_API_KEY,
    posthogHost:
      process.env.POSTHOG_HOST ??
      process.env.EXPO_PUBLIC_POSTHOG_HOST ??
      process.env.POSTHOG_API_HOST ??
      process.env.EXPO_PUBLIC_POSTHOG_API_HOST,
    // Control analytics behavior in dev/preview without changing code.
    // - POSTHOG_ENABLED=true  -> enable PostHog even outside production
    // - POSTHOG_DEBUG=true    -> enable verbose PostHog SDK logging in dev
    posthogEnabled:
      process.env.POSTHOG_ENABLED ??
      process.env.EXPO_PUBLIC_POSTHOG_ENABLED,
    posthogDebug:
      process.env.POSTHOG_DEBUG ??
      process.env.EXPO_PUBLIC_POSTHOG_DEBUG,
    // Public invite/referral landing domain (Vercel). Used for share links so
    // invites work even if the recipient hasn’t installed the app yet.
    inviteLandingBaseUrl:
      process.env.INVITE_LANDING_BASE_URL ??
      process.env.EXPO_PUBLIC_INVITE_LANDING_BASE_URL ??
      'https://go.kwilt.app',
    // Expose the resolved environment to the app runtime so we can distinguish
    // production installs from development/preview for things like demo data.
    environment: APP_ENVIRONMENT,
  },
};

module.exports = config;
