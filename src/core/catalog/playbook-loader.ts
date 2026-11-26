import {
  PlaybookRulesSchema,
  type CategoryDefinition,
  type PlaybookLoadError,
  type PlaybookRules,
  type PlaybookValidationResult,
  type ServiceRecord,
} from '../../shared/schemas';
import { parseAndValidateCategories } from './category-loader';

export interface ValidatedPlaybookFile {
  fileName: string;
  rules: PlaybookRules;
}

export interface CorePlaybookLoadBundle {
  categories: CategoryDefinition[];
  categoryErrors: string[];
  playbooks: ValidatedPlaybookFile[];
  errors: PlaybookLoadError[];
}

function findDuplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const dupes: string[] = [];
  for (const val of values) {
    if (seen.has(val)) {
      dupes.push(val);
    } else {
      seen.add(val);
    }
  }
  return dupes;
}

/**
 * Validates semantic and cross-entity references of a parsed playbook against
 * loaded categories and the service catalog.
 */
export function validatePlaybookReferences(
  rules: PlaybookRules,
  categories: readonly CategoryDefinition[],
  services: readonly ServiceRecord[],
  expectedCategoryCode?: string,
): string[] {
  const errors: string[] = [];

  if (expectedCategoryCode && rules.categoryCode !== expectedCategoryCode) {
    errors.push(
      `Playbook categoryCode "${rules.categoryCode}" does not match expected category "${expectedCategoryCode}"`,
    );
  }

  const categoryExists = categories.some((c) => c.code === rules.categoryCode);
  if (!categoryExists) {
    errors.push(`Unknown category reference: "${rules.categoryCode}"`);
  }

  for (const dupSignal of findDuplicates(rules.signals.map((s) => s.code))) {
    errors.push(`Duplicate signal code "${dupSignal}" in playbook "${rules.categoryCode}"`);
  }
  for (const dupRule of findDuplicates(rules.rules.map((r) => r.code))) {
    errors.push(`Duplicate rule code "${dupRule}" in playbook "${rules.categoryCode}"`);
  }
  for (const dupAngle of findDuplicates(rules.outreachAngles.map((a) => a.code))) {
    errors.push(`Duplicate outreach angle code "${dupAngle}" in playbook "${rules.categoryCode}"`);
  }

  const signalCodes = new Set(rules.signals.map((s) => s.code));
  const angleCodes = new Set(rules.outreachAngles.map((a) => a.code));
  const serviceCodes = new Set(services.map((s) => s.code));

  for (const svcCode of rules.associatedServiceCodes) {
    if (!serviceCodes.has(svcCode)) {
      errors.push(
        `Playbook "${rules.categoryCode}" references unknown associated service "${svcCode}"`,
      );
    }
  }

  for (const rule of rules.rules) {
    if (!signalCodes.has(rule.signalCode)) {
      errors.push(
        `Rule "${rule.code}" references unknown signalCode "${rule.signalCode}"`,
      );
    }
    if (!angleCodes.has(rule.angle)) {
      errors.push(
        `Rule "${rule.code}" references unknown outreach angle "${rule.angle}"`,
      );
    }
    if (rule.serviceCode !== null && !serviceCodes.has(rule.serviceCode)) {
      errors.push(
        `Rule "${rule.code}" references unknown serviceCode "${rule.serviceCode}"`,
      );
    }
  }

  return errors;
}

/**
 * Parses a raw JSON playbook string and validates its structure and references.
 */
export function parseAndValidatePlaybook(
  rawJson: string,
  sourceLabel: string,
  categories: readonly CategoryDefinition[],
  services: readonly ServiceRecord[],
  expectedCategoryCode?: string,
): PlaybookValidationResult {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (err) {
    return {
      valid: false,
      errors: [
        `${sourceLabel}: Invalid JSON (${err instanceof Error ? err.message : String(err)})`,
      ],
      parsed: null,
    };
  }

  const schemaResult = PlaybookRulesSchema.safeParse(parsedJson);
  if (!schemaResult.success) {
    const errors = schemaResult.error.issues.map((issue) => {
      const loc = issue.path.length ? issue.path.join('.') : 'root';
      return `${sourceLabel} [${loc}]: ${issue.message}`;
    });
    return {
      valid: false,
      errors,
      parsed: null,
    };
  }

  const refErrors = validatePlaybookReferences(
    schemaResult.data,
    categories,
    services,
    expectedCategoryCode,
  );
  if (refErrors.length > 0) {
    return {
      valid: false,
      errors: refErrors.map((msg) => `${sourceLabel}: ${msg}`),
      parsed: null,
    };
  }

  return {
    valid: true,
    errors: [],
    parsed: schemaResult.data,
  };
}

/**
 * Pure loader that validates categories.json and a map of playbook JSON files
 * against the service catalog without performing direct filesystem I/O.
 */
export function loadAllPlaybooks(
  playbookFiles: Record<string, string>,
  categoriesJson: string,
  services: readonly ServiceRecord[],
): CorePlaybookLoadBundle {
  const categoryResult = parseAndValidateCategories(categoriesJson);
  const errors: PlaybookLoadError[] = categoryResult.errors.map((message) => ({
    source: 'data/categories.json',
    message,
  }));

  const playbooks: ValidatedPlaybookFile[] = [];
  const seenPlaybookCategories = new Set<string>();

  for (const [fileName, rawJson] of Object.entries(playbookFiles).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const validation = parseAndValidatePlaybook(
      rawJson,
      fileName,
      categoryResult.categories,
      services,
    );

    if (!validation.valid || !validation.parsed) {
      for (const message of validation.errors) {
        errors.push({ source: fileName, message });
      }
      continue;
    }

    if (seenPlaybookCategories.has(validation.parsed.categoryCode)) {
      errors.push({
        source: fileName,
        message: `Duplicate playbook for category "${validation.parsed.categoryCode}"`,
      });
      continue;
    }

    seenPlaybookCategories.add(validation.parsed.categoryCode);
    playbooks.push({
      fileName,
      rules: validation.parsed,
    });
  }

  return {
    categories: categoryResult.categories,
    categoryErrors: categoryResult.errors,
    playbooks,
    errors,
  };
}
