// Original low-poly airport retail fixtures for SFO's duty-free, luxury, apparel, beauty, book
// and travel-market concessions (what Polyfork has no dedicated airport retail models of).
// Every model sits flush on y = 0, centered on x = 0 and z = 0, facing +z toward the shopper,
// and sized within 1.90 × 1.88 × 0.64 m so it fits both wall shelves and double-sided gondolas
// at full 1:1 scale without encroaching on any aisle.

import { ModelKit } from './kit.ts';
import type { OriginalSpec } from './trains.ts';

/** Duty-free wine, spirits & liquor gondola: dark walnut frame, brass trim, backlit cream header, rows of bottles. */
function spiritsGondola(): ModelKit {
  const k = new ModelKit();
  const walnut = k.colour('walnut', 0x3b271c);
  const darkWood = k.colour('darkWood', 0x261811);
  const brass = k.colour('brass', 0xc8a24c);
  const header = k.colour('header', 0xf0e4c8);
  const amber = k.colour('amber', 0xc97b24);
  const emerald = k.colour('emerald', 0x265e38);
  const ruby = k.colour('ruby', 0x7c1f2c);
  const sapphire = k.colour('sapphire', 0x2a578a);
  const crystal = k.colour('crystal', 0xd8e4ea);
  const goldCap = k.colour('goldCap', 0xdfb958);
  const label = k.colour('label', 0xf2ebd9);

  // Plinth, central spine, end gables, brass uprights, backlit header.
  k.box(0, darkWood, [-0.95, 0, -0.32], [0.95, 0.14, 0.32]);
  k.box(0, walnut, [-0.92, 0.14, -0.04], [0.92, 1.66, 0.04]);
  for (const sx of [-0.95, 0.91]) k.box(0, walnut, [sx, 0.14, -0.30], [sx + 0.04, 1.86, 0.30]);
  for (const x of [-0.93, 0, 0.93]) k.box(0, brass, [x - 0.015, 0.14, -0.31], [x + 0.015, 1.86, 0.31]);
  k.box(0, [header, walnut, walnut], [-0.94, 1.66, -0.28], [0.94, 1.86, 0.28]);
  k.box(0, brass, [-0.95, 1.85, -0.29], [0.95, 1.88, 0.29]);

  // Four tiers of shelving on both sides (+z and -z) stocked with varied liquor & wine bottles.
  const tiers = [0.14, 0.52, 0.90, 1.28];
  const bottles = [emerald, amber, sapphire, ruby, crystal, amber, emerald, ruby, sapphire];
  for (let t = 0; t < tiers.length; t += 1) {
    const y = tiers[t];
    k.box(0, [brass, walnut, darkWood], [-0.91, y, -0.30], [0.91, y + 0.03, 0.30]);
    for (const side of [-1, 1]) {
      const z = side * 0.175;
      for (let i = 0; i < 7; i += 1) {
        const x = -0.75 + i * 0.25;
        const col = bottles[(i + t * 3 + (side > 0 ? 0 : 2)) % bottles.length];
        const h = 0.23 + ((i * 5 + t * 7) % 3) * 0.035;
        const r = 0.046 + ((i + t) % 2) * 0.008;
        // Bottle body, neck and metallic foil cap.
        k.cylinder(0, col, [x, y + 0.03, z], [x, y + 0.03 + h * 0.66, z], r, 5);
        k.cylinder(0, col, [x, y + 0.03 + h * 0.66, z], [x, y + 0.03 + h * 0.91, z], r * 0.44, 5);
        k.box(0, goldCap, [x - r * 0.44, y + 0.03 + h * 0.91, z - r * 0.44], [x + r * 0.44, y + 0.03 + h, z + r * 0.44]);
        // Front label band facing the aisle.
        k.box(0, label, [x - r * 0.78, y + 0.075, z + side * r * 0.72], [x + r * 0.78, y + 0.075 + h * 0.34, z + side * (r + 0.008)]);
      }
    }
  }
  return k;
}

