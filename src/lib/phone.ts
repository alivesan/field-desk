/*
 * Phone numbers for player check-in, shared by the HQ import, the public check-in page and
 * the server — plus the other bits of a player's identity (public name, in-game name, id).
 * Node-loadable, no imports.
 *
 * Normalized form = digits only. Indian numbers keep their last 10 digits (so "+91 98200 11111",
 * "098200 11111" and "9820011111" match). Anything else keeps all digits.
 */

export function normalizePhone(input: string): string {
  const digits = String(input ?? '').replace(/\D/g, '');
  if (digits.length > 10 && (digits.startsWith('91') || digits.startsWith('0'))) return digits.slice(-10);
  return digits;
}

/** Something a person could type and we'd accept as a phone number. */
export const isPhone = (input: string) => {
  const n = normalizePhone(input);
  return n.length >= 8 && n.length <= 15;
};

/** "•••• •• 1111" — enough for staff to tell two players apart, not enough to copy the number. */
export const maskPhone = (phone: string) => (phone ? `•••• •• ${phone.slice(-4)}` : '');

/** What the public check-in page may say about a player: first name + last initial. */
export function publicName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}

/** Longest in-game name kept on a player (Player.ign). */
export const MAX_IGN = 40;

/** An in-game name as stored: spaces collapsed and trimmed ('' = none). Length is checked by the caller. */
export const cleanIgn = (raw: string) => String(raw ?? '').replace(/\s+/g, ' ').trim();

/**
 * A stable player id from the phone (or, without one, the name), so re-importing the same list
 * keeps ids — and with them check-ins. FNV-1a, base36, short.
 *
 * `salt` is the campaign's `playerSalt` (HQ and the server only). Admins see player ids and the last 4 digits; without
 * the salt an id made from a number could be hashed back to the full number in a moment, so every number-based id is salted.
 * Without a salt (an admin's phone working out a walk-in before the server does) the id is only a placeholder.
 */
export function playerIdFor(phone: string | undefined, name: string, salt = ''): string {
  if (phone && salt) return saltedId(salt, `t:${normalizePhone(phone)}`);
  return hashId(phone ? `t:${normalizePhone(phone)}` : `n:${name.trim().toLowerCase().replace(/\s+/g, ' ')}`);
}

/** Players sharing one number: an id from the number and the name together (salted like playerIdFor). */
export const sharedPlayerId = (phone: string, name: string, salt = '') => (salt ? saltedId(salt, `s:${normalizePhone(phone)} ${name.trim().toLowerCase()}`) : playerIdFor(undefined, `${phone} ${name}`));

/**
 * A keyed SHA-256 id: without the salt (128 random bits) it can't be worked back to the number, even by someone who knows
 * other players' numbers and ids — unlike a salted FNV, whose 32-bit state after a secret prefix can be brute-forced.
 */
const saltedId = (salt: string, key: string) => `p${sha256Hex(`${salt}\u0000${key}`).slice(0, 15)}`;

/** SHA-256 of a string's UTF-8 bytes, as hex — synchronous, so ids work the same in the browser and on the server. */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const len = ((bytes.length + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(len);
  m.set(bytes);
  m[bytes.length] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(len - 8, Math.floor(bitLen / 2 ** 32));
  dv.setUint32(len - 4, bitLen >>> 0);
  const K = SHA_K;
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < len; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function hashId(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let h2 = 0x01000193;
  for (let i = key.length - 1; i >= 0; i--) {
    h2 ^= key.charCodeAt(i);
    h2 = Math.imul(h2, 0x811c9dc5);
  }
  return `p${(h >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`.slice(0, 16);
}
