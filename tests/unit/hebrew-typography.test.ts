import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Hebrew, museum-grade (24.12.2026): Frank Ruhl Libre for headings and Heebo
 * for body and interface text, applied only where the reader's language is
 * Hebrew; no tracking in Hebrew; English untouched.
 */
const layout = fs.readFileSync(path.join(process.cwd(), 'src/app/layout.tsx'), 'utf8');
const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('Hebrew typography', () => {
  it('loads Frank Ruhl Libre and Heebo with Hebrew and Latin, 400–700, as CSS variables on <html>', () => {
    const frank = /Frank_Ruhl_Libre\(\{([\s\S]*?)\}\)/.exec(layout)![1];
    expect(frank).toMatch(/subsets: \['hebrew', 'latin'\]/);
    expect(frank).toMatch(/'400', '500', '600', '700'/);
    expect(frank).toMatch(/variable: '--font-frank-ruhl'/);
    const heebo = /Heebo\(\{([\s\S]*?)\}\)/.exec(layout)![1];
    expect(heebo).toMatch(/subsets: \['hebrew', 'latin'\]/);
    for (const weight of ['400', '500', '600', '700']) expect(heebo).toContain(`'${weight}'`);
    expect(layout).toMatch(/frankRuhl\.variable/);
    expect(layout).toMatch(/heebo\.variable/);
  });

  it('switches the font variables only under lang="he": headings Frank Ruhl Libre, body Heebo', () => {
    const block = /html:lang\(he\)\s*\{([^}]*)\}/.exec(css)![1];
    expect(block).toMatch(/--font-display:\s*var\(--font-frank-ruhl\)/);
    expect(block).toMatch(/--font-sans:\s*var\(--font-heebo\)/);
    // English keeps Inter first.
    expect(css).toMatch(/--font-display: var\(--font-inter\)/);
    expect(css).toMatch(/--font-sans:\s+var\(--font-inter\)/);
  });

  it('no tracking of any kind in Hebrew; headings at 500–600 with room between the lines', () => {
    expect(css).toMatch(/:lang\(he\) \[class\*="tracking-"\],\s*:lang\(he\) \.eyebrow,\s*:lang\(he\) \.wordmark\s*\{\s*letter-spacing: normal;/);
    const h12 = /:lang\(he\) :is\(h1, h2, \.font-display\)\s*\{([^}]*)\}/.exec(css)![1];
    expect(h12).toMatch(/font-weight: 500/);
    expect(h12).toMatch(/line-height: 1\.25/);
    const h3 = /:lang\(he\) h3\s*\{([^}]*)\}/.exec(css)![1];
    expect(h3).toMatch(/font-weight: 600/);
    // In the utilities layer, so it beats `tracking-tight` (layer order beats specificity).
    const utilities = css.slice(css.indexOf('@layer utilities'));
    expect(utilities).toContain(':lang(he) [class*="tracking-"]');
  });
});
