/**
 * The My Space banner (0054), as pure functions: which files in
 * public/images/ are landscapes, what each is called, which one an account
 * gets automatically, and — the part that must never be wrong — how dark the
 * museum-palette scrim over a photograph must be for every word on it to
 * reach WCAG 2.0 AA (4.5:1), checked against every sampled pixel.
 */

export type Rgb = readonly [number, number, number];

export interface BannerImage {
  file: string;
  nameEn: string;
  nameHe: string;
}

export interface Scrim {
  /** warm/bright photographs → deep indigo; cool/blue/green ones → deep umber. */
  family: 'indigo' | 'umber';
  color: string;
  alpha: number;
}

/** A pool photograph with its measured scrim. */
export interface PoolImage extends BannerImage { scrim: Scrim }

/**
 * What the banner shows: a photograph under its scrim, or the museum gradient.
 * `file` is the stored choice it came from (a file name, or item:<uuid>);
 * `src` is where the browser loads it (/images/… or the archive's own /api/files).
 */
export type BannerDisplay =
  | { kind: 'image'; file: string; src: string; source: 'preset' | 'archive'; nameEn: string; nameHe: string; scrim: Scrim; automatic: boolean }
  | { kind: 'gradient' };

/** The stored choice: null = automatic, 'none' = no photograph, a file name, or item:<uuid> (0055). */
export type BannerChoice = string | null;

/** A published archive photograph as a banner (0055), resolved and measured on the server. */
export interface ArchiveBanner { itemId: string; title: string; src: string; scrim: Scrim }

const ITEM_CHOICE = /^item:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** The item id of an item:<uuid> choice, or null. Exactly the shape 0055 allows. */
export function archiveItemId(choice: BannerChoice): string | null {
  return choice ? ITEM_CHOICE.exec(choice)?.[1] ?? null : null;
}

export const NO_IMAGE = 'none';
export const SCRIM_COLORS = { indigo: '#1B2A4A', umber: '#2F1708' } as const;
/** The banner's text colours: the name and numbers in white, the labels in the dark-surface gold. */
export const BANNER_TEXT: Rgb[] = [[255, 255, 255], [0xf2, 0xb3, 0x6b]];
export const TARGET_CONTRAST = 4.6; // 4.5 plus a little room for rounding in the browser
const MIN_ALPHA = 0.45;
const MAX_ALPHA = 0.95;

// ── which files are banner photographs ─────────────────────────────────────

const PHOTO_EXT = /\.(jpe?g|png|webp)$/i;
const NOT_A_PHOTO = /(^|[-_.])(favicon|logo|icon|sprite|badge|apple-touch)([-_.]|$)/i;
/** The same shape the database allows (0054): a plain file name, no folders, no "..". */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isSafeFileName(name: string): boolean {
  return name.length <= 128 && SAFE_NAME.test(name) && !name.includes('..');
}

export function isBannerFile(name: string): boolean {
  return isSafeFileName(name) && PHOTO_EXT.test(name) && !NOT_A_PHOTO.test(name);
}

/** Friendly names for the files we know; anything new is named from its file name. */
const KNOWN: Record<string, { en: string; he: string }> = {
  'hero-synagogue.jpg': { en: 'Synagogue', he: 'בית הכנסת' },
  'sea.jpeg': { en: 'Coast', he: 'חוף הים' },
  'village.jpeg': { en: 'Village', he: 'כפר' },
};

export function humanize(file: string): string {
  const words = file.replace(PHOTO_EXT, '').replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words ? words.charAt(0).toLocaleUpperCase() + words.slice(1) : file;
}

export function bannerImage(file: string): BannerImage {
  const known = KNOWN[file];
  const fallback = humanize(file);
  return { file, nameEn: known?.en ?? fallback, nameHe: known?.he ?? fallback };
}

/** The pool: banner photographs only, in a stable order. */
export function bannerPool(files: string[]): BannerImage[] {
  return [...new Set(files.filter(isBannerFile))].sort((a, b) => a.localeCompare(b)).map(bannerImage);
}

export function matchesImageSearch(image: BannerImage, query: string): boolean {
  const q = query.normalize('NFC').trim().toLocaleLowerCase();
  if (!q) return true;
  return [image.file, image.nameEn, image.nameHe].some((value) => value.normalize('NFC').toLocaleLowerCase().includes(q));
}

// ── the automatic pick ─────────────────────────────────────────────────────

