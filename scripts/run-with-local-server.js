#!/usr/bin/env node
/**
 * Test helper: start a local TEST_MODE server (mock payments) backed by the mock schedule bridge (Code.gs unchanged, schedule
 * fixture + a SCHEDULE 2027 tab, since only sheet-routed dates are offered, Chad t2094u), then run a suite that expects BASE.
 *   node scripts/run-with-local-server.js scripts/palomas-test.js
 * Never touches a real sheet, Stripe or email.
 */
const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawn } = require('child_process');
const suite = process.argv[2];
if (!suite) { console.error('usage: run-with-local-server.js <suite.js>'); process.exit(2); }
(async () => {
  const seed = JSON.parse(fs.readFileSync(process.env.SCHEDULE_FIXTURE || '/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await require('./mock-bridge').startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  const PORT = String(process.env.PORT_LOCAL || 3111), BASE = `http://127.0.0.1:${PORT}`;
  const ADMIN_KEY = 'local-test-admin-key-0123456789';
  const env = { ...process.env, PORT, BASE_URL: BASE, STORAGE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'cad-local-')), TEST_MODE: '1', NODE_ENV: 'test', ADMIN_KEY,
    HELPER_HOLD_ORDERS: '0', SKIP_GEOCODE: '1', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250' };
  delete env.STRIPE_SECRET_KEY;
  const srv = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  await new Promise((r) => setTimeout(r, 1500));
  const t = spawn('node', [suite], { cwd: path.join(__dirname, '..'), env: { ...process.env, BASE, ADMIN_KEY }, stdio: 'inherit' });
  t.on('exit', async (code) => { srv.kill(); await bridge.close(); process.exit(code == null ? 1 : code); });
})().catch((e) => { console.error('harness failed', e); process.exit(2); });
