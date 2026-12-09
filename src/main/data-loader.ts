import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { Logger } from 'pino';
import { parseAndValidateCategories } from '../core/catalog/category-loader';
import {
  loadAllPlaybooks,
  parseAndValidatePlaybook,
} from '../core/catalog/playbook-loader';
import { parseDenylistDomains } from '../core/normalize/domain';
import type {
  CategoryLoadResult,
  PlaybookLoadError,
  PlaybookRules,
  ServiceRecord,
} from '../shared/schemas';

export class CatalogDataLoader {
  private readonly dataDir: string;

  constructor(private readonly logger: Logger) {
    this.dataDir = this.resolveDataDir();
  }

  getDataDir(): string {
    return this.dataDir;
  }

  loadDenylistDomains(): Set<string> {
    const denyPath = path.join(this.dataDir, 'denylist-domains.txt');
    if (!fs.existsSync(denyPath)) {
      this.logger.warn({ denyPath }, 'Domain denylist file not found');
      return new Set();
    }
    return parseDenylistDomains(fs.readFileSync(denyPath, 'utf8'));
  }

  private resolveDataDir(): string {
    const candidates = [
      app.isPackaged ? path.join(process.resourcesPath, 'data') : '',
      path.resolve(app.getAppPath(), 'data'),
      path.resolve(process.cwd(), 'data'),
    ].filter((p) => p.length > 0);

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return candidates[0] ?? path.resolve(process.cwd(), 'data');
  }

  loadCategories(): CategoryLoadResult {
    const categoriesPath = path.join(this.dataDir, 'categories.json');
    if (!fs.existsSync(categoriesPath)) {
      const message = 'Category definitions file (data/categories.json) is missing';
      this.logger.error({ categoriesPath }, message);
      return { categories: [], errors: [message] };
    }

    const rawJson = fs.readFileSync(categoriesPath, 'utf8');
    const result = parseAndValidateCategories(rawJson);
    if (result.errors.length > 0) {
      this.logger.warn({ errors: result.errors }, 'Category definitions validation failed');
    }
    return result;
  }

  loadSeedPlaybooks(services: readonly ServiceRecord[]): {
    categories: CategoryLoadResult;
    defaults: PlaybookRules[];
    errors: PlaybookLoadError[];
  } {
    const categoriesPath = path.join(this.dataDir, 'categories.json');
    const playbooksDir = path.join(this.dataDir, 'playbooks');

    const categoriesJson = fs.existsSync(categoriesPath)
      ? fs.readFileSync(categoriesPath, 'utf8')
      : '[]';

    const playbookFiles: Record<string, string> = {};
    const fsErrors: PlaybookLoadError[] = [];

    if (!fs.existsSync(playbooksDir)) {
      fsErrors.push({
        source: 'data/playbooks',
        message: 'Playbooks directory is missing',
      });
    } else {
      const entries = fs.readdirSync(playbooksDir).filter((name) => name.endsWith('.json'));
      for (const fileName of entries) {
        playbookFiles[fileName] = fs.readFileSync(path.join(playbooksDir, fileName), 'utf8');
      }
    }

    const bundle = loadAllPlaybooks(playbookFiles, categoriesJson, services);
    const errors = [...fsErrors, ...bundle.errors];
    if (errors.length > 0) {
      this.logger.warn({ errors }, 'Playbook loader reported validation errors');
    }

    return {
      categories: {
        categories: bundle.categories,
        errors: bundle.categoryErrors,
      },
      defaults: bundle.playbooks.map((p) => p.rules),
      errors,
    };
  }

  loadDefaultPlaybookForCategory(
    categoryCode: string,
    services: readonly ServiceRecord[],
  ): PlaybookRules {
    const categoriesResult = this.loadCategories();
    if (categoriesResult.errors.length > 0) {
      throw new Error(categoriesResult.errors[0] ?? 'Invalid category definitions');
    }

    const filePath = path.join(this.dataDir, 'playbooks', `${categoryCode}.json`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Default playbook file for category "${categoryCode}" not found`);
    }

    const rawJson = fs.readFileSync(filePath, 'utf8');
    const validated = parseAndValidatePlaybook(
      rawJson,
      `${categoryCode}.json`,
      categoriesResult.categories,
      services,
      categoryCode,
    );

    if (!validated.valid || !validated.parsed) {
      throw new Error(validated.errors[0] ?? 'Default playbook failed validation');
    }

    return validated.parsed;
  }
}
