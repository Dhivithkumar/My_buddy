import type { ServiceOpportunityRuleRecord, ServiceOpportunityTriggerCondition } from '../../core/opportunity/service-rules-matrix';
import type { SqliteDatabase } from '../client';

interface ServiceOpportunityRuleRow {
  id: string;
  service_code: string;
  opportunity_code: string;
  title: string;
  problem_summary: string;
  angle: string;
  trigger_condition: ServiceOpportunityTriggerCondition;
  confidence: 'low' | 'med' | 'high';
  priority: number;
  active: number;
}

export class ServiceOpportunityRepository {
  constructor(private readonly db: SqliteDatabase) {}

  listActive(): ServiceOpportunityRuleRecord[] {
    try {
      const rows = this.db
        .prepare<[], ServiceOpportunityRuleRow>(
          `SELECT id, service_code, opportunity_code, title, problem_summary, angle,
                  trigger_condition, confidence, priority, active
           FROM service_opportunity_rule
           WHERE active = 1
           ORDER BY priority DESC, service_code ASC`,
        )
        .all();

      return rows.map((r) => ({
        id: r.id,
        serviceCode: r.service_code,
        opportunityCode: r.opportunity_code,
        title: r.title,
        problemSummary: r.problem_summary,
        angle: r.angle,
        triggerCondition: r.trigger_condition,
        confidence: r.confidence,
        priority: r.priority,
        active: r.active === 1,
      }));
    } catch {
      return [];
    }
  }
}
