import type { ZodType } from 'zod';
import {
  CategoryCodeInputSchema,
  CreateCampaignFromTemplateInputSchema,
  CreateCampaignInputSchema,
  CreateServiceInputSchema,
  CreateTemplateInputSchema,
  DummyJobPayload,
  DuplicateCampaignInputSchema,
  DuplicateTemplateInputSchema,
  EnqueueDummyJobInputSchema,
  IdInputSchema,
  ListJobsInput,
  ListJobsInputSchema,
  ProfileSettingsSchema,
  SetServiceActiveInputSchema,
  UpdateCampaignInputSchema,
  UpdatePlaybookInputSchema,
  UpdateServiceInputSchema,
  UpdateTemplateInputSchema,
  ValidatePlaybookInputSchema,
} from './schemas';

function parseWithSchema<T>(schema: ZodType<T>, rawInput: unknown, actionLabel: string): T {
  const result = schema.safeParse(rawInput);
  if (!result.success) {
    const issue = result.error.issues[0];
    const pathText = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    throw new Error(
      `Invalid IPC payload for ${actionLabel}: ${pathText}${issue?.message ?? 'validation failed'}`,
    );
  }
  return result.data;
}

export function parseEnqueueDummyInput(rawInput: unknown): DummyJobPayload {
  return parseWithSchema(EnqueueDummyJobInputSchema, rawInput, 'enqueueDummy');
}

export function parseListJobsInput(rawInput: unknown): Required<ListJobsInput> {
  if (rawInput === undefined) {
    return { limit: 25 };
  }
  return parseWithSchema(ListJobsInputSchema, rawInput, 'listRecent');
}

export function parseCreateServiceInput(rawInput: unknown) {
  return parseWithSchema(CreateServiceInputSchema, rawInput, 'services.create');
}

export function parseUpdateServiceInput(rawInput: unknown) {
  return parseWithSchema(UpdateServiceInputSchema, rawInput, 'services.update');
}

export function parseSetServiceActiveInput(rawInput: unknown) {
  return parseWithSchema(SetServiceActiveInputSchema, rawInput, 'services.setActive');
}

export function parseCategoryCodeInput(rawInput: unknown) {
  return parseWithSchema(CategoryCodeInputSchema, rawInput, 'catalog.categoryCode');
}

export function parseValidatePlaybookInput(rawInput: unknown) {
  return parseWithSchema(ValidatePlaybookInputSchema, rawInput, 'catalog.validatePlaybook');
}

export function parseUpdatePlaybookInput(rawInput: unknown) {
  return parseWithSchema(UpdatePlaybookInputSchema, rawInput, 'catalog.updatePlaybook');
}

export function parseIdInput(rawInput: unknown, actionLabel = 'id') {
  return parseWithSchema(IdInputSchema, rawInput, actionLabel);
}

export function parseCreateCampaignInput(rawInput: unknown) {
  return parseWithSchema(CreateCampaignInputSchema, rawInput, 'campaigns.create');
}

export function parseUpdateCampaignInput(rawInput: unknown) {
  return parseWithSchema(UpdateCampaignInputSchema, rawInput, 'campaigns.update');
}

export function parseDuplicateCampaignInput(rawInput: unknown) {
  return parseWithSchema(DuplicateCampaignInputSchema, rawInput, 'campaigns.duplicate');
}

export function parseCreateTemplateInput(rawInput: unknown) {
  return parseWithSchema(CreateTemplateInputSchema, rawInput, 'templates.create');
}

export function parseUpdateTemplateInput(rawInput: unknown) {
  return parseWithSchema(UpdateTemplateInputSchema, rawInput, 'templates.update');
}

export function parseDuplicateTemplateInput(rawInput: unknown) {
  return parseWithSchema(DuplicateTemplateInputSchema, rawInput, 'templates.duplicate');
}

export function parseCreateCampaignFromTemplateInput(rawInput: unknown) {
  return parseWithSchema(
    CreateCampaignFromTemplateInputSchema,
    rawInput,
    'templates.createCampaignFromTemplate',
  );
}

export function parseUpdateProfileInput(rawInput: unknown) {
  return parseWithSchema(ProfileSettingsSchema, rawInput, 'settings.updateProfile');
}
