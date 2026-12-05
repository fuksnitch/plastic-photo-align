import { distance, map, solve, type Anchors, type Point, type Rect, type Size, type Transform } from './alignment.ts';
import { rhinoplastyFrontal as profile, type EyeView, type FaceAlignment } from './profile.ts';
import type { FaceFraming } from './framing.ts';

export type Detection = {
  eyes: { anchors: Anchors; yaw: number } | null;
  forehead: { points: Point[]; yaw: number } | null;
  face: Rect;
  framing: FaceFraming;
  yaw: number;
  relit: boolean;
};

export function acceptableYaw(view: EyeView, yaw: number) {
  switch (view) {
    case 'frontal': return Math.abs(yaw) <= 22;
    case 'quarter-left': return yaw <= -16 && yaw >= -60;
    case 'quarter-right': return yaw >= 16 && yaw <= 60;
  }
}

function centroid(points: Point[]) {
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
}

function residual(transform: Transform, before: Point[], after: Point[]) {
  const width = distance(before[0], before[before.length - 1]);
  return Math.max(...after.map((point, i) => distance(map(transform, point), before[i]))) / width;
}

// Fit a single similarity across the upper face; reject inconsistent shapes rather than warping them.
export function fitForehead(before: Point[], after: Point[]): Transform | null {
  if (before.length < 5 || before.length !== after.length) return null;
  const target = centroid(before);
  const source = centroid(after);
  let lengthSquared = 0;
  let dot = 0;
  let cross = 0;
  for (let i = 0; i < before.length; i++) {
    const x = after[i].x - source.x;
    const y = after[i].y - source.y;
    const u = before[i].x - target.x;
    const v = before[i].y - target.y;
    lengthSquared += x * x + y * y;
    dot += x * u + y * v;
    cross += x * v - y * u;
  }
  const a = dot / lengthSquared;
  const b = cross / lengthSquared;
  const transform = {
    a, b,
    tx: target.x - a * source.x + b * source.y,
    ty: target.y - b * source.x - a * source.y,
  };
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 ||
    Math.abs(Math.atan2(b, a)) > Math.PI / 4 ||
    !(residual(transform, before, after) <= 0.065)) return null;
  return transform;
}

export function matchFace(
  before: Detection | null, after: Detection | null, beforeSize: Size, afterSize: Size, { view, anchors }: FaceAlignment,
) {
  if (!before || !after) return null;
  const compatible = (a: number, b: number) =>
    acceptableYaw(view, a) && acceptableYaw(view, b) && Math.abs(a - b) <= 12;
  const forehead = before.forehead && after.forehead && compatible(before.forehead.yaw, after.forehead.yaw)
    ? fitForehead(before.forehead.points, after.forehead.points) : null;

  if (anchors === 'eyes' && before.eyes && after.eyes && compatible(before.eyes.yaw, after.eyes.yaw)) {
    const { anchors: first } = before.eyes;
    const { anchors: second } = after.eyes;
    const transform = solve(first, second, beforeSize, afterSize, profile.minAnchorDistance);
    if (transform && (!forehead || residual(transform, before.forehead!.points, after.forehead!.points) <= 0.08)) {
      return { kind: 'eyes' as const, transform, anchors: [first, second] as [Anchors, Anchors] };
    }
  }

  if (!forehead) return null;
  const points = after.forehead!.points;
  const source: Anchors = [points[0], points[points.length - 1]];
  const target: Anchors = [map(forehead, source[0]!), map(forehead, source[1]!)];
  return { kind: 'forehead' as const, transform: forehead, anchors: [target, source] as [Anchors, Anchors] };
}
