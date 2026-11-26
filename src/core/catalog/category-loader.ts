import {
  CategoryListSchema,
  type CategoryDefinition,
  type CategoryLoadResult,
} from '../../shared/schemas';

/**
 * Parses and validates category definitions JSON, rejecting duplicate codes,
 * empty names, and schema violations with explicit error messages.
 */
export function parseAndValidateCategories(rawJson: string): CategoryLoadResult {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (err) {
    return {
      categories: [],
      errors: [
        `categories.json contains invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }

  const schemaResult = CategoryListSchema.safeParse(parsedJson);
  if (!schemaResult.success) {
    const errors = schemaResult.error.issues.map((issue) => {
      const loc = issue.path.length ? issue.path.join('.') : 'root';
      return `categories.json [${loc}]: ${issue.message}`;
    });
    return { categories: [], errors };
  }

  const seenCodes = new Set<string>();
  const duplicateErrors: string[] = [];
  const validCategories: CategoryDefinition[] = [];

  for (const cat of schemaResult.data) {
    const normalizedCode = cat.code.toLowerCase();
    if (seenCodes.has(normalizedCode)) {
      duplicateErrors.push(`Duplicate category code detected: "${cat.code}"`);
      continue;
    }
    seenCodes.add(normalizedCode);
    validCategories.push(cat);
  }

  if (duplicateErrors.length > 0) {
    return {
      categories: [],
      errors: duplicateErrors,
    };
  }

  return {
    categories: validCategories,
    errors: [],
  };
}
