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

function includesUltraWide(label: string) {
  return /triple|dual wide|тройн|тр[её]хкамер|двойн.*широк/i.test(lensName(label));
}

async function confirmNormalZoom(track: MediaStreamTrack, label: string) {
  if (ultraWideLens(label)) throw new MainCameraUnavailable();
  const settings = track.getSettings() as CameraSettings;
  const virtualWithUltraWide = includesUltraWide(label);
  if (!virtualWithUltraWide && !(settings.zoom !== undefined && settings.zoom < 0.99)) return;
  const range = (track.getCapabilities?.() as CameraCapabilities | undefined)?.zoom;
  // Only use zoom when the browser exposes an explicitly sub-1× range. A plain 1× can be native 0.5× on a virtual device.
  if (!(range && range.min !== undefined && range.min < 1 && range.max !== undefined && range.max >= 1)) {
    throw new MainCameraUnavailable();
  }
  try {
    const constraints = { ...track.getConstraints(), zoom: { exact: 1 } };
    await track.applyConstraints(constraints);
  } catch {
    throw new MainCameraUnavailable();
  }
  const zoom = (track.getSettings() as CameraSettings).zoom;
  if (zoom === undefined || Math.abs(zoom - 1) > 0.025) throw new MainCameraUnavailable();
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
    const { deviceId, zoom } = track.getSettings() as CameraSettings;
    let label = track.label;
    if (!mainRearLens(label) || (zoom !== undefined && zoom < 0.99)) {
      // Browsers usually reveal lens labels only after video permission has been granted.
      const devices = await media.enumerateDevices?.().catch(() => []);
      if (signal.aborted) return null;
      const main = devices?.find(device => device.kind === 'videoinput' && device.deviceId && mainRearLens(device.label));
      if (main && main.deviceId !== deviceId) {
        // iOS may allow only one active capture at a time.
        release();
        try { stream = await request(main.deviceId); }
        catch { throw new MainCameraUnavailable(); }
        if (signal.aborted) return null;
        track = stream.getVideoTracks()[0];
        if (!track) throw new MainCameraUnavailable();
        const actualId = track.getSettings().deviceId;
        if (actualId && actualId !== main.deviceId) throw new MainCameraUnavailable();
        label = track.label || main.label;
      } else if (!label) {
        label = devices?.find(device => device.kind === 'videoinput' && device.deviceId === deviceId)?.label ?? '';
      }
    }
    await confirmNormalZoom(track, label);
    if (signal.aborted) return null;
    keep = true;
    return stream;
  } finally {
    signal.removeEventListener('abort', release);
    if (!keep) release();
  }
}
