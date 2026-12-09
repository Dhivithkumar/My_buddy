import { newUlid, nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

export interface AuditEntryInput {
  actor: 'human' | 'system' | 'worker';
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

export class AuditRepository {
  constructor(private readonly db: SqliteDatabase) {}

  record(input: AuditEntryInput): string {
    const id = newUlid();
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        now,
        input.actor,
        input.action,
        input.entity,
        input.entityId,
        input.before !== undefined ? JSON.stringify(input.before) : null,
        input.after !== undefined ? JSON.stringify(input.after) : null,
      );
    return id;
  }
}
