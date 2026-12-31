import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DigestRow, NightCounts, NightDigest, RunStatus } from './types.js';

type RawRunEntry = {
  at: string;
  job: string;
  status: RunStatus;
  owner: string | null;
  error?: string;
};

function isValidStatus(v: unknown): v is RunStatus {
  return v === 'ok' || v === 'retry' || v === 'fail';
}

function parseEntry(line: string): RawRunEntry | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.at !== 'string' || typeof obj.job !== 'string' || !isValidStatus(obj.status)) {
    return null;
  }
  if (obj.owner !== null && typeof obj.owner !== 'string') {
    return null;
  }
  if (obj.error !== undefined && typeof obj.error !== 'string') {
    return null;
  }
  return {
    at: obj.at,
    job: obj.job,
    status: obj.status,
    owner: obj.owner,
    error: obj.error,
  };
}

export function readNight(runsDir: string, night: string): NightDigest | null {
  let raw: string;
  try {
    raw = readFileSync(join(runsDir, `${night}.jsonl`), 'utf8');
  } catch {
    return null;
  }

  const byJob = new Map<string, DigestRow>();
  const counts: NightCounts = { ok: 0, retry: 0, fail: 0 };
  let badLines = 0;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const entry = parseEntry(trimmed);
    if (!entry) {
      badLines += 1;
      continue;
    }

    counts[entry.status] += 1;

    const existing = byJob.get(entry.job);
    if (!existing) {
      byJob.set(entry.job, {
        job: entry.job,
        owner: entry.owner,
        runs: 1,
        retries: entry.status === 'retry' ? 1 : 0,
        lastStatus: entry.status,
        lastError: entry.error ?? null,
        firstAt: entry.at,
        lastAt: entry.at,
      });
    } else {
      existing.runs += 1;
      if (entry.status === 'retry') existing.retries += 1;
      if (entry.at < existing.firstAt) existing.firstAt = entry.at;
      if (entry.at >= existing.lastAt) {
        existing.lastAt = entry.at;
        existing.lastStatus = entry.status;
        if (entry.error !== undefined) existing.lastError = entry.error;
        else if (entry.status === 'ok') existing.lastError = null;
        if (entry.owner !== null) existing.owner = entry.owner;
      }
    }
  }

  const rows = [...byJob.values()].sort((a, b) => a.job.localeCompare(b.job));
  return { night, rows, badLines, counts };
}
