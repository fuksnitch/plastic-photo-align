import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const synthetic = fixture('synthetic-face.jpg');

async function slider(page: Page, id: string, value: number) {
  await page.locator(`#${id}`).evaluate((node: HTMLInputElement, next) => {
    node.value = String(next);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function changedPortrait(page: Page, file = synthetic, flip = false, change = true) {
  const base = (await readFile(file)).toString('base64');
  const body = await page.evaluate(async ({ base, flip, change }) => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${base}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#9aa8b3';
    ctx.fillRect(0, 0, 768, 768);
    ctx.translate(change ? 438 : 384, change ? 390 : 384);
    if (change) {
      ctx.rotate(-0.14);
      ctx.scale(0.85, 0.85);
    }
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(image, -384, -384);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { base, flip, change });
  return { name: 'synthetic-rotated.png', mimeType: 'image/png', buffer: Buffer.from(body, 'base64') };
}

async function assertJpegMatchesCrop(page: Page, frame: number, file: string) {
  const link = page.locator(`[download="${file}"]`);
  const files = page.locator('#downloads .save-separate');
  await expect(files).toBeVisible();
  if ((await files.getAttribute('open')) === null) await files.locator('summary').tap();
  await expect(link).toBeVisible();
  const stats = await link.evaluate(async (link: HTMLAnchorElement, frame) => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
    const preview = document.querySelector<HTMLCanvasElement>(`#frame-${frame}`)!;
    const capture = document.createElement('canvas');
    capture.width = preview.width;
    capture.height = preview.height;
    const ctx = capture.getContext('2d')!;
    ctx.drawImage(image, 0, 0, capture.width, capture.height);
    const actual = ctx.getImageData(0, 0, capture.width, capture.height).data;
    const expected = preview.getContext('2d')!.getImageData(0, 0, capture.width, capture.height).data;
    let error = 0;
    for (let i = 0; i < actual.length; i++) error += Math.abs(actual[i] - expected[i]);
    return { width: image.width, height: image.height, error: error / actual.length };
  }, frame);
  expect(stats.width).toBe(960);
  expect(stats.height).toBe(1200);
  expect(stats.error).toBeLessThan(5);
}

test('real MediaPipe aligns a changed synthetic portrait and exports three matching JPEGs', async ({ page }) => {
  const external = new Set<string>();
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:4173/')) external.add(request.url());
  });
  await page.goto('/?mode=pair');
  await page.locator('#photo-0').setInputFiles(synthetic);
  await page.locator('#photo-1').setInputFiles(await changedPortrait(page));
  await expect(page.locator('#auto-status')).toContainText('Предложено выравнивание', { timeout: 22_000 });
  await expect(page.locator('#points')).not.toHaveAttribute('open');
  await expect(page.locator('#crop-warning')).toBeHidden();
  await expect(page.locator('#frame-0')).toBeVisible();
  const alignmentError = await page.evaluate(() => {
    const images = [0, 1].map(index => document.querySelector<HTMLCanvasElement>(`#frame-${index}`)!
      .getContext('2d')!.getImageData(140, 135, 200, 300).data);
    let error = 0;
    for (let i = 0; i < images[0].length; i++) error += Math.abs(images[0][i] - images[1][i]);
    return error / images[0].length;
  });
  expect(alignmentError).toBeLessThan(15);

  await page.getByRole('button', { name: 'Наложение' }).tap();
  await slider(page, 'opacity', 72);
  await expect(page.locator('#frame-1')).toHaveCSS('opacity', '0.28');
  await page.getByRole('button', { name: 'Рядом' }).tap();

  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await expect(page.locator('#downloads a')).toHaveCount(3);
  await assertJpegMatchesCrop(page, 0, 'do.jpg');
  await assertJpegMatchesCrop(page, 1, 'posle.jpg');
  const [pair] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    page.locator('[download="do-posle.jpg"]').click(),
  ]);
  expect(pair.suggestedFilename()).toBe('do-posle.jpg');
  const data = await readFile((await pair.path())!);
  expect(data.subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(data.includes(Buffer.from('Exif\0\0'))).toBe(false);
  const dimensions = await page.locator('[download="do-posle.jpg"]').evaluate(async (link: HTMLAnchorElement) => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
    return [image.width, image.height];
  });
  expect(dimensions).toEqual([1932, 1286]);
  expect([...external]).toEqual([]);

  await page.getByText('Поправить точки', { exact: true }).tap();
  await expect(page.locator('.point:visible')).toHaveCount(4);
  await page.locator('#reset-0-1').tap();
  await expect(page.locator('.point:visible')).toHaveCount(3);
  await expect(page.locator('#downloads')).toBeHidden();
  await page.getByRole('button', { name: 'Очистить' }).tap();
  await expect(page.locator('#editor')).toBeHidden();
  await expect(page.locator('#photo-0')).toHaveValue('');
  await expect(page.locator('#photo-1')).toHaveValue('');
});

