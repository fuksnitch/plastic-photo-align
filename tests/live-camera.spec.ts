import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

async function useSyntheticCamera(page: Page) {
  await page.addInitScript(() => {
    const state = { calls: 0, track: null as MediaStreamTrack | null };
    Object.assign(window, { cameraTest: state });
    // The synthetic stream doesn't grant permission to enumerate the machine's cameras.
    navigator.mediaDevices.enumerateDevices = async () => [];
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints?.audio !== false) throw new Error('Unexpected microphone request');
      state.calls++;
      const source = document.createElement('canvas');
      source.width = 320;
      source.height = 240;
      const ctx = source.getContext('2d')!;
      let tick = 0;
      const draw = () => {
        ctx.fillStyle = '#0000ff';
        ctx.fillRect(0, 0, 320, 240);
        ctx.fillStyle = '#ff0000';
        ctx.fillRect(55, 0, 105, 240);
        ctx.fillStyle = '#00ff00';
        ctx.fillRect(160, 0, 105, 240);
        ctx.fillStyle = ++tick % 2 ? '#111' : '#eee';
        ctx.fillRect(0, 0, 16, 16);
      };
      draw();
      const stream = source.captureStream(15);
      state.track = stream.getVideoTracks()[0];
      const frame = setInterval(() => {
        if (state.track?.readyState === 'ended') clearInterval(frame);
        else {
          draw();
          (state.track as CanvasCaptureMediaStreamTrack).requestFrame?.();
        }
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
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  const capture = page.locator('#live-capture');
  await expect(capture).toBeVisible({ timeout: 15_000 });
  expect(await cameraState(page)).toEqual({ calls: 1, state: 'live' });
  await page.locator('#live-view').selectOption('basal');
  const guide = page.locator('#live-guide');
  await expect(page.locator('#live-guide-kind')).toHaveText('Направляющие ракурса');
  expect(await guide.evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value !== 0))).toBe(true);

  await capture.tap();
  await page.locator('#live-review-title').tap();
  const original = page.locator('.live-shot[data-stage="0"] a');
  await expect(original).toHaveAttribute('download', 'do-1.jpg');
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
  await expect(page.locator('.live-shot[data-stage="1"] a')).toHaveAttribute('download', 'posle-2.jpg');
  await page.getByRole('button', { name: 'Собрать коллажи' }).tap();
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
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-status')).toContainText('Разрешите доступ к камере');
  await expect(page.locator('#live-capture')).toBeHidden();
  await page.locator('#live-stage-1').tap();
  const reference = fileURLToPath(new URL('./fixtures/oriented.jpg', import.meta.url));
  await page.locator('#live-reference').setInputFiles(reference);
  await expect(page.locator('#live-guide-kind')).toHaveText('Контур кадра «До»', { useInnerText: false });
  await page.locator('#live-review-title').tap();
  await expect(page.locator('.live-shot[data-stage="0"] a')).toHaveAttribute('download', 'oriented.jpg');
  await page.reload();
  await expect(page.locator('#hint-live')).toContainText('кадров: 1');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await page.locator('#live-originals summary').tap();
  const [source] = await Promise.all([page.waitForEvent('download'), page.locator('#live-originals [download="oriented.jpg"]').tap()]);
  expect(await readFile((await source.path())!)).toEqual(await readFile(reference));
  await page.locator('#live-review-title').tap();
  await page.getByRole('button', { name: 'Удалить черновик' }).tap();
  await expect(page.locator('#live-review')).toBeHidden();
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
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-status')).toContainText('Ожидаем доступ');
  await page.getByRole('button', { name: 'На главную' }).tap();
  await page.evaluate(() => (window as unknown as { finishPermission: () => void }).finishPermission());
  await expect.poll(() => page.evaluate(() => (window as unknown as { lateTrack: MediaStreamTrack }).lateTrack.readyState)).toBe('ended');
  await expect(page.locator('#live-workspace')).toBeHidden();
});

