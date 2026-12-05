import { FaceLandmarker, FilesetResolver, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { distance, validAnchors, type Anchors, type Point, type Rect } from './alignment.ts';
import { rhinoplastyFrontal as profile, type EyeView } from './profile.ts';

export type Detection = { anchors: Anchors; face: Rect; yaw: number };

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

function eyeHasDetail(context: CanvasRenderingContext2D, upper: Point, lower: Point, eyeWidth: number) {
  const x = (upper.x + lower.x) / 2;
  const y = (upper.y + lower.y) / 2;
  const left = Math.max(0, Math.floor(x - eyeWidth * 0.22));
  const top = Math.max(0, Math.floor(y - eyeWidth * 0.14));
  const right = Math.min(context.canvas.width, Math.ceil(x + eyeWidth * 0.22));
  const bottom = Math.min(context.canvas.height, Math.ceil(y + eyeWidth * 0.14));
  if (right <= left || bottom <= top) return false;
  const data = context.getImageData(left, top, right - left, bottom - top).data;
  const luminance = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const value = (data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 8;
    luminance[value]++;
  }
  let count = 0;
  let dark = -1;
  for (let value = 0; value < luminance.length; value++) {
    count += luminance[value];
    if (dark < 0 && count >= data.length / 40) dark = value;
    if (count >= data.length * 0.9 / 4) return value - dark >= profile.minEyeContrast;
  }
  return false;
}

function readFace(landmarks: NormalizedLandmark[], photo: HTMLCanvasElement, view: EyeView | 'any'): Detection | null {
  const size = photo;
  const point = (index: number) => ({
    x: landmarks[index].x * size.width,
    y: landmarks[index].y * size.height,
  });
  const [left, right] = profile.anchors.map(eye => point(eye.landmark));
  const anchors: Anchors = [left, right];
  if (!validAnchors(anchors, size, profile.minAnchorDistance)) return null;
  const tilt = Math.abs(Math.atan2(right.y - left.y, right.x - left.x) * 180 / Math.PI);
  if (tilt > profile.maxAutoTilt) return null;
  const [leftMesh, rightMesh] = profile.anchors.map(eye => landmarks[eye.landmark]);
  const yaw = Math.atan2((rightMesh.z - leftMesh.z) * size.width, distance(left, right)) * 180 / Math.PI;
  if (!Number.isFinite(yaw)) return null;
  // Eye depth is a coarse rejection check for side and extreme pose, not camera calibration.
  if (view === 'frontal' && Math.abs(yaw) > 22) return null;
  if (view === 'quarter-left' && (yaw > -16 || yaw < -60)) return null;
  if (view === 'quarter-right' && (yaw < 16 || yaw > 60)) return null;

  const widths = profile.anchors.map(eye => distance(point(eye.landmark), point(eye.inner)));
  const eyeOrder = point(profile.anchors[0].inner).x < point(profile.anchors[1].inner).x;
  const eyesOpen = profile.anchors.every((eye, i) => widths[i] > distance(left, right) * 0.12 &&
    distance(point(eye.upper), point(eye.lower)) / widths[i] >= profile.minEyeOpening);
  if (!eyeOrder || !eyesOpen || Math.max(...widths) / Math.min(...widths) > (view === 'frontal' ? 1.8 : 2.2)) return null;
  // Landmark geometry can look plausible over a drape. Flat eye regions are unreliable.
  const context = photo.getContext('2d')!;
  if (!profile.anchors.every((eye, i) => eyeHasDetail(context, point(eye.upper), point(eye.lower), widths[i]))) return null;

  // The face mesh includes forehead and chin. Add headroom above the forehead.
  const points = landmarks.map((_, index) => point(index));
  const x = Math.min(...points.map(p => p.x));
  const y = Math.min(...points.map(p => p.y));
  const width = Math.max(...points.map(p => p.x)) - x;
  const height = Math.max(...points.map(p => p.y)) - y;
  return { anchors, yaw, face: { x, y: y - height * 0.12, width, height: height * 1.12 } };
}

export function closeDetector() {
  const pending = model;
  model = null;
  void pending?.then(detector => detector.close()).catch(() => {});
}

export async function getDetector() {
  const landmarker = await loadModel();
  return (photo: HTMLCanvasElement, view: EyeView | 'any' = 'frontal') => {
    const faces = landmarker.detect(photo).faceLandmarks;
    if (faces.length !== 1) return null;
    return readFace(faces[0], photo, view);
  };
}
