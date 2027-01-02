#!/usr/bin/env node
// Jan 2 2027: CAD recliner, armchair, ottoman, side table, floor lamp, and credenza prices.
// Paloma's charged and crossed-out prices for those items stay as they were.
const { quote } = require('../lib/pricing');
const Pal = require('../lib/palomas');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const svc = (res) => (res.lines || []).filter((l) => l.kind !== 'protection').reduce((s, l) => s + Number(l.amount || 0), 0);

['small', 'medium', 'large'].forEach((size, i) => {
  const got = svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Recliner / Lounge Chair', sizeClass: size, w: 30, h: 40, d: 35, value: 1000 }] }));
  ok(got === [250, 300, 350][i], `CAD recliner ${size} is $${[250, 300, 350][i]}`, got);
});
ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', w: 80, h: 34, d: 36, value: 2000 }] })) === 450, 'CAD medium sofa stays $450');

const palExpect = { small: [225, 300], medium: [265, 400], large: [300, 550] };
for (const size of ['small', 'medium', 'large']) {
  const q = Pal.partnerQuote({
    service: 'pickup_delivery', pickupLocation: 'carmel',
    delivery: { name: 'TEST-pal-rec', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
    items: [{ name: 'Recliner', kind: 'Recliner / Lounge Chair', custom: true, qty: 1, w: 30, h: 40, d: 35, size, value: 1000 }],
  });
  const line = (q.lines || []).find((l) => /Recliner/.test(l.label));
  const [amount, standard] = palExpect[size];
  ok(line && line.amount === amount && line.standard === standard, `Paloma recliner ${size} stays $${amount} with crossed-out standard $${standard}`, line);
}

['small', 'medium', 'large'].forEach((size, i) => {
  const got = svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Armchair / Accent Chair', sizeClass: size, w: 30, h: 34, d: 32, value: 1000 }] }));
  ok(got === [150, 200, 250][i], `CAD armchair ${size} is $${[150, 200, 250][i]}`, got);
});
const palArm = { small: [205, 200], medium: [235, 250], large: [270, 300] };
for (const size of ['small', 'medium', 'large']) {
  const q = Pal.partnerQuote({
    service: 'pickup_delivery', pickupLocation: 'carmel',
    delivery: { name: 'TEST-pal-arm', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
    items: [{ name: 'Armchair', kind: 'Armchair / Accent Chair', custom: true, qty: 1, w: 30, h: 34, d: 32, size, value: 1000 }],
  });
  const line = (q.lines || []).find((l) => /Armchair/.test(l.label));
  const [amount, standard] = palArm[size];
  ok(line && line.amount === amount && line.standard === standard, `Paloma armchair ${size} stays $${amount} with crossed-out standard $${standard}`, line);
}

['small', 'medium', 'large'].forEach((size, i) => {
  const got = svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Ottoman', sizeClass: size, w: 24, h: 18, d: 24, value: 1000 }] }));
  ok(got === [75, 100, 125][i], `CAD ottoman ${size} is $${[75, 100, 125][i]}`, got);
});
const palOtt = { small: [120, 125], medium: [145, 150], large: [165, 175] };
for (const size of ['small', 'medium', 'large']) {
  const q = Pal.partnerQuote({
    service: 'pickup_delivery', pickupLocation: 'carmel',
    delivery: { name: 'TEST-pal-ott', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
    items: [{ name: 'Ottoman', kind: 'Ottoman', custom: true, qty: 1, w: 24, h: 18, d: 24, size, value: 1000 }],
  });
  const line = (q.lines || []).find((l) => /Ottoman/.test(l.label));
  const [amount, standard] = palOtt[size];
  ok(line && line.amount === amount && line.standard === standard, `Paloma ottoman ${size} stays $${amount} with crossed-out standard $${standard}`, line);
}

['small', 'medium', 'large'].forEach((size, i) => {
  const got = svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Side Table', sizeClass: size, w: 24, h: 24, d: 24, value: 1000 }] }));
  ok(got === [75, 100, 125][i], `CAD side table ${size} is $${[75, 100, 125][i]}`, got);
});
const palSide = { small: [120, 125], medium: [140, 150], large: [160, 175] };
for (const size of ['small', 'medium', 'large']) {
  const q = Pal.partnerQuote({
    service: 'pickup_delivery', pickupLocation: 'carmel',
    delivery: { name: 'TEST-pal-side', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
    items: [{ name: 'Side table', kind: 'Side Table', custom: true, qty: 1, w: 24, h: 24, d: 24, size, value: 1000 }],
  });
  const line = (q.lines || []).find((l) => /Side Table/.test(l.label));
  const [amount, standard] = palSide[size];
  ok(line && line.amount === amount && line.standard === standard, `Paloma side table ${size} stays $${amount} with crossed-out standard $${standard}`, line);
}

['small', 'medium', 'large'].forEach((size, i) => {
  const got = svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'decor', furnitureKind: 'Floor Lamp', sizeClass: size, w: 16, h: 60, d: 16, value: 1000 }] }));
  ok(got === [200, 250, 300][i], `CAD floor lamp ${size} is $${[200, 250, 300][i]}`, got);
});
const palFloor = { small: [135, 135], medium: [160, 160], large: [180, 180] };
for (const size of ['small', 'medium', 'large']) {
  const q = Pal.partnerQuote({
    service: 'pickup_delivery', pickupLocation: 'carmel',
    delivery: { name: 'TEST-pal-floor', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
    items: [{ name: 'Floor lamp', kind: 'Floor Lamp', custom: true, qty: 1, w: 16, h: 60, d: 16, size, value: 1000 }],
  });
  const line = (q.lines || []).find((l) => /Floor Lamp/.test(l.label));
  const [amount, standard] = palFloor[size];
  ok(line && line.amount === amount && line.standard === standard, `Paloma floor lamp ${size} stays $${amount} with standard $${standard}`, line);
}
const fourLamps = quote({ service: 'pickup_delivery', items: Array.from({ length: 4 }, (_, i) => ({ qty: 1, type: 'decor', furnitureKind: 'Floor Lamp', sizeClass: 'medium', w: 16, h: 60, d: 16, value: 1000, description: 'L' + i })) });
ok((fourLamps.lines || []).some((l) => /10% discount/.test(l.label) && l.amount === -100), 'four CAD medium floor lamps reach $1,000 and get the 10% furniture discount', fourLamps.lines);

['small', 'medium', 'large'].forEach((size, i) => {
  const got = svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Credenza / Sideboard', sizeClass: size, w: 60, h: 32, d: 20, value: 1000 }] }));
  ok(got === [300, 400, 550][i], `CAD credenza ${size} is $${[300, 400, 550][i]}`, got);
});
const palCred = { small: [255, 300], medium: [300, 450], large: [345, 600] };
for (const size of ['small', 'medium', 'large']) {
  const q = Pal.partnerQuote({
    service: 'pickup_delivery', pickupLocation: 'carmel',
    delivery: { name: 'TEST-pal-cred', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
    items: [{ name: 'Credenza', kind: 'Credenza / Sideboard', custom: true, qty: 1, w: 60, h: 32, d: 20, size, value: 1000 }],
  });
  const line = (q.lines || []).find((l) => /Credenza/.test(l.label));
  const [amount, standard] = palCred[size];
  ok(line && line.amount === amount && line.standard === standard, `Paloma credenza ${size} stays $${amount} with crossed-out standard $${standard}`, line);
}

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all recliner 2027 checks passed');
