import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const synthetic = fixture('synthetic-face.jpg');

async function slider(page: Page, id: string, value: number) {
  await page.locator(`#${id}`).evaluate((node: HTMLInputElement, next) => {
    node.value = String(next);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function changedPortrait(page: Page) {
  const base = (await readFile(synthetic)).toString('base64');
  const body = await page.evaluate(async base => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${base}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#9aa8b3';
    ctx.fillRect(0, 0, 768, 768);
    ctx.translate(438, 390);
    ctx.rotate(-0.14);
    ctx.scale(0.85, 0.85);
    ctx.drawImage(image, -384, -384);
    return canvas.toDataURL('image/png').split(',')[1];
  }, base);
  return { name: 'synthetic-rotated.png', mimeType: 'image/png', buffer: Buffer.from(body, 'base64') };
}

async function assertJpegMatchesCrop(page: Page, frame: number, file: string) {
  const link = page.locator(`[download="${file}"]`);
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
  await page.goto('/');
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
  await page.goto('/');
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
  await page.goto('/');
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
  await page.goto('/');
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
    ctx.fillRect(0, image.height * 0.26, image.width, image.height * 0.33);
    return canvas.toDataURL('image/png').split(',')[1];
  }, source);
  await page.locator('#photo-0').setInputFiles(synthetic);
  await page.locator('#photo-1').setInputFiles({ name: 'covered.png', mimeType: 'image/png', buffer: Buffer.from(covered, 'base64') });
  await expect(page.locator('#auto-status')).toContainText('Не удалось подобрать надёжные опоры', { timeout: 22_000 });
  await expect(page.getByText('Ручная подгонка «После»', { exact: true })).toBeVisible();
});
