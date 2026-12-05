type CameraSettings = MediaTrackSettings & { zoom?: number };
type CameraCapabilities = MediaTrackCapabilities & { zoom?: { min?: number; max?: number } };

export class MainCameraUnavailable extends Error {}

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

export function isFixedCamera(track: MediaStreamTrack, expectedDeviceId?: string, listedLabel = '') {
  const { deviceId, zoom } = track.getSettings() as CameraSettings;
  const range = (track.getCapabilities?.() as CameraCapabilities | undefined)?.zoom;
  // A 1× constraint does not lock the physical lens of a composite camera during close focus.
  return !(deviceId && expectedDeviceId && deviceId !== expectedDeviceId) &&
    ![track.label, listedLabel].some(label => ultraWideLens(label) || switchingLens(label)) &&
    !(zoom !== undefined && zoom < 0.99) && !(range?.min !== undefined && range.min < 0.99);
}

export async function openMainRearCamera(media: MediaDevices, signal: AbortSignal) {
  const request = (deviceId?: string) => media.getUserMedia({
    audio: false,
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
      width: { ideal: 1920 },
      height: { ideal: 1440 },
    },
  });

  let stream = await request();
  const release = () => stream.getTracks().forEach(track => track.stop());
  let keep = false;
  signal.addEventListener('abort', release, { once: true });
  try {
    if (signal.aborted) return null;
    let track = stream.getVideoTracks()[0];
    if (!track) {
      keep = true;
      return stream;
    }
    const { deviceId } = track.getSettings();
    // The camera list usually has readable lens labels after permission is granted.
    const devices = await media.enumerateDevices?.().catch(() => []);
    if (signal.aborted) return null;
    const videos = devices?.filter(device => device.kind === 'videoinput') ?? [];
    const initialLabel = videos.find(device => device.deviceId === deviceId)?.label;
    const initialFixed = isFixedCamera(track, undefined, initialLabel);
    const main = videos.find(device => device.deviceId && mainRearLens(device.label) &&
      (device.deviceId !== deviceId || initialFixed));
    if (main) {
      // Even if the default looks like 1×, open the individual device explicitly. iOS may allow one active capture.
      release();
      try { stream = await request(main.deviceId); }
      catch { throw new MainCameraUnavailable(); }
      if (signal.aborted) return null;
      track = stream.getVideoTracks()[0];
      if (!track || !isFixedCamera(track, main.deviceId, main.label)) throw new MainCameraUnavailable();
    } else if (!initialFixed) {
      throw new MainCameraUnavailable();
    }
    if (signal.aborted) return null;
    keep = true;
    return stream;
  } finally {
    signal.removeEventListener('abort', release);
    if (!keep) release();
  }
}
