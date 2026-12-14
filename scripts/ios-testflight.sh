#!/usr/bin/env bash
set -euo pipefail

# Both the default command and the older Mac launcher use local Xcode.
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != --local ) ]]; then
  echo 'Usage: ios-testflight.sh [--local]' >&2
  exit 2
fi
if [[ "${KWILT_TESTFLIGHT_PROFILE:-testflight-widgets}" != testflight-widgets ]]; then
  echo 'The local TestFlight archive uses testflight-widgets.' >&2
  exit 2
fi

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
bash "$script_dir/ios-testflight-main.sh"
verified_head=$(git rev-parse HEAD)

# Verify the latest integration, not an empty main-to-itself diff.
# An explicit earlier release base can widen this range.
verification_base="${KWILT_VERIFY_BASE:-HEAD^1}"

echo "[kwilt] Running protected release verification against ${verification_base}…"
npm run verify:changed -- --run --base "$verification_base"

echo "[kwilt] Running the complete Jest coverage suite…"
npm run test:ci

echo "[kwilt] Checking the release target Budget backend…"
if [[ -z "${SUPABASE_ACCESS_TOKEN:-}" ]]; then
  node "$script_dir/ios-local/verify-backend.mjs" "$verified_head"
else
  npm run money:verify-backend -- --profile testflight-widgets
fi

# Recheck after verification so main movement or local edits cannot change the candidate.
if [[ "$(git rev-parse HEAD)" != "$verified_head" ]]; then
  echo "[kwilt] Checkout moved during verification. Verify the new candidate before building." >&2
  exit 2
fi
bash "$script_dir/ios-testflight-main.sh"

exec node "$script_dir/ios-local/release.mjs" "$verified_head"
