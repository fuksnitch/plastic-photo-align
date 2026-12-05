import type { CapturePlan } from './framing.ts';
import type { Operation } from './profile.ts';
import { viewsForOperation, type SeriesView } from './series.ts';

export type Stage = 0 | 1;
export type LiveSetup = { id: string; operation: Operation; plan: CapturePlan };
export type LiveShot = {
  id: string;
  stage: Stage;
  file: File;
  angle: SeriesView | null;
  scanned: boolean;
  takenAt: number;
  preferredAt: number;
};
export type LivePair = { view: SeriesView; before: LiveShot; after: LiveShot };
export type LiveComparison = { setup: LiveSetup; pairs: LivePair[]; missing: number; alternates: number };

export function selectLiveShots(shots: readonly LiveShot[], stage: Stage, operation: Operation) {
  const selected = new Map<SeriesView, LiveShot>();
  const allowed = viewsForOperation(operation);
  for (const shot of shots) {
    if (shot.stage !== stage || !shot.angle || !allowed.includes(shot.angle)) continue;
    const previous = selected.get(shot.angle);
    if (!previous || shot.preferredAt > previous.preferredAt ||
      (shot.preferredAt === previous.preferredAt && shot.takenAt >= previous.takenAt)) selected.set(shot.angle, shot);
  }
  return selected;
}

export function matchLiveSeries(shots: readonly LiveShot[], setup: LiveSetup): LiveComparison {
  const before = selectLiveShots(shots, 0, setup.operation);
  const after = selectLiveShots(shots, 1, setup.operation);
  const pairs = viewsForOperation(setup.operation).flatMap(view => {
    const first = before.get(view);
    const second = after.get(view);
    return first && second ? [{ view, before: first, after: second }] : [];
  });
  const pairedViews = new Set(pairs.map(pair => pair.view));
  const alternates = shots.filter(shot => shot.angle && pairedViews.has(shot.angle)).length - pairs.length * 2;
  return { setup, pairs, missing: shots.length - pairs.length * 2 - alternates, alternates };
}
