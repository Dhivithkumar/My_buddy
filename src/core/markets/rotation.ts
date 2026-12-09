import type { CategoryDefinition } from '../../shared/schemas';
import {
  DEFAULT_COUNTRY_COMPLIANCE_POLICY,
  resolveCountryPolicyTier,
  type CountryCompliancePolicy,
} from '../compliance/countries';

export type MarketCellLastStatus = 'never' | 'completed' | 'partial' | 'skipped' | 'failed';

export interface MarketCellRecord {
  id: string;
  countryCode: string;
  city: string;
  state: string | null;
  categoryCode: string;
  enabled: boolean;
  sortOrder: number;
  lastRunAt: string | null;
  lastStatus: MarketCellLastStatus;
  lastSkipReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MarketRotationStateRecord {
  id: string;
  cursorSortOrder: number;
  lastCellId: string | null;
  totalCycles: number;
  updatedAt: string;
}

export interface MarketCellSkipDecision {
  cell: MarketCellRecord;
  eligible: boolean;
  skipReason: string | null;
}

export function validateMarketCellEntry(
  input: { countryCode: string; city: string; categoryCode: string },
  categories: readonly CategoryDefinition[],
): { valid: boolean; errors: string[]; normalizedCountry: string; normalizedCity: string; normalizedCategory: string } {
  const errors: string[] = [];
  const normalizedCountry = input.countryCode.trim().toUpperCase();
  const normalizedCity = input.city.trim();
  const normalizedCategory = input.categoryCode.trim().toLowerCase();

  if (!/^[A-Z]{2}$/.test(normalizedCountry)) {
    errors.push('Country must be a valid 2-letter ISO code (e.g. IN, US, GB, AU).');
  }
  if (!normalizedCity || normalizedCity.length > 80) {
    errors.push('City is required and must be at most 80 characters.');
  }

  const category = categories.find((c) => c.code === normalizedCategory);
  if (!category) {
    errors.push(`Category "${normalizedCategory}" does not exist in catalog.`);
  } else if (!category.active) {
    errors.push(`Category "${category.name}" is inactive.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    normalizedCountry,
    normalizedCity,
    normalizedCategory,
  };
}

export function evaluateMarketCellEligibility(
  cell: MarketCellRecord,
  options: {
    categories: readonly CategoryDefinition[];
    compliancePolicy?: CountryCompliancePolicy;
    alreadyAttemptedCellIds?: ReadonlySet<string>;
  },
): MarketCellSkipDecision {
  if (!cell.enabled) {
    return { cell, eligible: false, skipReason: 'disabled' };
  }

  if (options.alreadyAttemptedCellIds?.has(cell.id)) {
    return { cell, eligible: false, skipReason: 'already_processed_in_cycle' };
  }

  const validation = validateMarketCellEntry(
    { countryCode: cell.countryCode, city: cell.city, categoryCode: cell.categoryCode },
    options.categories,
  );
  if (!validation.valid) {
    return {
      cell,
      eligible: false,
      skipReason: `invalid_entry: ${validation.errors.join(' ')}`,
    };
  }

  const policy = options.compliancePolicy ?? DEFAULT_COUNTRY_COMPLIANCE_POLICY;
  const { tier } = resolveCountryPolicyTier(cell.countryCode, policy);
  if (tier === 'excluded' || tier === 'unknown') {
    return {
      cell,
      eligible: false,
      skipReason: `country_excluded (${cell.countryCode})`,
    };
  }

  return { cell, eligible: true, skipReason: null };
}

export interface MarketRotationPlan {
  orderedQueue: MarketCellRecord[];
  skipped: MarketCellSkipDecision[];
}

/**
 * Produces a fair, deterministic circular rotation ordering starting immediately after
 * `cursorSortOrder` (and wrapping cleanly across the full sorted list), avoiding repeated
 * selection of the same head cell across cycles.
 */
export function selectNextMarketRotationQueue(
  cells: readonly MarketCellRecord[],
  state: MarketRotationStateRecord,
  options: {
    categories: readonly CategoryDefinition[];
    compliancePolicy?: CountryCompliancePolicy;
    alreadyAttemptedCellIds?: ReadonlySet<string>;
  },
): MarketRotationPlan {
  const sorted = [...cells].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id.localeCompare(b.id);
  });

  if (sorted.length === 0) {
    return { orderedQueue: [], skipped: [] };
  }

  let startIdx = sorted.findIndex((c) => c.sortOrder > state.cursorSortOrder);
  if (startIdx < 0) {
    startIdx = 0;
  }

  const rotated = [...sorted.slice(startIdx), ...sorted.slice(0, startIdx)];
  const orderedQueue: MarketCellRecord[] = [];
  const skipped: MarketCellSkipDecision[] = [];

  for (const cell of rotated) {
    const decision = evaluateMarketCellEligibility(cell, options);
    if (decision.eligible) {
      orderedQueue.push(cell);
    } else {
      skipped.push(decision);
    }
  }

  return { orderedQueue, skipped };
}

export function computeNextCursorAfterCell(
  cells: readonly MarketCellRecord[],
  processedCell: MarketCellRecord,
  wrappedPastEnd: boolean,
  currentCycles: number,
): { nextCursorSortOrder: number; nextTotalCycles: number } {
  const maxOrder = cells.reduce((max, c) => Math.max(max, c.sortOrder), 0);
  const hitEnd = processedCell.sortOrder >= maxOrder;
  return {
    nextCursorSortOrder: hitEnd ? 0 : processedCell.sortOrder,
    nextTotalCycles: wrappedPastEnd || hitEnd ? currentCycles + 1 : currentCycles,
  };
}
