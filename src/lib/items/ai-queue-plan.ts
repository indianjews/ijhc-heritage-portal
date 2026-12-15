import { batchEligible, roundRobin, type BatchSchedule } from '@/lib/upload/batch-schedule';

/**
 * Which queued readings a run tries, and in what order. Pure.
 *
 *   * A reading on an item with no batch (the experts' bulk upload) is
 *     eligible as before.
 *   * A reading in an archive batch is eligible only when the batch is not
 *     paused and the Israel hour is inside its active hours. A batch the run
 *     cannot see is treated as closed — never read by accident.
 *   * The run's cap is shared round-robin: one reading from each lane in turn.
 *     The lane with no batch goes first, then batches by who was served
 *     longest ago (never first), so a 2,000-scan batch cannot starve a
 *     twenty-scan one, and the oldest reading in each lane goes first.
 *   * A reading on a record that is not an expert's (`budgeted`) also needs
 *     room in the day's AI_DAILY_BUDGET: at most `budgetRoom` of them per run.
 *     An expert's readings are not counted against it (15.12.2026).
 */

export interface QueuedCandidate {
  id: string;
  created_at: string;
  batchId: string | null;
  /** True unless the record was uploaded by a content expert or an administrator. */
  budgeted?: boolean;
}

export interface PlannedBatch extends BatchSchedule {
  id: string;
  last_processed_at: string | null;
}

export interface QueuePlan {
  /** Analysis ids, in the order to try them; at most `cap`. */
  order: string[];
  /** Batch id of each planned reading (null = no batch). */
  batchOf: Map<string, string | null>;
  eligibleBatches: number;
  pausedBatches: number;
  outOfHoursBatches: number;
  /** Eligible readings left out only because the budget room was used up. */
  heldForBudget: number;
}

export function planQueue(
  candidates: QueuedCandidate[], batches: PlannedBatch[], hour: number, cap: number, budgetRoom: number = cap,
): QueuePlan {
  const byId = new Map(batches.map((b) => [b.id, b]));
  const unbatched: QueuedCandidate[] = [];
  const lanes = new Map<string, QueuedCandidate[]>();
  const paused = new Set<string>();
  const outOfHours = new Set<string>();

  const sorted = [...candidates].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  for (const candidate of sorted) {
    if (!candidate.batchId) { unbatched.push(candidate); continue; }
    const batch = byId.get(candidate.batchId);
    if (!batch) continue;
    if (batch.is_paused) { paused.add(batch.id); continue; }
    if (!batchEligible(batch, hour)) { outOfHours.add(batch.id); continue; }
    const lane = lanes.get(batch.id) ?? [];
    lane.push(candidate);
    lanes.set(batch.id, lane);
  }

  const batchLanes = [...lanes.entries()]
    .sort(([a], [b]) => {
      const at = byId.get(a)!.last_processed_at;
      const bt = byId.get(b)!.last_processed_at;
      if (at === bt) return a.localeCompare(b);
      if (at === null) return -1;
      if (bt === null) return 1;
      return at.localeCompare(bt);
    })
    .map(([, lane]) => lane);

  let room = Math.max(0, budgetRoom);
  let held = 0;
  const lanesInOrder = unbatched.length ? [unbatched, ...batchLanes] : batchLanes;
  const picked = roundRobin(lanesInOrder, Math.max(0, cap), (candidate) => {
    if (!candidate.budgeted) return true;
    if (room > 0) { room -= 1; return true; }
    held += 1;
    return false;
  });
  return {
    order: picked.map((c) => c.id),
    batchOf: new Map(picked.map((c) => [c.id, c.batchId])),
    eligibleBatches: lanes.size,
    pausedBatches: paused.size,
    outOfHoursBatches: outOfHours.size,
    heldForBudget: held,
  };
}
