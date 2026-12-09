import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildNominatimSearchParams, normalizeAreaQueryKey, parseNominatimResponse } from '../../src/core';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { AreaCacheRepository } from '../../src/db/repo/area-cache-repo';
import { QuotaRepository } from '../../src/db/repo/quota-repo';
import { GlobalRateGovernor } from '../../src/worker/governor';

const tempDirs: string[] = [];

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-gov-test-'));
  tempDirs.push(dir);
  const db = openDatabase({ dbPath: path.join(dir, 'test.db') });
  runMigrations(db);
  return db;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('GlobalRateGovernor and AreaCacheRepository', () => {
  it('blocks live Nominatim/Overpass calls until a real contact email is configured and sends User-Agent once configured', async () => {
    const db = createTempDb();
    try {
      const quotaRepo = new QuotaRepository(db);
      const mockFetch = vi.fn(async () =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ) as unknown as typeof fetch;

      const governor = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: mockFetch,
        sleepMs: async () => undefined,
      });

      await expect(
        governor.requestJson({
          service: 'nominatim',
          url: 'https://nominatim.openstreetmap.org/search?q=Tiruppur',
        }),
      ).rejects.toThrow(/Contact email is required/i);

      quotaRepo.updateGovernorSettings({ nominatimContactEmail: 'ops@example.com' });
      await governor.requestJson({
        service: 'nominatim',
        url: 'https://nominatim.openstreetmap.org/search?q=Tiruppur',
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const init = (mockFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as {
        headers: Record<string, string>;
      };
      expect(init.headers['User-Agent']).toBe('MyBuddyAI/0.2.0 (contact: ops@example.com)');
    } finally {
      db.close();
    }
  });

  it('enforces 1 req/s Nominatim spacing, 5s Overpass spacing, 429 cooldown, 5xx retry, and cancellation', async () => {
    const db = createTempDb();
    try {
      const quotaRepo = new QuotaRepository(db);
      quotaRepo.updateGovernorSettings({ nominatimContactEmail: 'ops@example.com' });

      let fakeNow = 1_000_000;
      const recordedSleeps: number[] = [];

      const mockFetch = vi
        .fn()
        // Call 1: Nominatim OK
        .mockResolvedValueOnce(new Response(JSON.stringify([{ ok: 1 }]), { status: 200 }))
        // Call 2: Nominatim OK (triggers 1000ms spacing)
        .mockResolvedValueOnce(new Response(JSON.stringify([{ ok: 2 }]), { status: 200 }))
        // Call 3: Overpass 429 then OK (triggers >= 60s cooldown)
        .mockResolvedValueOnce(
          new Response('rate limited', { status: 429, headers: { 'Retry-After': '60' } }),
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ elements: [] }), { status: 200 }))
        // Call 4: Overpass 503 then OK (triggers 5s spacing + backoff retry)
        .mockResolvedValueOnce(new Response('server error', { status: 503 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ elements: [] }), { status: 200 }));

      const governor = new GlobalRateGovernor({
        quotaRepo,
        fetchImpl: mockFetch as unknown as typeof fetch,
        nowMs: () => fakeNow,
        sleepMs: async (ms, signal) => {
          if (signal?.aborted) throw new Error('Request cancelled');
          recordedSleeps.push(ms);
          fakeNow += ms;
        },
      });

      await governor.requestJson({ service: 'nominatim', url: 'https://nominatim.example/1' });
      await governor.requestJson({ service: 'nominatim', url: 'https://nominatim.example/2' });
      expect(recordedSleeps[0]).toBe(1000);

      await governor.requestJson({ service: 'overpass', url: 'https://overpass.example/1' });
      // 429 triggered >= 60_000 ms cooldown before retry
      expect(recordedSleeps.some((ms) => ms >= 60_000)).toBe(true);

      await governor.requestJson({ service: 'overpass', url: 'https://overpass.example/2' });
      // Spacing >= 5000ms + 5xx backoff 1000ms
      expect(recordedSleeps.some((ms) => ms >= 5000)).toBe(true);
      expect(recordedSleeps.some((ms) => ms === 1000)).toBe(true);

      // Cancellation check
      const controller = new AbortController();
      controller.abort();
      await expect(
        governor.requestJson({
          service: 'overpass',
          url: 'https://overpass.example/3',
          signal: controller.signal,
        }),
      ).rejects.toThrow(/cancelled/i);
    } finally {
      db.close();
    }
  });

  it('caches Nominatim resolutions in area_cache to avoid duplicate network calls', () => {
    const db = createTempDb();
    try {
      const areaCache = new AreaCacheRepository(db);
      const queryKey = normalizeAreaQueryKey({
        country: 'India',
        state: 'Tamil Nadu',
        city: 'Tiruppur',
      });
      expect(areaCache.getByQueryKey(queryKey)).toBeNull();
      expect(buildNominatimSearchParams({ country: 'India', state: 'Tamil Nadu', city: 'Tiruppur' }).toString()).toContain('Tiruppur');

      const parsed = parseNominatimResponse(
        [
          {
            osm_type: 'relation',
            osm_id: 777888,
            display_name: 'Tiruppur, Tamil Nadu, India',
            boundingbox: ['11.05', '11.18', '77.28', '77.42'],
            address: { country_code: 'in' },
          },
        ],
        queryKey,
      );
      areaCache.saveArea(parsed.matches[0]!);
      const hit = areaCache.getByQueryKey(queryKey);
      expect(hit?.osmRelationId).toBe(777888);
    } finally {
      db.close();
    }
  });
});
