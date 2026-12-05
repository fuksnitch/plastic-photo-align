export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Rect = Point & Size;
export type Anchors = [Point | null, Point | null];
export type AnchorOrder = 'left-to-right' | 'labeled';
export type Transform = { a: number; b: number; tx: number; ty: number };
export type Adjustment = { x: number; y: number; angle: number; scale: number };

export const identity: Transform = { a: 1, b: 0, tx: 0, ty: 0 };
export const neutral: Adjustment = { x: 0, y: 0, angle: 0, scale: 1 };
export const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
export const center = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function map(t: Transform, p: Point): Point {
  return { x: t.a * p.x - t.b * p.y + t.tx, y: t.b * p.x + t.a * p.y + t.ty };
}

export function invert(t: Transform): Transform {
  const squared = t.a ** 2 + t.b ** 2;
  const a = t.a / squared;
  const b = -t.b / squared;
  return { a, b, tx: -a * t.tx + b * t.ty, ty: -b * t.tx - a * t.ty };
}

export function validAnchors(anchors: Anchors, size: Size, minimum: number, order: AnchorOrder = 'left-to-right') {
  const [left, right] = anchors;
  if (!left || !right || (order === 'left-to-right' && left.x >= right.x)) return false;
  if ([left, right].some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
    p.x < 0 || p.y < 0 || p.x > size.width || p.y > size.height)) return false;
  return distance(left, right) >= Math.min(size.width, size.height) * minimum;
}

export function solve(
  before: Anchors, after: Anchors, beforeSize: Size, afterSize: Size, minimum: number, order: AnchorOrder = 'left-to-right',
): Transform | null {
  if (!validAnchors(before, beforeSize, minimum, order) || !validAnchors(after, afterSize, minimum, order)) return null;
  const [p, q] = before as [Point, Point];
  const [r, s] = after as [Point, Point];
  const ux = s.x - r.x;
  const uy = s.y - r.y;
  const vx = q.x - p.x;
  const vy = q.y - p.y;
  const dot = vx * ux + vy * uy;
  // A large reversal usually means that labeled points were swapped or the photos differ in orientation.
  if (order === 'labeled' && dot <= 0) return null;
  const lengthSquared = ux ** 2 + uy ** 2;
  const a = dot / lengthSquared;
  const b = (vy * ux - vx * uy) / lengthSquared;
  return { a, b, tx: p.x - a * r.x + b * r.y, ty: p.y - b * r.x - a * r.y };
}

export function centeredFit(before: Size, after: Size): Transform {
  const a = Math.min(before.width / after.width, before.height / after.height);
  return { a, b: 0, tx: (before.width - after.width * a) / 2, ty: (before.height - after.height * a) / 2 };
}

export function adjust(base: Transform, adjustment: Adjustment, pivot: Point): Transform {
  const radians = adjustment.angle * Math.PI / 180;
  const cos = Math.cos(radians) * adjustment.scale;
  const sin = Math.sin(radians) * adjustment.scale;
  const moved = map({ a: cos, b: sin, tx: pivot.x + adjustment.x, ty: pivot.y + adjustment.y },
    { x: base.tx - pivot.x, y: base.ty - pivot.y });
  return { a: cos * base.a - sin * base.b, b: sin * base.a + cos * base.b, tx: moved.x, ty: moved.y };
}

function corners(r: Rect): Point[] {
  return [
    { x: r.x, y: r.y }, { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height },
  ];
}

export function covers(size: Size, transform: Transform, crop: Rect) {
  const inverse = invert(transform);
  const epsilon = 1e-6;
  return corners(crop).every(p => {
    const { x, y } = map(inverse, p);
    return x >= -epsilon && y >= -epsilon && x <= size.width + epsilon && y <= size.height + epsilon;
  });
}

export function cropAt(p: Point, width: number, aspect: number): Rect {
  const height = width / aspect;
  return { x: p.x - width / 2, y: p.y - height / 2, width, height };
}

type HalfPlane = { x: number; y: number; max: number };

function clip(polygon: Point[], plane: HalfPlane): Point[] {
  const result: Point[] = [];
  const offset = (p: Point) => p.x * plane.x + p.y * plane.y - plane.max;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const da = offset(a);
    const db = offset(b);
    if (da <= 0) result.push(a);
    if ((da <= 0) !== (db <= 0)) {
      const k = da / (da - db);
      result.push({ x: a.x + k * (b.x - a.x), y: a.y + k * (b.y - a.y) });
    }
  }
  return result;
}

export function initialCrop(before: Size, after: Size, afterTransform: Transform, aspect: number, face: Rect | null, padding: number) {
  const bounds = { x: 0, y: 0, width: before.width, height: before.height };
  const desiredCenter = center(face ?? bounds);
  const maxWidth = Math.min(before.width, before.height * aspect);
  const desiredWidth = face ? Math.min(maxWidth, Math.max(face.width, face.height * aspect) * padding) : maxWidth;
  const inverse = invert(afterTransform);
  const planes: HalfPlane[] = [
    { x: 1, y: 0, max: before.width }, { x: -1, y: 0, max: 0 },
    { x: 0, y: 1, max: before.height }, { x: 0, y: -1, max: 0 },
    { x: inverse.a, y: -inverse.b, max: after.width - inverse.tx },
    { x: -inverse.a, y: inverse.b, max: inverse.tx },
    { x: inverse.b, y: inverse.a, max: after.height - inverse.ty },
    { x: -inverse.b, y: -inverse.a, max: inverse.ty },
  ];
  function feasible(width: number) {
    return planes.map(p => ({ ...p, max: p.max - width / 2 * (Math.abs(p.x) + Math.abs(p.y) / aspect) }))
      .reduce(clip, corners(bounds));
  }
  let width = desiredWidth;
  let region = feasible(width);
  if (!region.length) {
    let low = 0;
    let high = width;
    for (let i = 0; i < 32; i++) {
      const mid = (low + high) / 2;
      if (feasible(mid).length) low = mid;
      else high = mid;
    }
    width = low * 0.99999;
    region = feasible(width);
  }
  if (!region.length || width < maxWidth * 0.05) return cropAt(center(bounds), maxWidth, aspect);

  const centered = cropAt(desiredCenter, width, aspect);
  if (covers(before, identity, centered) && covers(after, afterTransform, centered)) return centered;

  // Prefer centers that contain the full face box when it fits inside the overlap.
  if (face) {
    const halfWidth = width / 2;
    const halfHeight = halfWidth / aspect;
    const faceLimits = [
      { x: 1, y: 0, max: face.x + halfWidth },
      { x: -1, y: 0, max: halfWidth - face.x - face.width },
      { x: 0, y: 1, max: face.y + halfHeight },
      { x: 0, y: -1, max: halfHeight - face.y - face.height },
    ];
    const preservesFace = faceLimits.reduce(clip, region);
    if (preservesFace.length) region = preservesFace;
  }

  let closest = region[0];
  for (let i = 0; i < region.length; i++) {
    const a = region[i];
    const b = region[(i + 1) % region.length];
    const x = b.x - a.x;
    const y = b.y - a.y;
    const length = x * x + y * y;
    const k = length ? clamp(((desiredCenter.x - a.x) * x + (desiredCenter.y - a.y) * y) / length, 0, 1) : 0;
    const candidate = { x: a.x + k * x, y: a.y + k * y };
    if (distance(candidate, desiredCenter) < distance(closest, desiredCenter)) closest = candidate;
  }
  return cropAt(closest, width, aspect);
}
