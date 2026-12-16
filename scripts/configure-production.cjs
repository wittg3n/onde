'use strict';
// Local Windows provisioning only. Do not invoke this script in release CI.
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { createHash, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { parseEnv } = require('node:util');
const ROOT = path.resolve(__dirname, '..');
const MAX = 64 * 1024;
const FILE = 'credentials.v1.dpapi';
const LEGACY = 'podcast-index.json';

class SafeError extends Error {}
function reject(message) { throw new SafeError(message); }
function validate(config) {
  if (!config || config.version !== 1 || Object.keys(config).length !== 3 ||
      !['key', 'secret'].every(name => typeof config[name] === 'string' &&
        /^[\x21-\x7e]{1,4096}$/.test(config[name]))) {
    reject('Invalid or incomplete Podcast Index credentials. Check both values and remove whitespace.');
  }
  return config;
}
function readBounded(file, limit = MAX) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(limit + 1);
    let used = 0;
    while (used < buffer.length) {
      const n = fs.readSync(fd, buffer, used, buffer.length - used, null);
      if (!n) break;
      used += n;
    }
    if (!used || used > limit) reject('Configuration file is empty or too large.');
    return buffer.subarray(0, used);
  } finally { fs.closeSync(fd); }
}
function parseConfig(bytes) {
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); }
  catch { reject('Invalid credential payload.'); }
  return validate(value);
}
function projectConfig(root = ROOT) {
  if (typeof parseEnv !== 'function') reject('Node.js 22 or newer is required.');
  const env = parseEnv(readBounded(path.join(root, '.env')).toString('utf8'));
  return validate({version: 1, key: env.PODCAST_INDEX_API_KEY, secret: env.PODCAST_INDEX_API_SECRET});
}
function legacyConfig(file) {
  let old;
  try { old = JSON.parse(readBounded(file).toString('utf8')); }
  catch { reject('The old plaintext configuration cannot be read. Use the project .env instead.'); }
  return validate({version: 1, key: old?.key, secret: old?.secret});
}

