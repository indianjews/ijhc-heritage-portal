import { createHash } from 'node:crypto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import type { PickedFile } from '@/components/file-picker';
import type { OwnDuplicate } from '@/lib/files/own-duplicates';

/**
 * "You already uploaded this file" in the browser (24.12.2026): the panel in
 * Hebrew, right to left, with names, roles and live announcements; and the
 * Standard Upload flow skipping a matched file — never signing or uploading
 * it — unless "Upload it anyway" is ticked.
 */

vi.mock('@/components/file-picker', () => ({ FilePicker: ({ onChange }: { onChange: (files: PickedFile[]) => void }) =>
  <button onClick={() => onChange([
    { id: 'old', file: new File(['old bytes'], 'old.png', { type: 'image/png' }), previewUrl: null },
    { id: 'new', file: new File(['new bytes'], 'new.png', { type: 'image/png' }), previewUrl: null },
  ])}>Pick fixture</button> }));
vi.mock('@/components/phone-scanner', () => ({ PhoneScanner: () => null }));
vi.mock('@/components/link-input', () => ({ LinkInput: () => null }));
vi.mock('@/components/consent-block', () => ({ ConsentBlock: ({ onChange }: { onChange: (value: boolean) => void }) =>
  <button onClick={() => onChange(true)}>Agree fixture</button> }));
vi.mock('@/lib/i18n/language-lock', () => ({ lockLanguage: () => () => {} }));
vi.mock('@/lib/files/measure', () => ({ measureDuration: async () => null }));
const upload = vi.fn(async () => ({ error: null }));
vi.mock('@/lib/supabase/browser', () => ({ createBrowserSupabase: () => ({ storage: { from: () => ({ uploadToSignedUrl: upload }) } }) }));

const { UploadFlow } = await import('@/components/upload-flow');
const { OwnDuplicatePanel } = await import('@/components/own-duplicate-panel');

const HE = he as Record<string, string>;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const OLD = sha('old bytes');
const match = (over: Partial<OwnDuplicate> = {}): OwnDuplicate => ({ checksum: OLD, itemId: 'mine', state: 'pending', href: '/my-space', ...over });

