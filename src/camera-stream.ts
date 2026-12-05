type CameraSettings = MediaTrackSettings & { zoom?: number };
type CameraCapabilities = MediaTrackCapabilities & { zoom?: { min?: number; max?: number } };

export class MainCameraUnavailable extends Error {}

export type RearCamera = { stream: MediaStream; mode: 'fixed' | 'automatic' };

function lensName(label: string) {
  return label.normalize('NFKC').toLowerCase().replace(/[()\p{Pd}]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function mainRearLens(label: string) {
  const name = lensName(label);
  return /^(?:back|rear) (?:(?:main|wide(?: angle)?|1[x×]) )?camera(?: (?:wide(?: angle)?|1[x×]))?$/.test(name) ||
    /^(?:(?:задняя|тыловая)(?: (?:основная|широкоугольная))?|основная(?: задняя)?|широкоугольная задняя) камера$/.test(name) ||
    ['rückkamera', 'caméra arrière', 'cámara trasera', 'fotocamera posteriore', 'câmera traseira'].includes(name);
}

function ultraWideLens(label: string) {
  return /ultra\s*wide|ultraweit|ultra\s*grand\s*angle|gran\s*angular\s*ultra|(?:сверх|ультра)\s*широк|0[.,]5\s*[xх×]/i.test(lensName(label));
}

function switchingLens(label: string) {
  return /\b(?:triple|dual|multi|auto macro)\b|(?:back|rear).*virtual|тройн|тр[её]хкамер|двойн|сдвоенн|автомакро|виртуальн/i.test(lensName(label));
}

export function isUsableRearCamera(track: MediaStreamTrack, expectedDeviceId?: string, listedLabel = '') {
  const { deviceId, facingMode, zoom } = track.getSettings() as CameraSettings;
  return !(deviceId && expectedDeviceId && deviceId !== expectedDeviceId) &&
    facingMode !== 'user' &&
    ![track.label, listedLabel].some(label => ultraWideLens(label) || /^(?:front|передняя|фронтальная)(?: |$)/.test(lensName(label))) &&
    !(zoom !== undefined && zoom < 0.99);
}

export function isFixedCamera(track: MediaStreamTrack, expectedDeviceId?: string, listedLabel = '') {
  // A 1× constraint does not lock the physical lens of a composite camera during close focus.
  const range = (track.getCapabilities?.() as CameraCapabilities | undefined)?.zoom;
  return isUsableRearCamera(track, expectedDeviceId, listedLabel) &&
    ![track.label, listedLabel].some(switchingLens) && !(range?.min !== undefined && range.min < 0.99);
}

export async function openMainRearCamera(media: MediaDevices, signal: AbortSignal): Promise<RearCamera | null> {
  const request = (deviceId?: string) => media.getUserMedia({
    audio: false,
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
      width: { ideal: 1920 },
      height: { ideal: 1440 },
    },
  });

  let stream: MediaStream | null = await request();
  const release = () => {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
  };
  let keep = false;
  signal.addEventListener('abort', release, { once: true });
  try {
    if (signal.aborted) return null;
    // The camera list usually has readable lens labels after permission is granted.
    const devices = await media.enumerateDevices?.().catch(() => []);
    if (signal.aborted) return null;
    const videos = devices?.filter(device => device.kind === 'videoinput') ?? [];
    const labelFor = (track: MediaStreamTrack | undefined) => {
      const id = track?.getSettings().deviceId;
      return id ? videos.find(device => device.deviceId === id)?.label : undefined;
    };
    let track = stream.getVideoTracks()[0];
    const main = videos.find(device => device.deviceId && mainRearLens(device.label));
    const initialIsMain = track && mainRearLens(track.label) && isFixedCamera(track, undefined, labelFor(track));
    if (main && !initialIsMain && track?.getSettings().deviceId !== main.deviceId) {
      // Prefer the physical camera and avoid simultaneous streams on Safari.
      release();
      try { stream = await request(main.deviceId); }
      catch { /* The default camera may still provide a usable preview. */ }
      if (signal.aborted) return null;
      track = stream?.getVideoTracks()[0];
      if (stream && track && isFixedCamera(track, main.deviceId, main.label)) {
        keep = true;
        return { stream, mode: 'fixed' };
      }
      release();
      stream = await request();
      if (signal.aborted) return null;
      track = stream.getVideoTracks()[0];
    }
    const label = labelFor(track);
    if (track && !isUsableRearCamera(track, undefined, label)) throw new MainCameraUnavailable();
    keep = true;
    return { stream, mode: track && !isFixedCamera(track, undefined, label) ? 'automatic' : 'fixed' };
  } finally {
    signal.removeEventListener('abort', release);
    if (!keep) release();
  }
}