test('blocked model still permits touch anchors, manual adjustment, common crop and export', async ({ page }) => {
  await page.route('**/face_landmarker.task', route => route.abort());
  await page.goto('/?mode=pair');
  await page.locator('#photo-0').setInputFiles(synthetic);
  await page.locator('#photo-1').setInputFiles(await changedPortrait(page));
  await expect(page.locator('#auto-status')).toContainText('Авторазметка недоступна', { timeout: 22_000 });

  await page.getByText('Поправить точки', { exact: true }).tap();
  for (const i of [0, 1]) {
    const image = page.locator(`#point-image-${i}`);
    const rect = await image.boundingBox();
    expect(rect).toBeTruthy();
    await image.tap({ position: { x: rect!.width * 0.34, y: rect!.height * 0.4 } });
    await image.tap({ position: { x: rect!.width * 0.65, y: rect!.height * 0.4 } });
  }
  await expect(page.locator('.point:visible')).toHaveCount(4);
  await expect(page.locator('#points-status')).toBeEmpty();

  await page.getByText('Ручная подгонка «После»', { exact: true }).tap();
  await slider(page, 'angle', 8);
  await slider(page, 'scale', 112);
  await slider(page, 'shift-x', 115);
  await expect(page.locator('#crop-warning')).toContainText('«После»');
  await expect(page.getByRole('button', { name: 'Подготовить JPEG' })).toBeDisabled();
  await slider(page, 'shift-x', -4);
  await page.getByText('Изменить обрезку', { exact: true }).tap();
  await page.getByRole('button', { name: 'Подобрать обрезку' }).tap();
  await expect(page.locator('#crop-warning')).toBeHidden();
  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await assertJpegMatchesCrop(page, 1, 'posle.jpg');
  await expect(page.locator('[download="do-posle.jpg"]')).toBeVisible();
});

test('EXIF orientation is applied once and exported JPEG omits source metadata', async ({ page }) => {
  await page.route('**/face_landmarker.task', route => route.abort());
  await page.goto('/?mode=pair');
  await page.locator('#photo-0').setInputFiles(fixture('oriented.jpg'));
  await page.locator('#photo-1').setInputFiles(fixture('oriented.jpg'));
  await expect(page.locator('#editor')).toBeVisible();
  const checks = await page.locator('#points-0').evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!;
    const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3);
    return { width: canvas.width, height: canvas.height, tl: at(12, 12), tr: at(87, 12), br: at(87, 140) };
  });
  expect([checks.width, checks.height]).toEqual([100, 160]);
  expect(checks.tl[2]).toBeGreaterThan(175);
  expect(checks.tr[0]).toBeGreaterThan(205);
  expect(checks.br[1]).toBeGreaterThan(155);
  await expect(page.locator('#auto-status')).toContainText('Авторазметка недоступна');
  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await assertJpegMatchesCrop(page, 0, 'do.jpg');
  const [downloaded] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    page.locator('[download="do.jpg"]').click(),
  ]);
  const data = await readFile((await downloaded.path())!);
  expect(data.includes(Buffer.from('Exif\0\0'))).toBe(false);
  expect(data.includes(Buffer.from('synthetic-source'))).toBe(false);
});

test('a synthetic portrait with covered eyes does not produce automatic alignment', async ({ page }) => {
  await page.goto('/?mode=pair');
  const source = (await readFile(synthetic)).toString('base64');
  const covered = await page.evaluate(async source => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${source}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    ctx.fillStyle = '#658c9e';
    ctx.fillRect(0, image.height * 0.12, image.width, image.height * 0.49);
    return canvas.toDataURL('image/png').split(',')[1];
  }, source);
  await page.locator('#photo-0').setInputFiles(synthetic);
  await page.locator('#photo-1').setInputFiles({ name: 'covered.png', mimeType: 'image/png', buffer: Buffer.from(covered, 'base64') });
  await expect(page.locator('#auto-status')).toContainText('Не удалось подобрать надёжные опоры', { timeout: 22_000 });
  await expect(page.getByText('Ручная подгонка «После»', { exact: true })).toBeVisible();
});

async function markerPhoto(page: Page, change: boolean, duplicate = false, missing = false, seriesView?: string) {
  const sheet = seriesView ? `/markers/series-${seriesView}.png` : await page.locator('.marker-download').getAttribute('href');
  expect(sheet).toBeTruthy();
  const base = await page.evaluate(async ({ sheet, change, duplicate, missing }) => {
    const image = new Image();
    image.src = sheet!;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#7b8d9f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (change) {
      ctx.translate(78, -18);
      ctx.rotate(0.15);
      ctx.scale(0.92, 0.92);
    }
    ctx.fillStyle = '#ad917d';
    ctx.fillRect(230, 160, 310, 460);
    ctx.fillStyle = '#6d493e';
    ctx.fillRect(310, 265, 150, 100);
    ctx.drawImage(image, 145, 165, 350, 350, 136, 167, 112, 112);
    if (!missing) ctx.drawImage(image, 605, 165, 350, 350, 450, 480, 112, 112);
    if (duplicate) ctx.drawImage(image, 145, 165, 350, 350, 480, 140, 112, 112);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { sheet, change, duplicate, missing });
  return { name: 'synthetic-markers.png', mimeType: 'image/png', buffer: Buffer.from(base, 'base64') };
}