// DPAPI uses the user's Windows credentials, not a hardcoded encryption key.
// Only fixed commands are passed on the command line. Payloads travel through
// anonymous pipes; base64 here is pipe encoding, not the encryption method.
const PS = {
  folder: `
    $ErrorActionPreference = 'Stop'
    $p = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::ApplicationData)
    if ([string]::IsNullOrWhiteSpace($p)) { throw 'folder unavailable' }
    [Console]::Write([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($p)))
  `,
  protect: `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $plain = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $verified = $null
    try {
      $blob = [System.Security.Cryptography.ProtectedData]::Protect($plain, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
      $verified = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
      if ([Convert]::ToBase64String($plain) -cne [Convert]::ToBase64String($verified)) { throw 'verification failed' }
      [Console]::Write([Convert]::ToBase64String($blob))
    } finally {
      [Array]::Clear($plain, 0, $plain.Length)
      if ($null -ne $verified) { [Array]::Clear($verified, 0, $verified.Length) }
    }
  `,
  unprotect: `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $blob = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    try { [Console]::Write([Convert]::ToBase64String($plain)) }
    finally { [Array]::Clear($plain, 0, $plain.Length) }
  `,
};
function windowsDpapi(operation, payload = Buffer.alloc(0)) {
  if (process.platform !== 'win32') reject('Provisioning must run on Windows under the account that will use Onde.');
  if (!Object.hasOwn(PS, operation) || !process.env.SystemRoot) reject('Windows DPAPI is unavailable.');
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawnSync(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', PS[operation]], {
    input: payload.toString('base64'), encoding: 'utf8', windowsHide: true,
    timeout: 30_000, maxBuffer: 256 * 1024,
  });
  // Never print stdout or stderr from the cryptographic helper.
  if (child.error || child.status !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(child.stdout?.trim() || '')) {
    reject(operation === 'folder' ? 'Cannot resolve the Windows AppData folder.' : 'Windows DPAPI operation failed. Use the same Windows account and configure credentials again.');
  }
  const bytes = Buffer.from(child.stdout.trim(), 'base64');
  if (!bytes.length || bytes.length > MAX) reject('Invalid DPAPI result.');
  return bytes;
}
function configDirectory(root = ROOT, dpapi = windowsDpapi) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  if (typeof config.identifier !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.-]+$/.test(config.identifier) || config.identifier.endsWith('.')) reject('Invalid Tauri application identifier.');
  if (config.app?.appDirectoriesOverride) reject('Custom app directory override: use the actual Tauri appConfigDir.');
  return path.join(dpapi('folder').toString('utf8'), config.identifier);
}
function readEncrypted(file, dpapi = windowsDpapi) {
  const plain = dpapi('unprotect', readBounded(file));
  try { return parseConfig(plain); } finally { plain.fill(0); }
}
function samePair(a, b) { return a.key === b.key && a.secret === b.secret; }
function provision(dir, config, dpapi = windowsDpapi) {
  validate(config);
  fs.mkdirSync(dir, {recursive: true});
  const file = path.join(dir, FILE);
  const temp = path.join(dir, `.credentials-${randomUUID()}.dpapi.tmp`);
  const plain = Buffer.from(JSON.stringify(config), 'utf8');
  try {
    const encrypted = dpapi('protect', plain);
    if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length > MAX || encrypted.equals(plain)) reject('Encryption failed. No credentials were saved.');
    fs.writeFileSync(temp, encrypted, {flag: 'wx', mode: 0o600});
    // Verify the exact persisted ciphertext before replacing a previous store.
    if (!samePair(readEncrypted(temp, dpapi), config)) reject('Encrypted file verification failed.');
    fs.renameSync(temp, file);
    if (!samePair(readEncrypted(file, dpapi), config)) reject('Final credential verification failed.');
  } finally {
    plain.fill(0);
    fs.rmSync(temp, {force: true});
  }
  // Only remove the old AppData plaintext after the encrypted store was verified.
  // The developer's original .env is not modified.
  const legacy = path.join(dir, LEGACY);
  try { fs.rmSync(legacy, {force: true}); }
  catch { reject('Encrypted store saved, but old plaintext configuration could not be removed. Remove podcast-index.json manually.'); }
  return file;
}
function signedHeaders(config, now = Math.floor(Date.now() / 1000)) {
  const date = String(now);
  return {
    'User-Agent': 'Onde/credential-check',
    'X-Auth-Key': config.key,
    'X-Auth-Date': date,
    Authorization: createHash('sha1').update(config.key + config.secret + date).digest('hex'),
    Accept: 'application/json',
  };
}
function verifyOnline(config, get = https.get) {
  return new Promise((resolve, rejectPromise) => {
    const fail = message => rejectPromise(new SafeError(message));
    const request = get('https://api.podcastindex.org/api/1.0/categories/list', {headers: signedHeaders(config)}, response => {
      const status = response.statusCode;
      if (status !== 200) {
        response.resume();
        if (status === 401 || status === 403) fail(`Podcast Index HTTP ${status}: credentials rejected or access denied. Check both keys and Windows date/time.`);
        else fail(`Podcast Index HTTP ${status}: service check did not succeed.`);
        return;
      }
      let size = 0;
      const chunks = [];
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) { fail('Provider response too large.'); response.destroy(); return; }
        chunks.push(chunk);
      });
      response.on('error', () => fail('Provider response interrupted.'));
      response.on('aborted', () => fail('Provider response interrupted.'));
      response.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if ((body.status !== true && body.status !== 'true') || !Array.isArray(body.feeds) ||
              !body.feeds.some(item => item && Number.isSafeInteger(Number(item.id)) && Number(item.id) > 0 && typeof item.name === 'string' && item.name.trim())) {
            return fail('Podcast Index HTTP 200: unexpected or unsuccessful response.');
          }
          resolve();
        } catch { fail('Podcast Index HTTP 200: invalid JSON response.'); }
      });
    });
    const timer = setTimeout(() => { request.destroy(); fail('Podcast Index connection timed out.'); }, 15_000);
    request.on('close', () => clearTimeout(timer));
    request.on('error', () => { clearTimeout(timer); fail('Cannot reach Podcast Index from Node. Check DNS, TLS, or network access.'); });
  });
}
async function main(args = process.argv.slice(2)) {
  if (args.length > 1 || (args.length && !['--check', '--migrate'].includes(args[0]))) reject('Usage: node scripts/configure-production.cjs [--check | --migrate]');
  const dir = configDirectory();
  const file = path.join(dir, FILE);
  if (args[0] === '--check') {
    if (!fs.existsSync(file)) reject('Encrypted credential file not found. Run the provisioning script without --check first.');
    const config = readEncrypted(file);
    console.log('DPAPI: encrypted credential file can be decrypted by the current Windows user.');
    await verifyOnline(config);
    console.log('Podcast Index: HTTP 200, valid response.');
    return;
  }
  const legacy = path.join(dir, LEGACY);
  const env = path.join(ROOT, '.env');
  const config = args[0] === '--migrate' ? legacyConfig(legacy)
    : fs.existsSync(env) ? projectConfig()
    : fs.existsSync(legacy) ? legacyConfig(legacy)
    : fs.existsSync(file) ? readEncrypted(file)
    : reject('No credentials found. Create the local project .env with both Podcast Index values.');
  provision(dir, config);
  console.log('DPAPI: encrypted Onde credentials saved and verified.');
  console.log('The old AppData plaintext file was removed if present. The project .env was not changed.');
  console.log('Run with --check to verify live API authentication. Quit Onde completely before restarting.');
}
if (require.main === module) main().catch(error => {
  // Arbitrary errors can contain paths, source text or secret values.
  console.error(error instanceof SafeError ? error.message : 'Configuration failed: cannot read or write local settings. Check the files and permissions.');
  process.exitCode = 1;
});
module.exports = {validate, readBounded, projectConfig, legacyConfig, configDirectory, readEncrypted, provision, signedHeaders, verifyOnline};
