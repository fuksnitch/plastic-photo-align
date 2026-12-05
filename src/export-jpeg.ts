import { covers, identity, type Rect, type Size, type Transform } from './alignment.ts';
import { defaultAppearance, type Appearance } from './branding.ts';
import { release } from './import-photo.ts';
import { comparisonCrop } from './profile.ts';
import { paintFrame } from './render.ts';

const quality = 0.94;
const filename = { pair: 'do-posle.jpg', before: 'do.jpg', after: 'posle.jpg' };
const gutter = 12;
const labelFont = '600 48px system-ui, sans-serif';
const captionFont = '500 38px system-ui, sans-serif';
const footerFont = '500 39px system-ui, sans-serif';
export type Jpegs = Record<keyof typeof filename, File>;

function encode(canvas: HTMLCanvasElement, name: string) {
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.type === 'image/jpeg') resolve(new File([blob], name, { type: blob.type }));
      else reject(new Error('Экспорт JPEG недоступен.'));
    }, 'image/jpeg', quality);
  });
}

function watermark(context: CanvasRenderingContext2D, logo: Appearance['logo'], x: number, width: number, height: number) {
  if (!logo?.width || !logo.height) return;
  const ratio = Math.min(width * 0.23 / logo.width, height * 0.17 / logo.height);
  const margin = Math.min(width, height) * 0.025;
  const w = ratio * logo.width;
  const h = ratio * logo.height;
  context.save();
  context.globalAlpha = 0.55;
  context.drawImage(logo, x + width - margin - w, height - margin - h, w, h);
  context.restore();
}

function footerLines(context: CanvasRenderingContext2D, text: string, width: number) {
  context.font = footerFont;
  const characters = [...text.trim()];
  let line = '';
  for (let i = 0; i < characters.length; i++) {
    if (line && context.measureText(line + characters[i]).width > width - 72) {
      return [line.trim(), characters.slice(i).join('').trim()];
    }
    line += characters[i];
  }
  return line ? [line] : [];
}

function compose(
  canvas: HTMLCanvasElement, left: HTMLCanvasElement, right: HTMLCanvasElement,
  size: Size, appearance: Appearance, scale: number,
) {
  const { width, height } = size;
  const totalWidth = width * 2 + gutter;
  const context = canvas.getContext('2d')!;
  const lines = footerLines(context, appearance.footer, totalWidth);
  const caption = appearance.caption.trim();
  const baseFooter = caption ? 132 : 86;
  const totalHeight = height + baseFooter + (lines.length ? 16 + 48 * lines.length : 0);
  canvas.width = Math.ceil(totalWidth * scale);
  canvas.height = Math.ceil(totalHeight * scale);

  context.scale(scale, scale);
  context.fillStyle = '#111d2b';
  context.fillRect(0, 0, totalWidth, totalHeight);
  context.drawImage(left, 0, 0, width, height);
  context.drawImage(right, width + gutter, 0, width, height);
  watermark(context, appearance.logo, 0, width, height);
  watermark(context, appearance.logo, width + gutter, width, height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = labelFont;
  context.fillStyle = '#fff';
  context.fillText(appearance.before, width / 2, height + 43, width - 48);
  context.fillText(appearance.after, width * 1.5 + gutter, height + 43, width - 48);
  if (caption) {
    context.font = captionFont;
    context.fillStyle = '#dce4e5';
    context.fillText(caption, totalWidth / 2, height + 98, totalWidth - 72);
  }
  if (lines.length) {
    context.font = footerFont;
    context.fillStyle = '#dce4e5';
    lines.forEach((line, index) => context.fillText(line, totalWidth / 2, height + baseFooter + 32 + index * 48, totalWidth - 72));
  }
  context.resetTransform();
}

function paintComparison(
  output: HTMLCanvasElement, before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform,
  crop: Rect, size: Size, appearance: Appearance, scale: number,
) {
  const left = document.createElement('canvas');
  const right = document.createElement('canvas');
  left.width = right.width = Math.round(size.width * scale);
  left.height = right.height = Math.round(size.height * scale);
  try {
    paintFrame(left, before, crop);
    paintFrame(right, after, crop, transform);
    compose(output, left, right, size, appearance, scale);
    return { left, right };
  } catch (error) {
    [left, right].forEach(release);
    throw error;
  }
}

export function paintBrandPreview(
  output: HTMLCanvasElement, before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform,
  crop: Rect, appearance: Appearance, size: Size = comparisonCrop,
) {
  const { left, right } = paintComparison(output, before, after, transform, crop, size, appearance, 0.25);
  [left, right].forEach(release);
}

async function renderJpegs(
  before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform, crop: Rect,
  name: string, individual: boolean, size: Size, appearance: Appearance,
) {
  if (!covers(before, identity, crop) || !covers(after, transform, crop)) throw new Error('Измените обрезку перед экспортом.');
  const pair = document.createElement('canvas');
  const { left, right } = paintComparison(pair, before, after, transform, crop, size, appearance, 1);
  try {
    if (!individual) return { pair: await encode(pair, name) };
    [left, right].forEach(canvas => watermark(canvas.getContext('2d')!, appearance.logo, 0, canvas.width, canvas.height));
    const [pairFile, beforeFile, afterFile] = await Promise.all([
      encode(pair, name), encode(left, filename.before), encode(right, filename.after),
    ]);
    return { pair: pairFile, before: beforeFile, after: afterFile };
  } finally {
    [left, right, pair].forEach(release);
  }
}

export async function exportJpegs(
  before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform, crop: Rect, appearance = defaultAppearance,
): Promise<Jpegs> {
  const files = await renderJpegs(before, after, transform, crop, filename.pair, true, comparisonCrop, appearance);
  return { pair: files.pair, before: files.before!, after: files.after! };
}

export async function exportPairJpeg(
  before: HTMLCanvasElement, after: HTMLCanvasElement, transform: Transform, crop: Rect, name: string,
  appearance: Appearance, size: Size = comparisonCrop,
) {
  return (await renderJpegs(before, after, transform, crop, name, false, size, appearance)).pair;
}