test('rotated and scaled ArUco anchors align a torso scenario without requesting Face Landmarker', async ({ page }) => {
  const modelRequests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/mediapipe/')) modelRequests.push(request.url());
  });
  await page.goto('/?mode=pair');
  await page.getByLabel('Операция', { exact: true }).selectOption('abdomen');
  await page.getByLabel('Ракурс', { exact: true }).selectOption('profile-right');
  await page.locator('#photo-0').setInputFiles(await markerPhoto(page, false));
  await page.locator('#photo-1').setInputFiles(await markerPhoto(page, true));
  await expect(page.locator('#auto-status')).toContainText('выравнивание по меткам A и B');
  await expect(page.locator('#crop-warning')).toBeHidden();
  await page.getByText('Поправить точки', { exact: true }).tap();
  await expect(page.locator('.point:visible')).toHaveCount(4);
  await expect(page.locator('#select-1-0')).toHaveText('Центр метки A');
  const alignmentError = await page.evaluate(() => {
    const frames = [0, 1].map(i => document.querySelector<HTMLCanvasElement>(`#frame-${i}`)!
      .getContext('2d')!.getImageData(100, 100, 280, 400).data);
    return frames[0].reduce((sum, value, i) => sum + Math.abs(value - frames[1][i]), 0) / frames[0].length;
  });
  expect(alignmentError).toBeLessThan(4);
  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await assertJpegMatchesCrop(page, 1, 'posle.jpg');
  expect(modelRequests).toEqual([]);

  await page.getByLabel('Опоры').selectOption('manual');
  await expect(page.locator('#auto-status')).toContainText('Выберите опоры вручную');
  await expect(page.locator('#frame-0')).toBeVisible();
  await expect(page.locator('#downloads')).toBeHidden();
  await page.getByText('Поправить точки', { exact: true }).tap();
  await expect(page.locator('.point:visible')).toHaveCount(0);
});

test('missing and duplicated marker IDs require manual comparison', async ({ page }) => {
  await page.goto('/?mode=pair');
  await page.getByLabel('Опоры').selectOption('markers');
  await page.locator('#photo-0').setInputFiles(await markerPhoto(page, false));
  await page.locator('#photo-1').setInputFiles(await markerPhoto(page, true, true));
  await expect(page.locator('#auto-status')).toContainText('Не удалось надёжно сопоставить метки');
  await page.locator('#photo-1').setInputFiles(await markerPhoto(page, true, false, true));
  await expect(page.locator('#auto-status')).toContainText('Не удалось надёжно сопоставить метки');
  await page.getByText('Ручная подгонка «После»', { exact: true }).tap();
  await slider(page, 'angle', -5);
  await page.getByText('Изменить обрезку', { exact: true }).tap();
  await page.getByRole('button', { name: 'Подобрать обрезку' }).tap();
  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await expect(page.locator('#downloads a')).toHaveCount(3);
});

test('quarter views accept matching visible eyes and reject the opposite side', async ({ page }) => {
  await page.goto('/?mode=pair');
  const threeQuarter = fixture('synthetic-quarter.jpg');
  await page.getByLabel('Ракурс', { exact: true }).selectOption('quarter-left');
  await page.locator('#photo-0').setInputFiles(threeQuarter);
  await page.locator('#photo-1').setInputFiles(await changedPortrait(page, threeQuarter));
  await expect(page.locator('#auto-status')).toContainText('выравнивание по внешним уголкам глаз', { timeout: 22_000 });

  await page.locator('#photo-1').setInputFiles(await changedPortrait(page, threeQuarter, true));
  await expect(page.locator('#auto-status')).toContainText('Не удалось подобрать надёжные опоры', { timeout: 22_000 });

  await page.getByLabel('Ракурс', { exact: true }).selectOption('quarter-right');
  await page.locator('#photo-0').setInputFiles(await changedPortrait(page, threeQuarter, true, false));
  await expect(page.locator('#auto-status')).toContainText('выравнивание по внешним уголкам глаз', { timeout: 22_000 });
  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await expect(page.locator('#downloads a')).toHaveCount(3);
});

test('each operation exposes its supported angles', async ({ page }) => {
  await page.goto('/?mode=pair');
  const operation = page.getByLabel('Операция', { exact: true });
  const view = page.getByLabel('Ракурс', { exact: true });
  await expect(view.locator('option')).toHaveCount(7);
  await expect(view.locator('option[value="basal"]')).toHaveText('Базальный вид снизу');
  await expect(view.locator('option[value="superior"]')).toHaveText('Сверху со стороны головы');
  await operation.selectOption({ label: 'Веки' });
  await expect(view.locator('option')).toHaveText(['Анфас', 'Левый полупрофиль', 'Правый полупрофиль', 'Левый профиль', 'Правый профиль']);
  await expect(page.locator('#profile-hint')).toContainText('по меткам A/B или контуру лба');
  await operation.selectOption('smas');
  await expect(view.locator('option')).toHaveCount(5);
  await expect(view.locator('option[value="quarter-right"]')).toHaveText('Правый полупрофиль');
  for (const value of ['breast', 'abdomen']) {
    await operation.selectOption(value);
    await expect(view.locator('option')).toHaveCount(value === 'abdomen' ? 6 : 5);
    await expect(view.locator('option[value="profile-left"]')).toHaveText('Слева сбоку');
    await expect(view.locator('option[value="rear"]')).toHaveCount(value === 'abdomen' ? 1 : 0);
  }
});

