import type { FindingGroupingService } from '../findings/finding-grouping.service.js';
import { readCheckpoint } from './scan-orchestration.js';

export async function countGroupedProblemsForScans(
  findingGrouping: FindingGroupingService,
  scans: Array<{ id: string; standardScanId: string | null; configSnapshot: string }>,
): Promise<Map<string, number>> {
  const idsByScan = new Map<string, string[]>();
  for (const scan of scans) {
    const ids = [scan.id];
    const linked = scan.standardScanId ?? readCheckpoint(scan.configSnapshot).standardScanId;
    if (linked) {
      ids.push(linked);
    }
    idsByScan.set(scan.id, ids);
  }

  const problemCounts = new Map<string, number>();
  for (const scan of scans) {
    const ids = idsByScan.get(scan.id) ?? [scan.id];
    problemCounts.set(scan.id, await findingGrouping.countProblems(ids));
  }
  return problemCounts;
}
