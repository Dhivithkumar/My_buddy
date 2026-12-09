import type { AreaResolution } from '../../core/discovery/area';
import type { BoundingBox } from '../../core/discovery/types';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

interface AreaCacheRow {
  id: string;
  query: string;
  osm_relation_id: number | null;
  display_name: string;
  country_code: string | null;
  bbox_json: string;
  fetched_at: string;
}

export class AreaCacheRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getByQueryKey(queryKey: string): AreaResolution | null {
    const row = this.db
      .prepare<[string], AreaCacheRow>('SELECT * FROM area_cache WHERE query = ?')
      .get(queryKey);

    if (!row) {
      return null;
    }

    let bbox: BoundingBox;
    try {
      bbox = JSON.parse(row.bbox_json) as BoundingBox;
    } catch {
      return null;
    }

    return {
      queryKey: row.query,
      displayName: row.display_name,
      osmRelationId: row.osm_relation_id,
      countryCode: row.country_code,
      bbox,
    };
  }

  saveArea(area: AreaResolution): AreaResolution {
    const now = nowIsoUtc();
    const bboxJson = JSON.stringify(area.bbox);

    this.db
      .prepare(
        `INSERT INTO area_cache (
          id, query, osm_relation_id, display_name, country_code, bbox_json, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(query) DO UPDATE SET
          osm_relation_id = excluded.osm_relation_id,
          display_name = excluded.display_name,
          country_code = excluded.country_code,
          bbox_json = excluded.bbox_json,
          fetched_at = excluded.fetched_at`,
      )
      .run(
        newUlid(),
        area.queryKey,
        area.osmRelationId,
        area.displayName,
        area.countryCode,
        bboxJson,
        now,
      );

    return area;
  }
}
