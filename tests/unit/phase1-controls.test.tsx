import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import { RelatedValue } from '@/components/related-value';
import { MessagesProvider } from '@/lib/i18n/provider';
import he from '@/lib/i18n/locales/he.json';
import { PrimaryNav } from '@/components/site-nav';

const navigation = vi.hoisted(() => ({ query:'',push:vi.fn() }));
vi.mock('next/navigation',()=>({useSearchParams:()=>new URLSearchParams(navigation.query),useRouter:()=>({push:navigation.push}),usePathname:()=>'/portal'}));
beforeEach(()=>{navigation.query='';navigation.push.mockClear();});

it('only makes a value a link when another published record shares it',()=>{
  const props={filter:'keyword',value:'כתובה & חתונה',label:'All records tagged כתובה',children:'כתובה'};
  const {rerender}=render(<RelatedValue {...props} count={0}/>);
  expect(screen.queryByRole('link')).toBeNull();
  rerender(<RelatedValue {...props} count={1}/>);
  expect(new URL(screen.getByRole('link').getAttribute('href')!,'https://example.test').searchParams.get('keyword')).toBe(props.value);
});
it('uses FolderPlus and the new contribution name in both navigation layouts',()=>{
  const {rerender}=render(<PrimaryNav layout="bar"/>);
  expect(screen.getByRole('link',{name:'Add to the archive now'}).querySelector('.lucide-folder-plus')).not.toBeNull();
  rerender(<MessagesProvider catalogue={he}><PrimaryNav layout="panel"/></MessagesProvider>);
  expect(screen.getByRole('link',{name:'הוסיפו לארכיון עכשיו'})).toHaveAttribute('href','/upload');
});
it('can export an offline Hebrew layout fixture for measured browser inspection',()=>{
  navigation.query='keyword='+encodeURIComponent('כתובה & חתונה')+'&period=1900s';
  const html=renderToStaticMarkup(<MessagesProvider catalogue={he}><main dir="rtl" className="mx-auto max-w-7xl px-6 py-6"><PrimaryNav layout="panel"/><RelatedValue filter="keyword" value="כתובה" count={1} label="כל הרשומות עם כתובה">כתובה</RelatedValue></main></MessagesProvider>);
  expect(html).toContain('dir="rtl"');
  if(process.env.PHASE1_FIXTURES==='1') fs.writeFileSync('.guide-tmp/phase1-2010/filters.html',`<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="fixture.css"><body>${html}</body></html>`);
});