test('eyelid gallery sorts a shuffled series and aligns on the forehead before JPEG export', async ({ page }) => {
  test.setTimeout(55_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const quarter = fixture('synthetic-quarter.jpg');
  await page.locator('#series-input-0').setInputFiles([
    await changedPortrait(page, quarter, true, false), await changedPortrait(page, synthetic, false, false),
    await changedPortrait(page, quarter, false, false),
  ]);
  const operation = page.getByLabel('Операция для серии');
  await expect(operation).toBeEnabled({ timeout: 22_000 });
  await operation.selectOption({ label: 'Веки' });
  await expect(operation).toBeEnabled({ timeout: 22_000 });
  await page.locator('#series-input-1').setInputFiles([
    await changedPortrait(page, quarter), await changedPortrait(page, quarter, true), await changedPortrait(page),
  ]);
  await expect(page.locator('.series-pair h3')).toHaveText(['Анфас', 'Левый полупрофиль', 'Правый полупрофиль'], { timeout: 25_000 });
  await expect(page.locator('#series-eyelid-note')).toContainText('положение век');
  await expect(page.getByText('Выравнивание по контуру лба', { exact: true })).toHaveCount(3);
  await expect(page.locator('#series-downloads a[download]')).toHaveCount(3);
});

test('series sorts six shuffled rhinoplasty photos and exports three separate composites and shares them together', async ({ page }) => {
  test.setTimeout(55_000);
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      canShare: { value: () => true },
      share: { value: async ({ files }: ShareData) => Object.assign(window, { sentNames: files?.map(file => file.name) }) },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const quarter = fixture('synthetic-quarter.jpg');
  const right = await changedPortrait(page, quarter, true, false);
  await page.locator('#series-input-0').setInputFiles([right, await changedPortrait(page, synthetic, false, false), await changedPortrait(page, quarter, false, false)]);
  await page.locator('#series-input-1').setInputFiles([
    await changedPortrait(page, quarter), await changedPortrait(page, quarter, true), await changedPortrait(page),
  ]);
  await expect(page.locator('.series-pair')).toHaveCount(3, { timeout: 25_000 });
  await expect(page.getByLabel('Ракурс фото 1, До')).toHaveValue('quarter-right');
  await expect(page.getByLabel('Ракурс фото 1, После')).toHaveValue('quarter-left');
  await expect(page.getByText('Выравнивание по внешним уголкам глаз', { exact: true })).toHaveCount(3);
  await expect(page.locator('#series-downloads a')).toHaveCount(3);
  await expect(page.locator('#series-classification')).toBeHidden();
  await expect(page.getByText('Подогнать пару и кроп', { exact: true }).first()).toBeHidden();
  const results = page.locator('#series-downloads');
  const expected = ['do-posle-frontal.jpg', 'do-posle-quarter-left.jpg', 'do-posle-quarter-right.jpg'];
  await results.getByRole('button', { name: 'Поделиться коллажами' }).tap();
  expect(await page.evaluate(() => (window as unknown as { sentNames: string[] }).sentNames)).toEqual(expected);
  const disclosure = results.getByText('Скачать коллажи', { exact: true });
  await disclosure.tap();
  const resultLink = results.locator(`[download="${expected[0]}"]`);
  const [download] = await Promise.all([page.waitForEvent('download'), resultLink.tap()]);
  expect(download.suggestedFilename()).toBe(expected[0]);
  const data = await readFile((await download.path())!);
  expect([...data.slice(0, 2)]).toEqual([0xff, 0xd8]);
  expect(data.includes(Buffer.from('Exif\0\0'))).toBe(false);
  const originalUrl = await resultLink.getAttribute('href');
  await page.getByRole('button', { name: 'Исправить результат' }).tap();
  await expect(page.locator('#series-classification')).toBeVisible();
  await page.getByText('Подогнать пару и кроп', { exact: true }).first().tap();
  const cropWidth = await page.locator('#series-frontal-crop-width').evaluate((node: HTMLInputElement) => node.valueAsNumber);
  await slider(page, 'series-frontal-crop-width', cropWidth * 0.8);
  await expect(resultLink).toBeHidden();
  await page.getByRole('button', { name: 'Готово', exact: true }).tap();
  await expect(disclosure).toBeVisible();
  await disclosure.tap();
  await expect(resultLink).not.toHaveAttribute('href', originalUrl!);
  await expect(page.locator('#series-classification')).toBeHidden();
  await page.getByRole('button', { name: 'Очистить' }).tap();
  await expect(page.locator('#series-results')).toBeHidden();
  await expect(page.locator('#series-downloads a')).toHaveCount(0);
});

test('series identifies torso angles by angle-specific marker sets and exports without a face model', async ({ page }) => {
  const modelRequests: string[] = [];
  page.on('request', request => { if (request.url().includes('/mediapipe/')) modelRequests.push(request.url()); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const views = ['quarter-left', 'frontal', 'quarter-right'];
  const first = await Promise.all(views.map(view => markerPhoto(page, false, false, false, view)));
  const second = await Promise.all([...views].reverse().map(view => markerPhoto(page, true, false, false, view)));
  await page.locator('#series-input-0').setInputFiles(first);
  await page.getByLabel('Операция для серии').selectOption('breast');
  await page.locator('#series-input-1').setInputFiles(second);
  await expect(page.locator('.series-pair')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.getByLabel('Ракурс фото 1, До')).toHaveValue('quarter-left');
  await expect(page.getByLabel('Ракурс фото 1, После')).toHaveValue('quarter-right');
  await expect(page.getByText('Выравнивание по меткам A/B', { exact: true })).toHaveCount(3);
  await expect(page.locator('#series-downloads a')).toHaveCount(3);
  expect(modelRequests).toEqual([]);
});

test('unmarked torso series prepares exports after the missing angles are assigned', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  await page.locator('#series-input-0').setInputFiles([synthetic, synthetic, synthetic]);
  await page.getByLabel('Операция для серии').selectOption('abdomen');
  await page.locator('#series-input-1').setInputFiles([synthetic, synthetic, synthetic]);
  await expect(page.locator('#series-status')).toContainText('Укажите ракурс');
  await expect(page.locator('#series-results')).toBeHidden();
  for (const side of ['До', 'После']) {
    for (const [index, angle] of ['frontal', 'quarter-left', 'quarter-right'].entries()) {
      await page.getByLabel(`Ракурс фото ${index + 1}, ${side}`).selectOption(angle);
    }
  }
  await expect(page.locator('.series-pair')).toHaveCount(3);
  await expect(page.getByText('Кадры отцентрированы. Точные опоры не найдены.', { exact: true })).toHaveCount(3);
  await expect(page.locator('#series-classification')).toBeHidden();
  await expect(page.locator('#series-downloads a')).toHaveCount(3);
});

test('gallery opens both groups and places sharing and downloading below the photos', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      canShare: { value: () => true }, share: { value: async () => {} },
    });
  });
  await page.goto('/');
  await expect(page.locator('#welcome').getByRole('button')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Снять серию' })).toBeVisible();
  await expect(page.getByText('Высоцкий Лев Ильич')).toBeVisible();
  await expect(page.getByRole('link', { name: '@LVplastics' })).toHaveAttribute('href', 'https://t.me/LVplastics');
  await expect(page.getByRole('link', { name: 'LVsurgeon@yandex.ru' })).toHaveAttribute('href', 'mailto:LVsurgeon@yandex.ru');
  await expect(page.locator('#app-workspace')).toBeHidden();
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  await expect(page.getByText('Загрузите фото', { exact: true })).toBeVisible();
  await expect(page.locator('label[for="series-input-0"]')).toBeVisible();
  await expect(page.locator('label[for="series-input-1"]')).toBeVisible();
  await expect(page.getByLabel('План съёмки')).toBeHidden();
  await expect(page.locator('#series-operation-control')).toBeHidden();
  await expect(page.locator('#workspace-tabs')).toBeHidden();
  await expect(page.locator('#series-classification')).toBeHidden();

  const file = fixture('oriented.jpg');
  await page.locator('#series-input-0').setInputFiles(file);
  await expect(page.getByLabel('План съёмки')).toHaveValue('wide');
  await expect(page.getByLabel('План съёмки')).toBeVisible();
  await page.locator('#series-input-1').setInputFiles(file);
  await expect(page.locator('#series-pairs article')).toHaveCount(1, { timeout: 22_000 });
  await expect(page.locator('#series-classification')).toBeHidden();
  await expect(page.getByText('Подогнать пару и кроп', { exact: true })).toBeHidden();
  const link = page.getByRole('link', { name: 'Скачать JPEG', exact: true });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('download', 'do-posle.jpg');
  await expect(page.locator('#series-downloads a')).toHaveCount(1);
  const share = page.locator('#series-downloads').getByRole('button', { name: 'Поделиться' });
  await expect(share).toBeVisible();
  const preview = (await page.locator('.series-pair .preview').boundingBox())!;
  for (const action of [share, link]) {
    expect((await action.boundingBox())!.y).toBeGreaterThan(preview.y + preview.height);
  }
});

