// Expo reuses an existing local Xcode project. Fresh prebuilds read app.json directly.
const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { version } = require('../../app.json').expo;

const plist = resolve(__dirname, '../../ios/Trustless/Info.plist');
if (process.platform === 'darwin' && existsSync(plist)) {
  const key = 'CFBundleShortVersionString';
  const current = execFileSync('plutil', ['-extract', key, 'raw', plist], { encoding: 'utf8' }).trim();
  if (current !== version) {
    execFileSync('plutil', ['-replace', key, '-string', version, plist]);
    console.log(`Updated local iOS version from ${current} to ${version}`);
  }
}
