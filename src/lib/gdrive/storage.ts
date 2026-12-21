import 'server-only';
import { SUPABASE_URL, serviceRoleKey } from '@/lib/env';
import { MAX_FILE_BYTES } from '@/lib/files/validate';

/**
 * Copies a download straight into the private `heritage` bucket, as a stream:
 * the bytes pass through and are never held whole in memory. A file that
 * turns out larger than the archive's limit is cut off and refused.
 */

export class FileTooLarge extends Error { constructor() { super('file_too_large'); } }
export class StorageWriteFailed extends Error {
  constructor(readonly status: number) { super(`storage_write_failed (${status})`); }
}

/** Passes bytes through, and errors the stream once more than `max` have passed. */
export function byteLimit(max: number): TransformStream<Uint8Array, Uint8Array> {
  let total = 0;
  return new TransformStream({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > max) controller.error(new FileTooLarge());
      else controller.enqueue(chunk);
    },
  });
}

export async function streamToStorage(
  path: string,
  body: ReadableStream<Uint8Array>,
  contentType: string,
  fetchImpl: typeof fetch = fetch,
  max = MAX_FILE_BYTES,
  /** Staging copies may be retried onto a partial object; archive paths are always new. */
  upsert = false,
): Promise<void> {
  const limited = body.pipeThrough(byteLimit(max));
  const key = serviceRoleKey();
  let response: Response;
  try {
    response = await fetchImpl(`${SUPABASE_URL}/storage/v1/object/heritage/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, apikey: key, 'content-type': contentType, 'x-upsert': upsert ? 'true' : 'false' },
      body: limited,
      // Node's fetch needs this to send a stream.
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
  } catch (error) {
    if (error instanceof FileTooLarge || (error as { cause?: unknown })?.cause instanceof FileTooLarge) throw new FileTooLarge();
    throw error;
  }
  if (!response.ok) throw new StorageWriteFailed(response.status);
}
