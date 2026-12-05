import { seriesViewFromYaw, viewsForOperation } from './series.ts';
import type { Operation } from './profile.ts';
import type { CapturePlan } from './framing.ts';
import type { Detection } from './auto-landmarks.ts';

let markerTools: typeof import('./auto-markers.ts') | null = null;
let closeModel: (() => void) | undefined;

export const matchSeriesMarkers: typeof import('./auto-markers.ts')['matchMarkers'] = (...args) =>
  markerTools?.matchMarkers(...args) ?? null;

export function closeSeriesDetector() {
  closeModel?.();
}

export async function inspectSeriesPhoto(photo: HTMLCanvasElement, operation: Operation, plan: CapturePlan,
  current: () => boolean) {
  try { markerTools ??= await import('./auto-markers.ts'); } catch { /* Manual selection is still available. */ }
  if (!current()) return null;
  let marker = null;
  try { marker = markerTools?.readMarkerPair(photo) ?? null; } catch { /* A failed read leaves the view unset. */ }
  let angle = marker?.view ?? null;
  if (angle && !viewsForOperation(operation).includes(angle)) angle = null;
  let face: Detection | null = null;
  if ((!angle || plan === 'close') && (operation === 'rhinoplasty' || operation === 'smas')) {
    try {
      const { getDetector, closeDetector } = await import('./auto-landmarks.ts');
      if (!current()) return null;
      closeModel = closeDetector;
      const observe = await getDetector();
      if (!current()) return null;
      face = observe(photo, 'any');
      if (!angle && face) angle = seriesViewFromYaw(face.yaw);
    } catch { /* A failed model does not prevent capture or manual pairing. */ }
  }
  return { angle, marker, face };
}
