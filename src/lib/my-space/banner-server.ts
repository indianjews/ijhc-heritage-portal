import 'server-only';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { isMigrationMissing } from '@/lib/batches/errors';
import { likeTerm } from '@/lib/items/queries';
import { isPublished } from '@/lib/sharing/engine';
import {
  SAFE_SCRIM, archiveItemId, bannerPool, resolveBanner, scrimFor,
  type ArchiveBanner, type ArchiveImageResult, type BannerChoice, type BannerDisplay, type PoolImage, type Rgb, type Scrim,
} from './banner';

export type { PoolImage } from './banner';

/**
 * The My Space banner on the server (0054): the photographs in
 * public/images/ (read at request time, so a photograph added there appears
 * without code changes — next.config traces the folder into these routes),
 * each measured once with sharp (32 px, every pixel) for its scrim, and the
 * account's stored choice resolved against what is really there.
 */
export const IMAGES_DIR = path.join(process.cwd(), 'public', 'images');

const measured = new Map<string, { mtime: number; scrim: Scrim }>();

async function samplePixels(input: string | Buffer): Promise<Rgb[]> {
  const { data, info } = await sharp(typeof input === 'string' ? path.join(IMAGES_DIR, input) : input)
    .resize(32, 32, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels: Rgb[] = [];
  for (let i = 0; i + 2 < data.length; i += info.channels) pixels.push([data[i], data[i + 1], data[i + 2]]);
  return pixels;
}

async function scrimOf(file: string): Promise<Scrim> {
  try {
    const { mtimeMs } = await stat(path.join(IMAGES_DIR, file));
    const cached = measured.get(file);
    if (cached && cached.mtime === mtimeMs) return cached.scrim;
    const scrim = scrimFor(await samplePixels(file));
    measured.set(file, { mtime: mtimeMs, scrim });
    return scrim;
  } catch (error) {
    // Unreadable: as dark as a white photograph needs, so the words stay legible.
    console.error('[my-space] banner measure', file, error);
    return SAFE_SCRIM;
  }
}

/** Every banner photograph in public/images/, measured. Empty when the folder cannot be read. */
export async function listBannerImages(): Promise<PoolImage[]> {
  let files: string[];
  try {
    files = await readdir(IMAGES_DIR);
  } catch {
    return [];
  }
  const pool = bannerPool(files);
  return Promise.all(pool.map(async (image) => ({ ...image, scrim: await scrimOf(image.file) })));
}

// ── archive photographs (0055) ─────────────────────────────────────────────

type FileRow = { id: string; mime_type: string; preview_path: string | null; storage_path: string; position: number };

/** The first file of an item that can be drawn as a picture: an image, or anything with an image rendition. */
function pictureOf(files: FileRow[] | null | undefined): FileRow | null {
  return [...(files ?? [])].sort((a, b) => a.position - b.position)
    .find((file) => file.mime_type.startsWith('image/') || Boolean(file.preview_path)) ?? null;
}

const pictureSrc = (file: Pick<FileRow, 'id' | 'preview_path'>) => (file.preview_path ? `/api/files/${file.id}?rendition` : `/api/files/${file.id}`);

const archiveScrims = new Map<string, Scrim>();

async function archiveScrim(file: FileRow): Promise<Scrim> {
  const cached = archiveScrims.get(file.id);
  if (cached) return cached;
  try {
    const { data, error } = await createAdminSupabase().storage.from('heritage').download(file.preview_path ?? file.storage_path);
    if (error || !data) throw error ?? new Error('no data');
    const scrim = scrimFor(await samplePixels(Buffer.from(await data.arrayBuffer())));
    if (archiveScrims.size > 500) archiveScrims.clear();
    archiveScrims.set(file.id, scrim);
    return scrim;
  } catch (error) {
    // Unmeasurable: as dark as a white photograph needs, so the words stay legible.
    console.error('[my-space] archive banner measure', file.id, error);
    return SAFE_SCRIM;
  }
}

/**
 * A published archive item with a picture, as a banner — or null when it is
 * not (any more): pending, rejected, restricted, uncatalogued, binned, gone,
 * or with no picture. Checked every time; the browser is never trusted.
 */
export async function readArchiveBanner(itemId: string): Promise<ArchiveBanner | null> {
  const { data, error } = await createAdminSupabase().from('items')
    .select('id, title, status, access, category, deleted_at, item_files(id, mime_type, preview_path, storage_path, position)')
    .eq('id', itemId).maybeSingle();
  if (error) throw error;
  if (!data || !isPublished(data as Parameters<typeof isPublished>[0])) return null;
  const file = pictureOf((data as { item_files: FileRow[] }).item_files);
  if (!file) return null;
  return { itemId: data.id as string, title: data.title as string, src: pictureSrc(file), scrim: await archiveScrim(file) };
}

/** What a stored choice draws now: presets from the pool, archive items checked and measured. */
export async function resolveChoice(choice: BannerChoice, userId: string, pool: PoolImage[]): Promise<BannerDisplay> {
  const itemId = archiveItemId(choice);
  const archive = itemId ? await readArchiveBanner(itemId).catch(() => null) : null;
  return resolveBanner(choice, userId, pool, archive);
}

/**
 * The public archive's photographs matching a search, for the banner picker:
 * published items only (accepted, public, catalogued, not binned) with a
 * picture. The words are matched in every stored language — the record's own
 * title, place and description, their translations (item_translations, never
 * transcripts), an exact tag, and tags whose translated label matches
 * (keyword_translations) — so a Hebrew search finds an item titled in English
 * and the other way round. Each title comes back in `lang` when a translation
 * exists. At most `limit`.
 */
export async function searchArchiveImages(query: string, limit = 24, lang = 'en'): Promise<ArchiveImageResult[]> {
  const words = query.replace(/[,()"*\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (words.length < 2) return [];
  const term = likeTerm(words);
  const db = createAdminSupabase();
  const columns = 'id, title, origin_place, created_at, item_files(id, mime_type, preview_path, storage_path, position)';
  // Published, exactly as the portal means it.
  const base = () => db.from('items').select(columns)
    .eq('status', 'accepted').eq('access', 'public').not('category', 'is', null).is('deleted_at', null);

  const [translated, labelled] = await Promise.all([
    db.from('item_translations').select('item_id').in('field', ['title', 'description', 'origin_place', 'period'])
      .ilike('value', `%${term}%`).limit(500),
    db.from('keyword_translations').select('keywords(term)').ilike('label', `%${term}%`).limit(200),
  ]);
  if (translated.error) throw translated.error;
  if (labelled.error) throw labelled.error;
  const translatedIds = [...new Set((translated.data ?? []).map((row) => row.item_id as string))].slice(0, 200);
  const translatedTerms = [...new Set(((labelled.data ?? []) as unknown as { keywords: { term: string } | null }[])
    .map((row) => row.keywords?.term).filter((t): t is string => Boolean(t)))].slice(0, 100);

  const queries = [
    base().contains('keywords', [words]).order('created_at', { ascending: false }).limit(limit * 3),
    base().or(`title.ilike.%${term}%,origin_place.ilike.%${term}%,description.ilike.%${term}%`)
      .order('created_at', { ascending: false }).limit(limit * 3),
    ...(translatedIds.length ? [base().in('id', translatedIds).order('created_at', { ascending: false }).limit(limit * 3)] : []),
    ...(translatedTerms.length ? [base().overlaps('keywords', translatedTerms).order('created_at', { ascending: false }).limit(limit * 3)] : []),
  ];
  const answers = await Promise.all(queries);
  for (const answer of answers) if (answer.error) throw answer.error;

  const seen = new Set<string>();
  const results: ArchiveImageResult[] = [];
  for (const row of answers.flatMap((answer) => answer.data ?? []) as { id: string; title: string; origin_place: string | null; item_files: FileRow[] }[]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const file = pictureOf(row.item_files);
    if (!file) continue;
    results.push({ id: row.id, title: row.title, place: row.origin_place, thumb: `${pictureSrc(file)}${file.preview_path ? '&' : '?'}thumb` });
    if (results.length >= limit) break;
  }
  return localiseTitles(results, lang);
}

/** The reader's language for each result's title and place, where a translation exists (else the record's own). */
async function localiseTitles(results: ArchiveImageResult[], lang: string): Promise<ArchiveImageResult[]> {
  if (!results.length || lang === 'en') return results;
  try {
    const { data, error } = await createAdminSupabase().from('item_translations').select('item_id, field, value')
      .eq('lang', lang).in('field', ['title', 'origin_place']).in('item_id', results.map((result) => result.id));
    if (error) throw error;
    const byItem = new Map<string, Record<string, string>>();
    for (const row of (data ?? []) as { item_id: string; field: string; value: string }[]) {
      byItem.set(row.item_id, { ...byItem.get(row.item_id), [row.field]: row.value });
    }
    return results.map((result) => {
      const local = byItem.get(result.id);
      return local ? { ...result, title: local.title || result.title, place: local.origin_place || result.place } : result;
    });
  } catch (error) {
    console.error('[my-space] localise titles', error);
    return results;
  }
}

export interface MyBanner {
  choice: BannerChoice;
  display: BannerDisplay;
  pool: PoolImage[];
  /** False before 0054: the picker is then hidden and the automatic pick shown. */
  editable: boolean;
}

/** The banner for this account: its stored choice (if 0054 is there), resolved against the pool. */
export async function loadMyBanner(profile: { id: string; my_space_banner_image?: string | null }): Promise<MyBanner> {
  const pool = await listBannerImages();
  const editable = profile.my_space_banner_image !== undefined;
  const choice = profile.my_space_banner_image ?? null;
  return { choice, display: await resolveChoice(choice, profile.id, pool), pool, editable };
}

/** 'saved', or 'migration_required' before 0054 (or, for item:<uuid>, before 0055). Only this column, only this row. */
export async function saveBannerChoice(profileId: string, choice: BannerChoice): Promise<'saved' | 'migration_required' | 'not_found'> {
  const { data, error } = await createAdminSupabase().from('profiles')
    .update({ my_space_banner_image: choice }).eq('id', profileId).select('id');
  if (error) {
    // 23514: an item:<uuid> refused by 0054's constraint, i.e. 0055 not applied yet.
    if (isMigrationMissing(error) || (error as { code?: string }).code === '23514') return 'migration_required';
    throw error;
  }
  return data?.length ? 'saved' : 'not_found';
}
