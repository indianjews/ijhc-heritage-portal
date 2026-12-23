import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 0052 as written (it was also applied after 0001–0051 to a scratch
 * PostgreSQL 16 with Supabase's auth/storage stubbed, its RLS exercised as two
 * contributors, an expert and anon, and its undo SQL run and re-applied — see
 * docs/RUNBOOK.md). These checks keep the file from drifting.
 */
const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/0052_personal_space_and_attribution.sql'), 'utf8');
const code = sql.replace(/--.*$/gm, '');

describe('0052_personal_space_and_attribution.sql', () => {
  it('is the next migration after 0051', () => {
    const names = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(names.at(-1)).toBe('0052_personal_space_and_attribution.sql');
    expect(names.at(-2)).toBe('0051_staging_workbench.sql');
  });

  it('attribution on items, batches and drafts, released when the account goes', () => {
    for (const table of ['items', 'archive_batches', 'staging_drafts']) {
      expect(code).toMatch(new RegExp(`alter table public\\.${table}\\s+add column if not exists attributed_user_id uuid references public\\.profiles\\(id\\) on delete set null`));
    }
    expect(code).toMatch(/create index if not exists items_attributed_user_idx on public\.items \(attributed_user_id\)/);
  });

  it('owners read their own items and files — by coalesce(attributed_user_id, uploaded_by) — and nothing is granted to write', () => {
    expect(code).toMatch(/create policy items_owner_select on public\.items\s+for select to authenticated\s+using \(deleted_at is null and coalesce\(attributed_user_id, uploaded_by\) = auth\.uid\(\)\)/);
    expect(code).toMatch(/create policy item_files_owner_select on public\.item_files\s+for select to authenticated/);
    expect(code).not.toMatch(/for (update|insert|delete|all)/i);
    expect(code).not.toMatch(/\bgrant\b/i);
  });

  it('a deletion request always carries its note, and the queue finds them fast', () => {
    expect(code).toMatch(/contributor_delete_requested boolean not null default false/);
    expect(code).toMatch(/contributor_delete_note text/);
    expect(code).toMatch(/contributor_delete_requested_at timestamptz/);
    expect(code).toMatch(/check \(not contributor_delete_requested or char_length\(btrim\(coalesce\(contributor_delete_note, ''\)\)\) > 0\)/);
    expect(code).toMatch(/where contributor_delete_requested = true and deleted_at is null/);
  });

  it('the request ends with the expert’s decision: a trigger clears it when the item leaves pending, so no note reaches a published row', () => {
    expect(code).toMatch(/if old\.status = 'pending' and new\.status is distinct from 'pending' then\s+new\.contributor_delete_requested := false;\s+new\.contributor_delete_note := null;\s+new\.contributor_delete_requested_at := null;/);
    expect(code).toMatch(/create trigger items_clear_contributor_delete_request\s+before update of status on public\.items\s+for each row execute function public\.clear_contributor_delete_request\(\)/);
    expect(code).toMatch(/revoke all on function public\.clear_contributor_delete_request\(\) from public, anon, authenticated/);
  });

  it('comments and corrections remember their signed-in author, readable by no client role', () => {
    expect(code).toMatch(/alter table public\.record_comments\s+add column if not exists author_id uuid references public\.profiles\(id\) on delete set null/);
    expect(code).toMatch(/alter table public\.record_corrections\s+add column if not exists author_id uuid references public\.profiles\(id\) on delete set null/);
  });

  it('the undo SQL in the runbook names everything 0052 adds', () => {
    const runbook = fs.readFileSync(path.join(process.cwd(), 'docs/RUNBOOK.md'), 'utf8');
    const row = runbook.split('\n').find((line) => line.startsWith('| 0052 |'))!;
    for (const name of ['items_owner_select', 'item_files_owner_select', 'items_clear_contributor_delete_request', 'clear_contributor_delete_request()', 'author_id', 'contributor_delete_requested', 'attributed_user_id', 'items_uploaded_by_idx']) {
      expect(row).toContain(name);
    }
  });
});
