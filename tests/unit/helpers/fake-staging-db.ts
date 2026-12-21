/**
 * An in-memory stand-in for the Supabase client, enough for the staging
 * drafts' server code: tables with the PostgREST filters it uses (eq, in, lt,
 * or, order, range, limit, maybeSingle, single, count/head), insert / update /
 * delete with `.select()`, the staging_save_draft RPC (with its version check),
 * and the `heritage` bucket's Storage calls. No network.
 */

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

/** The column defaults Postgres would fill in (0051). */
const DEFAULTS: Record<string, Row> = {
  staging_drafts: { status: 'draft', version: 1, metadata: {}, drive_skipped: [], published_batch_id: null, updated_at: '2026-12-21T09:00:00Z' },
  staging_folders: { note_text: null, category: null, tags: [], excluded: false },
  staging_items: { note_text: null, category: null, tags: [], excluded: false, published_item_id: null, publish_status: null },
  staging_files: { copy_status: 'pending', copy_attempts: 0, copy_error: null },
};

export interface FakeDb {
  tables: Record<string, Row[]>;
  objects: Map<string, number>;
  calls: { rpc: Record<string, unknown>[] };
  client: () => unknown;
  /** The user the session client acts as (auth.uid() in the RPC). */
  uid: string | null;
}

/** "a.is.null,b.eq.x,and(c.eq.y,d.lt.z)" → a predicate. */
function parseOr(expression: string): Filter {
  const conditions = splitTop(expression).map((part): Filter => {
    if (part.startsWith('and(')) {
      const subs = splitTop(part.slice(4, -1)).map(single);
      return (row) => subs.every((f) => f(row));
    }
    return single(part);
  });
  return (row) => conditions.some((f) => f(row));
}

function splitTop(expression: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of expression) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

function single(part: string): Filter {
  const [column, op, ...rest] = part.split('.');
  const value = rest.join('.');
  if (op === 'is' && value === 'null') return (row) => row[column] === null || row[column] === undefined;
  if (op === 'eq') return (row) => String(row[column] ?? '') === value && (value !== '' || row[column] === '');
  if (op === 'lt') return (row) => typeof row[column] === 'string' && (row[column] as string) < value;
  throw new Error(`fake db: unsupported or() part ${part}`);
}