async function usePortraitCamera(page: Page) {
  await page.addInitScript(() => {
    // Feed chosen fixtures to shutter reads. Separate tests verify the real video-to-canvas crop.
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => new MediaStream() },
    });
    const frame = document.createElement('canvas');
    frame.width = 640;
    frame.height = 800;
    const ctx = frame.getContext('2d')!;
    Object.defineProperties(HTMLVideoElement.prototype, {
      play: { value: async () => {} },
      readyState: { get: () => HTMLMediaElement.HAVE_ENOUGH_DATA },
      videoWidth: { get: () => frame.width },
      videoHeight: { get: () => frame.height },
    });
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, source: CanvasImageSource, ...args: number[]) {
      Reflect.apply(draw, this, [source instanceof HTMLVideoElement ? frame : source, ...args]);
    } as typeof draw;
    Object.assign(window, { usePortrait: async (data: string, flip: boolean) => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${data}`;
      await image.decode();
      ctx.fillStyle = '#9aa8b3';
      ctx.fillRect(0, 0, frame.width, frame.height);
      ctx.save();
      if (flip) {
        ctx.translate(frame.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(image, 0, 80, 640, 640);
      ctx.restore();
    } });
  });
}

async function usePortrait(page: Page, data: string, flip = false) {
  await page.evaluate(([data, flip]) => (window as unknown as { usePortrait: (data: string, flip: boolean) => Promise<void> })
    .usePortrait(data, flip), [data, flip] as const);
}

test('live series survives closing the tab, classifies shuffled angles and exports all matched JPEGs', async ({ page, context }) => {
  test.setTimeout(95_000);
  await usePortraitCamera(page);
  const face = (await readFile(new URL('./fixtures/synthetic-face.jpg', import.meta.url))).toString('base64');
  const quarter = (await readFile(new URL('./fixtures/synthetic-quarter.jpg', import.meta.url))).toString('base64');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-capture')).toBeEnabled({ timeout: 15_000 });
  await usePortrait(page, face);
  for (let count = 1; count <= 6; count++) {
    await page.locator('#live-capture').tap();
    await expect(page.locator('#live-stage-0')).toHaveText(`До · ${count}`);
  }
  for (const [i, flip] of [false, true].entries()) {
    await usePortrait(page, quarter, flip);
    await page.locator('#live-capture').tap();
    await expect(page.locator('#live-stage-0')).toHaveText(`До · ${7 + i}`);
  }
  await expect(page.locator('#live-storage')).toContainText('Черновик сохранён');
  await page.close();

  const resumed = await context.newPage();
  await usePortraitCamera(resumed);
  await resumed.goto('/');
  await expect(resumed.locator('#hint-live')).toContainText('кадров: 8');
  await resumed.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(resumed.locator('#live-stage-1')).toHaveAttribute('aria-pressed', 'true');
  await expect(resumed.locator('#live-capture')).toBeEnabled({ timeout: 15_000 });
  await expect(resumed.locator('#live-view')).toHaveValue('');
  for (const [index, [data, flip]] of [[quarter, true], [face, false], [quarter, false]].entries()) {
    await usePortrait(resumed, data as string, flip as boolean);
    await resumed.locator('#live-capture').tap();
    await expect(resumed.locator('#live-stage-1')).toHaveText(`После · ${index + 1}`);
  }
  await resumed.locator('#live-view').selectOption('superior');
  await resumed.locator('#live-capture').tap();
  await expect(resumed.locator('#live-match-status')).toHaveText('Пар готово: 3. Кадров без пары: 1. Запасных кадров: 5.', { timeout: 25_000 });
  await resumed.getByRole('button', { name: 'Собрать найденные пары' }).tap();
  await expect(resumed.locator('#series-live-summary')).toContainText('Кадров без пары: 1');
  await expect(resumed.locator('#series-pairs article')).toHaveCount(3, { timeout: 25_000 });
  await expect(resumed.locator('#series-downloads a')).toHaveCount(3, { timeout: 25_000 });
  const files = await resumed.locator('#series-downloads a').evaluateAll(links => links.map(link => (link as HTMLAnchorElement).download));
  expect(files).toEqual(['do-posle-frontal.jpg', 'do-posle-quarter-left.jpg', 'do-posle-quarter-right.jpg']);
  await resumed.locator('#series-originals summary').tap();
  await expect(resumed.locator('#series-originals a')).toHaveCount(12);
  await resumed.getByRole('button', { name: 'К кадрам серии' }).tap();
  await expect(resumed.locator('.live-shot[data-stage="0"]')).toHaveCount(8);
  await expect(resumed.locator('.live-shot[data-stage="1"]')).toHaveCount(4);
  await resumed.getByRole('button', { name: 'На главную' }).tap();
  await resumed.getByRole('button', { name: 'Из галереи' }).tap();
  await expect(resumed.locator('#series-upload-slots')).toBeVisible();
  await expect(resumed.locator('#series-results')).toBeHidden();
  await resumed.reload();
  await resumed.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(resumed.locator('#live-stage-0')).toHaveText('До · 8');
  await expect(resumed.locator('#live-stage-1')).toHaveText('После · 4');
  await resumed.locator('#live-review-title').tap();
  await resumed.getByRole('button', { name: 'Удалить черновик' }).tap();
  await expect(resumed.locator('#live-review')).toBeHidden();
  await resumed.reload();
  await resumed.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  });
  await resumed.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(resumed.locator('#live-status')).toContainText('Разрешите доступ к камере');
  await expect(resumed.locator('#hint-live')).not.toContainText('Продолжить черновик');
  await expect(resumed.locator('#live-stage-0')).toHaveAttribute('aria-pressed', 'true');
  await expect(resumed.locator('#live-review')).toBeHidden();
});

test('a blocked draft store still permits manual angle assignment and JPEG export', async ({ page }) => {
  await useSyntheticCamera(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get: () => { throw new DOMException('Disabled', 'SecurityError'); },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-storage')).toContainText('Хранилище черновика недоступно');
  await page.locator('#live-operation').selectOption('abdomen');
  await page.locator('#live-capture').tap();
  await expect(page.locator('#live-stage-0')).toHaveText('До · 1');
  await page.locator('#live-stage-1').tap();
  await page.locator('#live-capture').tap();
  await expect(page.locator('#live-stage-1')).toHaveText('После · 1');
  await expect(page.locator('#live-match-status')).toContainText('Укажите неизвестные ракурсы');
  await expect(page.locator('#live-storage')).toContainText('только во вкладке');
  await expect(page.locator('#live-compare')).toBeDisabled();
  await page.locator('#live-review-title').tap();
  await page.getByLabel('Ракурс кадра «До»').selectOption('quarter-left');
  await page.getByLabel('Ракурс кадра «После»').selectOption('quarter-left');
  await page.locator('#live-compare').tap();
  await expect(page.locator('#series-pairs article h3')).toHaveText('Слева под 45°');
  await expect(page.locator('#series-downloads [download="do-posle.jpg"]')).toBeVisible();
});

test('live review recovers the four missing views and exports all seven manually labeled pairs', async ({ page }) => {
  test.setTimeout(95_000);
  await usePortraitCamera(page);
  const fixture = (await readFile(new URL('./fixtures/synthetic-face.jpg', import.meta.url))).toString('base64');
  const angles = ['profile-right', 'basal', 'frontal', 'quarter-left', 'superior', 'profile-left', 'quarter-right'];
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-capture')).toBeEnabled();
  await usePortrait(page, fixture);
  for (const [i, angle] of angles.entries()) {
    await page.locator('#live-view').selectOption(angle);
    await page.locator('#live-capture').tap();
    await expect(page.locator('#live-stage-0')).toHaveText(`До · ${i + 1}`);
  }
  await page.reload();
  await expect(page.locator('#hint-live')).toContainText('кадров: 7');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-stage-1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#live-capture')).toBeEnabled();
  await usePortrait(page, fixture);
  const order = [...angles].reverse();
  const automatic = ['profile-right', 'basal', 'superior', 'profile-left'];
  for (const [i, angle] of order.entries()) {
    await page.locator('#live-view').selectOption(automatic.includes(angle) ? '' : angle);
    await page.locator('#live-capture').tap();
    await expect(page.locator('#live-stage-1')).toHaveText(`После · ${i + 1}`);
  }
  await expect(page.locator('#live-match-status')).toContainText('Пар готово: 3', { timeout: 25_000 });
  await expect(page.locator('#live-gaps')).toContainText('Базальный вид снизу — добавьте «После»');
  await expect(page.locator('#live-gaps')).toContainText('Сверху со стороны головы — добавьте «После»');
  await page.getByRole('button', { name: 'Проверить ракурсы' }).tap();
  await expect(page.locator('#live-review')).toHaveAttribute('open');
  await page.getByRole('button', { name: 'Собрать найденные пары' }).tap();
  await expect(page.locator('.series-pair')).toHaveCount(3, { timeout: 25_000 });
  await page.getByRole('button', { name: 'Исправить результат' }).tap();
  await expect(page.locator('#series-classification')).toBeHidden();
  await page.getByRole('button', { name: 'К кадрам серии' }).tap();
  const after = page.getByLabel('Ракурс кадра «После»');
  await expect(after).toHaveCount(7);
  await after.last().evaluate(node => { node.dataset.identity = 'same-control'; });
  for (const [i, angle] of order.entries()) {
    if (automatic.includes(angle)) await after.nth(i).selectOption(angle);
  }
  await expect(after.last()).toHaveAttribute('data-identity', 'same-control');
  await expect(page.locator('#live-match-status')).toContainText('Пар готово: 7');
  await expect(page.locator('#live-gaps')).toBeHidden();
  await expect(page.locator('#live-storage')).toContainText('Черновик сохранён');
  await page.locator('#live-compare').tap();
  await expect(page.locator('.series-pair')).toHaveCount(7, { timeout: 35_000 });
  const links = page.locator('#series-downloads a');
  await expect(links).toHaveCount(7, { timeout: 35_000 });
  const files = await links.evaluateAll(entries => entries.map(link => (link as HTMLAnchorElement).download));
  expect(files.sort()).toEqual(angles.map(angle => `do-posle-${angle}.jpg`).sort());
});

async function useLensFixture(page: Page, mode: 'physical' | 'physical-already' | 'physical-fails' | 'virtual' | 'ultra-only') {
  await page.addInitScript(mode => {
    const calls: { device: string; audio: boolean | MediaTrackConstraints | undefined }[] = [];
    const stopped: string[] = [];
    const zooms: ConstrainDouble[] = [];
    const labels = {
      front: 'Передняя камера',
      main: 'Задняя камера',
      ultra: 'Задняя сверхширокоугольная камера',
      virtual: 'Back Triple Camera',
      tele: 'Back Telephoto Camera',
    };
    const state = { calls, stopped, zooms, active: '', releaseMain: () => {}, switchToUltra: () => {} };
    Object.assign(window, { lensTest: state });
    const data = (key: keyof typeof labels) => ({ kind: 'videoinput', deviceId: key, label: labels[key], groupId: '' });
    const makeStream = (id: keyof typeof labels) => {
      let zoom = id === 'ultra' ? 0.5 : 1;
      state.switchToUltra = () => { zoom = 0.5; };
      const stream = new MediaStream();
      const track = {
        label: labels[id],
        getSettings: () => ({ deviceId: id, zoom }),
        getCapabilities: () => ({ zoom: { min: id === 'main' ? 1 : 0.5, max: 4 } }),
        getConstraints: () => ({}),
        applyConstraints: async ({ zoom: value }: { zoom: ConstrainDouble }) => {
          zooms.push(value);
          if (typeof value === 'object' && value.exact) zoom = value.exact;
        },
        stop: () => { if (!stopped.includes(id)) stopped.push(id); },
        addEventListener: () => {},
      };
      Object.defineProperties(stream, { getVideoTracks: { value: () => [track] }, getTracks: { value: () => [track] } });
      state.active = id;
      return stream;
    };
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      getUserMedia: async ({ video, audio }: MediaStreamConstraints) => {
        const id = typeof video === 'object' && typeof video.deviceId === 'object' && !Array.isArray(video.deviceId) ?
          video.deviceId.exact : null;
        calls.push({ device: String(id ?? 'default'), audio });
        if (id === 'main' && mode === 'physical-fails') throw new DOMException('Camera unavailable', 'NotReadableError');
        if (id === 'main') return new Promise<MediaStream>(resolve => {
          state.releaseMain = () => resolve(makeStream('main'));
        });
        if (mode === 'physical-already') return makeStream('main');
        return makeStream(mode === 'ultra-only' ? 'ultra' : 'virtual');
      },
      enumerateDevices: async () => mode.startsWith('physical') ? [data('virtual'), data('front'), data('ultra'), data('tele'), data('main')]
        : [data('front'), data(mode === 'virtual' ? 'virtual' : 'ultra')],
    } });
    Object.defineProperty(HTMLVideoElement.prototype, 'play', { value: async () => {} });
  }, mode);
}

async function lensState(page: Page) {
  return page.evaluate(() => (window as unknown as {
    lensTest: { calls: { device: string; audio: boolean }[]; stopped: string[]; zooms: ConstrainDouble[]; active: string };
  }).lensTest);
}

test('live camera replaces a compound camera already at 1× with the physical lens before preview', async ({ page }) => {
  await useLensFixture(page, 'physical');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect.poll(async () => (await lensState(page)).calls).toEqual([
    { device: 'default', audio: false }, { device: 'main', audio: false },
  ]);
  await expect(page.locator('#live-frame')).toBeHidden();
  expect((await lensState(page)).stopped).toEqual(['virtual']);
  await page.evaluate(() => (window as unknown as { lensTest: { releaseMain: () => void } }).lensTest.releaseMain());
  await expect(page.locator('#live-capture')).toBeEnabled();
  await page.locator('#live-plan').selectOption('close');
  await page.locator('#live-plan').selectOption('wide');
  expect(await lensState(page)).toMatchObject({ active: 'main', zooms: [], calls: [{device: 'default'}, {device: 'main'}] });
  await page.getByRole('button', { name: 'На главную' }).tap();
  expect((await lensState(page)).stopped).toEqual(['virtual', 'main']);
});

test('a virtual rear camera opens the guides and requires a choice before browser capture', async ({ page }) => {
  await useLensFixture(page, 'virtual');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-status')).toContainText('может переключиться на 0,5×');
  await expect(page.locator('#live-frame')).toBeVisible();
  await expect(page.locator('#live-native')).toBeVisible();
  await expect(page.locator('#live-capture')).toBeHidden();
  await page.locator('#live-allow-auto').tap();
  await expect(page.locator('#live-capture')).toBeEnabled();
  expect(await lensState(page)).toMatchObject({ calls: [{ device: 'default', audio: false }], stopped: [], zooms: [] });
  await page.evaluate(() => (window as unknown as { lensTest: { switchToUltra: () => void } }).lensTest.switchToUltra());
  await page.locator('#live-capture').tap();
  await expect(page.locator('#live-status')).toContainText('Браузер сменил объектив');
  await expect(page.locator('#live-review')).toBeHidden();
  expect((await lensState(page)).stopped).toEqual(['virtual']);
});

test('a verified physical default is reused without asking Safari to reopen it', async ({ page }) => {
  await useLensFixture(page, 'physical-already');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-capture')).toBeVisible();
  await expect(page.locator('#live-native')).toBeHidden();
  expect(await lensState(page)).toMatchObject({ active: 'main', calls: [{ device: 'default', audio: false }], stopped: [] });
});

test('a failed exact camera request falls back to the default preview', async ({ page }) => {
  await useLensFixture(page, 'physical-fails');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-allow-auto')).toBeVisible();
  await expect(page.locator('#live-frame')).toBeVisible();
  expect(await lensState(page)).toMatchObject({ active: 'virtual', calls: [{ device: 'default' }, { device: 'main' }, { device: 'default' }] });
});

test('leaving during a lens switch stops the replacement stream when it arrives', async ({ page }) => {
  await useLensFixture(page, 'physical');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect.poll(async () => (await lensState(page)).calls.length).toBe(2);
  await page.getByRole('button', { name: 'На главную' }).tap();
  await page.evaluate(() => (window as unknown as { lensTest: { releaseMain: () => void } }).lensTest.releaseMain());
  await expect.poll(async () => (await lensState(page)).stopped).toEqual(['virtual', 'main']);
  await expect(page.locator('#live-workspace')).toBeHidden();
});

test('system camera fallback adds before and after photos to the same series when live can only use ultra-wide', async ({ page }) => {
  await useLensFixture(page, 'ultra-only');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect(page.locator('#live-status')).toContainText('Для съёмки на 1× откройте системную камеру');
  await expect(page.locator('#live-capture')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Выбрать фото из галереи' })).toBeVisible();
  expect(await lensState(page)).toMatchObject({ stopped: ['ultra'], zooms: [] });
  await expect(page.locator('#live-native-input')).toHaveAttribute('capture', 'environment');
  await page.locator('#live-view').selectOption('basal');
  const reference = fileURLToPath(new URL('./fixtures/oriented.jpg', import.meta.url));
  for (const [stage, label] of ['До', 'После'].entries()) {
    const button = page.locator(`#live-stage-${stage}`);
    await button.tap();
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#live-native').tap()]);
    await picker.setFiles(reference);
    await expect(button).toHaveText(`${label} · 1`);
  }
  await page.locator('#live-review-title').tap();
  await expect(page.locator('.live-shot[data-stage="1"] a')).toHaveAttribute('download', 'oriented.jpg');
  await page.getByRole('button', { name: 'Собрать коллажи' }).tap();
  await expect(page.locator('#series-pairs article h3')).toHaveText('Базальный вид снизу');
  await expect(page.locator('#series-downloads [download="do-posle.jpg"]')).toBeVisible();
});


