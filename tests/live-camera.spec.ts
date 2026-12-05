import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

async function useSyntheticCamera(page: Page) {
  await page.addInitScript(() => {
    const state = { calls: 0, track: null as MediaStreamTrack | null };
    Object.assign(window, { cameraTest: state });
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints?.audio !== false) throw new Error('Unexpected microphone request');
      state.calls++;
      const source = document.createElement('canvas');
      source.width = 320;
      source.height = 240;
      const ctx = source.getContext('2d')!;
      const draw = () => {
        ctx.fillStyle = '#0000ff';
        ctx.fillRect(0, 0, 320, 240);
        ctx.fillStyle = '#ff0000';
        ctx.fillRect(55, 0, 105, 240);
        ctx.fillStyle = '#00ff00';
        ctx.fillRect(160, 0, 105, 240);
      };
      draw();
      const stream = source.captureStream(15);
      state.track = stream.getVideoTracks()[0];
      const frame = setInterval(() => {
        if (state.track?.readyState === 'ended') clearInterval(frame);
        else draw();
      }, 50);
      return stream;
    };
  });
}

function cameraState(page: Page) {
  return page.evaluate(() => {
    const { calls, track } = (window as unknown as { cameraTest: { calls: number; track: MediaStreamTrack | null } }).cameraTest;
    return { calls, state: track?.readyState ?? null };
  });
}

test('live camera guides align a synthetic pair and stay out of the captured JPEG', async ({ page }) => {
  await useSyntheticCamera(page);
  await page.goto('/');
  expect(await cameraState(page)).toEqual({ calls: 0, state: null });
  await page.getByRole('button', { name: 'Лайв-фото' }).tap();
  const capture = page.locator('#live-capture');
  await expect(capture).toBeVisible();
  expect(await cameraState(page)).toEqual({ calls: 1, state: 'live' });
  await page.locator('#live-view').selectOption('basal');
  const guide = page.locator('#live-guide');
  await expect(page.locator('#live-guide-kind')).toHaveText('Направляющие ракурса');
  expect(await guide.evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value !== 0))).toBe(true);

  await capture.tap();
  const original = page.locator('#live-download-0');
  await expect(original).toHaveAttribute('download', 'do-camera.jpg');
  const [download] = await Promise.all([page.waitForEvent('download'), original.tap()]);
  const bytes = await readFile((await download.path())!);
  expect(bytes.subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(bytes.includes(Buffer.from('Exif\0\0'))).toBe(false);
  const jpeg = await original.evaluate(async (link: HTMLAnchorElement) => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let unexpected = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      const x = (i / 4) % canvas.width;
      if (Math.abs(x - canvas.width / 2) < 3) continue;
      const left = x < canvas.width / 2;
      if (rgba[i + (left ? 0 : 1)] < 225 || rgba[i + (left ? 1 : 0)] > 25 || rgba[i + 2] > 25) unexpected++;
    }
    return { width: canvas.width, height: canvas.height, unexpected };
  });
  expect(jpeg).toEqual({ width: 192, height: 240, unexpected: 0 });

  await page.getByRole('button', { name: 'Перейти к «После»' }).tap();
  await expect(page.locator('#live-guide-kind')).toHaveText('Контур кадра «До»');
  expect(await guide.evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(158, 0, 4, 400).data.some(value => value !== 0))).toBe(true);
  await capture.tap();
  await expect(page.locator('#live-download-1')).toHaveAttribute('download', 'posle-camera.jpg');
  await page.getByRole('button', { name: 'Сравнить снятую пару' }).tap();
  await expect(page.locator('#live-workspace')).toBeHidden();
  expect(await cameraState(page)).toEqual({ calls: 1, state: 'ended' });
  await expect(page.locator('#series-pairs article h3')).toHaveText('Базальный вид снизу', { timeout: 22_000 });
  await expect(page.locator('#series-downloads [download="do-posle.jpg"]')).toBeVisible();
});

test('a photo from the gallery can provide the reference even when camera access is denied', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Лайв-фото' }).tap();
  await expect(page.locator('#live-status')).toContainText('Разрешите доступ к камере');
  await expect(page.locator('#live-capture')).toBeHidden();
  await page.locator('#live-stage-1').tap();
  const reference = fileURLToPath(new URL('./fixtures/oriented.jpg', import.meta.url));
  await page.locator('#live-reference').setInputFiles(reference);
  await expect(page.locator('#live-guide-kind')).toHaveText('Контур кадра «До»', { useInnerText: false });
  await expect(page.locator('#live-download-0')).toHaveAttribute('download', 'do-camera.jpg');
  await page.getByRole('button', { name: 'Очистить кадры' }).tap();
  await expect(page.locator('#live-download-0')).toBeHidden();
  await expect(page.locator('#live-view')).toBeEnabled();
  await page.getByRole('button', { name: 'Выбрать фото из галереи' }).tap();
  await expect(page.locator('#series-title')).toHaveText('Загрузите фото');
});

test('leaving while camera permission is pending stops the late stream', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      const finishPermission = () => {
        const canvas = document.createElement('canvas');
        const stream = canvas.captureStream();
        Object.assign(window, { lateTrack: stream.getVideoTracks()[0] });
        resolve(stream);
      };
      Object.assign(window, { finishPermission });
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Лайв-фото' }).tap();
  await expect(page.locator('#live-status')).toContainText('Ожидаем доступ');
  await page.getByRole('button', { name: 'На главную' }).tap();
  await page.evaluate(() => (window as unknown as { finishPermission: () => void }).finishPermission());
  await expect.poll(() => page.evaluate(() => (window as unknown as { lateTrack: MediaStreamTrack }).lateTrack.readyState)).toBe('ended');
  await expect(page.locator('#live-workspace')).toBeHidden();
});
