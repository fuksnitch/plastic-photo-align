import { AR } from './vendor/aruco.mjs';
import { distance, solve, type Anchors, type Point, type Transform } from './alignment.ts';
import { release } from './import-photo.ts';

const ids = [17, 42] as const;
type MarkerPoint = { center: Point; size: number };
export type MarkerAlignment = { anchors: [Anchors, Anchors]; transform: Transform };

function readMarker(corners: Point[], width: number, height: number): MarkerPoint | null {
  if (corners.length !== 4 || corners.some(({ x, y }) => x < 3 || y < 3 || x > width - 3 || y > height - 3)) {
    return null;
  }
  const [a, b, c, d] = corners;
  const sides = [distance(a, b), distance(b, c), distance(c, d), distance(d, a)];
  const minSide = Math.min(...sides);
  const maxSide = Math.max(...sides);
  if (minSide < 22 || maxSide / minSide > 1.75) return null;

  // The diagonals intersect at the projection of the square's center.
  const ac = { x: c.x - a.x, y: c.y - a.y };
  const bd = { x: d.x - b.x, y: d.y - b.y };
  const cross = (p: Point, q: Point) => p.x * q.y - p.y * q.x;
  const diagonalCross = cross(ac, bd);
  if (Math.abs(diagonalCross) < minSide ** 2) return null;
  const t = cross({ x: b.x - a.x, y: b.y - a.y }, bd) / diagonalCross;
  if (t <= 0 || t >= 1) return null;
  return { center: { x: a.x + t * ac.x, y: a.y + t * ac.y }, size: Math.sqrt(Math.abs(diagonalCross) / 2) };
}

function findMarkers(photo: HTMLCanvasElement): [MarkerPoint, MarkerPoint] | null {
  const scale = Math.min(1, 1280 / Math.max(photo.width, photo.height));
  const frame = document.createElement('canvas');
  frame.width = Math.max(1, Math.ceil(photo.width * scale));
  frame.height = Math.max(1, Math.ceil(photo.height * scale));
  try {
    const context = frame.getContext('2d', { willReadFrequently: true })!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, frame.width, frame.height);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.drawImage(photo, 0, 0);
    const detector = new AR.Detector({ dictionaryName: 'ARUCO_MIP_36h12', maxHammingDistance: 0 });
    const found = detector.detect(context.getImageData(0, 0, frame.width, frame.height));
    const read = (id: number) => {
      const sameId = found.filter(marker => marker.id === id);
      if (sameId.length !== 1 || sameId[0].hammingDistance !== 0) return null;
      const marker = readMarker(sameId[0].corners, frame.width, frame.height);
      return marker && { center: { x: marker.center.x / scale, y: marker.center.y / scale }, size: marker.size / scale };
    };
    const [a, b] = ids.map(read);
    return a && b ? [a, b] : null;
  } finally {
    release(frame);
  }
}

export function markerAlignment(before: HTMLCanvasElement, after: HTMLCanvasElement, minimum: number): MarkerAlignment | null {
  const first = findMarkers(before);
  if (!first) return null;
  const second = findMarkers(after);
  if (!second) return null;

  const anchors: [Anchors, Anchors] = [[first[0].center, first[1].center], [second[0].center, second[1].center]];
  const transform = solve(...anchors, before, after, minimum, 'labeled');
  if (!transform) return null;
  const scale = Math.hypot(transform.a, transform.b);
  const consistent = first.every((marker, index) => {
    const relative = marker.size / (second[index].size * scale);
    return relative >= 0.76 && relative <= 1.31;
  });
  return consistent ? { anchors, transform } : null;
}
