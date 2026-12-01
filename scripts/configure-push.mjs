import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const project = process.env.SUPABASE_PROJECT_REF ?? 'fejfeysavvwendbjqywa';
const cli = process.env.SUPABASE_CLI ?? 'supabase';
const token = process.env.SUPABASE_ACCESS_TOKEN ?? execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-a', 'supabase', '-w'], { encoding: 'utf8' }).trim();
async function query(sql) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${project}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: sql }),
  });
  if (!response.ok) throw new Error('Could not configure private push credentials');
  return response.json();
}

// Reuse Vault keys on retries; rotating VAPID keys invalidates installed devices.
const stored = await query("select decrypted_secret from vault.decrypted_secrets where name = 'yamato_push_config'");
let config;
if (stored.length) config = JSON.parse(stored[0].decrypted_secret);
else {
  const keys = JSON.parse(execFileSync('deno', ['eval', '--config', 'supabase/functions/deno.json', "import webpush from 'npm:web-push@3.6.7'; console.log(JSON.stringify(webpush.generateVAPIDKeys()));"], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  config = { ...keys, workerSecret: randomBytes(32).toString('base64url'), url: `https://${project}.supabase.co` };
  await query(`select vault.create_secret('${JSON.stringify(config).replaceAll("'", "''")}', 'yamato_push_config')`);
}
if (config.url !== `https://${project}.supabase.co` || !config.publicKey || !config.privateKey || typeof config.workerSecret !== 'string' || config.workerSecret.length < 32) throw new Error('Stored push configuration does not match this project');
const directory = mkdtempSync(join(tmpdir(), 'yamato-push-secrets-'));
try {
  const path = join(directory, 'push.env');
  writeFileSync(path, `PUSH_VAPID_PUBLIC_KEY=${config.publicKey}\nPUSH_VAPID_PRIVATE_KEY=${config.privateKey}\nPUSH_WORKER_SECRET=${config.workerSecret}\n`, { mode: 0o600 });
  execFileSync(cli, ['secrets', 'set', '--env-file', path, '--project-ref', project], {
    env: { ...process.env, SUPABASE_ACCESS_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (process.argv.includes('--check-worker')) {
    const response = await fetch(`${config.url}/functions/v1/push-dispatch`, { method: 'POST', headers: { 'x-worker-secret': config.workerSecret, 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error('Push worker check failed');
    const result = await response.json();
    console.log(`Push worker ready; ${Number(result.sent)} notifications dispatched.`);
  }
  console.log('Push credentials configured securely; no keys printed.');
} finally { rmSync(directory, { recursive: true, force: true }); }
