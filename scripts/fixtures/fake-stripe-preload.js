/**
 * TEST ONLY. Preloaded with `node -r` so server.js gets an offline stand-in for the `stripe` package: nothing reaches Stripe.
 * Every call is appended to FAKE_STRIPE_LOG (one JSON line each) so a test can count Checkout Sessions and customers.
 * Webhook signatures: the header must be exactly "fake-sig"; the body is the event JSON.
 */
const Module = require('module');
const fs = require('fs');
const path = require('path');
const LOG = process.env.FAKE_STRIPE_LOG;
if (!LOG || process.env.NODE_ENV === 'production') throw new Error('fake-stripe-preload is for tests only');
const rec = (k, a) => fs.appendFileSync(LOG, JSON.stringify({ k, a, at: Date.now() }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const sessions = {};
function factory(key) {
  const live = /^(sk|rk)_live_/.test(String(key));
  return {
    customers: {
      retrieve: async (id) => ({ id }),
      create: async (p) => { rec('customers.create', { email: p.email, livemode: live }); return { id: 'cus_fake_' + (++n) }; },
    },
    checkout: {
      sessions: {
        create: async (p) => {
          await sleep(200); // long enough for a second tap to arrive while the first is still creating
          const id = `cs_${live ? 'live' : 'test'}_fake_${++n}`;
          sessions[id] = { id, url: 'https://checkout.stripe.test/' + id, status: 'open', payment_status: 'unpaid', metadata: p.metadata, amount_total: p.line_items[0].price_data.unit_amount, livemode: live };
          rec('sessions.create', { id, orderId: p.metadata.orderId, amount: sessions[id].amount_total, livemode: live });
          return sessions[id];
        },
        retrieve: async (id) => { rec('sessions.retrieve', { id }); if (!sessions[id]) throw new Error('No such checkout.session'); return sessions[id]; },
      },
    },
    webhooks: { constructEvent: (body, sig) => { if (sig !== 'fake-sig') throw new Error('bad signature'); return JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : String(body)); } },
  };
}
const resolved = require.resolve('stripe', { paths: [path.join(__dirname, '..', '..')] });
const m = new Module(resolved); m.filename = resolved; m.loaded = true; m.exports = factory;
require.cache[resolved] = m;
