/** Postgres / PostgREST "no such table or column": migration 0044 is not applied yet. */
export function isMigrationMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '42P01' || code === '42703' || code === 'PGRST200' || code === 'PGRST204' || code === 'PGRST205';
}
