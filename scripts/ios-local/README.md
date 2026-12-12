# Build Kwilt for internal TestFlight on a Mac

From a clean checkout of the current `origin/main`, with the Node version in `.nvmrc`, run:

```sh
npm run ios:testflight:local
```

Use an unused iOS build number in `app.config.ts`. Install Xcode, CocoaPods, and the lockfile dependencies. This command archives the app and four extensions, checks the signed IPA, uploads directly to Apple, and waits for processing. The export is restricted to internal TestFlight. The signed archive is retained in Xcode Organizer. The command prints the directory containing the IPA and Apple receipt.

The Mac uses the Kwilt team's App Store Connect key in `~/.config/kwilt-release/asc.p8` and its `issuerId` and `keyId` in the adjacent `asc-metadata.json`. Xcode uses automatic provisioning. Client configuration comes from the shared TestFlight profile and the app's public service keys in `.env.local`. The build uses a fresh copy of tracked source. Local env files are excluded from that copy.

The command runs the standard release checks. With a release-scoped `SUPABASE_ACCESS_TOKEN` it checks the backend locally. Otherwise the authenticated GitHub CLI runs the existing backend-only job for the same commit. All compilation, signing and upload take place on the Mac.

RevenueCat 5.67.1 uses an initializer declaration that Swift 6.4 rejects. The local build applies the upstream compiler fix to that exact CocoaPod after installation. [RevenueCat PR 6949](https://github.com/RevenueCat/purchases-ios/pull/6949)
