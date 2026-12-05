import { covers, identity, type Rect, type Size, type Transform } from './alignment.ts';
import { release } from './import-photo.ts';
import { comparisonCrop } from './profile.ts';
import { paintFrame } from './render.ts';

const quality = 0.94;
const filename = { pair: 'do-posle.jpg', before: 'do.jpg', after: 'posle.jpg' };
export type Jpegs = Record<keyof typeof filename, File>;

function encode(canvas: HTMLCanvasElement, name: string) {
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.type === 'image/jpeg') resolve(new File([blob], name, { type: blob.type }));
      else reject(new Error('Экспорт JPEG недоступен.'));
    }, 'image/jpeg', quality);
  });
}

async function renderJpegs(
  before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform, crop: Rect,
  name: string, individual: boolean, caption?: string, size: Size = comparisonCrop,
) {
  if (!covers(before, identity, crop) || !covers(after, transform, crop)) throw new Error('Измените обрезку перед экспортом.');
  const left = document.createElement('canvas');
  const right = document.createElement('canvas');
  const pair = document.createElement('canvas');
  const { width, height } = size;
  const gutter = 12;
  const footer = caption ? 132 : 86;
  left.width = right.width = width;
  left.height = right.height = height;
  pair.width = width * 2 + gutter;
  pair.height = height + footer;
  try {
    paintFrame(left, before, crop);
    paintFrame(right, after, crop, transform);
    const context = pair.getContext('2d')!;
    context.fillStyle = '#111d2b';
    context.fillRect(0, 0, pair.width, pair.height);
    context.drawImage(left, 0, 0);
    context.drawImage(right, width + gutter, 0);
    context.font = '500 36px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#ffffff';
    context.fillText('До', width / 2, height + 43);
    context.fillText('После', width * 1.5 + gutter, height + 43);
    if (caption) {
      context.font = '500 29px system-ui, sans-serif';
      context.fillStyle = '#dce4e5';
      context.fillText(caption, pair.width / 2, height + 98);
    }
    if (!individual) return { pair: await encode(pair, name) };
    const [pairFile, beforeFile, afterFile] = await Promise.all([
      encode(pair, name), encode(left, filename.before), encode(right, filename.after),
    ]);
    return { pair: pairFile, before: beforeFile, after: afterFile };
  } finally {
    [left, right, pair].forEach(release);
  }
}

export async function exportJpegs(before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform, crop: Rect): Promise<Jpegs> {
  const files = await renderJpegs(before, after, transform, crop, filename.pair, true);
  return { pair: files.pair, before: files.before!, after: files.after! };
}

export async function exportPairJpeg(
  before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform, crop: Rect, name: string, caption: string, size?: Size,
) {
  return (await renderJpegs(before, after, transform, crop, name, false, caption, size)).pair;
}
