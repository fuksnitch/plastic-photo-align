import { FaceLandmarker, FilesetResolver, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { clamp, distance, validAnchors, type Anchors, type Point, type Rect, type Size } from './alignment.ts';
import { rhinoplastyFrontal as profile, type EyeView, type FaceAlignment } from './profile.ts';
import { acceptableYaw, type Detection } from './face-alignment.ts';
import { faceFraming } from './framing.ts';
import { luminance, shadowAnalysis } from './analysis-light.ts';
import { release } from './import-photo.ts';

export type { Detection } from './face-alignment.ts';
const foreheadIndices = [54, 103, 109, 10, 338, 332, 284];

const assets = `${import.meta.env.BASE_URL}mediapipe/`;
let model: Promise<FaceLandmarker> | null = null;

function loadModel() {
  if (model) return model;
  const loading = (async () => {
    const files = await FilesetResolver.forVisionTasks(`${assets}wasm`);
    return FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${assets}face_landmarker.task`, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 2,
      minFaceDetectionConfidence: 0.65,
      minFacePresenceConfidence: 0.65,
    });
  })().catch(error => {
    if (model === loading) model = null;
    throw error;
  });
  model = loading;
  return loading;
}

function hasDetail(context: CanvasRenderingContext2D, point: Point, radiusX: number, radiusY: number, minimum: number) {
  const left = Math.max(0, Math.floor(point.x - radiusX));
  const top = Math.max(0, Math.floor(point.y - radiusY));
  const right = Math.min(context.canvas.width, Math.ceil(point.x + radiusX));
  const bottom = Math.min(context.canvas.height, Math.ceil(point.y + radiusY));
  if (right <= left || bottom <= top) return false;
  const data = context.getImageData(left, top, right - left, bottom - top).data;
  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    histogram[luminance(data[i], data[i + 1], data[i + 2])]++;
  }
  let count = 0;
  let dark = -1;
  for (let value = 0; value < histogram.length; value++) {
    count += histogram[value];
    if (dark < 0 && count >= data.length / 40) dark = value;
    if (count >= data.length * 0.9 / 4) return value - dark >= minimum;
  }
  return false;
}

function meshBounds(landmarks: NormalizedLandmark[], size: Size): Rect {
  const x = landmarks.map(point => point.x * size.width);
  const y = landmarks.map(point => point.y * size.height);
  const left = Math.min(...x);
  const top = Math.min(...y);
  return { x: left, y: top, width: Math.max(...x) - left, height: Math.max(...y) - top };
}

function readFace(
  landmarks: NormalizedLandmark[], photo: HTMLCanvasElement, view: EyeView | 'any', analysis = photo,
): Detection | null {
  const size = photo;
  const point = (index: number) => ({
    x: landmarks[index].x * size.width,
    y: landmarks[index].y * size.height,
  });
  const context = photo.getContext('2d')!;
  const relit = analysis !== photo;
  const check = (location: Point, radiusX: number, radiusY: number, minimum: number) => {
    if (!relit) return hasDetail(context, location, radiusX, radiusY, minimum);
    const sx = analysis.width / size.width;
    const sy = analysis.height / size.height;
    // Require measurable variation in the actual photograph as well as the lifted copy.
    return hasDetail(context, location, radiusX, radiusY, 5) &&
      hasDetail(analysis.getContext('2d')!, { x: location.x * sx, y: location.y * sy }, radiusX * sx, radiusY * sy, minimum);
  };
  const allowed = (yaw: number) => Number.isFinite(yaw) && (view === 'any' || acceptableYaw(view, yaw));
  const yawOf = (left: number, right: number) =>
    Math.atan2((landmarks[right].z - landmarks[left].z) * size.width, distance(point(left), point(right))) * 180 / Math.PI;
  const stableAxis = (left: Point, right: Point) =>
    Math.abs(Math.atan2(right.y - left.y, right.x - left.x) * 180 / Math.PI) <= profile.maxAutoTilt;
  const chin = point(152);
  const top = point(10);
  const pitch = Math.atan2((landmarks[152].z - landmarks[10].z) * size.width, distance(chin, top)) * 180 / Math.PI;
  if (!Number.isFinite(pitch) || Math.abs(pitch) > 35) return null;

  const [left, right] = profile.anchors.map(eye => point(eye.landmark));
  const anchors: Anchors = [left, right];
  const eyeYaw = yawOf(profile.anchors[0].landmark, profile.anchors[1].landmark);
  const widths = profile.anchors.map(eye => distance(point(eye.landmark), point(eye.inner)));
  const eyeOrder = point(profile.anchors[0].inner).x < point(profile.anchors[1].inner).x;
  const eyesOpen = profile.anchors.every((eye, i) => {
    const upper = point(eye.upper);
    const lower = point(eye.lower);
    const midpoint = { x: (upper.x + lower.x) / 2, y: (upper.y + lower.y) / 2 };
    return widths[i] > distance(left, right) * 0.12 && distance(upper, lower) / widths[i] >= profile.minEyeOpening &&
      check(midpoint, widths[i] * 0.22, widths[i] * 0.14, profile.minEyeContrast);
  });
  const eyes = allowed(eyeYaw) && validAnchors(anchors, size, profile.minAnchorDistance) && stableAxis(left, right) &&
    eyeOrder && eyesOpen && Math.max(...widths) / Math.min(...widths) <= (view === 'frontal' ? 1.8 : 2.2)
    ? { anchors, yaw: eyeYaw } : null;

  const contour = foreheadIndices.map(point);
  const leftForehead = contour[0];
  const rightForehead = contour[contour.length - 1];
  const span = distance(leftForehead, rightForehead);
  const foreheadYaw = yawOf(foreheadIndices[0], foreheadIndices[foreheadIndices.length - 1]);
  const radius = span * 0.045;
  const inside = contour.every(p => p.x > radius && p.y > radius && p.x < size.width - radius && p.y < size.height - radius);
  // A mesh can fill in occluded landmarks. Require a clear boundary on both sides of the upper face.
  const forehead = allowed(foreheadYaw) && inside && validAnchors([leftForehead, rightForehead], size, 0.08) &&
    stableAxis(leftForehead, rightForehead) &&
    check(leftForehead, radius, radius, 12) && check(rightForehead, radius, radius, 12)
    ? { points: contour, yaw: foreheadYaw } : null;
  const yaw = eyes?.yaw ?? forehead?.yaw;
  if (yaw === undefined) return null;

  // The face mesh includes forehead and chin. Add headroom above the forehead.
  const { x, y, width, height } = meshBounds(landmarks, size);
  return {
    eyes, forehead, yaw, relit, framing: faceFraming({ x, y, width, height }, size),
    face: { x, y: y - height * 0.12, width, height: height * 1.12 },
  };
}

function refineDistantFace(landmarker: FaceLandmarker, landmarks: NormalizedLandmark[], photo: HTMLCanvasElement,
  view: EyeView | 'any') {
  const bounds = meshBounds(landmarks, photo);
  const length = Math.max(bounds.width, bounds.height);
  const shortEdge = Math.min(photo.width, photo.height);
  if (!Number.isFinite(length) || length < 55 || length > shortEdge * 0.42) return null;

  // Refine the one face already detected in the full image. Keep geometry and contrast checks in source pixels.
  const side = Math.min(shortEdge, Math.ceil(length * 2.4));
  const x = clamp(bounds.x + (bounds.width - side) / 2, 0, photo.width - side);
  const y = clamp(bounds.y + (bounds.height - side) / 2, 0, photo.height - side);
  const analysis = document.createElement('canvas');
  analysis.width = analysis.height = 640;
  try {
    analysis.getContext('2d')!.drawImage(photo, x, y, side, side, 0, 0, analysis.width, analysis.height);
    const faces = landmarker.detect(analysis).faceLandmarks;
    if (faces.length !== 1) return null;
    const points = faces[0].map(point => ({ ...point,
      x: (x + point.x * side) / photo.width, y: (y + point.y * side) / photo.height, z: point.z * side / photo.width,
    }));
    const refined = meshBounds(points, photo);
    const ratio = Math.max(refined.width, refined.height) / length;
    if (ratio < 0.75 || ratio > 1.3 || distance(refined, bounds) > length * 0.18) return null;
    return readFace(points, photo, view);
  } finally { release(analysis); }
}

export function closeDetector() {
  const pending = model;
  model = null;
  void pending?.then(detector => detector.close()).catch(() => {});
}

export async function getDetector() {
  const landmarker = await loadModel();
  return (photo: HTMLCanvasElement, view: EyeView | 'any' = 'frontal', preferred: FaceAlignment['anchors'] = 'eyes') => {
    const yawFor = (face: Detection) => face[preferred]?.yaw ?? face.yaw;
    const faces = landmarker.detect(photo).faceLandmarks;
    if (faces.length > 1) return null;
    let original = faces[0] ? readFace(faces[0], photo, view) : null;
    if (original?.[preferred]) return original;
    if (faces[0]) {
      const refined = refineDistantFace(landmarker, faces[0], photo, view);
      if (refined?.[preferred] && (!original || Math.abs(yawFor(original) - yawFor(refined)) <= 10)) return refined;
      if (!original && refined) original = refined;
    }

    const analysis = shadowAnalysis(photo);
    if (!analysis) return original;
    try {
      const lifted = landmarker.detect(analysis).faceLandmarks;
      if (lifted.length !== 1) return original;
      const fallback = readFace(lifted[0], photo, view, analysis);
      if (!fallback || (original && !fallback[preferred])) return original;
      if (original && (Math.abs(yawFor(original) - yawFor(fallback)) > 12 ||
        distance(original.face, fallback.face) > original.face.width * 0.12)) return original;
      return fallback;
    } finally {
      release(analysis);
    }
  };
}