test('one visible forehead fallback is shared across unoccluded and glasses photos', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('/?mode=pair');
  await page.locator('#photo-0').setInputFiles(synthetic);
  await page.locator('#photo-1').setInputFiles(synthetic);
  await expect(page.locator('#auto-status')).toContainText('выравнивание по внешним уголкам глаз', { timeout: 22_000 });
  const points = await page.locator('#pin-0-0, #pin-0-1').evaluateAll(nodes => nodes.map(node => {
    const pin = node as HTMLElement;
    return { x: parseFloat(pin.style.left) / 100, y: parseFloat(pin.style.top) / 100 };
  }));
  const base = (await readFile(synthetic)).toString('base64');
  const masked = await page.evaluate(async ({ base, points }) => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${base}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const [left, right] = points;
    const span = (right.x - left.x) * 768;
    ctx.fillStyle = '#171a20';
    for (const [direction, point] of [[1, left], [-1, right]] as const) {
      ctx.beginPath();
      ctx.ellipse(point.x * 768 + direction * span * 0.14, point.y * 768, span * 0.245, span * 0.17, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.fillRect((left.x + right.x) * 384 - span * 0.22, (left.y + right.y) * 384 - 4, span * 0.44, 8);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { base, points });
  const glasses = { name: 'synthetic-glasses.png', mimeType: 'image/png', buffer: Buffer.from(masked, 'base64') };
  await page.locator('#photo-1').setInputFiles(glasses);
  await expect(page.locator('#auto-status')).toContainText('запасным опорам на лбу', { timeout: 22_000 });
  await expect(page.locator('#pair-check')).toContainText('Проверьте совпадение');
  await page.locator('#pair-check').getByRole('button', { name: 'Подогнать', exact: true }).tap();
  await expect(page.locator('#manual')).toHaveAttribute('open', '');
  await page.getByText('Поправить точки', { exact: true }).tap();
  await expect(page.locator('#select-1-0')).toHaveText('Опора на лбу слева');
  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await expect(page.locator('#downloads a')).toHaveCount(3);

  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const quarter = fixture('synthetic-quarter.jpg');
  const right = await changedPortrait(page, quarter, true, false);
  await page.locator('#series-input-0').setInputFiles([
    await changedPortrait(page, synthetic, false, false), await changedPortrait(page, quarter, false, false), right,
  ]);
  await page.locator('#series-input-1').setInputFiles([
    await changedPortrait(page, quarter, false, false), glasses, right,
  ]);
  await expect(page.locator('.series-pair')).toHaveCount(3, { timeout: 28_000 });
  await expect(page.getByText('Выравнивание по запасным опорам на лбу', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Выравнивание по внешним уголкам глаз', { exact: true })).toHaveCount(2);
  await expect(page.locator('#series-downloads a')).toHaveCount(3);
  const front = page.locator('.series-pair').filter({ has: page.getByRole('heading', { name: 'Анфас', exact: true }) });
  await expect(page.locator('#series-pairs').getByText('Проверьте совпадение', { exact: true })).toHaveCount(1);
  await expect(front.getByText('Проверьте совпадение', { exact: true })).toBeVisible();
  await front.getByRole('button', { name: 'Подогнать', exact: true }).tap();
  await expect(page.locator('#series-tools-frontal')).toHaveAttribute('open', '');
  await expect(page.locator('#series-frontal-scale')).toBeVisible();
  await expect(page.locator('[data-series-edit][open]')).toHaveCount(1);
});

test('five tagged views export distinct basal and superior JPEGs', async ({ page }) => {
  test.setTimeout(65_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const views = ['basal', 'frontal', 'quarter-left', 'superior', 'quarter-right'];
  const first = await Promise.all(views.map(view => markerPhoto(page, false, false, false, view)));
  const second = await Promise.all([...views].reverse().map(view => markerPhoto(page, true, false, false, view)));
  await page.locator('#series-input-0').setInputFiles(first);
  await page.locator('#series-input-1').setInputFiles(second);
  await expect(page.locator('.series-pair')).toHaveCount(5, { timeout: 25_000 });
  await expect(page.getByRole('heading', { name: 'Базальный вид снизу' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Сверху со стороны головы' })).toBeVisible();
  await expect(page.locator('#series-downloads a')).toHaveCount(5);
  await page.locator('#series-downloads summary').tap();
  await expect(page.locator('[download="do-posle-basal.jpg"]')).toBeVisible();
  await expect(page.locator('[download="do-posle-superior.jpg"]')).toBeVisible();
});

async function landscapeDetail(page: Page) {
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 600;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#d4a990';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#315f54';
    context.fillRect(175, 0, 100, canvas.height);
    context.fillStyle = '#77354c';
    context.fillRect(710, 0, 100, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return { name: 'synthetic-landscape-detail.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') };
}

async function pairExportSize(page: Page) {
  return page.getByRole('link', { name: 'Скачать JPEG', exact: true }).evaluate(async (link: HTMLAnchorElement) => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
    return [image.width, image.height];
  });
}

test('landscape close-ups preserve the wider crop and switching plans retains the selected photos', async ({ page }) => {
  await page.route('**/face_landmarker.task', route => route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const detail = await landscapeDetail(page);
  await page.locator('#series-input-0').setInputFiles(detail);
  await page.getByLabel('План съёмки').selectOption('close');
  await page.locator('#series-input-1').setInputFiles(detail);
  const preview = page.locator('#series-frame-single-0');
  await expect(preview).toHaveAttribute('width', '300');
  await expect(preview).toHaveAttribute('height', '240');
  await expect(page.getByText('Кадры отцентрированы. Проверьте масштаб съёмки.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Скачать JPEG', exact: true })).toBeVisible();
  expect(await pairExportSize(page)).toEqual([2412, 1092]);
  const matchingPixels = await page.getByRole('link', { name: 'Скачать JPEG', exact: true }).evaluate(async (link: HTMLAnchorElement) => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
    const exported = document.createElement('canvas');
    exported.width = 300;
    exported.height = 240;
    exported.getContext('2d')!.drawImage(image, 0, 0, 1200, 960, 0, 0, 300, 240);
    const preview = document.querySelector<HTMLCanvasElement>('#series-frame-single-0')!;
    const expected = preview.getContext('2d')!.getImageData(0, 0, 300, 240).data;
    const actual = exported.getContext('2d')!.getImageData(0, 0, 300, 240).data;
    return expected.reduce((sum, component, i) => sum + Math.abs(component - actual[i]), 0) / expected.length;
  });
  expect(matchingPixels).toBeLessThan(3);

  await page.locator('#series-intake-summary').tap();
  await page.getByLabel('План съёмки').selectOption('wide');
  await expect(page.getByText('Заменить фото', { exact: true }).filter({ visible: true })).toHaveCount(2);
  await expect(preview).toHaveAttribute('width', '240');
  await expect(preview).toHaveAttribute('height', '300');
  await expect(page.getByRole('link', { name: 'Скачать JPEG', exact: true })).toBeVisible();
  expect(await pairExportSize(page)).toEqual([1932, 1332]);
});

test('two clearly visible whole faces override an accidental close-up selection', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  await page.locator('#series-input-0').setInputFiles(synthetic);
  await page.getByLabel('План съёмки').selectOption('close');
  await page.locator('#series-input-1').setInputFiles(synthetic);
  await expect(page.getByText('В обоих кадрах лицо целиком. Применён общий план.')).toBeVisible({ timeout: 22_000 });
  await expect(page.getByText('Выравнивание по внешним уголкам глаз', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Скачать JPEG', exact: true })).toBeVisible();
});

async function shadowedQuarter(page: Page) {
  const base = (await readFile(fixture('synthetic-quarter.jpg'))).toString('base64');
  const bytes = await page.evaluate(async base => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${base}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, 768, 768);
    for (let y = 0; y < 768; y++) {
      for (let x = 0; x < 768; x++) {
        const amount = 0.09 + Math.min(1, Math.max(0, (x - 395) / 170)) * 0.76;
        const i = (y * 768 + x) * 4;
        for (let k = 0; k < 3; k++) pixels.data[i + k] *= amount;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  }, base);
  return { name: 'synthetic-shadow-quarter.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') };
}

test('shadow analysis recovers a left quarter view without relighting the JPEG', async ({ page }) => {
  test.setTimeout(70_000);
  await page.goto('/?mode=pair');
  await page.getByLabel('Ракурс', { exact: true }).selectOption('quarter-left');
  await page.locator('#photo-0').setInputFiles(fixture('synthetic-quarter.jpg'));
  const shadow = await shadowedQuarter(page);
  await page.locator('#photo-1').setInputFiles(shadow);
  await expect(page.locator('#auto-status')).toContainText('Предложено выравнивание', { timeout: 24_000 });
  await expect(page.locator('#auto-status')).toContainText('копия с высветленными тенями');
  await page.getByRole('button', { name: 'Подготовить JPEG' }).tap();
  await assertJpegMatchesCrop(page, 1, 'posle.jpg');
  const luminanceRatio = await page.evaluate(() => {
    const mean = (index: number) => {
      const frame = document.querySelector<HTMLCanvasElement>(`#frame-${index}`)!;
      const pixels = frame.getContext('2d')!.getImageData(70, 170, 100, 150).data;
      let green = 0;
      for (let i = 1; i < pixels.length; i += 4) green += pixels[i];
      return green / (pixels.length / 4);
    };
    return mean(1) / mean(0);
  });
  expect(luminanceRatio).toBeLessThan(0.4);

  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const quarter = fixture('synthetic-quarter.jpg');
  const right = await changedPortrait(page, quarter, true, false);
  const left = await changedPortrait(page, quarter, false, false);
  const front = await changedPortrait(page, synthetic, false, false);
  await page.locator('#series-input-0').setInputFiles([front, left, right]);
  await page.locator('#series-input-1').setInputFiles([right, front, shadow]);
  await expect(page.locator('.series-pair')).toHaveCount(3, { timeout: 28_000 });
  const leftPair = page.locator('.series-pair').filter({ has: page.getByRole('heading', { name: 'Левый полупрофиль' }) });
  await expect(leftPair).toContainText('тени высветлены только для распознавания');
  await expect(page.locator('#series-downloads a')).toHaveCount(3);
});

async function syntheticLogo(page: Page) {
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#29d657';
    ctx.fillRect(16, 16, 96, 96);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return { name: 'synthetic-clinic-logo.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') };
}

test('branding changes series labels, one caption, footer text and a removable watermark', async ({ page }) => {
  test.setTimeout(55_000);
  await page.addInitScript(() => {
    const state = window as unknown as { exportedText: { text: string; font: string }[] };
    state.exportedText = [];
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width) {
      if (this.canvas.width > 1000) state.exportedText.push({ text, font: this.font });
      if (width === undefined) draw.call(this, text, x, y);
      else draw.call(this, text, x, y, width);
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const files = await Promise.all(['frontal', 'quarter-left', 'quarter-right'].map(id => markerPhoto(page, false, false, false, id)));
  await page.locator('#series-input-0').setInputFiles(files);
  await page.locator('#series-input-1').setInputFiles(files);
  await expect(page.locator('#series-downloads a')).toHaveCount(3);
  const link = page.locator('[download="do-posle-frontal.jpg"]');
  async function watermarkPixels() {
    return link.evaluate(async (anchor: HTMLAnchorElement) => {
      const img = new Image();
      img.src = anchor.href;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(img, 0, 0);
      // Both points are in the larger mark, outside the previous mark's footprint.
      const green = [778, 1750].map(x => context.getImageData(x, 1074, 1, 1).data[1]);
      return { green, height: img.height };
    });
  }
  const unbranded = await watermarkPixels();

  const panel = page.locator('#series-branding');
  await panel.getByText('Подписи и логотип', { exact: true }).tap();
  await panel.getByLabel('Подпись слева').fill('До коррекции');
  await panel.getByLabel('Подпись справа').fill('После коррекции');
  await panel.getByLabel('Оформляемая пара').selectOption('rhinoplasty:quarter-left');
  await panel.getByLabel('Название на JPEG').fill('Контроль через неделю');
  await panel.getByLabel('Дополнительный текст или адрес сайта').fill('clinic.example / @doctor');
  await panel.getByLabel('Логотип PNG или JPEG').setInputFiles(await syntheticLogo(page));
  await expect(panel.getByRole('img', { name: 'Предпросмотр JPEG с подписями и логотипом' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Убрать логотип' })).toBeVisible();
  await expect(page.locator('#series-downloads a')).toHaveCount(3);

  const branded = await watermarkPixels();
  expect(branded.height).toBeGreaterThan(unbranded.height);
  branded.green.forEach((value, i) => expect(value).toBeGreaterThan(unbranded.green[i] + 20));
  const texts = await page.evaluate(() => (window as unknown as { exportedText: { text: string; font: string }[] }).exportedText);
  expect(texts.slice(-12).map(entry => entry.text)).toEqual([
    'До коррекции', 'После коррекции', 'Анфас', 'clinic.example / @doctor',
    'До коррекции', 'После коррекции', 'Контроль через неделю', 'clinic.example / @doctor',
    'До коррекции', 'После коррекции', 'Правый полупрофиль', 'clinic.example / @doctor',
  ]);

  expect(texts.slice(-4).map(entry => parseFloat(entry.font.split('px')[0].split(' ').at(-1)!))).toEqual([48, 48, 38, 39]);

  await panel.getByRole('button', { name: 'Убрать логотип' }).tap();
  await expect(page.locator('#series-downloads a')).toHaveCount(3);
  const restored = await watermarkPixels();
  restored.green.forEach((value, i) => expect(Math.abs(value - unbranded.green[i])).toBeLessThan(4));
});

test('a cropped close portrait and a distant portrait align on facial landmarks and offer focused saving', async ({ page }) => {
  test.setTimeout(50_000);
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      canShare: { value: ({ files }: ShareData) => Boolean(files?.length) },
      share: { value: async ({ files }: ShareData) => {
        Object.assign(window, { sharedFiles: files?.map(file => ({ name: file.name, type: file.type })) });
      } },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const base = (await readFile(synthetic)).toString('base64');
  const [near, far] = await page.evaluate(async base => {
    const photo = new Image();
    photo.src = `data:image/jpeg;base64,${base}`;
    await photo.decode();
    return [true, false].map(near => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 768;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#748597';
      ctx.fillRect(0, 0, 768, 768);
      if (near) ctx.drawImage(photo, 104, 10, 560, 560, 0, 0, 768, 768);
      else ctx.drawImage(photo, 145, 104, 512, 512);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  }, base);
  await page.locator('#series-input-0').setInputFiles({ name: 'close.png', mimeType: 'image/png', buffer: Buffer.from(near, 'base64') });
  await page.locator('#series-input-1').setInputFiles({ name: 'distant.png', mimeType: 'image/png', buffer: Buffer.from(far, 'base64') });
  const result = page.locator('.series-pair');
  await expect(result.getByText('В одном кадре лицо целиком', { exact: false })).toBeVisible({ timeout: 25_000 });
  await expect(result.getByText('Выравнивание по внешним уголкам глаз', { exact: true })).toBeVisible();
  const error = await result.locator('.preview').evaluate(node => {
    const frames = Array.from(node.querySelectorAll('canvas'), canvas => canvas.getContext('2d')!.getImageData(55, 80, 130, 150).data);
    return frames[0].reduce((sum, pixel, i) => sum + Math.abs(pixel - frames[1][i]), 0) / frames[0].length;
  });
  expect(error).toBeLessThan(18);
  const save = page.locator('#series-downloads');
  await expect(save.getByRole('link', { name: 'Скачать JPEG', exact: true })).toBeVisible();
  await expect(save.locator('details')).toHaveCount(0);
  await save.getByRole('button', { name: 'Поделиться', exact: true }).tap();
  expect(await page.evaluate(() => (window as unknown as { sharedFiles: unknown }).sharedFiles))
    .toEqual([{ name: 'do-posle.jpg', type: 'image/jpeg' }]);
  expect(await save.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(await save.evaluate(element => element.clientWidth));
});


test('abdomen recognizes the rear marker sheet on both sides of a gallery series', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Из галереи' }).tap();
  const before = await markerPhoto(page, false, false, false, 'rear');
  const after = await markerPhoto(page, true, false, false, 'rear');
  await page.locator('#series-input-0').setInputFiles(before);
  await page.getByLabel('Операция для серии').selectOption('abdomen');
  await expect(page.locator('#series-sheet-rear')).toHaveText('Метки · Сзади');
  await page.locator('#series-input-1').setInputFiles(after);
  await expect(page.locator('.series-pair h3')).toHaveText('Сзади');
  await expect(page.getByText('Выравнивание по меткам A/B', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Скачать JPEG' })).toBeVisible();
});


test('a compact pair panel downloads and shares byte-identical originals independently of rendered JPEGs', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      canShare: { value: () => true },
      share: { value: async ({ files }: ShareData) => {
        const originals = await Promise.all((files ?? []).map(async file => {
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
          return { name: file.name, sha: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') };
        }));
        Object.assign(window, { sharedOriginals: originals });
      } },
    });
  });
  await page.goto('/?mode=pair');
  await page.getByLabel('Опоры', { exact: true }).selectOption('manual');
  const image = await readFile(fixture('oriented.jpg'));
  const names = ['source-before.jpg', 'source-after.jpg'];
  await page.locator('#photo-0').setInputFiles({ name: names[0], mimeType: 'image/jpeg', buffer: image });
  await page.locator('#photo-1').setInputFiles({ name: names[1], mimeType: 'image/jpeg', buffer: image });
  const originals = page.locator('#pair-originals details');
  await expect(originals).toBeVisible();
  await expect(originals).not.toHaveAttribute('open');
  await originals.locator('summary').tap();
  const saveOriginal = originals.locator(`[download="${names[0]}"]`);
  const [download] = await Promise.all([page.waitForEvent('download'), saveOriginal.tap()]);
  expect(await readFile((await download.path())!)).toEqual(image);
  await originals.getByRole('button', { name: 'Поделиться исходниками' }).tap();
  const sha = createHash('sha256').update(image).digest('hex');
  await expect.poll(() => page.evaluate(() => (window as unknown as { sharedOriginals: unknown }).sharedOriginals))
    .toEqual(names.map(name => ({ name, sha })));
  await expect(page.locator('a[download$=".zip"]')).toHaveCount(0);
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      HTMLCanvasElement.prototype.toBlob = encode;
      Object.assign(window, { resumeExport: () => encode.call(this, callback, type, quality) });
    };
  });
  await page.locator('#export').tap();
  await expect(page.getByRole('button', { name: 'Готовим JPEG…' })).toBeDisabled();
  await expect(page.locator('#export')).toHaveClass(/loading-text/);
  expect(await page.locator('#export').evaluate(button => getComputedStyle(button, '::before').animationName)).toBe('busy-turn');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('#export').evaluate(button => getComputedStyle(button, '::before').animationName)).toBe('none');
  await page.evaluate(() => (window as unknown as { resumeExport: () => void }).resumeExport());
  await expect(page.locator('#downloads [download="do-posle.jpg"]')).toBeVisible();
});
