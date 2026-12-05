import type { CapturePlan } from './framing.ts';
import type { Operation } from './profile.ts';
import { viewsForOperation, type SeriesView } from './series.ts';

export type Stage = 0 | 1;
export type LiveSetup = { id: string; operation: Operation; plan: CapturePlan };
export type LiveShot = {
  id: string;
  stage: Stage;
  file: File;
  original?: File;
  angle: SeriesView | null;
  manualAngle?: boolean;
  scanned: boolean;
  takenAt: number;
  preferredAt: number;
};
export type LivePair = { view: SeriesView; before: LiveShot; after: LiveShot };
export type LiveComparison = {
  setup: LiveSetup;
  pairs: LivePair[];
  shots: readonly LiveShot[];
  missing: number;
  alternates: number;
  gaps: { view: SeriesView; stage: Stage }[];
  unknown: [number, number];
};

function preferShot(shot: LiveShot, previous: LiveShot) {
  // A deliberate choice in the review takes precedence over classification and recency.
  if (shot.preferredAt !== previous.preferredAt) return shot.preferredAt > previous.preferredAt;
  if (!!shot.manualAngle !== !!previous.manualAngle) return !!shot.manualAngle;
  return shot.takenAt >= previous.takenAt;
}

export function selectLiveShots(shots: readonly LiveShot[], stage: Stage, operation: Operation) {
  const selected = new Map<SeriesView, LiveShot>();
  const allowed = viewsForOperation(operation);
  for (const shot of shots) {
    if (shot.stage !== stage || !shot.angle || !allowed.includes(shot.angle)) continue;
    const previous = selected.get(shot.angle);
    if (!previous || preferShot(shot, previous)) selected.set(shot.angle, shot);
  }
  return selected;
}

export function matchLiveSeries(shots: readonly LiveShot[], setup: LiveSetup): LiveComparison {
  const before = selectLiveShots(shots, 0, setup.operation);
  const after = selectLiveShots(shots, 1, setup.operation);
  const pairs: LivePair[] = [];
  const gaps: LiveComparison['gaps'] = [];
  for (const view of viewsForOperation(setup.operation)) {
    const first = before.get(view);
    const second = after.get(view);
    if (first && second) pairs.push({ view, before: first, after: second });
    else if (first || second) gaps.push({ view, stage: first ? 1 : 0 });
  }
  const pairedViews = new Set(pairs.map(pair => pair.view));
  const alternates = shots.filter(shot => shot.angle && pairedViews.has(shot.angle)).length - pairs.length * 2;
  const unknown: [number, number] = [0, 0];
  for (const shot of shots) if (!shot.angle) unknown[shot.stage]++;
  return { setup, pairs, shots: [...shots], missing: shots.length - pairs.length * 2 - alternates, alternates, gaps, unknown };
}