/** Low-profile luxury glass vitrine: obsidian plinth, champagne gold frame, watches, handbags & scarves. */
function luxuryVitrine(): ModelKit {
  const k = new ModelKit();
  const obsidian = k.colour('obsidian', 0x1f2228);
  const slate = k.colour('slate', 0x353a44);
  const gold = k.colour('gold', 0xd6b468);
  const velvet = k.colour('velvet', 0xece6da);
  const glassFrame = k.colour('glassFrame', 0x9ab4c2);
  const cognac = k.colour('cognac', 0x9b5526);
  const burgundy = k.colour('burgundy', 0x6e1f2d);
  const cream = k.colour('cream', 0xf3ece0);
  const navy = k.colour('navy', 0x22385c);
  const scarf = k.colour('scarf', 0xc97b54);

  // Sleek counter cabinet with recessed kickplate and champagne-gold trim.
  k.box(0, obsidian, [-0.88, 0, -0.28], [0.88, 0.08, 0.28]);
  k.box(0, [obsidian, velvet, obsidian], [-0.92, 0.08, -0.31], [0.92, 0.78, 0.31]);
  k.box(0, gold, [-0.925, 0.75, -0.315], [0.925, 0.785, 0.315]);

  // Showcase upper frame posts and perimeter top rails (open top keeps merchandise visible from overhead views).
  for (const sx of [-0.91, 0.89]) {
    for (const sz of [-0.30, 0.28]) {
      k.box(0, gold, [sx, 0.78, sz], [sx + 0.02, 1.24, sz + 0.02]);
    }
  }
  for (const sz of [-0.31, 0.29]) k.box(0, gold, [-0.92, 1.215, sz], [0.92, 1.245, sz + 0.02]);
  for (const sx of [-0.92, 0.90]) k.box(0, glassFrame, [sx, 1.215, -0.29], [sx + 0.02, 1.245, 0.29]);

  // Display risers, leather handbags, folded scarves and watch stands inside the showcase.
  const bags = [cognac, burgundy, cream, navy];
  for (let i = 0; i < 4; i += 1) {
    const x = -0.66 + i * 0.44;
    const riserH = i % 2 === 0 ? 0.08 : 0.14;
    k.box(0, slate, [x - 0.15, 0.78, -0.18], [x + 0.15, 0.78 + riserH, 0.18]);
    // Structured luxury handbag or watch box.
    const y0 = 0.78 + riserH;
    const col = bags[i];
    if (i === 1 || i === 2) {
      // Structured handbag with brass clasp & handle.
      k.box(0, col, [x - 0.11, y0, -0.07], [x + 0.11, y0 + 0.17, 0.07]);
      k.box(0, gold, [x - 0.025, y0 + 0.09, 0.065], [x + 0.025, y0 + 0.12, 0.08]);
      k.box(0, col, [x - 0.07, y0 + 0.17, -0.015], [x - 0.05, y0 + 0.23, 0.015]);
      k.box(0, col, [x + 0.05, y0 + 0.17, -0.015], [x + 0.07, y0 + 0.23, 0.015]);
      k.box(0, col, [x - 0.07, y0 + 0.22, -0.015], [x + 0.07, y0 + 0.24, 0.015]);
    } else {
      // Twin watch & jewelry pedestals with folded silk scarf beside.
      k.cylinder(0, obsidian, [x - 0.07, y0, 0.04], [x - 0.07, y0 + 0.14, 0.04], 0.032, 6);
      k.cylinder(0, gold, [x - 0.07, y0 + 0.14, 0.04], [x - 0.07, y0 + 0.165, 0.04], 0.038, 6);
      k.cylinder(0, obsidian, [x + 0.07, y0, -0.04], [x + 0.07, y0 + 0.11, -0.04], 0.032, 6);
      k.cylinder(0, cream, [x + 0.07, y0 + 0.11, -0.04], [x + 0.07, y0 + 0.135, -0.04], 0.038, 6);
      k.box(0, scarf, [x - 0.11, y0, -0.14], [x + 0.04, y0 + 0.035, -0.02]);
    }
  }
  return k;
}

