import { covers, identity, type Rect, type Transform } from './alignment.ts';
import { release } from './import-photo.ts';
import { rhinoplastyFrontal as profile } from './profile.ts';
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

export async function exportJpegs(before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform, crop: Rect): Promise<Jpegs> {
  if (!covers(before, identity, crop) || !covers(after, transform, crop)) throw new Error('Измените обрезку перед экспортом.');
  const left = document.createElement('canvas');
  const right = document.createElement('canvas');
  const pair = document.createElement('canvas');
  const { width, height } = profile.crop;
  const gutter = 12;
  const footer = 86;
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
    context.fillText('До', width / 2, height + footer / 2);
    context.fillText('После', width * 1.5 + gutter, height + footer / 2);
    const [pairFile, beforeFile, afterFile] = await Promise.all([
      encode(pair, filename.pair), encode(left, filename.before), encode(right, filename.after),
    ]);
    return { pair: pairFile, before: beforeFile, after: afterFile };
  } finally {
    [left, right, pair].forEach(release);
  }
}
