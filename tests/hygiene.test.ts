// The rules every plugin repo keeps: files within 250 lines, no HTML injection, no import of arra's own source,
// and a manifest that names only files that exist and handlers that index.ts exports.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { manifest, root } from './helpers.ts';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.name === 'node_modules' || e.name.startsWith('.') && e.name !== '.github' ? [] : e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);
const all = files(root).filter((f) => !f.includes('/tests/golden/') && !/\/(dist|web\/dist)\//.test(f));
const text = (f: string) => readFileSync(f, 'utf8');
const source = all.filter((f) => /\.(ts|mjs)$/.test(f));

describe('files stay within 250 lines', () => {
  test.each(all.filter((f) => /\.(mjs|ts|md|json|ya?ml)$|justfile$/.test(f)).map((f) => [f.slice(root.length + 1), f]))('%s', (_n, f) => {
    expect(text(f as string).split('\n').length).toBeLessThanOrEqual(250);
  });
});

describe('no HTML injection, no core imports', () => {
  test('no page module writes markup: no innerHTML, outerHTML, insertAdjacentHTML, document.write, DOMParser, eval', () => {
    const pages = all.filter((f) => f.endsWith('.mjs'));
    // this plugin has no page module; the rule still holds for any that is added later
    for (const f of pages) expect(text(f).replace(/\/\/.*$/gm, '')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|\beval\(|new Function/);
  });

  test('no file imports arra\'s source (@/..., @tools/..., ../arra-oracle-v3): a plugin never links into core', () => {
    for (const f of source.filter((x) => !x.includes('/tests/'))) {
      expect(text(f).replace(/\/\/.*$/gm, '')).not.toMatch(/from\s+['"](@\/|@tools\/|@tests\/|[./]*\/?arra-oracle-v3)/);
    }
  });
});

describe('plugin.json matches the files', () => {
  test('entry, every page module and every ui[] file exist', () => {
    for (const f of [manifest.entry, ...manifest.pages.map((p: any) => p.mjs), ...(manifest.ui ?? [])]) expect(existsSync(join(root, f))).toBe(true);
  });

  test('every handler the manifest names is a named function export of the entry, and the entry has no default export', async () => {
    const mod = await import(join(root, manifest.entry));
    const handlers = [...manifest.apiRoutes.map((r: any) => r.handler), ...manifest.mcpTools.map((t: any) => t.handler)];
    expect(handlers.length).toBeGreaterThan(0);
    for (const h of handlers) expect(typeof mod[h]).toBe('function');
    expect('default' in mod).toBe(false);
  });

  test('every ui[] and page module is one the page tree reaches, and `provides` is left to be derived', () => {
    expect('provides' in manifest).toBe(false);
    const mjs = all.filter((f) => f.endsWith('.mjs')).map((f) => f.slice(root.length + 1));
    const named = new Set<string>([...manifest.ui, ...manifest.pages.map((p: any) => p.mjs)]);
    for (const f of mjs) expect(named.has(f)).toBe(true);
  });
});