/** Boutique apparel & travel-tote rack: limestone plinth, brushed-chrome rail, hanging garments & shoes/bags below. */
function apparelRack(): ModelKit {
  const k = new ModelKit();
  const stone = k.colour('stone', 0xdcd6ca);
  const stoneSide = k.colour('stoneSide', 0xc2bbb0);
  const chrome = k.colour('chrome', 0xb8c0c8);
  const charcoal = k.colour('charcoal', 0x32373e);
  const camel = k.colour('camel', 0xb88b58);
  const navy = k.colour('navy', 0x253d5e);
  const sage = k.colour('sage', 0x5c7a64);
  const terracotta = k.colour('terracotta', 0xb4523a);
  const ivory = k.colour('ivory', 0xeee9df);
  const leather = k.colour('leather', 0x6b3e24);

  // Lower stone display plinth & metallic hang-rail frame.
  k.box(0, [stoneSide, stone, stoneSide], [-0.93, 0, -0.32], [0.93, 0.24, 0.32]);
  for (const x of [-0.88, 0.88]) {
    k.cylinder(0, chrome, [x, 0.24, 0], [x, 1.62, 0], 0.024, 6);
    k.box(0, chrome, [x - 0.025, 1.56, -0.20], [x + 0.025, 1.60, 0.20]);
  }
  // Twin hanging bars (+z and -z) and narrow top feature shelf so hanging garments show from above.
  for (const sz of [-0.20, 0.20]) k.cylinder(0, chrome, [-0.88, 1.58, sz], [0.88, 1.58, sz], 0.018, 6);
  k.box(0, [stoneSide, stone, stoneSide], [-0.88, 1.62, -0.14], [0.88, 1.66, 0.14]);

  // Hanging garments along both rails in curated boutique colours.
  const clothes = [navy, camel, ivory, charcoal, terracotta, sage, navy, ivory, camel, charcoal];
  for (const side of [-1, 1]) {
    const z = side * 0.18;
    for (let i = 0; i < 10; i += 1) {
      const x = -0.74 + i * 0.164;
      const col = clothes[(i + (side > 0 ? 0 : 4)) % clothes.length];
      const drop = 0.62 + ((i * 3 + (side > 0 ? 1 : 0)) % 3) * 0.10;
      // Hanger hook + garment torso hanging cleanly over the plinth.
      k.box(0, chrome, [x - 0.01, 1.50, z - 0.01], [x + 0.01, 1.58, z + 0.01]);
      k.box(0, col, [x - 0.055, 1.50 - drop, z - 0.11], [x + 0.055, 1.50, z + 0.11]);
    }
  }
  // Folded sweaters & travel totes resting on the lower stone plinth and top shelf.
  for (let i = 0; i < 4; i += 1) {
    const x = -0.64 + i * 0.42;
    k.box(0, i % 2 === 0 ? leather : navy, [x - 0.11, 0.24, 0.10], [x + 0.11, 0.48, 0.27]);
    k.box(0, i % 2 === 0 ? camel : charcoal, [x - 0.11, 0.24, -0.27], [x + 0.11, 0.45, -0.10]);
    k.box(0, clothes[i * 2], [x - 0.13, 1.66, -0.14], [x + 0.13, 1.74, 0.14]);
  }
  return k;
}

/** Cosmetics & fragrance tester bar: bright ivory lacquer, rose-gold trim, angled mirrors, pastel bottles & lipsticks. */
function beautyBar(): ModelKit {
  const k = new ModelKit();
  const ivory = k.colour('ivory', 0xf4f0ea);
  const marble = k.colour('marble', 0xe5dfd6);
  const roseGold = k.colour('roseGold', 0xd8a08a);
  const mirror = k.colour('mirror', 0xc9dce6);
  const blush = k.colour('blush', 0xe2989e);
  const crimson = k.colour('crimson', 0xb6283e);
  const teal = k.colour('teal', 0x5aa8a6);
  const amber = k.colour('amber', 0xdca452);
  const plum = k.colour('plum', 0x6a3c6e);
  const charcoal = k.colour('charcoal', 0x2b2c32);

  // Glossy white counter body with marble kickplate and rose-gold trim.
  k.box(0, marble, [-0.88, 0, -0.28], [0.88, 0.10, 0.28]);
  k.box(0, [ivory, marble, ivory], [-0.92, 0.10, -0.32], [0.92, 0.84, 0.32]);
  k.box(0, roseGold, [-0.925, 0.81, -0.325], [0.925, 0.845, 0.325]);

  // Central cosmetic riser & twin framed vanity mirrors on both sides.
  k.box(0, ivory, [-0.86, 0.84, -0.05], [0.86, 1.46, 0.05]);
  k.box(0, roseGold, [-0.87, 1.44, -0.06], [0.87, 1.48, 0.06]);
  for (const x of [-0.45, 0.45]) {
    for (const side of [-1, 1]) {
      k.box(0, roseGold, [x - 0.28, 1.00, side * 0.045], [x + 0.28, 1.40, side * 0.065]);
      k.box(0, mirror, [x - 0.24, 1.04, side * 0.055], [x + 0.24, 1.36, side * 0.072]);
    }
  }

  // Stepped tester trays with colourful perfume flacons, lipstick tubes and cream jars on both sides.
  const accents = [blush, crimson, teal, amber, plum, blush, amber, teal];
  for (const side of [-1, 1]) {
    k.box(0, charcoal, [-0.84, 0.84, side * 0.08], [0.84, 0.90, side * 0.26]);
    for (let i = 0; i < 8; i += 1) {
      const x = -0.70 + i * 0.20;
      const col = accents[(i + (side > 0 ? 0 : 3)) % accents.length];
      if (i % 2 === 0) {
        // Perfume bottle + rose-gold cap.
        k.box(0, col, [x - 0.045, 0.90, side * 0.12], [x + 0.045, 1.05, side * 0.22]);
        k.cylinder(0, roseGold, [x, 1.05, side * 0.17], [x, 1.10, side * 0.17], 0.022, 6);
      } else {
        // Skincare jar & lipstick bullet pair.
        k.cylinder(0, ivory, [x - 0.03, 0.90, side * 0.18], [x - 0.03, 0.98, side * 0.18], 0.035, 6);
        k.cylinder(0, roseGold, [x - 0.03, 0.98, side * 0.18], [x - 0.03, 1.005, side * 0.18], 0.036, 6);
        k.cylinder(0, charcoal, [x + 0.04, 0.90, side * 0.15], [x + 0.04, 0.96, side * 0.15], 0.016, 6);
        k.cylinder(0, col, [x + 0.04, 0.96, side * 0.15], [x + 0.04, 1.01, side * 0.15], 0.013, 6);
      }
    }
  }
  return k;
}

