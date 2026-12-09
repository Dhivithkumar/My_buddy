import fs from 'node:fs';
import path from 'node:path';
import { dialog } from 'electron';
import {
  formatCsvHeaderLine,
  serializeProspectCsvRow,
  UTF8_BOM,
  type ExportActivityRow,
  type ExportContactRow,
  type ExportProspectRow,
  type ExportScoreComponentRow,
} from '../../core/export';
import { newUlid } from '../../core/ids';
import type { SqliteDatabase } from '../../db/client';
import { ExportRepository } from '../../db/repo/export-repo';
import type { ExportProspectsInput } from '../../shared/schemas';
import type { ExportProgressEvent, ExportResultDto } from '../../shared/types';
import { buildProspectsXlsxBuffer } from './xlsx';

const EXPORT_BATCH_SIZE = 200;

export class MainExporter {
  private readonly exportRepo: ExportRepository;

  constructor(db: SqliteDatabase) {
    this.exportRepo = new ExportRepository(db);
  }

  async exportToFilePath(
    filePath: string,
    input: ExportProspectsInput,
    onProgress?: (event: ExportProgressEvent) => void,
    signal?: AbortSignal,
  ): Promise<{ rowCount: number }> {
    const exportId = newUlid();
    const total = this.exportRepo.countMatchingProspects({
      mode: input.mode,
      filters: input.filters,
      selectedBusinessIds: input.selectedBusinessIds,
    });

    onProgress?.({
      exportId,
      processed: 0,
      total,
      stage: 'querying',
      message: `Preparing ${total} prospect(s)...`,
    });

    if (input.format === 'csv') {
      const writeStream = fs.createWriteStream(filePath, { encoding: 'utf8' });
      try {
        writeStream.write(UTF8_BOM + formatCsvHeaderLine());
        let processed = 0;

        while (true) {
          if (signal?.aborted) {
            throw new Error('Export cancelled by user');
          }
          const chunk = this.exportRepo.fetchProspectBatch({
            mode: input.mode,
            filters: input.filters,
            selectedBusinessIds: input.selectedBusinessIds,
            limit: EXPORT_BATCH_SIZE,
            offset: processed,
          });
          if (chunk.prospects.length === 0) {
            break;
          }
          let csvChunk = '';
          for (const row of chunk.prospects) {
            csvChunk += serializeProspectCsvRow(row);
          }
          writeStream.write(csvChunk);
          processed += chunk.prospects.length;

          onProgress?.({
            exportId,
            processed,
            total,
            stage: 'writing',
            message: `Exported ${processed}/${total} rows...`,
          });

          // Yield cleanly so UI/Main event loop remains responsive during large exports
          await new Promise<void>((resolve) => setImmediate(resolve));
        }

        await new Promise<void>((resolve, reject) => {
          writeStream.once('error', reject);
          writeStream.end(() => resolve());
        });

        onProgress?.({
          exportId,
          processed,
          total,
          stage: 'completed',
          message: `Saved ${processed} prospect(s) to CSV.`,
        });
        return { rowCount: processed };
      } catch (err) {
        writeStream.destroy();
        if (fs.existsSync(filePath)) {
          fs.rmSync(filePath, { force: true });
        }
        onProgress?.({
          exportId,
          processed: 0,
          total,
          stage: 'failed',
          message: err instanceof Error ? err.message : 'CSV export failed',
        });
        throw err;
      }
    }

    const allProspects: ExportProspectRow[] = [];
    const allContacts: ExportContactRow[] = [];
    const allScoreComponents: ExportScoreComponentRow[] = [];
    const allActivities: ExportActivityRow[] = [];

    let processed = 0;
    while (true) {
      if (signal?.aborted) {
        throw new Error('Export cancelled by user');
      }
      const chunk = this.exportRepo.fetchProspectBatch({
        mode: input.mode,
        filters: input.filters,
        selectedBusinessIds: input.selectedBusinessIds,
        limit: EXPORT_BATCH_SIZE,
        offset: processed,
      });
      if (chunk.prospects.length === 0) {
        break;
      }
      allProspects.push(...chunk.prospects);
      allContacts.push(...chunk.contacts);
      allScoreComponents.push(...chunk.scoreComponents);
      allActivities.push(...chunk.activities);
      processed += chunk.prospects.length;

      onProgress?.({
        exportId,
        processed,
        total,
        stage: 'querying',
        message: `Loaded ${processed}/${total} prospects...`,
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    onProgress?.({
      exportId,
      processed,
      total,
      stage: 'writing',
      message: 'Generating Excel workbook (.xlsx)...',
    });

    const buffer = await buildProspectsXlsxBuffer({
      prospects: allProspects,
      contacts: allContacts,
      scoreComponents: allScoreComponents,
      activities: allActivities,
    });
    await fs.promises.writeFile(filePath, buffer);

    onProgress?.({
      exportId,
      processed,
      total,
      stage: 'completed',
      message: `Saved ${processed} prospect(s) to XLSX.`,
    });
    return { rowCount: processed };
  }

  async promptAndExport(
    input: ExportProspectsInput,
    onProgress?: (event: ExportProgressEvent) => void,
  ): Promise<ExportResultDto> {
    const ext = input.format === 'xlsx' ? 'xlsx' : 'csv';
    const defaultStamp = new Date().toISOString().slice(0, 10);
    const saveResult = await dialog.showSaveDialog({
      title: `Export Prospects (${ext.toUpperCase()})`,
      defaultPath: `my-buddy-prospects-${defaultStamp}.${ext}`,
      filters: [
        ext === 'xlsx'
          ? { name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] }
          : { name: 'CSV UTF-8 (*.csv)', extensions: ['csv'] },
      ],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { saved: false, cancelled: true, rowCount: 0 };
    }

    const { rowCount } = await this.exportToFilePath(saveResult.filePath, input, onProgress);
    return {
      saved: true,
      fileName: path.basename(saveResult.filePath),
      rowCount,
    };
  }
}
