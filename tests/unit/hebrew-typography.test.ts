import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Hebrew pages (24.12.2026): Rubik for page and section headings, Assistant
 * for body, labels, numerals and card titles — applied only where the
 * reader's language is Hebrew; no tracking in Hebrew; English untouched.
 * Frank Ruhl Libre was tried first and removed (too heavy on card titles).
 */
const layout = fs.readFileSync(path.join(process.cwd(), 'src/app/layout.tsx'), 'utf8');
const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const call = (name: string) => new RegExp(`${name}\\(\\{([\\s\\S]*?)\\}\\)`).exec(layout)![1];

describe('Hebrew typography', () => {
  it('loads Rubik and Assistant with Hebrew and Latin, 400–700, as CSS variables on <html>; no Frank Ruhl Libre', () => {
    for (const [name, variable] of [['Rubik', '--font-rubik'], ['Assistant', '--font-assistant']]) {
      const options = call(name);
      expect(options).toMatch(/subsets: \['hebrew', 'latin'\]/);
      expect(options).toMatch(/weight: \['400', '500', '600', '700'\]/);
      expect(options).toContain(`variable: '${variable}'`);
    }
    expect(layout).toMatch(/rubik\.variable/);
    expect(layout).toMatch(/assistant\.variable/);
    expect(layout.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/Frank_Ruhl|frank-ruhl|frankRuhl/);
    expect(css).not.toMatch(/frank-ruhl/);
  });

  it('switches the font variables only under lang="he": headings Rubik, everything else Assistant', () => {
    const block = /html:lang\(he\)\s*\{([^}]*)\}/.exec(css)![1];
    expect(block).toMatch(/--font-display:\s*var\(--font-rubik\)/);
    expect(block).toMatch(/--font-sans:\s*var\(--font-assistant\)/);
    // English keeps Inter first.
    expect(css).toMatch(/--font-display: var\(--font-inter\)/);
    expect(css).toMatch(/--font-sans:\s+var\(--font-inter\)/);
  });

  it('card titles (h3) and the banner numerals use Assistant, not the display face', () => {
    const rule = /:lang\(he\) h3,\s*:lang\(he\) \[data-banner-counts\]\s*\{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/font-family: var\(--font-sans\)/);
  });

  it('no tracking of any kind in Hebrew; headings at 500 with room between the lines', () => {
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
