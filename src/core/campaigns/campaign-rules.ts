import {
  CampaignConfigSchema,
  type CampaignConfig,
  type CampaignRecord,
  type CampaignTemplateRecord,
  type CategoryDefinition,
  type PlaybookRecord,
  type ServiceRecord,
} from '../../shared/schemas';

/**
 * Validates that every selected category has an active definition and valid playbook,
 * and that every selected service exists and is active.
 */
export function validateCampaignReferences(
  config: CampaignConfig,
  categories: readonly CategoryDefinition[],
  playbooks: readonly PlaybookRecord[],
  services: readonly ServiceRecord[],
): string[] {
  const errors: string[] = [];
  const categoryMap = new Map(categories.map((c) => [c.code, c]));
  const playbookMap = new Map(playbooks.map((p) => [p.categoryCode, p]));
  const serviceMap = new Map(services.map((s) => [s.code, s]));

  for (const catCode of config.categoryCodes) {
    const cat = categoryMap.get(catCode);
    if (!cat) {
      errors.push(`Selected category "${catCode}" does not exist`);
      continue;
    }
    if (!cat.active) {
      errors.push(`Selected category "${cat.name}" is inactive`);
    }
    const playbook = playbookMap.get(catCode);
    if (!playbook) {
      errors.push(`Category "${cat.name}" does not have a loaded playbook`);
    } else if (playbook.validationErrors.length > 0) {
      errors.push(`Playbook for "${cat.name}" has validation errors and cannot be used`);
    }
  }

  for (const svcCode of config.serviceCodes) {
    const service = serviceMap.get(svcCode);
    if (!service) {
      errors.push(`Selected service "${svcCode}" does not exist in the catalog`);
      continue;
    }
    if (!service.active) {
      errors.push(`Selected service "${service.name}" (${service.code}) is inactive`);
    }
  }

  return errors;
}

/**
 * Builds a clean draft duplicate of a campaign with a new ID, fresh timestamps,
 * and zero runtime execution state.
 */
export function buildDuplicatedCampaign(
  source: CampaignRecord,
  options: { newId: string; nowIso: string; name?: string },
): CampaignRecord {
  const validatedConfig = CampaignConfigSchema.parse(source.config);
  const nextName = options.name?.trim() || `${source.name} (Copy)`;

  return {
    id: options.newId,
    name: nextName,
    config: structuredClone(validatedConfig),
    status: 'draft',
    createdAt: options.nowIso,
    updatedAt: options.nowIso,
  };
}

/**
 * Builds a draft campaign from a saved template after validating the template configuration.
 */
export function buildCampaignFromTemplate(
  template: CampaignTemplateRecord,
  options: { newId: string; nowIso: string; campaignName: string },
): CampaignRecord {
  const validatedConfig = CampaignConfigSchema.parse(template.config);
  return {
    id: options.newId,
    name: options.campaignName.trim(),
    config: structuredClone(validatedConfig),
    status: 'draft',
    createdAt: options.nowIso,
    updatedAt: options.nowIso,
  };
}