export function createFakeDb(seed: Record<string, Row[]> = {}): FakeDb {
  const db: FakeDb = {
    tables: { staging_drafts: [], staging_folders: [], staging_items: [], staging_files: [], archive_batches: [], profiles: [], ...seed },
    objects: new Map(),
    calls: { rpc: [] },
    uid: null,
    client: () => client,
  };

  function from(name: string) {
    db.tables[name] ??= [];
    const filters: Filter[] = [];
    let mode: 'select' | 'update' | 'insert' | 'delete' = 'select';
    let patch: Row | null = null;
    let inserted: Row[] = [];
    let returning = false;
    let head = false;
    let single: 'none' | 'maybe' | 'one' = 'none';
    let range: [number, number] | null = null;
    let limit = Infinity;
    const sorts: { key: string; ascending: boolean }[] = [];
    const chain: Record<string, unknown> = {
      select(_columns?: string, options?: { head?: boolean; count?: string }) {
        if (mode === 'select') head = Boolean(options?.head); else returning = true;
        return chain;
      },
      insert(rows: Row | Row[]) { mode = 'insert'; inserted = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ id: crypto.randomUUID(), ...(DEFAULTS[name] ?? {}), ...r })); return chain; },
      update(values: Row) { mode = 'update'; patch = values; return chain; },
      delete() { mode = 'delete'; return chain; },
      eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return chain; },
      in(k: string, vs: unknown[]) { filters.push((r) => vs.includes(r[k])); return chain; },
      lt(k: string, v: string) { filters.push((r) => typeof r[k] === 'string' && (r[k] as string) < v); return chain; },
      or(expression: string) { filters.push(parseOr(expression)); return chain; },
      order(key: string, options?: { ascending?: boolean }) { sorts.push({ key, ascending: options?.ascending !== false }); return chain; },
      range(a: number, b: number) { range = [a, b]; return chain; },
      limit(n: number) { limit = n; return chain; },
      maybeSingle() { single = 'maybe'; return chain; },
      single() { single = 'one'; return chain; },
      then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) {
        try {
          return Promise.resolve(run()).then(ok, bad);
        } catch (error) {
          return Promise.reject(error).then(ok, bad);
        }
      },
    };
    function run() {
      const table = db.tables[name];
      if (mode === 'insert') {
        table.push(...inserted);
        const data = returning ? (single !== 'none' ? { ...inserted[0] } : inserted.map((r) => ({ ...r }))) : null;
        return { data, error: null };
      }
      let rows = table.filter((r) => filters.every((f) => f(r)));
      if (mode === 'update') {
        for (const r of rows) Object.assign(r, patch);
        return { data: returning ? rows.map((r) => ({ ...r })) : null, error: null, count: rows.length };
      }
      if (mode === 'delete') {
        db.tables[name] = table.filter((r) => !rows.includes(r));
        if (name === 'staging_drafts') {
          const gone = new Set(rows.map((r) => r.id));
          for (const t of ['staging_folders', 'staging_items', 'staging_files']) db.tables[t] = db.tables[t].filter((r) => !gone.has(r.draft_id));
        }
        return { data: null, error: null };
      }
      rows = [...rows].sort((a, b) => {
        for (const { key, ascending } of sorts) {
          const n = String(a[key] ?? '').localeCompare(String(b[key] ?? ''));
          if (n) return ascending ? n : -n;
        }
        return 0;
      });
      const count = rows.length;
      if (range) rows = rows.slice(range[0], range[1] + 1);
      rows = rows.slice(0, limit);
      if (head) return { data: null, error: null, count };
      if (single !== 'none') return { data: rows[0] ? { ...rows[0] } : null, error: null, count };
      return { data: rows.map((r) => ({ ...r })), error: null, count };
    }
    return chain;
  }

  function rpc(name: string, args: Record<string, unknown>) {
    db.calls.rpc.push({ name, ...args });
    if (name !== 'staging_save_draft') throw new Error(`fake db: no rpc ${name}`);
    const draft = db.tables.staging_drafts.find((d) => d.id === args.p_draft);
    if (!draft || draft.version !== args.p_expected || draft.status !== 'draft') return Promise.resolve({ data: null, error: null });
    draft.version = (draft.version as number) + 1;
    if (args.p_title) draft.title = args.p_title;
    if (args.p_metadata) draft.metadata = args.p_metadata;
    draft.updated_by = db.uid;
    draft.updated_at = new Date().toISOString();
    const replace = (table: string, rows: Row[]) => {
      const keep = db.tables[table].filter((r) => r.draft_id !== args.p_draft);
      const old = new Map(db.tables[table].filter((r) => r.draft_id === args.p_draft).map((r) => [r.id, r]));
      db.tables[table] = [...keep, ...rows.map((r) => ({ ...old.get(r.id), ...r, draft_id: args.p_draft }))];
    };
    replace('staging_folders', args.p_folders as Row[]);
    replace('staging_items', args.p_items as Row[]);
    for (const f of args.p_files as Row[]) {
      const row = db.tables.staging_files.find((r) => r.id === f.id && r.draft_id === args.p_draft);
      if (row) Object.assign(row, { item_id: f.item_id, sort_order: f.sort_order });
    }
    return Promise.resolve({ data: draft.version, error: null });
  }

  const bucket = {
    createSignedUploadUrl: async (path: string) => ({ data: { path, token: `token-for-${path}`, signedUrl: `https://storage.test/upload/${path}` }, error: null }),
    createSignedUrl: async (path: string, seconds: number) => ({ data: { signedUrl: `https://storage.test/sign/${path}?expires=${seconds}` }, error: null }),
    list: async (prefix: string, options?: { search?: string; limit?: number }) => {
      const data = [...db.objects.entries()]
        .filter(([path]) => path.startsWith(`${prefix}/`) && !path.slice(prefix.length + 1).includes('/'))
        .map(([path, size]) => ({ id: path, name: path.slice(prefix.length + 1), metadata: { size } }))
        .filter((o) => !options?.search || o.name.includes(options.search))
        .slice(0, options?.limit ?? 100);
      return { data, error: null };
    },
    remove: async (paths: string[]) => { for (const p of paths) db.objects.delete(p); return { data: null, error: null }; },
    copy: async (fromPath: string, to: string) => {
      if (!db.objects.has(fromPath)) return { data: null, error: new Error(`no object ${fromPath}`) };
      db.objects.set(to, db.objects.get(fromPath)!);
      return { data: { path: to }, error: null };
    },
  };

  const client = { from, rpc, storage: { from: () => bucket } };
  return db;
}
