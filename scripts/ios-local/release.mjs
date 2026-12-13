import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { localBuildEnvironment } from './local-build-env.mjs';

const checkout = process.cwd();
const settings = path.join(os.homedir(), '.config', 'kwilt-release');
const key = path.join(settings, 'asc.p8');
const { keyId, issuerId } = JSON.parse(fs.readFileSync(path.join(settings, 'asc-metadata.json')));
const authorization = [
  '-allowProvisioningUpdates',
  '-authenticationKeyPath',
  key,
  '-authenticationKeyID',
  keyId,
  '-authenticationKeyIssuerID',
  issuerId,
];
const appId = '6755990439';
const bundleId = 'com.andrewwatanabe.kwilt';
const team = 'BK3N7YXHN7';
process.umask(0o077);

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: checkout, stdio: 'inherit', ...options });
}
function read(command, args, cwd = checkout) {
  return run(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}
function version(plist, field) {
  return read('plutil', ['-extract', field, 'raw', plist]);
}
function requireCurrentMain() {
  run('bash', ['scripts/ios-testflight-main.sh']);
  return read('git', ['rev-parse', 'HEAD']);
}
async function apple(route) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (item) => Buffer.from(JSON.stringify(item)).toString('base64url');
  const header = encode({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const body = encode({ iss: issuerId, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' });
  const input = header + '.' + body;
  const signature = crypto
    .sign('sha256', Buffer.from(input), { key: fs.readFileSync(key), dsaEncoding: 'ieee-p1363' })
    .toString('base64url');
  const response = await fetch('https://api.appstoreconnect.apple.com/v1/' + route, {
    headers: { Authorization: 'Bearer ' + input + '.' + signature },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw new Error('App Store Connect returned ' + response.status + ' for ' + route.split('?')[0]);
  return (await response.json()).data;
}
function packagePlists(root) {
  return [
    root,
    ...fs
      .readdirSync(path.join(root, 'PlugIns'))
      .filter((x) => x.endsWith('.appex'))
      .map((x) => path.join(root, 'PlugIns', x)),
  ];
}
async function main() {
  const head = process.argv[2];
  if (requireCurrentMain() !== head)
    throw new Error('Verify the current release with npm run ios:testflight:local.');
  const pin = fs.readFileSync(path.join(checkout, '.nvmrc'), 'utf8').trim();
  if (process.versions.node !== pin) throw new Error('Run with Node ' + pin);
  const cache = path.join(os.homedir(), 'Library', 'Caches', 'KwiltTestFlight');
  fs.mkdirSync(cache, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cache, 'release.'));
  console.log('Local release directory:', dir);
  const src = path.join(dir, 'source');
  fs.mkdirSync(src);
  const sourceTar = path.join(dir, 'source.tar');
  run('git', ['archive', '--format=tar', '-o', sourceTar, head]);
  run('tar', ['-xf', sourceTar, '-C', src]);
  fs.unlinkSync(sourceTar);
  const checkSource = () => {
    if (head !== requireCurrentMain()) throw new Error('Release source moved. Restart from the current main.');
  };
  run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: src });
  const env = await localBuildEnvironment(src, checkout);
  const native = (cmd, args, cwd = src) => run(cmd, args, { env, cwd });
  native('./node_modules/.bin/expo', ['prebuild', '--platform', 'ios', '--no-install']);
  native('pod', ['install'], path.join(src, 'ios'));
  const pods = path.join(src, 'ios', 'Pods');
  // Build the device slice before Xcode captures nested compiler diagnostics.
  // The Expo pod phase verifies its source/toolchain hash and reuses this slice.
  run('./node_modules/expo-modules-jsi/apple/scripts/build-xcframework.sh', [], {
    cwd: src,
    env: { ...env, PLATFORM_NAME: 'iphoneos', PODS_ROOT: pods },
  });
  // Backport RevenueCat PR 6949 for the Swift 6.4 compiler. Other pod versions
  // carry their own source and must not receive a patch for 5.67.1.
  const manifest = fs.readFileSync(path.join(pods, 'Manifest.lock'), 'utf8');
  if (/^  - RevenueCat \(5\.67\.1\)/m.test(manifest)) {
    const dep = path.join(pods, 'RevenueCat');
    const swift = path.join(dep, 'Sources', 'Paywalls', 'PaywallColor.swift');
    const originalHash = crypto.createHash('sha256').update(fs.readFileSync(swift)).digest('hex');
    if (originalHash !== '7d5eb572233ad587841d61be7294b32583d35724be6aa39006982d298774c511') {
      throw new Error('Unexpected RevenueCat 5.67.1 source before applying the Xcode 27 fix.');
    }
    fs.chmodSync(swift, 0o644);
    native(
      'patch',
      ['-F', '0', '-p1', '-i', path.join(src, 'scripts', 'ios-local', 'revenuecat-5.67.1-xcode27.patch')],
      dep,
    );
  }
  const ios = path.join(src, 'ios', 'Kwilt');
  const mainPlist = path.join(ios, 'Info.plist');
  const build = version(mainPlist, 'CFBundleVersion');
  const latest = await apple('builds?filter[app]=' + appId + '&sort=-uploadedDate&limit=1');
  if (latest.length && Number(build) <= Number(latest[0].attributes.version)) {
    throw new Error(
      'Apple already has build ' +
        latest[0].attributes.version +
        '. Increment the iOS build number in app.config.ts.',
    );
  }
  const marketing = version(mainPlist, 'CFBundleShortVersionString');
  console.log('Building', marketing, '(' + build + ') from', head);
  const archiveDir = path.join(
    os.homedir(),
    'Library/Developer/Xcode/Archives',
    new Date().toISOString().slice(0, 10),
  );
  fs.mkdirSync(archiveDir, { recursive: true });
  const archive = path.join(
    archiveDir,
    'Kwilt-' + marketing + '-' + build + '-' + path.basename(dir) + '.xcarchive',
  );
  native('xcodebuild', [
    '-workspace',
    'ios/Kwilt.xcworkspace',
    '-scheme',
    'Kwilt',
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=iOS',
    '-derivedDataPath',
    path.join(dir, 'DerivedData'),
    '-archivePath',
    archive,
    ...authorization,
    'DEVELOPMENT_TEAM=' + team,
    'archive',
  ]);
  const exports = path.join(dir, 'export');
  const plist = path.join(dir, 'ExportOptions.plist');
  run('plutil', ['-create', 'xml1', plist]);
  for (const [field, type, value] of [
    ['method', 'string', 'app-store-connect'],
    ['destination', 'string', 'export'],
    ['signingStyle', 'string', 'automatic'],
    ['teamID', 'string', team],
    ['manageAppVersionAndBuildNumber', 'bool', 'NO'],
    ['testFlightInternalTestingOnly', 'bool', 'YES'],
  ])
    run('plutil', ['-insert', field, '-' + type, value, plist]);
  native('xcodebuild', [
    '-exportArchive',
    '-archivePath',
    archive,
    '-exportOptionsPlist',
    plist,
    '-exportPath',
    exports,
    ...authorization,
  ]);
  const ipa = path.join(exports, 'Kwilt.ipa');
  const payload = path.join(dir, 'verify');
  run('unzip', ['-q', ipa, '-d', payload]);
  const app = path.join(payload, 'Payload', 'Kwilt.app');
  const sceneKey = 'UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication.0.UISceneDelegateClassName';
  if (version(path.join(app, 'Info.plist'), sceneKey) !== 'Kwilt.KwiltSceneDelegate') {
    throw new Error('The signed iOS app must register its window scene delegate before upload.');
  }
  const bundles = packagePlists(app);
  const expected = new Set([
    bundleId,
    ...['widgets', 'shield-configuration', 'shield-action', 'device-activity-monitor'].map(
      (s) => bundleId + '.' + s,
    ),
  ]);
  for (const item of bundles) {
    const info = path.join(item, 'Info.plist');
    if (
      !expected.delete(version(info, 'CFBundleIdentifier')) ||
      version(info, 'CFBundleVersion') !== build ||
      version(info, 'CFBundleShortVersionString') !== marketing
    )
      throw new Error('Unexpected target or version in ' + item);
    run('codesign', ['--verify', '--strict', item]);
  }
  if (expected.size) throw new Error('Missing embedded extensions: ' + [...expected].join(', '));
  checkSource();
  const authDir = path.join(dir, 'auth');
  fs.mkdirSync(authDir);
  fs.symlinkSync(key, path.join(authDir, 'AuthKey_' + keyId + '.p8'));
  const receipt = {
    startedUploadAt: new Date().toISOString(),
    head,
    marketing,
    build,
    archive,
    ipa,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(ipa)).digest('hex'),
  };
  const record = () => fs.writeFileSync(path.join(dir, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  record();
  run('xcrun', ['altool', '--upload-app', '-f', ipa, '--api-key', keyId, '--api-issuer', issuerId], {
    env: { ...env, API_PRIVATE_KEYS_DIR: authDir },
  });
  receipt.uploadedAt = new Date().toISOString();
  record();
  for (;;) {
    const matches = await apple(
      'builds?filter[app]=' + appId + '&filter[version]=' + build + '&sort=-uploadedDate&limit=1',
    );
    const result = matches.find(
      (item) => Date.parse(item.attributes.uploadedDate) >= Date.parse(receipt.startedUploadAt) - 60_000,
    );
    if (result) {
      receipt.appleBuildId = result.id;
      receipt.processingState = result.attributes.processingState;
      record();
      console.log('Apple processing:', receipt.processingState);
      if (receipt.processingState === 'VALID') break;
      if (['INVALID', 'FAILED'].includes(receipt.processingState))
        throw new Error('Apple rejected the uploaded build.');
    }
    await new Promise((done) => setTimeout(done, 45000));
  }
  console.log('Apple accepted the local build.', path.join(dir, 'receipt.json'));
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
