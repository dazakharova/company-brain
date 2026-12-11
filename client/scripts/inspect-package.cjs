const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

function inspectPackage(platform = process.platform) {
  const root = path.join(__dirname, '..');
  const bundle = platform === 'darwin' ? path.join(root, 'dist/mac-arm64/Company Brain.app/Contents')
    : path.join(root, 'dist/win-unpacked');
  const resources = path.join(bundle, platform === 'darwin' ? 'Resources' : 'resources');
  const executable = path.join(bundle, platform === 'darwin' ? 'MacOS/Company Brain' : 'Company Brain.exe');
  assert.ok(existsSync(executable), `Missing executable: ${executable}`);
  const archive = path.join(resources, 'app.asar');
  const entries = asar.listPackage(archive).map((entry) => entry.replaceAll('\\', '/'));
  for (const entry of entries) {
    assert.ok(/^\/(src(?:\/|$)|node_modules(?:\/|$)|package\.json$)/.test(entry), `Unexpected packaged file: ${entry}`);
    assert.ok(!/(^|\/)\.env(?:\.|\/|$)|\.(?:key|pem|pfx|p12)$|(^|\/)(?:tests|sample-data|test-results|\.git)(\/|$)/i.test(entry), `Private/development file: ${entry}`);
    if (entry.startsWith('/node_modules/')) {
      assert.ok(/^\/node_modules\/(undici|marked|dompurify)(\/|$)/.test(entry)
        || /^\/node_modules\/@types($|\/trusted-types(\/|$))/.test(entry), `Development dependency shipped: ${entry}`);
    }
  }
  const manifest = JSON.parse(asar.extractFile(archive, 'package.json'));
  const source = require('../package.json');
  assert.equal(manifest.name, source.name);
  assert.equal(manifest.version, source.version);
  assert.ok(entries.includes('/src/main/main.cjs'));
  assert.ok(!entries.includes('/src/renderer/screens/settings.js'), 'Removed settings screen must not be packaged');
  assert.ok(entries.includes('/node_modules/undici/index.js'));
  assert.deepEqual(readFileSync(path.join(resources, 'certificates/company-brain.crt')),
    readFileSync(path.join(root, '../deploy/proxy/company-brain.crt')));
  console.log(`PASS ${platform} package contents, name/version, production dependencies, and certificate`);
  return { executable, version: manifest.version };
}

if (require.main === module) { inspectPackage(process.argv[2] || process.platform); }
module.exports = { inspectPackage };
