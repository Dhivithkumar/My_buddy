import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAndValidateCategories } from '../../src/core/catalog/category-loader';
import { loadAllPlaybooks } from '../../src/core/catalog/playbook-loader';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { PlaybookRepository } from '../../src/db/repo/playbook-repo';
import { ServiceRepository } from '../../src/db/repo/service-repo';
import { TemplateRepository } from '../../src/db/repo/template-repo';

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-tmpl-test-'));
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

describe('TemplateRepository', () => {
  it('saves, renames, duplicates, creates a draft campaign from template, and rejects invalid stored templates', () => {
    const db = openDatabase({ dbPath: createTempDbPath() });
    try {
      runMigrations(db);
      const serviceRepo = new ServiceRepository(db);
      const playbookRepo = new PlaybookRepository(db);
      const templateRepo = new TemplateRepository(db);

      const svc = serviceRepo.create({
        code: 'menu_microsite',
        name: 'Menu Microsite',
        description: 'Fast mobile menu site.',
        portfolioUrls: [],
        active: true,
      });

      const bundle = loadAllPlaybooks(readWorkspacePlaybooks(), CATEGORIES_JSON, [svc]);
      playbookRepo.seedDefaultsIfMissing(bundle.playbooks.map((p) => p.rules));
      const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
      const playbooks = playbookRepo.list(categories, [svc]);

      const tmpl = templateRepo.create({
        name: 'Restaurant No-Site Template',
        config: {
          locations: [{ country: 'India', state: 'Tamil Nadu', city: 'Chennai' }],
          categoryCodes: ['restaurant'],
          serviceCodes: ['menu_microsite'],
          targetCount: 80,
          websiteFilter: 'no_website_found',
          minScore: 55,
          contactRequirement: 'phone',
        },
      });

      const renamed = templateRepo.rename({ id: tmpl.id, name: 'Chennai Restaurant Template' });
      expect(renamed.name).toBe('Chennai Restaurant Template');

      const duplicated = templateRepo.duplicate({ id: tmpl.id });
      expect(duplicated.id).not.toBe(tmpl.id);
      expect(duplicated.name).toBe('Chennai Restaurant Template (Copy)');

      const campaign = templateRepo.createCampaignFromTemplate(
        {
          templateId: tmpl.id,
          campaignName: 'Chennai Batch 1',
        },
        categories,
        playbooks,
        [svc],
      );
      expect(campaign.status).toBe('draft');
      expect(campaign.name).toBe('Chennai Batch 1');
      expect(campaign.config).toEqual(tmpl.config);

      // Corrupt stored template JSON directly in SQLite and verify safe rejection
      db.prepare('UPDATE campaign_template SET config_json = ? WHERE id = ?').run(
        '{bad json',
        duplicated.id,
      );
      expect(() => templateRepo.getById(duplicated.id)).toThrow(/malformed configuration JSON/i);
    } finally {
      db.close();
    }
  });
});
