import { identity, type Rect, type Transform } from './alignment.ts';

export function paintFrame(
  canvas: HTMLCanvasElement, photo: HTMLCanvasElement, crop: Rect, transform: Transform = identity,
) {
  const context = canvas.getContext('2d')!;
  const scale = canvas.width / crop.width;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.setTransform(scale, 0, 0, scale, -crop.x * scale, -crop.y * scale);
  context.transform(transform.a, transform.b, -transform.b, transform.a, transform.tx, transform.ty);
  context.drawImage(photo, 0, 0);
  context.resetTransform();
}