test('the shutter refuses a reported switch to 0.5× after the preview started', async ({ page }) => {
  await useLensFixture(page, 'physical');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await expect.poll(async () => (await lensState(page)).calls.length).toBe(2);
  await page.evaluate(() => (window as unknown as { lensTest: { releaseMain: () => void } }).lensTest.releaseMain());
  await expect(page.locator('#live-capture')).toBeEnabled();
  await page.evaluate(() => (window as unknown as { lensTest: { switchToUltra: () => void } }).lensTest.switchToUltra());
  await page.locator('#live-capture').tap();
  await expect(page.locator('#live-status')).toContainText('Браузер сменил объектив');
  await expect(page.locator('#live-review')).toBeHidden();
  expect((await lensState(page)).stopped).toEqual(['virtual', 'main']);
});

test('abdomen live capture keeps front and rear as separate JPEGs', async ({ page }) => {
  test.setTimeout(55_000);
  await usePortraitCamera(page);
  const fixture = (await readFile(new URL('./fixtures/synthetic-face.jpg', import.meta.url))).toString('base64');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await page.locator('#live-operation').selectOption('abdomen');
  await usePortrait(page, fixture);
  for (const stage of ['До', 'После']) {
    for (const [index, view] of (stage === 'До' ? ['frontal', 'rear'] : ['rear', 'frontal']).entries()) {
      await page.locator('#live-view').selectOption(view);
      await page.locator('#live-capture').tap();
      await expect(page.getByRole('button', { name: `${stage} · ${index + 1}`, exact: true })).toBeVisible();
    }
    if (stage === 'До') await page.locator('#live-stage-1').tap();
  }
  await page.locator('#live-compare').tap();
  await expect(page.locator('.series-pair h3')).toHaveText(['Спереди', 'Сзади']);
  const links = page.locator('#series-downloads a');
  await expect(links).toHaveCount(2);
  const files = await links.evaluateAll(entries => entries.map(link => (link as HTMLAnchorElement).download));
  expect(files).toEqual(['do-posle-frontal.jpg', 'do-posle-rear.jpg']);
});