/** Bookstore & magazine island gondola: warm natural oak, slate header, colourful vertical spines & face-out covers. */
function bookGondola(): ModelKit {
  const k = new ModelKit();
  const oak = k.colour('oak', 0xc89a64);
  const darkOak = k.colour('darkOak', 0x996d3f);
  const slate = k.colour('slate', 0x2f3b49);
  const covers = [
    k.colour('bookRed', 0xb83834),
    k.colour('bookTeal', 0x2c7880),
    k.colour('bookOchre', 0xd89f34),
    k.colour('bookNavy', 0x243e6c),
    k.colour('bookForest', 0x346b48),
    k.colour('bookCream', 0xece5d4),
    k.colour('bookPlum', 0x6e3866),
  ];

  // Oak base, central divider, solid end panels, narrow slate sign header with face-out top table.
  k.box(0, darkOak, [-0.95, 0, -0.32], [0.95, 0.12, 0.32]);
  k.box(0, darkOak, [-0.92, 0.12, -0.03], [0.92, 1.44, 0.03]);
  for (const sx of [-0.95, 0.91]) k.box(0, oak, [sx, 0.12, -0.31], [sx + 0.04, 1.48, 0.31]);
  k.box(0, [darkOak, oak, darkOak], [-0.91, 1.42, -0.28], [0.91, 1.45, 0.28]);
  k.box(0, slate, [-0.72, 1.45, -0.04], [0.72, 1.58, 0.04]);
  for (let i = 0; i < 6; i += 1) {
    const x = -0.78 + i * 0.28;
    k.box(0, covers[i % covers.length], [x, 1.45, 0.08], [x + 0.19, 1.51 + (i % 2) * 0.03, 0.24]);
    k.box(0, covers[(i + 3) % covers.length], [x, 1.45, -0.24], [x + 0.19, 1.50 + ((i + 1) % 2) * 0.03, -0.08]);
  }

  // Three double-sided shelves packed with books and face-out bestsellers.
  const tiers = [0.12, 0.54, 0.98];
  for (let t = 0; t < tiers.length; t += 1) {
    const y = tiers[t];
    k.box(0, [darkOak, oak, darkOak], [-0.91, y, -0.30], [0.91, y + 0.03, 0.30]);
    for (const side of [-1, 1]) {
      // Face-out featured hardcover in the middle of each shelf, flanked by vertical book blocks.
      const z0 = side > 0 ? 0.05 : -0.26;
      const z1 = side > 0 ? 0.26 : -0.05;
      for (let i = 0; i < 12; i += 1) {
        const x = -0.84 + i * 0.145;
        const col = covers[(i * 3 + t * 2 + (side > 0 ? 0 : 3)) % covers.length];
        if (i === 5 || i === 6) {
          // Face-out featured hardcover display.
          if (i === 5) {
            k.box(0, col, [x, y + 0.03, side > 0 ? 0.14 : -0.22], [x + 0.24, y + 0.33, side > 0 ? 0.22 : -0.14]);
          }
          continue;
        }
        const h = 0.21 + ((i * 5 + t * 3) % 4) * 0.032;
        k.box(0, col, [x, y + 0.03, z0], [x + 0.125, y + 0.03 + h, z1]);
      }
    }
  }
  return k;
}

