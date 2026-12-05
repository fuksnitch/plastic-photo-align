import type { Rect, Size } from './alignment.ts';
import { comparisonCrop } from './profile.ts';

export const planLabels = { close: 'Крупный план', wide: 'Общий план' } as const;
export type CapturePlan = keyof typeof planLabels;
export type FaceFraming = 'whole' | 'cropped' | 'unknown';

const landscapeCloseCrop = { width: 1200, height: 960, aspect: 5 / 4 } as const;

export function faceFraming(bounds: Rect, image: Size): FaceFraming {
  if (bounds.width < image.width * 0.18 || bounds.height < image.height * 0.28) return 'unknown';
  const x = Math.max(3, image.width * 0.015);
  const y = Math.max(3, image.height * 0.015);
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  if (bounds.x < -x || bounds.y < -y || right > image.width + x || bottom > image.height + y) return 'cropped';
  return bounds.x >= x && bounds.y >= y && right <= image.width - x && bottom <= image.height - y
    ? 'whole' : 'unknown';
}

export function pairFraming(
  selected: CapturePlan, before: Size, after: Size, first: FaceFraming, second: FaceFraming,
) {
  let plan = selected;
  if (first === 'whole' && second === 'whole') plan = 'wide';
  if (first === 'cropped' && second === 'cropped') plan = 'close';
  const mismatch = first === 'whole' && second === 'cropped' || first === 'cropped' && second === 'whole';
  const crop = plan === 'close' && [before, after].every(photo => photo.width >= photo.height * 1.15)
    ? landscapeCloseCrop : comparisonCrop;
  return { plan, changed: plan !== selected, mismatch, crop };
}