/** FNV-1a: small, stable, the same on every server and every refresh. */
export function stableHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function automaticPick<T extends { file: string }>(userId: string, pool: T[]): T | null {
  if (!pool.length) return null;
  const sorted = [...pool].sort((a, b) => a.file.localeCompare(b.file));
  return sorted[stableHash(userId) % sorted.length];
}

/**
 * What to show for a stored choice. A preset file no longer in the pool falls
 * back to the gradient; an archive item (item:<uuid>) shows when `archive` is
 * given — the server passes it only while the item is still published with a
 * picture — and otherwise falls back to the automatic pick. An empty pool
 * with nothing else to show is the gradient.
 */
export function resolveBanner<T extends BannerImage & { scrim: Scrim }>(choice: BannerChoice, userId: string, pool: T[], archive: ArchiveBanner | null = null): BannerDisplay {
  if (choice === NO_IMAGE) return { kind: 'gradient' };
  if (archiveItemId(choice)) {
    if (archive && choice === `item:${archive.itemId}`) {
      return { kind: 'image', file: choice!, src: archive.src, source: 'archive', nameEn: archive.title, nameHe: archive.title, scrim: archive.scrim, automatic: false };
    }
    return resolveBanner(null, userId, pool);
  }
  const chosen = choice ? pool.find((image) => image.file === choice) : undefined;
  const image = chosen ?? (choice ? null : automaticPick(userId, pool));
  if (!image) return { kind: 'gradient' };
  return { kind: 'image', file: image.file, src: `/images/${image.file}`, source: 'preset', nameEn: image.nameEn, nameHe: image.nameHe, scrim: image.scrim, automatic: !chosen };
}

/** One published archive photograph offered in the picker. */
export interface ArchiveImageResult { id: string; title: string; place: string | null; thumb: string }

// ── contrast ───────────────────────────────────────────────────────────────

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function hexToRgb(hex: string): Rgb {
  const value = hex.replace('#', '');
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

/** A colour layer over a pixel, blended the way browsers blend it (in sRGB). */
export function composite(top: Rgb, alpha: number, under: Rgb): Rgb {
  return [0, 1, 2].map((i) => Math.round(alpha * top[i] + (1 - alpha) * under[i])) as unknown as Rgb;
}

/** The lowest contrast any banner text has against any of these pixels under the scrim. */
export function worstContrast(pixels: Rgb[], scrim: Pick<Scrim, 'color' | 'alpha'>): number {
  const top = hexToRgb(scrim.color);
  let worst = Infinity;
  for (const pixel of pixels) {
    const ground = composite(top, scrim.alpha, pixel);
    for (const text of BANNER_TEXT) worst = Math.min(worst, contrast(text, ground));
  }
  return worst;
}

/** Warm (reds, golds, sunlit stone) or cool (blue water and sky, green fields)? */
export function temperature(pixels: Rgb[]): 'warm' | 'cool' {
  if (!pixels.length) return 'warm';
  const mean = [0, 1, 2].map((i) => pixels.reduce((sum, p) => sum + p[i], 0) / pixels.length);
  const [r, g, b] = mean;
  const greenDominant = g > r + 6 && g > b;
  return !greenDominant && r - b > 10 ? 'warm' : 'cool';
}

/**
 * The scrim for a photograph: its family from the photograph's temperature,
 * its opacity the smallest that keeps every banner text colour at
 * TARGET_CONTRAST over every sampled pixel. Never lighter than MIN_ALPHA (so
 * the banner reads as one surface), never more than MAX_ALPHA.
 */
export function scrimFor(pixels: Rgb[]): Scrim {
  return scrimInFamily(pixels, temperature(pixels) === 'warm' ? 'indigo' : 'umber');
}

export function scrimInFamily(pixels: Rgb[], family: Scrim['family']): Scrim {
  const color = SCRIM_COLORS[family];
  const sample = pixels.length ? pixels : [[255, 255, 255] as Rgb];
  for (let step = Math.round(MIN_ALPHA * 100); step <= Math.round(MAX_ALPHA * 100); step += 1) {
    const alpha = step / 100;
    if (worstContrast(sample, { color, alpha }) >= TARGET_CONTRAST) return { family, color, alpha };
  }
  return { family, color, alpha: MAX_ALPHA };
}

/** Before a photograph has been measured: as dark as a pure white photograph would need. */
export const SAFE_SCRIM: Scrim = scrimInFamily([[255, 255, 255]], 'indigo');