/** Travel-essentials & snack market gondola: charcoal steel frame, natural birch sides, teal header, snacks & travel gear. */
function marketGondola(): ModelKit {
  const k = new ModelKit();
  const charcoal = k.colour('charcoal', 0x333942);
  const birch = k.colour('birch', 0xdec8a4);
  const teal = k.colour('teal', 0x2a7f86);
  const ivory = k.colour('ivory', 0xf0ece2);
  const packs = [
    k.colour('packYellow', 0xe2b636),
    k.colour('packCoral', 0xd6543c),
    k.colour('packGreen', 0x4a9458),
    k.colour('packBlue', 0x3574b6),
    k.colour('packWhite', 0xedf0f2),
    k.colour('packOrange', 0xdf7b2c),
  ];

  // Charcoal plinth, central pegboard spine, birch end panels, teal header bar.
  k.box(0, charcoal, [-0.95, 0, -0.32], [0.95, 0.12, 0.32]);
  k.box(0, charcoal, [-0.92, 0.12, -0.03], [0.92, 1.56, 0.03]);
  for (const sx of [-0.95, 0.91]) k.box(0, birch, [sx, 0.12, -0.30], [sx + 0.04, 1.66, 0.30]);
  k.box(0, [teal, charcoal, charcoal], [-0.95, 1.56, -0.24], [0.95, 1.72, 0.24]);
  k.box(0, ivory, [-0.82, 1.60, -0.246], [0.82, 1.68, 0.246]);

  // Four tiers stocked with snack bags, beverage bottles, and travel-essential cartons.
  const tiers = [0.12, 0.48, 0.84, 1.20];
  for (let t = 0; t < tiers.length; t += 1) {
    const y = tiers[t];
    k.box(0, [ivory, charcoal, charcoal], [-0.91, y, -0.30], [0.91, y + 0.028, 0.30]);
    for (const side of [-1, 1]) {
      const z0 = side > 0 ? 0.06 : -0.27;
      const z1 = side > 0 ? 0.27 : -0.06;
      for (let i = 0; i < 8; i += 1) {
        const x = -0.84 + i * 0.215;
        const col = packs[(i * 2 + t * 3 + (side > 0 ? 0 : 1)) % packs.length];
        if (t === 0 && i % 2 === 0) {
          // Bottled drinks / travel mugs on lower shelf.
          k.cylinder(0, col, [x + 0.05, y + 0.028, side * 0.17], [x + 0.05, y + 0.27, side * 0.17], 0.042, 6);
          k.cylinder(0, packs[(i + 1) % packs.length], [x + 0.15, y + 0.028, side * 0.17], [x + 0.15, y + 0.25, side * 0.17], 0.042, 6);
        } else {
          // Varied snack pouches and travel cartons.
          const h = 0.18 + ((i + t * 2) % 3) * 0.04;
          k.box(0, col, [x + 0.01, y + 0.028, z0], [x + 0.18, y + 0.028 + h, z1]);
        }
      }
    }
  }
  return k;
}

export const RETAIL_MODELS: OriginalSpec[] = [
  { id: 'retail-spirits-gondola', name: 'Duty-Free Wine & Spirits Gondola', category: 'prop', build: spiritsGondola },
  { id: 'retail-luxury-vitrine', name: 'Luxury Boutique Vitrine', category: 'prop', build: luxuryVitrine },
  { id: 'retail-apparel-rack', name: 'Boutique Apparel & Luggage Rack', category: 'prop', build: apparelRack },
  { id: 'retail-beauty-bar', name: 'Cosmetics & Fragrance Tester Bar', category: 'prop', build: beautyBar },
  { id: 'retail-book-gondola', name: 'Bookstore & Travel Press Gondola', category: 'prop', build: bookGondola },
  { id: 'retail-market-gondola', name: 'Airport Market & Essentials Gondola', category: 'prop', build: marketGondola },
];
