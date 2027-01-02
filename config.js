/**
 * CAD Online Ordering — single configuration file.
 *
 * Pricing and route days transcribed from the CAD SCHEDULE Google Sheet
 * 1E4PDjudgBIXnuOtvHO-Ywc4Fp-Gxiy5qr6yGI_4fXhg, tab "Notes/Info"
 * (read-only, Nov 14, 2026). Official 2025 rate-card images are embedded
 * on that tab (painting/sculpture card and furniture/décor card), plus
 * Google-map route images with red arrows and day labels.
 * Public pricing (Chad, Dec 29 2026): one standard price list. Furniture and
 * décor use the former member rates, except Mirror, Wall Decor, and wall art.
 */
module.exports = {
  company: {
    name: 'California Art Delivery',
    short: 'CAD',
    phone: 'North & Central: (831) 596-1139 · South: (949) 765-5255',
    phoneNorth: '(831) 596-1139',
    phoneSouth: '(949) 765-5255',
    email: 'contact@californiaartdelivery.com',
    website: 'https://californiaartdelivery.com',
    hub: {
      south: 'Irvine Spectrum area, Irvine, CA (6401 Oak Canyon, Irvine, CA 92618)',
      north: 'Precise Packaging, Pacific Grove (Carmel / Monterey Bay area)',
    },
  },

  // ---------- PRICING (2025 published rate cards, Notes/Info tab) ----------
  pricing: {
    currency: 'usd',
    source: 'CAD 2025 statewide pickup & delivery rate cards on Notes/Info',
    exampleRatesNotice: 'Prices are from CAD’s published rate card.',
    // Painting delivery / install by piece count (public standard). After 7 pieces, +$50 delivery / +$50 install each.
    // Paloma's partnership column is 25% off, rounded to the nearest $5 as printed on the card.
    paintingDelivery: { nonMember: [200, 300, 375, 425, 475, 525, 575], member: [150, 225, 280, 320, 355, 395, 430], extra: 50 },
    paintingInstall:  { nonMember: [85, 160, 210, 260, 310, 360, 410],  member: [55, 110, 150, 190, 225, 260, 300],  extra: 50 },
    // Sculpture delivery by piece weight (public standard / Paloma's partnership). Over 700 lb is not on the card.
    sculptureByWeight: [
      { maxLbs: 49,  nonMember: 200,  member: 150 },
      { maxLbs: 99,  nonMember: 300,  member: 225 },
      { maxLbs: 149, nonMember: 400,  member: 300 },
      { maxLbs: 199, nonMember: 500,  member: 375 },
      { maxLbs: 299, nonMember: 600,  member: 450 },
      { maxLbs: 499, nonMember: 800,  member: 600 },
      { maxLbs: 700, nonMember: 1000, member: 750 },
    ],
    // Over 700 lb: flat rate, booked and paid like any other piece (Chad, Nov 16 2026: heavy pieces are never sent to quote review).
    sculptureOver700: { nonMember: 1000, member: 750 },
    // Oversize add-ons from the rate-card footnotes
    largePainting: { overInches: 72, deliveryFee: 100, installFee: 200 }, // per painting 72" or larger
    largeWallDecor: { overInches: 48, deliveryFee: 100, installFee: 200 }, // per wall-décor piece 48" or larger
    // Mirror pricing (Chad, Dec 30 2026): total base rates by the largest face dimension
    // (width or height; depth does not count). These replace the old painting-table
    // multipliers and the separate 72"+ painting oversize add-on.
    // A mirror never prices below a painting's first-piece rate ($200 delivery / $85 install).
    // Décor → Mirror uses this same path.
    mirrorInstall: {
      tiers: [
        { maxInches: 48, price: 85 },
        { maxInches: 54, price: 150 },
        { maxInches: 60, price: 275 },
        { maxInches: 66, price: 425 },
        { underInches: 72, price: 600 },
        { minInches: 72, price: 825 },
      ],
    },
    mirrorTransport: {
      tiers: [
        { maxInches: 50, price: 200 },
        { underInches: 60, price: 275 },
        { underInches: 65, price: 350 },
        { underInches: 70, price: 450 },
        { minInches: 70, price: 600 },
      ],
    },
    // Frame type is asked when a framed painting, photograph or other wall-art piece is over 48" on any side.
    // Pickup & delivery: only Large/heavy/ornate is surcharged (+$25), any size over 48".
    // Install (install jobs only): all frame types are surcharged on a >48"/≤72" and >72" table.
    heavyFrame: {
      askOverInches: 48,
      midInches: 72,
      deliveryFee: 25,
      install: {
        // Smoothed (Chad, Nov 21 2026): even $50 steps small -> medium -> large, counting the +$25 large-frame pickup & delivery fee,
        // so large stays where it was. Was upTo72 25/50/100 and over72 75/100/150 (steps of $25 then $75 incl. the delivery fee).
        // Chad, Dec 31 2026: 48 to 72 in large-frame installation is +$125. Small and medium stay +$25 and +$75.
        upTo72: { small: 25, medium: 75, large: 125 },
        // Chad, Dec 31 2026: 72"+ large-frame installation is +$175. Small and medium stay +$75 and +$125.
        over72: { small: 75, medium: 125, large: 175 },
      },
    },
    // Heavy wall pieces (Chad, Nov 21 2026): painting, photograph, mirror, other wall art. Added to pickup & delivery (not install-only).
    // Strictly over each weight. Chad gave 150 lb = +$100 and skipped 250 lb; filled in as +$150 and +$250 so every step goes up.
    // Paloma's keeps maxLb 400 (400 lb and up is a custom quote). CAD uses cadMaxLb: exactly 300 lb stays
    // in the 250-300 tier; over 300 lb is a custom quote. Tiers at 300 and 350 stay for Paloma's only.
    wallArtWeight: {
      types: ['painting', 'photograph', 'mirror', 'wallart'],
      tiers: [
        { overLb: 350, fee: 400 },
        { overLb: 300, fee: 300 },
        { overLb: 250, fee: 250 },
        { overLb: 200, fee: 200 },
        { overLb: 150, fee: 150 },
        { overLb: 100, fee: 100 },
        { overLb: 50, fee: 50 },
      ],
      maxLb: 400,
      cadMaxLb: 300,
      // Chad, Dec 30 2026: installation weight surcharges, same lower-inclusive ranges as delivery.
      installTiers: [
        { overLb: 350, fee: 650 },
        { overLb: 300, fee: 500 },
        { overLb: 250, fee: 400 },
        { overLb: 200, fee: 300 },
        { overLb: 150, fee: 225 },
        { overLb: 100, fee: 150 },
        { overLb: 50, fee: 75 },
      ],
    },
    // Hanging hardware already on the back of each hung piece (Chad, Nov 21 2026), per piece, install jobs only.
    hangHardware: {
      wire: { label: 'Wire already installed', fee: 0 },
      // $45 / $55 are on the rate card: hanging labor for a piece that already has this hardware, not a charge for the hardware itself.
      zbar: { label: 'Z-bar already installed (hanging labor)', fee: 45 },
      cleat: { label: 'French cleat already installed (hanging labor)', fee: 55 },
      needs_wire: { label: 'No hardware, needs D-rings and wire installed', fee: 55 },
      needs_zbar: { label: 'No hardware, needs a Z-bar installed', fee: 75 },
      not_sure: { label: 'I’m not sure', fee: 0, unsure: true, note: 'We’ll confirm on the visit. This may add to the total.' },
    },
    // Height/location install surcharge (install jobs only), from the Hanging height question.
    hangInstall: {
      standard: 0,
      // Chad, Dec 31 2026: mantel and high wall are $100 per piece, any size. Stairwell stays $150.
      mantel: 100,
      high: 100,
      stairwell: 150,
      other: 0,
    },
    // Install height surcharge (Chad, Jan 1 2027, v36). Installation only.
    // top_ft = hangBottomFt + piece height h / 12. Measured to the top of the piece.
    // Upper-inclusive tiers: up to 10 ft is $0; over 10 up to 12 is +$100; over 12 up to 14 is +$250;
    // over 14 up to 16 is +$400; over 16 up to 18 is +$550; over 18 up to 20 is +$700.
    // Above 20 ft, +$150 for each additional 2 ft or part of one (20.5 to 22 is +$850).
    // The charge is the greater of this tier and the location charge, never both.
    hangHeightTiers: {
      startFt: 10,
      stepFt: 2,
      extraPerStep: 150,
      tiers: [
        { fromFt: 10, toFt: 12, fee: 100 },
        { fromFt: 12, toFt: 14, fee: 250 },
        { fromFt: 14, toFt: 16, fee: 400 },
        { fromFt: 16, toFt: 18, fee: 550 },
        { fromFt: 18, toFt: 20, fee: 700 },
      ],
    },
    // Declared value protection (Chad, Nov 16 2026; rate 1% as of Nov 30 2026, t2311u): REQUIRED on every
    // in-California piece valued $50,000 or less, 1% of the declared value. Not optional.
    // Pieces over $50,000 get a high-value charge instead (not called protection): a flat 0.75% of the
    // piece's FULL declared value (Chad t2314u; was briefly 1%/1.25% under t2312u). Chad accepts that a
    // $51,000 piece ($382.50, $385 after $5 rounding) costs less than a $50,000 piece ($500 protection).
    // No flags, holds, or confirmation steps for over-$50,000 orders (Chad, Nov 29 2026).
    valuation: {
      optional: false,
      rate: 0.01,
      maxValue: 50000,
      overRate: 0.0075,
    },
    // Former membership discount, still used to compute furniture/décor standard rates
    // and Paloma's partnership prices (25% off the published card).
    membership: { monthly: 200, discount: 0.25, label: 'CAD membership (25% off)' },
    // Furniture & décor 10% off when those delivery and installation charges are $1,000 or more.
    // Paintings, mirrors, and sculpture do not count toward the $1,000 and are not discounted.
    volumeDiscount: { threshold: 1000, rate: 0.10, label: 'Furniture & décor 10% discount ($1,000+)' },
    // Stairs & technical-carry access fees (per piece, per stop). The per-flight rate is the
    // higher of the weight rate and the size rate. Technical carry adds one extra unit at that
    // same rate, on top of any stairs at that stop. Half flight = half the per-flight rate.
    // ≤3 steps is $0. Not member-discounted. Edit the numbers here only.
    accessFees: {
      weight: [
        { minLb: 400, fee: 200 }, // ≥400 lb
        { minLb: 200, fee: 150 }, // ≥200 lb
        { minLb: 100, fee: 75 },  // ≥100 lb
        { minLb: 50,  fee: 50, exclusive: true }, // >50 lb (not including 50)
        { minLb: 0,   fee: 0 },
      ],
      size: [
        { minIn: 80, fee: 100, exclusive: true }, // >80"
        { minIn: 72, fee: 50 },  // 72–80" inclusive
        { minIn: 0,  fee: 0 },   // <72"
      ],
    },
    // Household moving & packing mid-range cheat sheet (Notes/Info) is for full-home moves, not this art-ordering form.
    // Rush / dedicated trips are not auto-priced. CAD (Samantha) quotes 1.5×–2× the regular rate.
    // "Other fragile or valuable item": priced by weight from the sculpture-by-weight card (closest published
    // handling-by-weight rate); CAD may adjust after reviewing photos.
    otherItemNote: 'Other fragile or valuable items are priced by weight from our sculpture rates.',
    quoteMultiplierMin: 1.5,
    quoteMultiplierMax: 2.0,
    furniture: {
      // [small/light, medium/average, large/heavy] published card rates.
      // Public standard (Chad, Dec 29 2026): former member rates (printed itemMembers, else 25% off),
      // except Mirror and Wall Decor, which keep these published card rates.
      // Small Wall Decor is $200 (Chad, Dec 30 2026) so it is never cheaper than a painting.
      // Chad, Dec 30 2026: final public customer prices. These are not reduced again by the 25% furniture rule.
      customerList: {
        'Sofa': [350, 450, 550],
        'Loveseat': [300, 325, 350],
        'Armchair / Accent Chair': [200, 250, 300],
        'Dining Table': [300, 450, 650],
        'Dining Chair (Single)': [50, 75, 100],
        'Coffee Table': [300, 400, 500],
        'Console Table': [300, 450, 600],
        'Side Table': [125, 150, 175],
        'Bench': [150, 175, 200],
        'Table Lamp': [125, 150, 175],
        'Ottoman': [125, 150, 175],
        'Buffet / Hutch': [400, 500, 650],
        'Credenza / Sideboard': [300, 450, 600],
        'Recliner / Lounge Chair': [300, 400, 550],
        'Chandelier': [300, 450, 600],
        'Desk': [300, 450, 600],
        'Dresser': [300, 425, 550],
        'Armoire': [400, 500, 650],
        'Nightstand': [125, 150, 175],
      },
      // Paloma's struck-through standard still uses the previous CAD dining-chair prices.
      palomaStandardChair: [75, 100, 150],
      chairSets: {
        'Dining Chair (Set of 4)': 4,
        'Dining Chair (Set of 6)': 6,
        'Dining Chair (Set of 8)': 8,
      },
      items: {
        'Sofa': [400, 475, 550],
        'Loveseat': [340, 400, 460],
        '2-Piece Sectional': [400, 475, 550],
        '3-Piece Sectional': [490, 575, 660],
        '4-Piece Sectional': [570, 675, 780],
        'Armchair / Accent Chair': [270, 315, 360],
        'Recliner / Lounge Chair': [300, 350, 400],
        'Bench': [180, 215, 250],
        'Ottoman': [160, 190, 220],
        'Dining Table': [320, 375, 470],
        'Dining Chair (Single)': [130, 150, 170],
        'Dining Chair (Set of 4)': [300, 350, 400],
        'Dining Chair (Set of 6)': [385, 450, 520],
        'Dining Chair (Set of 8)': [470, 550, 635],
        'Barstool (Single)': [120, 140, 160],
        'Barstool (Set of 2)': [180, 215, 240],
        'Coffee Table': [230, 275, 320],
        'Side Table': [160, 185, 215],
        'Console Table': [300, 350, 400],
        'Credenza / Sideboard': [340, 400, 460],
        'Buffet / Hutch': [420, 490, 560],
        'Desk': [320, 375, 430],
        'Headboard / Bed Frame': [340, 400, 450],
        'Dresser': [310, 365, 420],
        'Nightstand': [170, 205, 235],
        'Nightstand (Set of 2)': [250, 290, 325],
        'Storage Trunk / Chest': [275, 325, 375],
        'Vanity': [320, 375, 430],
        'Armoire': [470, 550, 625],
        'Mirror': [175, 235, 290],
        'Table Lamp': [150, 175, 200],
        'Floor Lamp': [180, 210, 240],
        'Chandelier': [370, 455, 545],
        'Wall Decor': [200, 235, 305],
      },
      // Printed former-member prices for Décor & Lighting rows (25% off, rounded to the nearest $5 as on the card).
      // Public standard uses these for Table Lamp, Floor Lamp, and Chandelier. Mirror and Wall Decor keep the published card rates above.
      itemMembers: {
        'Mirror': [130, 175, 215],
        'Table Lamp': [115, 130, 150],
        'Floor Lamp': [135, 160, 180],
        'Chandelier': [280, 340, 410],
        'Wall Decor': [145, 175, 230],
      },
      // Décor & Lighting section (bottom of the furniture/décor card on Notes/Info).
      // The last printed row is one five-size rate covering vases, sculptural décor, accents, figurines, and similar.
      // The form lists those as separate kinds, plus Other (describe), so clients can find them. Same prices for each.
      // Mirror stays a top-level item type (painting tables, plus the mirrorInstall / mirrorTransport multipliers).
      // Choosing Mirror under Décor routes to that same Mirror item and pricing — the card rates
      // on the Mirror row below are kept as a record of the printed card, not used by the form.
      decorKinds: [
        'Wall Decor', 'Wall sculptures', 'Tapestries & textiles', 'Mirror',
        'Table Lamp', 'Floor Lamp', 'Sconces', 'Chandelier',
        'Baskets', 'Bookends', 'Bowls & trays', 'Candle holders & candelabras',
        'Ceramics & pottery', 'Clocks', 'Decorative boxes', 'Figurines', 'Globes',
        'Lanterns', "Objets d'art", 'Picture frames (tabletop)', 'Planters & pots',
        'Sculptural Décor', 'Statues & busts', 'Urns', 'Vases', 'Other (describe)',
      ],
      decorKindGroups: [
        { label: 'Wall', items: ['Wall Decor', 'Wall sculptures', 'Tapestries & textiles', 'Mirror'] },
        { label: 'Lighting', items: ['Table Lamp', 'Floor Lamp', 'Sconces', 'Chandelier'] },
        { label: 'Accents & objects', items: [
          'Baskets', 'Bookends', 'Bowls & trays', 'Candle holders & candelabras',
          'Ceramics & pottery', 'Clocks', 'Decorative boxes', 'Figurines', 'Globes',
          'Lanterns', "Objets d'art", 'Picture frames (tabletop)', 'Planters & pots',
          'Sculptural Décor', 'Statues & busts', 'Urns', 'Vases', 'Other (describe)',
        ] },
      ],
      // Same published rates as the named card row. Keeps item/member tables from being duplicated.
      priceAs: {
        'Tapestries & textiles': 'Wall Decor',
        'Wall sculptures': 'Wall Decor',
        'Sconces': 'Table Lamp',
      },
      // 48"+ wall-décor surcharge from the card footnote.
      wallDecorKinds: ['Wall Decor', 'Tapestries & textiles', 'Wall sculptures'],
      hungDecor: ['Wall Decor', 'Wall sculptures', 'Tapestries & textiles', 'Mirror'],
      // Hanging/mounting these is not a published rate (electrical work may also apply for sconces).
      quoteHang: ['Chandelier', 'Sconces'],
      sizeLabels: {
        standard: [['small', 'Small / light'], ['medium', 'Medium / average'], ['large', 'Large / heavy']],
        accents: [['xs', 'Extra small'], ['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['xl', 'Extra large']],
      },
      // Five unlabeled sizes on the printed card. Legacy `label` keeps older orders pricing on the first three tiers.
      accents: {
        label: 'Vases / Sculptural Décor / Accents / Figurines',
        kinds: [
          'Baskets', 'Bookends', 'Bowls & trays', 'Candle holders & candelabras',
          'Ceramics & pottery', 'Clocks', 'Decorative boxes', 'Figurines', 'Globes',
          'Lanterns', "Objets d'art", 'Picture frames (tabletop)', 'Planters & pots',
          'Sculptural Décor', 'Statues & busts', 'Urns', 'Vases',
          'Accents', 'Other (describe)',
        ],
        // Public standard uses the former member accent rates (Chad, Dec 29 2026).
        nonMember: [85, 140, 195, 250, 305],
        member: [65, 105, 145, 190, 230],
        customer: [50, 75, 125, 300, 600],
        // Chad, Dec 31 2026: only Planters & pots Medium is $150. Other accents stay on the customer row.
        planterMedium: 150,
      },
    },
  },

  // ---------- PAYMENT (Chad's policy, confirmed Nov 14 2026) ----------
  // ---------- DISCOUNT CODES (Chad, Nov 19 2026) ----------
  // Checked on the SERVER only (this table is never sent to the browser). Codes are case-insensitive. To add one, add a row:
  //   code      the text the customer types
  //   type      'percent'        -> `percent` off the moving / service price only. Declared value protection and the
  //                                 over-$50,000 high-value charge are never discounted.
  //             'deliveryCredit' -> up to `amount` dollars off the STANDARD pickup + delivery transport price only. It never touches
  //                                 installation or hanging, stairs or technical carry, oversize / heavy / frame markups, declared value
  //                                 protection, or the 0.75% value charge on pieces over $50,000.
  //   percent / amount   the size of the discount
  //   label     shown to the customer on the discount line (optional)
  //   company   who it was issued to (records only, optional)
  //   expires   'YYYY-MM-DD' (Pacific time), the last day it works (optional; no date = never expires)
  //   active    false switches a code off without deleting it (optional; omitted = active)
  discountCodes: [
    { code: 'JT', type: 'percent', percent: 25, label: 'Discount code JT', company: 'Jones & Terwilliger', active: true },
    // Sample delivery credit. OFF until Chad turns it on.
    { code: 'FREEDELIVERY500', type: 'deliveryCredit', amount: 500, label: 'Delivery credit FREEDELIVERY500', company: '', active: false },
    // TEAM LIVE $1 TEST (Chad t2466u, Dec 3 2026): team-only code. Real Stripe charge of $1; the job goes to the TEST copy
    // of the schedule (lib/schedule isTestOrder), so it never shows as a real job. Set active:false to switch it off.
    { code: 'CADTEAM-K7Q4X9', type: 'teamLive', payAmount: 1, label: 'TEAM LIVE TEST ($1)', company: 'CAD team', active: true, expires: '2027-01-31' },
    // TEAM LIVE FREE TEST (Chad t2481u, Dec 3 2026): every team member, unlimited uses. The order is booked as confirmed with $0 due and
    // never opens Stripe (Stripe cannot charge $0 through Checkout). Rows go to the TEST copy of the schedule, no route slot is held.
    { code: 'CADFREE-R8M2VT', type: 'teamLive', payAmount: 0, label: 'TEAM LIVE TEST (FREE)', company: 'CAD team', active: true, expires: '2027-01-31' },
  ],

  // 14-ft enclosed trailer (Chad): CAD's largest standard vehicle. Paintings, wall art, mirrors, and travel frames
  // always travel upright. Pieces that cannot fit this envelope go to a custom quote; weight is a separate rule.
  trailer: {
    name: '14-foot enclosed trailer',
    interiorHeightIn: 90,
    interiorWidthIn: 81,
    interiorLengthIn: 167, // along the sidewalls (186 in to the v-nose tip)
    doorHeightIn: 86, // rear door opening, about 4 in lower than interior height
    doorWidthIn: 75, // rear door opening (interior width 81 in)
  },

  // Order intake limits.
  intake: {
    // PENDING CHAD'S APPROVAL (Atlas B1, Nov 19): a piece with any side over this many inches is NOT refused; the order becomes a
    // manual-review quote ("Oversized piece: CAD will confirm handling"). 120 in (10 ft) is a starting default, not an approved number.
    // Override without a code change: REVIEW_DIM_IN=<inches>.
    reviewDimIn: Number(process.env.REVIEW_DIM_IN) > 0 ? Number(process.env.REVIEW_DIM_IN) : 120,
  },
  payment: {
    depositThreshold: 3000,
    depositPercent: 50,
    balanceDueLabel: 'at pickup',
    allowInvoice: false,
    methods: ['card', 'us_bank_account'],
    savePaymentMethod: true,
    // Confirm the job as soon as payment is submitted, including ACH.
    // Do not wait for the bank transfer to clear (ACH can take a few days).
    confirmOnSubmit: true,
    // Pay by Zelle (Chad, Nov 25 / Nov 30 2026): the order books at once with Payment Status "Payment Requested".
    // Payee name has no comma. CAD verifies the transfer by hand; the site NEVER marks a Zelle order paid on its own.
    // After 24 h the team is alerted (flagged list); nothing is deleted automatically. For amounts over $750 the slot is
    // held until the job date (clients may need a few days to send the full amount). No public check / cash option, no card surcharge.
    zelle: { enabled: true, payee: 'California Art Delivery LLC', email: 'contact@californiaartdelivery.com', holdHours: Number(process.env.ZELLE_HOLD_HOURS) > 0 ? Number(process.env.ZELLE_HOLD_HOURS) : 24, splitThreshold: 750 },
    // "Pay by bank" is shown first and recommended from this order total up (lower fees for CAD, no card surcharge for anyone).
    bankProminentFrom: 1000,
  },

  // ---------- ROUTES / SCHEDULING ----------
  // One van alternates weeks. Anchor kept: week of Mon Nov 16, 2026 = NorCal week.
  // The Notes/Info route maps do not contradict that phase; they describe the repeating weekly pattern.
  //
  // Monday is LA day BOTH weeks, with opposite directions (Chad, Nov 14, 2026, and the two "South - Mon" maps):
  //   NorCal-week Monday: start at the SoCal hub (Irvine Spectrum / Irvine), head northwest
  //     through LA, then SB late or Fresno very late, overnight just south of Carmel.
  //     The "Mid-day" Anaheim label on that map is crossed out.
  //   SoCal-week Monday: Santa Barbara is saved for the prior Sunday at the end of the
  //     northern run. Monday starts in northwest LA (Malibu, Santa Monica, Beverly Hills)
  //     and heads southeast through LA back to the Irvine hub. Time-of-day labels on
  //     that map are crossed out — direction matters, not a promised morning/afternoon grid.
  //   So LA customers can book Mondays in either week.
  //   A simple Orange County stop is also possible on Monday (the van starts at or
  //   returns to the Irvine hub) but only for 1–2 standard items — not 3 or more.
  //   Larger OC jobs use the regular Thursday of a SoCal week.
  //
  // Midweek of a NorCal week is the north: Tue Carmel/Salinas/Monterey (night in San Jose);
  // Wed Silicon Valley / SF / Marin / Healdsburg / Cupertino; Thu East Bay (if quick) and
  // Sacramento (or Tahoe); Fri East Bay, Napa, SF and SV if quick, based around San Jose;
  // Sat Carmel/Salinas (then drive to SLO or Fresno for Sunday); Sun Central Coast
  // SLO/Pismo → SB or Fresno → SB (or straight to LA if no SB).
  // Midweek of a SoCal week: Tue Coachella Valley, Wed San Diego County, Thu Orange County.
  // SoCal Fri–Sun: no regular stops (OC overflow only; farther out only if a big job).
  // Dedicated trip fee (Chad, Nov 25 2026, t2069u / t2071u / t2073u / t2074u; added driving once, Dec 30 2026). INTERNAL ONLY.
  // The rate, hours, start point, weekend charge and this formula are never shown (no line item; the fee is folded into the price).
  //   1. Extra hours = added driving CAD would not otherwise do. Same-day dedicated pickup and delivery are one loop
  //      (anchor → pickup → delivery → anchor). Different dedicated dates are separate detours. A single dedicated stop is
  //      anchor → stop → anchor. The anchor is that week's home base (San Jose / Gradell Place on NorCal weeks, Irvine Spectrum
  //      on SoCal weeks) or the nearest point on that day's scheduled route when the route is closer.
  //      Drive time on short and regional legs = straight-line km x roadFactor / avgKmh (~45 mph). Long highway legs use
  //      cached road distance at longAvgKmh when the router answers, otherwise straight-line km x longRoadFactor / longAvgKmh.
  //      The two estimates blend between regionalMaxKm and longMinKm so a longer trip never prices as fewer hours.
  //   2. Fee = ratePerHour for the first tierHours, then ratePerHourAfter for each hour beyond; at least minFee.
  //   3. + weekendFee once when any dedicated date is a Saturday or Sunday. Added on top of the normal price; total to nearest $5.
  //   Calibration: Carmel ~3 h = $300; Sacramento ~5 h = $500; a 7 h pool = 5x100 + 2x50 = $600.
  // Dates: any day at least leadTimeDays out (PT), not a holiday / blackout, up to maxDaysOut; Sundays only when allowSundays.
  dedicatedTrip: {
    hubs: [
      { name: 'San Jose (Gradell Place)', region: 'NorCal', ll: [37.337535158949, -121.788186818437] }, // 3446 Gradell Place, San Jose 95148
      { name: 'Irvine', region: 'SoCal', ll: [33.675785760882, -117.765942642737] }, // 6401 Oak Canyon, Irvine 92618
    ],
    useRouteDayStart: true,
    roadFactor: 1.3,
    avgKmh: 72.4,
    longRoadFactor: 1.1,
    longAvgKmh: 100,
    regionalMaxKm: 160,
    longMinKm: 450,
    roundTrip: true,
    roundHoursTo: 0.5,
    ratePerHour: 100,
    tierHours: 5,
    ratePerHourAfter: 50,
    minFee: 50,
    weekendFee: 100,
    roundTo: 5,
    unknownHours: 2,
    leadTimeDays: 2,
    maxDaysOut: 120,
    allowSundays: true,
    // Added driving (Chad, Dec 30 2026): charge only the extra road time CAD would not otherwise drive. Same-day dedicated
    // pickup and delivery are one loop from the day's anchor (route region, or San Jose / Irvine when nothing closer is scheduled).
    // Short and regional hours stay on straight-line km × roadFactor at avgKmh (~45 mph). Long highway legs (Irvine ↔ San Francisco)
    // use cached road routing when it answers, otherwise straight-line km × longRoadFactor at longAvgKmh (~62 mph). Blend between
    // regionalMaxKm and longMinKm. Applied once per driven leg.
    // Week base (Chad, Dec 30 2026): NorCal weeks start from 3446 Gradell Place, San Jose; SoCal weeks from 6401 Oak Canyon, Irvine,
    // unless that day's scheduled route is closer. Route Legend 2027: weeks alternate; 2027 starts south the week of Jan 4.
    // Capacity (t2075u, approximation): a dedicated side needs ceil((round-trip hours + onSiteHours) / hoursPerRow) free job rows
    // on that date in the CAD SCHEDULE (sheet-days capacityLeft, 8 rows = 10 h). When the day before is full and the date already
    // has jobs, one extra row is required (early jobs after a long day). Overnight leg: when the date has no jobs booked yet, the
    // previous day's route regions also count as a starting point (stay over, e.g. Sacramento -> Tahoe).
    onSiteHours: 1,
    hoursPerRow: 1.25,
    useOvernightStart: true,
  },
  scheduling: {
    // Morning window (9-10:30) only on days that already have this many stops (schedule + booked online orders); else Late morning first.
    morningUnlockStops: Number(process.env.MORNING_UNLOCK_STOPS || 5),
    anchorWeekStart: '2026-11-16',
    anchorRegion: 'NorCal',
    leadTimeDays: 2,
    // Samantha, Nov 18 2026 (KB thread 1a1f0399ecb6ebd1): a 10-hour day holds 8 job rows (PU and DEL rows each count).
    // Hard ceiling: the ROUTE CALENDAR capacity column can only LOWER it for a day. At flagAtRows the team gets an alert.
    dailyJobCap: 8,
    flagAtRows: 6,
    // Remote areas: pencil-in, confirmed by the team within 1 business day (never auto-confirmed). Far north has no zone, so no dates are offered.
    remoteZones: ['Sacramento', 'Tahoe', 'SD', 'Coachella'],
    preferredPartners: ['paloma', 'aerena', 'ærena', 'caldwell snyder'],
    // NEED HELPER rules: over 150 lb, any sofa / heavy furniture regardless of weight, installs needing a ladder, stairwell or custom hang
    // (the site has no "Level" question, so these stand in for install Level 2/3 until Samantha defines them).
    helperRules: {
      holdOrders: false, // true: NEED HELPER orders are held for the team (date on hold until a helper is booked). false: only label NEED HELPER on the sheet.
      overLb: 150,
      heavyFurnitureKinds: ['Sofa', 'Loveseat', '2-Piece Sectional', '3-Piece Sectional', '4-Piece Sectional', 'Armoire', 'Buffet / Hutch', 'Credenza / Sideboard', 'Dresser', 'Desk', 'Dining Table', 'Headboard / Bed Frame', 'Storage Trunk / Chest', 'Vanity'],
      installProxy: { hangWhere: ['high', 'stairwell', 'other'], quoteHangKinds: ['Chandelier', 'Sconces'] },
    },
    showDays: 12,
    // Date picker browse range (Chad, Dec 7 2026): nearest dates first, then browse as far out as the schedule goes. No small cap:
    // every route day inside horizonDays (the CAD SCHEDULE tabs run through Dec 2027) is offered, up to browseCount dates.
    horizonDays: 200, // ~6.5 months: the picker shows up to 6; more only slows the page down
    browseCount: 400,
    // En-route stops: places the van passes on a route day, bookable only in set windows and capped per date. They never replace a
    // regular route day, and they need the live sheet to have that route on that date.
    //  thu-eastbay (Chad t2096u): the Sacramento run leaves the East San Jose (Evergreen) hub and drives up through the East Bay
    //    (I-880 / I-680 / I-80). Applies when the sheet route says "East Bay ... en route". Livermore (east on I-580) is off the way.
    //  sat-carmel-south (Chad t2098u): the Saturday Carmel run goes north to south (hub, Carmel, Salinas). South San Jose, Los Gatos,
    //    Saratoga, Gilroy, Santa Cruz, Aptos and Capitola are on the way down. Wednesday stays the regular day where it already is.
    //  wed-eastbay-return (Chad t2098u): on the way back down from Healdsburg on Wednesday, a quick East Bay pickup or drop-off in the
    //    evening. Never a default: offered only when the address has no other route date (or the customer asks for later dates).
    enRoute: {
      maxStopsPerDay: 3,
      rules: [
        { id: 'thu-eastbay', fromRouteText: true, zones: ['EastBay'], offRouteCities: ['livermore'], windows: ['late_morning', 'midday'] },
        { id: 'sat-carmel-south', dow: 6, routePrimary: ['Carmel'], label: 'On the way to Carmel (midday stop)',
          cities: ['los gatos', 'monte sereno', 'saratoga', 'gilroy', 'santa cruz', 'aptos', 'capitola', 'soquel'],
          zips: ['95111', '95118', '95119', '95120', '95123', '95136', '95138', '95139', '95030', '95032', '95033', '95070', '95020', '95021', '95060', '95062', '95065', '95003', '95010', '95073'],
          windows: ['late_morning', 'midday'] },
        { id: 'wed-eastbay-return', dow: 3, routePrimary: ['BayWest'], zones: ['EastBay'], offRouteCities: ['livermore'], label: 'Wed evening, quick stop only',
          windows: ['evening', 'late_evening'], quickStopOnly: true, lastResort: true },
        //  late-day (Chad t2122u): "SB (late afternoon/evening)" on the Monday LA run, or one named overnight stop ("stay the night in
        //    Pismo Beach"): that area is a late-day stop. "stay the night in Central California or Santa Barbara" names no single place.
        { id: 'late-day', fromLateText: true, label: 'Late-day stop', windows: ['late_afternoon', 'early_evening', 'evening'] },
        //  fri-bay-late-quick (Chad t2122u): Friday "SF/Silicon Valley (late & if quick)": a quick San Jose / SF stop in the evening,
        //    offered only as a fallback, exactly like Wednesday evening East Bay (quick stops only, last resort).
        //    Only the places the sheet names: San Francisco and Silicon Valley / the Peninsula (ZIPs 940, 941, 943, 944, 950, 951).
        //    Marin and Sonoma (Healdsburg) share the BayWest area but are not on that Friday leg, so they are never offered then.
        { id: 'fri-bay-late-quick', fromLateQuickText: true, label: 'Evening, quick stop only',
          zipPrefixes: { BayWest: ['940', '941', '943', '944', '950', '951'] },
          windows: ['evening', 'late_evening'], quickStopOnly: true, lastResort: true },
      ],
    },
    // Live sheet data older than this hides every route date (Dot, CAD-ROUTE-REGIONS-001 #1). Matches lib/sheet-days FRESH_MS.
    // Route dates are hidden only when the live SCHEDULE digest is older than this (one missed sync must not blank the site);
    // past liveScheduleWarnAgeMs the server logs a warning so a stuck sync is noticed long before that.
    liveScheduleMaxAgeMs: Number(process.env.LIVE_SCHEDULE_MAX_AGE_MS || 6 * 60 * 60 * 1000),
    liveScheduleWarnAgeMs: Number(process.env.LIVE_SCHEDULE_WARN_AGE_MS || 30 * 60 * 1000),
    rushEnabled: true,
    // No regular route days on federal and major holidays, plus Thanksgiving Friday, Christmas Eve and New Year's Eve.
    // Weekend holidays also block the observed weekday. Extend this list each year (covers bookings out to the end of 2027).
    blackoutDates: [
      // 2026
      '2026-11-26', '2026-11-27', '2026-12-24', '2026-12-25', '2026-12-31',
      // Days the real SCHEDULE 2026 sheet shows as off or re-routed (checked against the sheet Nov 18, 2026). Held closed until
      // Samantha confirms (see lib/sheet-days.js, which also closes any day the live sheet marks off):
      '2026-11-23', '2026-11-24', '2026-11-25', // Thanksgiving week: Newport Beach/Palm Springs, San Diego, "Max drives North"
      '2026-11-30', // "Off day"
      '2026-12-28', '2026-12-29', '2026-12-30', // "Christmas day off"

      // 2027
      '2027-01-01', // New Year's Day
      // 2027-01-18 (MLK) and 2027-02-15 (Presidents' Day): Chad confirmed the routes run (t2180u).
      // SCHEDULE 2027 already lists the usual Monday "LA (all day)/SB (late afternoon/evening)" route those days.
      '2027-03-28', // Easter Sunday
      '2027-05-31', // Memorial Day
      '2027-06-18', '2027-06-19', // Juneteenth (Sat) and observed Fri
      '2027-07-04', '2027-07-05', // Independence Day (Sun) and observed Mon
      '2027-09-06', // Labor Day
      '2027-10-11', // Columbus / Indigenous Peoples' Day
      '2027-11-11', // Veterans Day
      '2027-11-25', '2027-11-26', // Thanksgiving and the Friday after
      '2027-12-24', '2027-12-25', // Christmas Eve and Christmas Day (Sat)
      '2027-12-31', // New Year's Eve (also New Year's Day 2028 observed)
      '2028-01-01', // New Year's Day
    ],
    // Time-of-day guidance (CAD scheduling practice):
    // Routes are built from midday outward. Jobs typically run 10am–evening, with
    // preferred starts 11am–1pm. 8–9am is only used on packed days or for
    // hard-deadline / important clients — never offer or imply 8am availability
    // in the booking UI. Customers may note a before-10am need; we try but
    // cannot promise.
    timePrefs: [
      { value: 'none', label: 'No preference' },
      { value: 'midday', label: 'Midday' },
      { value: 'afternoon', label: 'Afternoon / later in the day' },
    ],
    socalZipMax: 935,
    // Simple OC Monday stop: 1–2 standard items only (not 1–3). Oversize paintings (72"+),
    // oversize wall décor (48"+), and sculpture over 700 lb are not booked as a simple stop.
    // Monday OC stops are NOT offered automatically (Samantha); an order that lands on one goes to team review. Set autoOffer true to bring the old offer back.
    simpleOcMonday: { maxStandardItems: 2, autoOffer: false },
    // Zone ids referenced by the weekly day catalog below.
    // Monday includes 'LA' in BOTH week types so LA customers can book either Monday.
    //
    // routeType (not in the source sheet; inferred from the Notes/Info tab route maps
    // and the day descriptions above):
    //   through     — one-way "through" days (the van keeps going). No flexibility note.
    //   downAndBack — out-and-back or hub-based days, more flexibility to come early
    //                 or on the way back. Shown as a small note when that day is selected.
    // Assumptions: NorCal Mon/Tue/Sat/Sun and SoCal Mon are through (directional runs).
    // NorCal Wed/Thu/Fri are down-and-back / based around San Jose. SoCal Tue Coachella,
    // Wed San Diego, and Thu Orange County (Irvine hub) are down-and-back from the hub.
    // Simple OC Monday stops sit at the hub start or return, so they are downAndBack
    // even though the rest of that Monday is a through LA run.
    // The catalog NEVER opens a date (Dot, CAD-ROUTE-REGIONS-001 #1): customer dates come only from the live CAD SCHEDULE
    // (lib/scheduling.js routeEligibility). The catalog is kept for route type, seeding and ops labels.
    dayCatalog: {
      NorCal: {
        0: { zones: ['Central', 'SB'], conditionalZones: ['LA'], label: 'Central California: SLO/Pismo Beach → Santa Barbara OR Fresno → Santa Barbara', shortLabel: 'Central Coast & Santa Barbara', routeType: 'through' },
        1: { zones: ['LA'], conditionalZones: ['SB', 'Central'], label: 'LA, heading northwest (SB late or Fresno very late)', shortLabel: 'Los Angeles', routeType: 'through',
            simpleStops: [{ zone: 'OC', maxStandardItems: 2, label: 'OC simple stop (1–2 standard items) leaving the Irvine hub, then LA heading northwest', shortLabel: 'OC · simple stop', routeType: 'downAndBack' }] },
        2: { zones: ['Carmel'], label: 'Carmel, Salinas and Monterey Bay (night in San Jose)', shortLabel: 'Monterey Bay & Salinas', routeType: 'through' },
        3: { zones: ['BayWest'], label: 'Silicon Valley → SF → Marin → Healdsburg → San Jose', shortLabel: 'Silicon Valley, SF, Marin & Healdsburg', routeType: 'downAndBack' },
        4: { zones: ['Sacramento'], conditionalZones: ['EastBay'], label: 'Sacramento & surrounding areas (priority) — East Bay only if quick / en route', shortLabel: 'East Bay (morning) & Sacramento area', routeType: 'downAndBack' },
        5: { zones: ['EastBay', 'NapaWine'], conditionalZones: ['BayWest'], label: 'San Jose → East Bay → Napa → SF/Silicon Valley (late & if quick) → San Jose', shortLabel: 'East Bay & Napa', routeType: 'downAndBack' },
        6: { zones: ['Carmel'], conditionalZones: ['Central'], label: 'Carmel / Salinas (then toward SLO or Fresno)', shortLabel: 'Monterey Bay & Salinas', routeType: 'through' },
      },
      SoCal: {
        0: { zones: [], label: 'No regular stops (OC overflow only)', overflow: true },
        1: { zones: ['LA'], label: 'LA, heading southeast toward the Irvine hub', shortLabel: 'LA · heading SE', routeType: 'through',
            simpleStops: [{ zone: 'OC', maxStandardItems: 2, label: 'OC simple stop (1–2 standard items) on the way back to the Irvine hub', shortLabel: 'OC · simple stop', routeType: 'downAndBack' }] },
        2: { zones: ['Coachella'], label: 'Coachella Valley', shortLabel: 'Coachella Valley', routeType: 'downAndBack' },
        3: { zones: ['SD'], label: 'San Diego County', shortLabel: 'San Diego County', routeType: 'downAndBack' },
        4: { zones: ['OC'], label: 'Orange County (Irvine hub)', shortLabel: 'Orange County', routeType: 'downAndBack' },
        5: { zones: [], label: 'No regular stops (OC overflow only)', overflow: true },
        6: { zones: [], label: 'No regular stops (OC overflow only)', overflow: true },
      },
    },
  },
};
