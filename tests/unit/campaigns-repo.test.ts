import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAndValidateCategories } from '../../src/core/catalog/category-loader';
import { loadAllPlaybooks } from '../../src/core/catalog/playbook-loader';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { CampaignRepository } from '../../src/db/repo/campaign-repo';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';

const DATA_DIR = path.resolve(__dirname, '../../data');
const CATEGORIES_JSON = fs.readFileSync(path.join(DATA_DIR, 'categories.json'), 'utf8');

function readWorkspacePlaybooks(): Record<string, string> {
  const dir = path.join(DATA_DIR, 'playbooks');
  const out: Record<string, string> = {};
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    out[file] = fs.readFileSync(path.join(dir, file), 'utf8');
  }
  return out;
}

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-camp-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'test.db');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('CampaignRepository', () => {
  it('creates, updates, duplicates as draft with new ID, and deletes campaigns', () => {
    const db = openDatabase({ dbPath: createTempDbPath() });
    try {
      runMigrations(db);
      const serviceRepo = new ServiceRepository(db);
      const playbookRepo = new PlaybookRepository(db);
      const campaignRepo = new CampaignRepository(db);

      const svc = serviceRepo.create({
        code: 'clinic_site',
        name: 'Clinic Website',
        description: 'Build clinic site.',
        portfolioUrls: [],
        active: true,
      });

      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [svc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const playbooks = playbookRepo.list(categories, [svc]);

      const created = campaignRepo.create(
        {
          name: 'Tirupur Dental Q1',
          config: {
            locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Tirupur' }],
            categoryCodes: ['dental'],
            serviceCodes: ['clinic_site'],
            targetCount: 100,
            websiteFilter: 'no_website_found',
            minScore: 60,
            contactRequirement: 'any',
          },
        },
        categories,
        playbooks,
        [svc],
      );

      expect(created.status).toBe('draft');
      expect(created.id).toHaveLength(26);

      const updated = campaignRepo.update(
        {
          id: created.id,
          name: 'Tirupur Dental Updated',
          config: {
            ...created.config,
            targetCount: 150,
            minScore: 70,
          },
        },
        categories,
        playbooks,
        [svc],
      );
      expect(updated.name).toBe('Tirupur Dental Updated');
      expect(updated.config.targetCount).toBe(150);

      // Simulate a non-draft campaign in DB to verify duplicate always forces status='draft'
      db.prepare("UPDATE campaign SET status = 'done' WHERE id = ?").run(created.id);
      const dup = campaignRepo.duplicate({ id: created.id });
      expect(dup.id).not.toBe(created.id);
      expect(dup.status).toBe('draft');
      expect(dup.name).toBe('Tirupur Dental Updated (Copy)');
      expect(dup.config).toEqual(updated.config);

      expect(campaignRepo.delete(dup.id)).toBe(true);
      expect(campaignRepo.getById(dup.id)).toBeNull();
    } finally {
      db.close();
    }
  });

  it('rejects invalid campaign configs and inactive or unknown service references', () => {
    const db = openDatabase({ dbPath: createTempDbPath() });
    try {
      runMigrations(db);
      const serviceRepo = new ServiceRepository(db);
      const playbookRepo = new PlaybookRepository(db);
      const campaignRepo = new CampaignRepository(db);

      const inactiveSvc = serviceRepo.create({
        code: 'paused_offer',
        name: 'Paused Offer',
        description: 'Inactive service.',
        portfolioUrls: [],
        active: false,
      });

      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [inactiveSvc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const playbooks = playbookRepo.list(categories, [inactiveSvc]);

      // Inactive service rejected
      expect(() =>
        campaignRepo.create(
          {
            name: 'Invalid Inactive Service',
            config: {
              locations: [{ country: 'India', state: 'TN', city: 'Coimbatore' }],
              categoryCodes: ['dental'],
              serviceCodes: ['paused_offer'],
              targetCount: 50,
              websiteFilter: 'all',
              minScore: 50,
              contactRequirement: 'email',
            },
          },
          categories,
          playbooks,
          [inactiveSvc],
        ),
      ).toThrow(/inactive/i);

      // Unknown service rejected
      expect(() =>
        campaignRepo.create(
          {
            name: 'Unknown Service',
            config: {
              locations: [{ country: 'India', state: 'TN', city: 'Coimbatore' }],
              categoryCodes: ['dental'],
              serviceCodes: ['does_not_exist'],
              targetCount: 50,
              websiteFilter: 'all',
              minScore: 50,
              contactRequirement: 'email',
            },
          },
          categories,
          playbooks,
          [inactiveSvc],
        ),
      ).toThrow(/does not exist/i);

      // Invalid targetCount (>200) rejected by Zod
      expect(() =>
        campaignRepo.create(
          {
            name: 'Too Big',
            config: {
              locations: [{ country: 'India', state: 'TN', city: 'Coimbatore' }],
              categoryCodes: ['dental'],
              serviceCodes: ['paused_offer'],
              targetCount: 999,
              websiteFilter: 'all',
              minScore: 50,
              contactRequirement: 'email',
            },
          },
          categories,
          playbooks,
          [inactiveSvc],
        ),
      ).toThrow();

      // Enforces 1-location and 3-category MVP bounds consistently across schema & repo
      const activeSvc = serviceRepo.create({
        code: 'active_mvp_offer',
        name: 'Active MVP Offer',
        description: 'Valid active service.',
        portfolioUrls: [],
        active: true,
      });

      expect(() =>
        campaignRepo.create(
          {
            name: 'Multi City Exceeds MVP',
            config: {
              locations: [
                { country: 'India', state: 'TN', city: 'Tirupur' },
                { country: 'India', state: 'TN', city: 'Coimbatore' },
              ],
              categoryCodes: ['dental'],
              serviceCodes: ['active_mvp_offer'],
              targetCount: 50,
              websiteFilter: 'all',
              minScore: 50,
              contactRequirement: 'any',
            },
          },
          categories,
          playbooks,
          [activeSvc],
        ),
      ).toThrow(/1 city per run/i);

      expect(() =>
        campaignRepo.create(
          {
            name: 'Four Categories Exceeds MVP',
            config: {
              locations: [{ country: 'India', state: 'TN', city: 'Tirupur' }],
              categoryCodes: ['dental', 'restaurant', 'real_estate', 'auto_workshop'],
              serviceCodes: ['active_mvp_offer'],
              targetCount: 50,
              websiteFilter: 'all',
              minScore: 50,
              contactRequirement: 'any',
            },
          },
          categories,
          playbooks,
          [activeSvc],
        ),
      ).toThrow(/up to 3 categories/i);
    } finally {
      db.close();
    }
  });
});
