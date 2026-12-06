/** Business details shown across the site. Change them here and they update everywhere. */
export const SITE = {
  url: 'https://anevrensburg.github.io/bike-stand',
  ogImage: 'https://anevrensburg.github.io/bike-stand/images/og-image.jpg',
  email: 'anejvr06@gmail.com',
  /** Shown to visitors. */
  phoneDisplay: '071 547 7921',
  /** International format without "+" or spaces, as wa.me expects. */
  whatsappNumber: '27715477921',
  address: ['Durbanville', 'Cape Town'],
  /** Name used in the footer copyright line. */
  copyrightHolder: 'Bike Stands RSA',
  youtubeId: '-ahN9NmHhCU',
} as const;

export const PRODUCT = {
  name: 'MTB / eMTB bike stand',
  /** Price per stand in rand. */
  price: 3500,
} as const;

/** "R3 500" style price, without cents. */
export const formatRand = (amount: number): string => `R${amount.toLocaleString('en-ZA')}`;

/** Total for a number of stands. */
export const standsTotal = (quantity: number): number => quantity * PRODUCT.price;

/**
 * PayFast "pay now" button. The site has no server, so this is PayFast's simple form redirect:
 * the buyer pays on PayFast and comes back with a reference, then sends the order on WhatsApp.
 * Always check the payment in the PayFast dashboard before handing over or sending stands.
 *
 * `enabled: false` hides PayFast: buyers pay by EFT only (on collection, or after the courier quote).
 *
 * `sandbox: true` uses PayFast's public test merchant (no real money). To go live, replace
 * merchantId and merchantKey with the ones from PayFast → Settings → Integration, set
 * sandbox to false, and leave the PayFast passphrase empty (it would have to be in this file).
 */
export const PAYFAST = {
  /** Switched off on 2026-12-06: EFT only for now. */
  enabled: false,
  sandbox: true,
  merchantId: '10000100',
  merchantKey: '46f0cd694581a',
} as const;
