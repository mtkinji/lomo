# Internal TestFlight releases

From a clean checkout of the current `origin/main` on the configured Mac, run:

```sh
npm run ios:testflight
```

The Mac verifies the release, archives and signs Kwilt with Xcode, and uploads it directly to Apple. The previous `npm run ios:testflight:local` command invokes the same workflow. GitHub Actions only runs the read-only backend check when requested.

See the [Mac release guide](../scripts/ios-local/README.md) for prerequisites, signing, and the Apple processing receipt.