describe('the panel, in Hebrew and right to left', () => {
  const renderPanel = (props: Partial<Parameters<typeof OwnDuplicatePanel>[0]> = {}) => {
    const onToggle = vi.fn();
    const view = render(
      <MessagesProvider catalogue={{ ...en, ...HE }}>
        <div dir="rtl" lang="he">
          <OwnDuplicatePanel
            files={[{ id: 'a', fileName: 'כתובה.jpg', checksum: OLD }, { id: 'b', fileName: 'new.jpg', checksum: 'x' }, { id: 'c', fileName: 'new (1).jpg', checksum: 'x' }]}
            matches={new Map([[OLD, match()]])} checking={false} uploadAnyway={new Set()} onToggle={onToggle} {...props} />
        </div>
      </MessagesProvider>,
    );
    return { ...view, onToggle };
  };

  it('names the file, its state and a safe link; the box is unticked and says the file will be skipped', () => {
    const { onToggle } = renderPanel();
    const region = screen.getByRole('region', { name: HE['owndup.heading'] });
    const line = region.querySelector('[data-own-duplicate="a"]')!;
    expect(line).toHaveTextContent(HE['owndup.file'].replace('{name}', '⁨כתובה.jpg⁩'));
    expect(within(region).getByText(HE['owndup.state.pending'])).toBeInTheDocument();
    const link = within(region).getByRole('link', { name: new RegExp(HE['owndup.view']) });
    expect(link).toHaveAttribute('href', '/my-space');
    expect(link).toHaveAccessibleName(`${HE['owndup.view']}: כתובה.jpg${HE['owndup.newTab']}`);
    const box = within(region).getByRole('checkbox', { name: `${HE['owndup.anyway']}: כתובה.jpg` });
    expect(box).not.toBeChecked();
    expect(within(region).getByText(HE['owndup.willSkip'])).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(box);
    expect(onToggle).toHaveBeenCalledWith('a', true);
    // The same file twice in this selection is mentioned on the second copy.
    expect(within(region).getByText(/new \(1\)\.jpg/)).toBeInTheDocument();
    // Targets are 44px; layout is logical (border-s, not border-l).
    expect(link.className).toContain('min-h-11');
    expect(region.className).toContain('border-s-');
    expect(region.outerHTML).not.toMatch(/outline-none|\bml-|\bmr-|\bpl-|\bpr-|border-l-/);
  });

  it('an approved record links to its public page; a ticked box says it will be uploaded again', () => {
    renderPanel({ matches: new Map([[OLD, match({ state: 'approved', href: '/portal/mine' })]]), uploadAnyway: new Set(['a']) });
    expect(screen.getByText(HE['owndup.state.approved'])).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(HE['owndup.view']) })).toHaveAttribute('href', '/portal/mine');
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByText(HE['owndup.willUpload'])).toBeInTheDocument();
  });

  it('announces the check while it runs, and says nothing when there is nothing to say', () => {
    const { rerender } = renderPanel({ checking: true });
    expect(screen.getByRole('status')).toHaveTextContent(HE['owndup.checking']);
    rerender(<MessagesProvider catalogue={{ ...en, ...HE }}><OwnDuplicatePanel files={[{ id: 'b', fileName: 'b.jpg', checksum: 'x' }]} matches={new Map()} checking={false} uploadAnyway={new Set()} onToggle={() => {}} /></MessagesProvider>);
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('Standard Upload: a matched file is skipped before anything is signed', () => {
  const fetchMock = vi.fn();
  let matches: OwnDuplicate[] = [];
  let ownStatus = 200;
  beforeEach(() => {
    upload.mockClear();
    matches = [match()];
    ownStatus = 200;
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (url: string, init: { body: string }) => {
      if (url === '/api/uploads/own-duplicates') {
        expect(JSON.parse(init.body).checksums.sort()).toEqual([OLD, sha('new bytes')].sort());
        return ownStatus === 200
          ? { ok: true, status: 200, json: async () => ({ ok: true, data: { matches } }) }
          : { ok: false, status: ownStatus, json: async () => ({ ok: false, error: { code: 'unauthenticated' } }) };
      }
      if (url === '/api/uploads/sign') return { json: async () => ({ ok: true, data: { path: `uploads/${JSON.parse(init.body).fileName}`, token: 'x', grant: 'proof', expiresAt: 100 } }) };
      if (url === '/api/items') return { json: async () => ({ ok: true, data: { id: 'saved', receipt: 'receipt' } }) };
      throw new Error(`Unexpected request: ${url}`);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function send(container: HTMLElement) {
    fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: 'person@example.org' } });
    fireEvent.click(screen.getByText('Agree fixture'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send without waiting' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send without waiting' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === '/api/items')).toBe(true));
    const signed = fetchMock.mock.calls.filter(([url]) => url === '/api/uploads/sign').map(([, init]) => JSON.parse(init.body).fileName);
    const items = fetchMock.mock.calls.filter(([url]) => url === '/api/items').map(([, init]) => JSON.parse(init.body));
    return { signed, items };
  }

  it('by default the earlier file is neither signed nor uploaded', async () => {
    const { container } = render(<UploadFlow vocabulary={[]} mark={null} languages={[]} siteLanguage="en" />);
    fireEvent.click(screen.getByText('Pick fixture'));
    await screen.findByRole('checkbox', { name: /Upload it anyway: old\.png/ });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    const { signed, items } = await send(container);
    expect(signed).toEqual(['new.png']);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(items.every((body) => body.allowOwnDuplicates === false)).toBe(true);
    expect(items.flatMap((body) => body.files.map((f: { fileName: string }) => f.fileName))).toEqual(['new.png']);
  });

  it('“Upload it anyway” keeps it, and tells the server so', async () => {
    const { container } = render(<UploadFlow vocabulary={[]} mark={null} languages={[]} siteLanguage="en" />);
    fireEvent.click(screen.getByText('Pick fixture'));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Upload it anyway: old\.png/ }));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    const { signed, items } = await send(container);
    expect(signed.sort()).toEqual(['new.png', 'old.png']);
    expect(items.some((body) => body.allowOwnDuplicates === true)).toBe(true);
  });

  it('signed out (401): no notice, both files go ahead', async () => {
    ownStatus = 401;
    const { container } = render(<UploadFlow vocabulary={[]} mark={null} languages={[]} siteLanguage="en" />);
    fireEvent.click(screen.getByText('Pick fixture'));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    const { signed } = await send(container);
    expect(signed.sort()).toEqual(['new.png', 'old.png']);
    expect(screen.queryByText(/Upload it anyway/)).toBeNull();
  });
});