test('live eyelid close-ups use dedicated guides and export a selected profile', async ({ page }) => {
  await usePortraitCamera(page);
  const fixture = (await readFile(new URL('./fixtures/synthetic-face.jpg', import.meta.url))).toString('base64');
  await page.goto('/');
  await page.getByRole('button', { name: 'Снять серию' }).tap();
  await page.locator('#live-plan').selectOption('close');
  const guide = page.locator('#live-guide');
  const drawing = await guide.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await page.locator('#live-operation').selectOption({ label: 'Веки' });
  expect(await guide.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).not.toEqual(drawing);
  await page.locator('#live-view').selectOption({ label: 'Левый профиль' });
  await usePortrait(page, fixture);
  await page.locator('#live-capture').tap();
  await expect(page.locator('#live-stage-0')).toHaveText('До · 1');
  await page.locator('#live-stage-1').tap();
  await expect(page.locator('#live-guide-kind')).toHaveText('Контур кадра «До»');
  await page.locator('#live-capture').tap();
  await expect(page.locator('#live-stage-1')).toHaveText('После · 1');
  await page.locator('#live-compare').tap();
  await expect(page.locator('.series-pair h3')).toHaveText('Левый профиль');
  await expect(page.locator('#series-downloads [download="do-posle.jpg"]')).toBeVisible();
});
