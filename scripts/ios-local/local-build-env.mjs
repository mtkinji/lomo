import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export async function localBuildEnvironment(source, checkout) {
  const require = createRequire(path.join(source, 'package.json'));
  const dotenv = require('dotenv');
  const local = dotenv.parse(fs.readFileSync(path.join(checkout, '.env.local')));
  const profile = 'testflight-widgets';
  const { resolveProfile } = await import(pathToFileURL(path.join(source, 'scripts/money/backend-contract.mjs')));
  const config = require('./eas.json');
  const publicKeys = [
    'SUPABASE_PUBLISHABLE_KEY',
    'REVENUECAT_API_KEY',
    'POSTHOG_API_KEY',
    'GIPHY_API_KEY',
    'UNSPLASH_ACCESS_KEY',
  ];
  const env = {};
  for (const key of publicKeys) {
    const value = process.env[key] || local[key];
    if (value) env[key] = value;
  }
  for (const key of ['SUPABASE_PUBLISHABLE_KEY', 'REVENUECAT_API_KEY', 'POSTHOG_API_KEY']) {
    if (!env[key]) throw new Error('Missing client configuration: ' + key);
  }
  for (const key of [
    'HOME',
    'PATH',
    'USER',
    'LOGNAME',
    'SHELL',
    'LANG',
    'TMPDIR',
    'DEVELOPER_DIR',
    'SSL_CERT_FILE',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return {
    ...env,
    ...resolveProfile(config, profile),
    EAS_BUILD_PROFILE: profile,
    NODE_ENV: 'production',
    CI: '1',
    EXPO_NO_TELEMETRY: '1',
    EXPO_NO_DOTENV: '1',
    DOTENV_CONFIG_QUIET: 'true',
    LANG: 'en_US.UTF-8',
  };
}
