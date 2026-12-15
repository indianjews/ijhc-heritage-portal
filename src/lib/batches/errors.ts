/** Postgres / PostgREST "no such table, column or function": a migration (0044, 0045) is not applied yet. */
export function isMigrationMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return ['42P01', '42703', '42883', 'PGRST200', 'PGRST202', 'PGRST204', 'PGRST205'].includes(code ?? '');
}

/** Postgres "insufficient privilege": a SECURITY DEFINER function refused the caller. */
export function isForbidden(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '42501';
}
