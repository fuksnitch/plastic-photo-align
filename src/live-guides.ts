import { comparisonCrop, type Operation, type View } from './profile.ts';
import type { CapturePlan } from './framing.ts';

export const guideWidth = 320;
export const guideHeight = guideWidth / comparisonCrop.aspect;

export function cameraCrop(width: number, height: number) {
  const cropWidth = Math.min(width, height * comparisonCrop.aspect);
  const cropHeight = cropWidth / comparisonCrop.aspect;
  return { x: (width - cropWidth) / 2, y: (height - cropHeight) / 2, width: cropWidth, height: cropHeight };
}

export function drawCameraFrame(canvas: HTMLCanvasElement, source: CanvasImageSource, width: number, height: number) {
  const crop = cameraCrop(width, height);
  canvas.getContext('2d')!.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
}

export function drawGuide(canvas: HTMLCanvasElement, operation: Operation, view: View['id'], plan: CapturePlan) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, guideWidth, guideHeight);
  ctx.save();
  ctx.strokeStyle = '#b1ffef';
  ctx.fillStyle = '#d4fff4';
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.shadowColor = '#081a17';
  ctx.shadowBlur = 3;
  ctx.lineWidth = 2.25;
  const close = plan === 'close';
  const direction = view.endsWith('-left') ? -1 : view.endsWith('-right') ? 1 : 0;
  const side = view.startsWith('profile');
  const line = (x: number, y: number, toX: number, toY: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(toX, toY);
    ctx.stroke();
  };
  const point = (x: number, y: number) => {
    ctx.beginPath();
    ctx.arc(x, y, 3.4, 0, Math.PI * 2);
    ctx.fill();
  };

  if (operation === 'breast' || operation === 'abdomen') {
    const rear = view === 'rear';
    const sideWidth = side ? 57 : direction ? 78 : close ? 119 : 99;
    const center = 160 + direction * 21;
    const upper = operation === 'breast' ? (close ? 92 : 115) : (close ? 62 : 92);
    const lower = close ? 340 : 323;
    ctx.beginPath();
    ctx.moveTo(center - sideWidth + 16, lower);
    ctx.bezierCurveTo(center - sideWidth - 13, 232, center - sideWidth - 6, upper + 12, center - 28, upper);
    ctx.quadraticCurveTo(center, upper + 12, center + 28, upper);
    ctx.bezierCurveTo(center + sideWidth + 6, upper + 12, center + sideWidth + 13, 232, center + sideWidth - 16, lower);
    ctx.stroke();
    const shoulderOffset = rear ? sideWidth - 27 : sideWidth - 15;
    const shoulderY = upper + (rear ? 57 : 39);
    point(center - shoulderOffset, shoulderY);
    point(center + shoulderOffset, shoulderY);
    ctx.setLineDash([5, 7]);
    line(center + direction * sideWidth * .55, upper + 26, center + direction * sideWidth * .55, lower - 12);
  } else if (operation === 'blepharoplasty' && close) {
    const eyeY = 182;
    const outline = (x: number, width: number) => {
      ctx.beginPath();
      ctx.ellipse(x, eyeY, width, 21, 0, 0, Math.PI * 2);
      ctx.stroke();
    };
    if (side) outline(160, 54);
    else {
      outline(100, direction < 0 ? 35 : 44);
      outline(220, direction > 0 ? 35 : 44);
    }
    ctx.setLineDash([5, 7]);
    line(30, eyeY, 290, eyeY);
    if (!side) line(160 + direction * 24, 73, 160 + direction * 24, 259);
  } else if (view === 'basal' || view === 'superior') {
    const superior = view === 'superior';
    const limit = close ? 55 : 76;
    const near = superior ? 286 : 114;
    const far = superior ? 128 : 280;
    ctx.beginPath();
    ctx.moveTo(limit, 207);
    ctx.bezierCurveTo(limit + 12, near, 126, near, 160, near);
    ctx.bezierCurveTo(194, near, 308 - limit, near, 320 - limit, 207);
    ctx.bezierCurveTo(310 - limit, far, 200, far, 160, far);
    ctx.bezierCurveTo(120, far, limit + 10, far, limit, 207);
    ctx.stroke();
    point(limit + 22, 207);
    point(298 - limit, 207);
    ctx.setLineDash([5, 7]);
    line(160, 79, 160, 322);
  } else if (direction === 0) {
    const eyeY = close ? 138 : 172;
    const eyeOffset = close ? 71 : 49;
    ctx.beginPath();
    ctx.ellipse(160, close ? 204 : 198, close ? 124 : 91, close ? 155 : 134, 0, 0, Math.PI * 2);
    ctx.stroke();
    point(160 - eyeOffset, eyeY);
    point(160 + eyeOffset, eyeY);
    ctx.setLineDash([5, 7]);
    line(160, eyeY - 33, 160, close ? 328 : 303);
    line(140 - eyeOffset, eyeY, 180 + eyeOffset, eyeY);
  } else {
    ctx.translate(direction < 0 ? 320 : 0, 0);
    ctx.scale(direction, 1);
    const nose = close ? 275 : side ? 248 : 235;
    const top = close ? 45 : 65;
    const chin = close ? 352 : 329;
    ctx.beginPath();
    ctx.moveTo(174, top);
    ctx.bezierCurveTo(219, top, 235, 122, 230, 164);
    ctx.quadraticCurveTo(232, 182, nose, 215);
    ctx.quadraticCurveTo(240, 233, 229, 232);
    ctx.bezierCurveTo(240, 288, 219, chin, 173, chin);
    ctx.bezierCurveTo(108, chin - 8, close ? 30 : 72, 264, close ? 42 : 73, 154);
    ctx.bezierCurveTo(80, top + 10, 130, top, 174, top);
    ctx.stroke();
    point(203, 165);
    point(side ? 123 : 151, 165);
    ctx.setLineDash([5, 7]);
    line(side ? 109 : 137, 165, 225, 165);
  }
  ctx.restore();
}

export function drawReferenceContour(canvas: HTMLCanvasElement, source: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  drawCameraFrame(canvas, source, source.width, source.height);
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  const luma = new Uint8Array(width * height);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = .213 * data[i * 4] + .715 * data[i * 4 + 1] + .072 * data[i * 4 + 2];
  }
  const edges = ctx.createImageData(width, height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const strength = Math.abs(luma[i - 1] - luma[i + 1]) + Math.abs(luma[i - width] - luma[i + width]);
      const alpha = Math.min(255, (strength - 18) * 8);
      if (alpha <= 0) continue;
      edges.data.set([166, 255, 233, alpha], i * 4);
    }
  }
  ctx.putImageData(edges, 0, 0);
}
