import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { readNight } from '../src/digest/reader.js';

const baseConfig = { adapter: 'shim', installed: '2026-10-29T14:06:00+01:00', beatEverySeconds: 60 };
const temps: string[] = [];

function makeTempRuns(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rig-digest-'));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('readNight', () => {
  it('reads runs/2026-10-28.jsonl with 5 jobs and 1 bad line', () => {
    const digest = readNight('runs', '2026-10-28');
    expect(digest).not.toBeNull();
    expect(digest?.rows).toHaveLength(5);
    expect(digest?.badLines).toBe(1);
    const jobs = digest?.rows.map((r) => r.job);
    expect(jobs).toEqual([
      'digest/render',
      'fixtures/refresh',
      'lane/sync',
      'notes/backup',
      'rig/rotate-logs',
    ]);
    const render = digest?.rows.find((r) => r.job === 'digest/render');
    expect(render?.owner).toBeNull();
    const refresh = digest?.rows.find((r) => r.job === 'fixtures/refresh');
    expect(refresh?.retries).toBe(3);
    const backup = digest?.rows.find((r) => r.job === 'notes/backup');
    expect(backup?.lastStatus).toBe('fail');
    expect(backup?.lastError).toBe('quota exceeded');
  });
});

describe('digest routes', () => {
  it('renders /digest/2026-10-28 and matches /api/digest/2026-10-28 order', async () => {
    process.env.LANE_MARKER = 'TEST-MARKER';
    const app = createApp({ ...baseConfig, runsDir: 'runs' });
    const htmlRes = await app.request('/digest/2026-10-28');
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('TEST-MARKER');
    expect(html).toContain('digest/render');
    expect(html).toContain('—');
    expect(html).toContain('1 unparseable line');

    const jsonRes = await app.request('/api/digest/2026-10-28');
    expect(jsonRes.status).toBe(200);
    const data = (await jsonRes.json()) as { rows: { job: string }[] };
    const positions = data.rows.map((r) => html.indexOf(`<td>${r.job}</td>`));
    expect(positions.every((p) => p > -1)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('returns 404 when night file is missing', async () => {
    const dir = makeTempRuns();
    const app = createApp({ ...baseConfig, runsDir: dir });
    expect((await app.request('/digest/2099-01-01')).status).toBe(404);
    expect((await app.request('/api/digest/2099-01-01')).status).toBe(404);
  });

  it('renders nothing ran for an empty file', async () => {
    const dir = makeTempRuns();
    writeFileSync(join(dir, '2026-11-01.jsonl'), '');
    const app = createApp({ ...baseConfig, runsDir: dir });
    const htmlRes = await app.request('/digest/2026-11-01');
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('nothing ran');
    const jsonRes = await app.request('/api/digest/2026-11-01');
    expect(jsonRes.status).toBe(200);
    expect((await jsonRes.json()) as { rows: unknown[] }).toMatchObject({ rows: [], badLines: 0 });
  });

  it('counts bad lines without throwing', async () => {
    const dir = makeTempRuns();
    writeFileSync(
      join(dir, '2026-11-02.jsonl'),
      '{"at":"2026-11-02T01:00:00+01:00","job":"a/one","status":"ok","owner":"rook"}\n{broken\n',
    );
    const app = createApp({ ...baseConfig, runsDir: dir });
    const htmlRes = await app.request('/digest/2026-11-02');
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('a/one');
    expect(html).toContain('1 unparseable line');
    const jsonRes = await app.request('/api/digest/2026-11-02');
    expect((await jsonRes.json()) as { badLines: number }).toMatchObject({ badLines: 1 });
  });
});
