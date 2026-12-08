// The shape rules the loader and the catalog do not enforce but every plugin of this family keeps, so the Studio,
// the Plugins page and the arra-plugins index can rely on them.
import { describe, expect, test } from 'bun:test';
import { manifest } from './helpers.ts';

/** Paths that are not under /api/plugins/<name>/ on purpose: a plugin that took over a core route lists them here. */
const TAKEN_OVER_PATHS: string[] = [];

describe('plugin.json shape', () => {
  test('identity: a catalog name, a semver version, a description of one sentence or two, tier extra', () => {
    expect(manifest.name).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(manifest.description.length).toBeGreaterThan(20);
    expect(manifest.description.length).toBeLessThanOrEqual(500);
    expect(manifest.tier).toBe('extra');
  });

  test('every API route is a static absolute path under /api/plugins/<name>/ (or listed as taken over) with explicit methods', () => {
    for (const r of manifest.apiRoutes) {
      expect(r.path.startsWith(`/api/plugins/${manifest.name}/`) || TAKEN_OVER_PATHS.includes(r.path)).toBe(true);
      expect(Array.isArray(r.methods) && r.methods.length > 0).toBe(true);
    }
  });

  test('MCP tools: oracle_ names, an object inputSchema, a description that says what and when', () => {
    for (const t of manifest.mcpTools) {
      expect(t.name).toMatch(/^oracle_[a-z0-9_]+$/);
      expect(t.inputSchema.type).toBe('object');
      expect(t.description.length).toBeGreaterThan(20);
    }
  });

  test('every page is reached from a menu item at the same path, at a plain /<name> path (a workspace page, like /schedule; /map?view= is for memory views)', () => {
    const menuPaths = manifest.menu.map((m: any) => m.path);
    for (const p of manifest.pages) {
      expect(p.path).toMatch(/^\/[a-z0-9-]+$/);
      expect(menuPaths).toContain(p.path);
    }
    for (const m of manifest.menu) expect(['overview', 'search', 'memory', 'workspace', 'history', 'hub', 'settings']).toContain(m.section);
  });

  test('settings: configSchema describes every key, and config only sets keys the schema knows', () => {
    const known = Object.keys(manifest.configSchema.properties);
    for (const key of known) expect(manifest.configSchema.properties[key].description?.length).toBeGreaterThan(0);
    for (const key of Object.keys(manifest.config)) expect(known).toContain(key);
  });
});
