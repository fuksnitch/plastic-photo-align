import { release } from './import-photo.ts';

const lift = Uint8Array.from({ length: 256 }, (_, value) =>
  Math.round(value + 0.85 * (255 * (value / 255) ** 0.48 - value)));
export const luminance = (r: number, g: number, b: number) => (r * 54 + g * 183 + b * 19) >> 8;

// A scratch canvas only for the landmark model. It never replaces a source or reaches the renderer.
export function shadowAnalysis(photo: HTMLCanvasElement) {
  const scale = Math.min(1, 1200 / Math.max(photo.width, photo.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(photo.width * scale));
  canvas.height = Math.max(1, Math.round(photo.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  let dark = 0;
  let visible = 0;
  // Sample just enough to avoid a second inference on well-lit failures or a blank frame.
  for (let i = 0; i < data.length; i += 28) {
    if (data[i + 3] < 230) continue;
    visible++;
    const y = luminance(data[i], data[i + 1], data[i + 2]);
    if (y >= 5 && y <= 92) dark++;
  }
  if (visible === 0 || dark < visible * 0.07) {
    release(canvas);
    return null;
  }

  for (let i = 0; i < data.length; i += 4) {
    const y = luminance(data[i], data[i + 1], data[i + 2]);
    const delta = lift[y] - y;
    data[i] += delta;
    data[i + 1] += delta;
    data[i + 2] += delta;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}
