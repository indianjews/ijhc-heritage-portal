import 'server-only';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { isMigrationMissing } from '@/lib/batches/errors';
import {
  SAFE_SCRIM, bannerPool, resolveBanner, scrimFor,
  type BannerChoice, type BannerDisplay, type PoolImage, type Rgb, type Scrim,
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

async function samplePixels(file: string): Promise<Rgb[]> {
  const { data, info } = await sharp(path.join(IMAGES_DIR, file))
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
  return { choice, display: resolveBanner(choice, profile.id, pool), pool, editable };
}

/** 'saved', or 'migration_required' before 0054. Only this column, only this row. */
export async function saveBannerChoice(profileId: string, choice: BannerChoice): Promise<'saved' | 'migration_required' | 'not_found'> {
  const { data, error } = await createAdminSupabase().from('profiles')
    .update({ my_space_banner_image: choice }).eq('id', profileId).select('id');
  if (error) {
    if (isMigrationMissing(error)) return 'migration_required';
    throw error;
  }
  return data?.length ? 'saved' : 'not_found';
}
