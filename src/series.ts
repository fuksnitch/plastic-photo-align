import { operations, type EyeView, type Operation, type View } from './profile.ts';

export const seriesViews = [
  'frontal', 'quarter-left', 'quarter-right', 'profile-left', 'profile-right', 'basal', 'superior', 'rear',
] as const satisfies readonly View['id'][];
export type SeriesView = View['id'];

export function viewsForOperation(operation: Operation): readonly SeriesView[] {
  return operations[operation].views.map(view => view.id);
}

export const seriesMarkers = {
  frontal: [61, 62],
  'quarter-left': [83, 84],
  'quarter-right': [105, 106],
  'profile-left': [121, 122],
  'profile-right': [133, 134],
  basal: [145, 146],
  superior: [157, 158],
  rear: [163, 164],
} as const satisfies Record<SeriesView, readonly [number, number]>;

export function seriesViewLabel(operation: Operation, view: SeriesView) {
  return (operations[operation].views.find(option => option.id === view) ??
    Object.values(operations).flatMap(({ views }): readonly View[] => views).find(option => option.id === view))!.label;
}

export function seriesViewFromYaw(yaw: number): EyeView | null {
  if (!Number.isFinite(yaw)) return null;
  const magnitude = Math.abs(yaw);
  if (magnitude <= 15) return 'frontal';
  if (magnitude < 20 || magnitude > 57) return null;
  return yaw < 0 ? 'quarter-left' : 'quarter-right';
}

// A duplicate prediction leaves both photos unassigned. The order of files is irrelevant.
export function uniqueSeriesViews(guesses: (SeriesView | null)[]) {
  return guesses.map(guess => guess && guesses.filter(other => other === guess).length === 1 ? guess : null);
}
