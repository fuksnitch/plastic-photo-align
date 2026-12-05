import { mountOriginalSaving, renderResultSaving } from './result-saving.ts';
import './style.css';
import { template } from './editor-template.ts';
import { importPhoto, release } from './import-photo.ts';
import { paintFrame } from './render.ts';
import { exportJpegs, paintBrandPreview, type Jpegs } from './export-jpeg.ts';
import { createBranding, mountBrandEditor } from './branding.ts';
import {
  adjust, center, centeredFit, clamp, covers, cropAt, distance, identity, initialCrop, map, neutral, solve,
  type Adjustment, type Anchors, type Point, type Rect, type Transform,
} from './alignment.ts';
import {
  comparisonCrop, faceAlignment, operations, rhinoplastyFrontal,
  type AnchorMode, type Operation, type View,
} from './profile.ts';
import { mountSeries } from './series-editor.ts';
import { mountLiveCamera } from './live-camera.ts';
import { matchFace } from './face-alignment.ts';
import type { Detection } from './auto-landmarks.ts';

document.querySelector('#app')!.innerHTML = template;
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => el<HTMLInputElement>(id);
const button = (id: string) => el<HTMLButtonElement>(id);
const canvas = (id: string) => el<HTMLCanvasElement>(id);
const detail = (id: string) => el<HTMLDetailsElement>(id);
const select = (id: string) => el<HTMLSelectElement>(id);

type Slot = {
  photo: HTMLCanvasElement | null;
  original: File | null;
  anchors: Anchors;
  active: number;
  ticket: number;
  loading: boolean;
};
const makeSlot = (): Slot => ({ photo: null, original: null, anchors: [null, null], active: 0, ticket: 0, loading: false });
const slots = [makeSlot(), makeSlot()];
const branding = createBranding();
const names = ['До', 'После'];
const updateOriginals = mountOriginalSaving(el('pair-originals'), () => {
  el('pair-source-message').textContent = 'Меню отправки недоступно. Исходники можно скачать отдельно.';
});
const labels = {
  eyes: { names: rhinoplastyFrontal.anchors.map(anchor => anchor.label), pins: ['Л', 'П'] },
  forehead: { names: ['Опора на лбу слева', 'Опора на лбу справа'], pins: ['Л', 'П'] },
  markers: { names: ['Центр метки A', 'Центр метки B'], pins: ['A', 'B'] },
  points: { names: ['Точка A', 'Точка B'], pins: ['A', 'B'] },
};
let operation: Operation = 'rhinoplasty';
let view: View = operations.rhinoplasty.views[0];
let anchorMode: AnchorMode = 'auto';
let anchorKind: keyof typeof labels = 'eyes';
let revision = 0;
let exportRevision = 0;
let urls: string[] = [];
let exporting = false;
let waitingForModel = false;
let faceBounds: [Rect | null, Rect | null] = [null, null];
let releaseDetector: (() => void) | null = null;
let crop: Rect | null = null;
let cropEdited = false;
let adjustment: Adjustment = { ...neutral };
let overlay = false;
let changedPoints = false;

function photos() {
  const [before, after] = slots.map(slot => slot.photo);
  return before && after ? { before, after } : null;
}

function anchorTransform(pair: NonNullable<ReturnType<typeof photos>>) {
  const { before, after } = pair;
  const solved = solve(slots[0].anchors, slots[1].anchors, before, after, rhinoplastyFrontal.minAnchorDistance,
    anchorKind === 'eyes' || anchorKind === 'forehead' ? 'left-to-right' : 'labeled');
  return solved && plausibleScale(pair, solved) ? solved : null;
}

function plausibleScale({ before, after }: NonNullable<ReturnType<typeof photos>>, transform: Transform) {
  const scaleRatio = Math.hypot(transform.a, transform.b) / centeredFit(before, after).a;
  return scaleRatio >= 0.2 && scaleRatio <= 5;
}

function currentTransform(pair: NonNullable<ReturnType<typeof photos>>) {
  const { before, after } = pair;
  const base = anchorTransform(pair) ?? centeredFit(before, after);
  const pivot = { x: before.width / 2, y: before.height / 2 };
  return adjust(base, adjustment, pivot);
}

function invalidateExports() {
  exportRevision++;
  exporting = false;
  urls.forEach(url => URL.revokeObjectURL(url));
  urls = [];
  el('downloads').replaceChildren();
  el('downloads').hidden = true;
  el('export-status').textContent = '';
}

function fittedCrop() {
  const pair = photos();
  if (!pair) return;
  const transform = currentTransform(pair);
  const points = faceBounds.flatMap((bounds, i) => {
    if (!bounds) return [];
    const { x, y, width, height } = bounds;
    const position = i === 0 ? identity : transform;
    return [map(position, { x, y }), map(position, { x: x + width, y }),
      map(position, { x, y: y + height }), map(position, { x: x + width, y: y + height })];
  });
  let face: Rect | null = null;
  if (points.length) {
    const xs = points.map(p => p.x);
    const ys = points.map(p => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    face = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  crop = initialCrop(pair.before, pair.after, transform, comparisonCrop.aspect, face, comparisonCrop.facePadding);
}

const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 });
const cropped = ['crop-x', 'crop-y', 'crop-size'];
const manual = ['shift-x', 'shift-y', 'angle', 'scale'];

function showSlider(id: string, value: number, unit = '%') {
  input(id).value = String(value);
  el(`${id}-value`).textContent = `${number.format(value)}${unit}`;
}

function syncCropControls(before: HTMLCanvasElement, bounds: Rect) {
  const midpoint = center(bounds);
  showSlider('crop-x', midpoint.x / before.width * 100);
  showSlider('crop-y', midpoint.y / before.height * 100);
  showSlider('crop-size', bounds.width / Math.min(before.width, before.height * comparisonCrop.aspect) * 100);
}

function syncManualControls() {
  const before = slots[0].photo;
  showSlider('shift-x', before ? adjustment.x / before.width * 100 : 0);
  showSlider('shift-y', before ? adjustment.y / before.height * 100 : 0);
  showSlider('angle', adjustment.angle, '°');
  showSlider('scale', adjustment.scale * 100);
}

function uncovered(pair: NonNullable<ReturnType<typeof photos>>, transform: Transform, bounds: Rect) {
  return [
    covers(pair.before, identity, bounds) ? '' : '«До»',
    covers(pair.after, transform, bounds) ? '' : '«После»',
  ].filter(Boolean);
}

function renderPreview() {
  const pair = photos();
  const ready = Boolean(pair && crop);
  el('editor').hidden = el('save').hidden = !ready;
  const sourcePanel = el('pair-source-panel');
  const sourceHome = el(ready ? 'save' : 'pair-intake');
  if (sourcePanel.parentElement !== sourceHome) sourceHome.insertBefore(sourcePanel, ready ? el('pair-branding') : null);
  sourcePanel.hidden = !slots.some(slot => slot.original);
  updateOriginals(slots.flatMap(({ original }, i) => original ? [{ file: original, title: names[i] }] : []));
  slots.forEach(({ loading }, i) => input(`photo-${i}`).parentElement?.classList.toggle('slot-loading', loading));
  syncClear();
  if (!pair || !crop) {
    brandEditor.close();
    return;
  }

  const transform = currentTransform(pair);
  brandEditor.sync();
  const destinations = [canvas('frame-0'), canvas('frame-1')];
  destinations.forEach(target => { if (!target.width) { target.width = 480; target.height = 600; } });
  paintFrame(destinations[0], pair.before, crop);
  paintFrame(destinations[1], pair.after, crop, transform);
  syncCropControls(pair.before, crop);

  const missing = uncovered(pair, transform, crop);
  const warning = el('crop-warning');
  warning.hidden = !missing.length;
  const message = missing.length ? `Обрезка выходит за границы фото ${missing.join(' и ')}. Откройте «Изменить обрезку» и сдвиньте или уменьшите её.` : '';
  if (warning.textContent !== message) warning.textContent = message;
  button('export').disabled = !!missing.length || exporting;
  button('export').textContent = exporting ? 'Готовим JPEG…' : 'Подготовить JPEG';
  button('export').classList.toggle('loading-text', exporting);

  const points = el('points-status');
  const allPlaced = slots.every(slot => slot.anchors.every(Boolean));
  const anchorsFit = allPlaced && !!anchorTransform(pair);
  const pointsMessage = allPlaced && !anchorsFit
    ? 'Проверьте, что точки соответствуют друг другу на обоих фото и стоят достаточно далеко. Можно также подогнать кадр вручную.' : '';
  if (points.textContent !== pointsMessage) points.textContent = pointsMessage;
  el('pair-check').hidden = operations[operation].face !== 'eyes' || anchorKind !== 'forehead' ||
    changedPoints || !anchorsFit;
}

function paintSource(i: number) {
  const slot = slots[i];
  const photo = slot.photo;
  const thumb = canvas(`thumb-${i}`);
  const pointImage = canvas(`points-${i}`);
  thumb.hidden = !photo;
  el(`empty-${i}`).hidden = !!photo;
  el(`slot-action-${i}`).textContent = photo ? 'Заменить фото' : 'Выбрать фото';
  if (!photo) {
    [thumb, pointImage].forEach(release);
    showPoints(i);
    return;
  }
  const scale = Math.min(1, 680 / Math.max(photo.width, photo.height));
  pointImage.width = Math.max(1, Math.round(photo.width * scale));
  pointImage.height = Math.max(1, Math.round(photo.height * scale));
  pointImage.getContext('2d')!.drawImage(photo, 0, 0, pointImage.width, pointImage.height);
  thumb.width = 320;
  thumb.height = 240;
  const fit = Math.min(thumb.width / photo.width, thumb.height / photo.height);
  const width = photo.width * fit;
  const height = photo.height * fit;
  thumb.getContext('2d')!.drawImage(photo, (thumb.width - width) / 2, (thumb.height - height) / 2, width, height);
  showPoints(i);
}

function showPoints(i: number) {
  const { anchors, active, photo } = slots[i];
  anchors.forEach((point, j) => {
    const pin = el(`pin-${i}-${j}`);
    const label = labels[anchorKind].names[j];
    pin.textContent = labels[anchorKind].pins[j];
    button(`select-${i}-${j}`).textContent = label;
    button(`reset-${i}-${j}`).setAttribute('aria-label', `Сбросить: ${label}, «${names[i]}»`);
    pin.hidden = !point || !photo;
    if (point && photo) {
      pin.style.left = `${point.x / photo.width * 100}%`;
      pin.style.top = `${point.y / photo.height * 100}%`;
    }
    button(`select-${i}-${j}`).setAttribute('aria-pressed', String(active === j));
    button(`reset-${i}-${j}`).disabled = !point;
  });
}

function autoStatus(text: string) {
  el('auto-status').textContent = text;
  el('auto-status').classList.toggle('loading-text', waitingForModel);
}

function showAnchorHelp() {
  const hint = anchorKind === 'eyes' ? 'Укажите внешние уголки глаз слева и справа на каждом фото.' :
    anchorKind === 'forehead' ? 'Проверьте опоры на верхнем контуре лица.' :
    anchorKind === 'markers' ? 'Укажите центры тех же меток A и B на каждом фото.' :
      'Укажите две соответствующие точки A и B на каждом фото.';
  el('points-hint').textContent = `${hint} ${operations[operation].anchorHint} Точку можно перетащить или подвинуть стрелками.`;
}

function finishProposal(message: string) {
  waitingForModel = false;
  autoStatus(message);
  showAnchorHelp();
  if (!cropEdited) fittedCrop();
  slots.forEach((_, i) => showPoints(i));
  invalidateExports();
  renderPreview();
}

async function propose(rev: number) {
  const pair = photos();
  if (!pair) return;
  if (anchorMode === 'manual') {
    autoStatus('Выберите опоры вручную или подгоните «После» без точек.');
    return;
  }
  const alignment = anchorMode === 'auto' ? faceAlignment(operation, view.id) : null;
  waitingForModel = true;
  autoStatus(alignment ? 'Ищем метки или опоры на верхней части лица…' : 'Ищем метки A и B…');
  const current = () => rev === revision && waitingForModel;
  // Let the browser paint the status before either detector runs synchronously.
  const nextFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  let markerFailed = false;
  try {
    const { markerAlignment } = await import('./auto-markers.ts');
    await nextFrame();
    if (!current()) return;
    const result = markerAlignment(pair.before, pair.after, rhinoplastyFrontal.minAnchorDistance);
    if (result && plausibleScale(pair, result.transform)) {
      anchorKind = 'markers';
      slots.forEach((slot, i) => { slot.anchors = result.anchors[i]; });
      finishProposal('Предложено выравнивание по меткам A и B. Проверьте пару и обрезку.');
      return;
    }
  } catch {
    if (!current()) return;
    markerFailed = true;
  }
  if (!alignment) {
    finishProposal(markerFailed
      ? 'Распознавание меток недоступно. Укажите точки или подгоните «После» вручную.'
      : 'Не удалось надёжно сопоставить метки A и B. Укажите точки или подгоните «После» вручную.');
    return;
  }

  autoStatus(alignment.anchors === 'forehead' ? 'Ищем опоры по контуру лба…' : 'Ищем уголки глаз и запасные опоры на лбу…');
  try {
    const { getDetector, closeDetector } = await import('./auto-landmarks.ts');
    if (!current()) return;
    releaseDetector = closeDetector;
    const detect = await getDetector();
    await nextFrame();
    if (!current()) return;
    const findings: [Detection | null, Detection | null] = [
      detect(pair.before, alignment.view, alignment.anchors), detect(pair.after, alignment.view, alignment.anchors),
    ];
    const [before, after] = findings;
    faceBounds = [before?.face ?? null, after?.face ?? null];
    const result = matchFace(before, after, pair.before, pair.after, alignment);
    if (result && plausibleScale(pair, result.transform)) {
      anchorKind = result.kind;
      slots.forEach((slot, i) => { slot.anchors = result.anchors[i]; });
      if (anchorTransform(pair)) {
        const method = alignment.anchors === 'forehead' ? 'контуру лба' :
          result.kind === 'eyes' ? 'внешним уголкам глаз' : 'запасным опорам на лбу';
        const light = before?.relit || after?.relit ? ' Для распознавания использована копия с высветленными тенями.' : '';
        finishProposal(`Предложено выравнивание по ${method}. Проверьте пару.${light}`);
        return;
      }
    }
    finishProposal('Не удалось подобрать надёжные опоры для пары. Поправьте точки или подгоните «После» вручную.');
  } catch {
    if (current()) finishProposal('Авторазметка недоступна. Поставьте точки или подгоните «После» вручную.');
  }
}

function setOverlay(enabled: boolean) {
  overlay = enabled;
  el('preview').classList.toggle('overlay', overlay);
  el('opacity-control').hidden = !overlay;
  button('side').setAttribute('aria-pressed', String(!overlay));
  button('overlay').setAttribute('aria-pressed', String(overlay));
}

function resetPairSettings() {
  waitingForModel = false;
  anchorKind = anchorMode === 'markers' ? 'markers' :
    anchorMode === 'auto' && faceAlignment(operation, view.id)?.anchors === 'eyes' ? 'eyes' : 'points';
  showAnchorHelp();
  changedPoints = false;
  cropEdited = false;
  crop = null;
  faceBounds = [null, null];
  adjustment = { ...neutral };
  slots.forEach(slot => { slot.anchors = [null, null]; slot.active = 0; });
  ['points', 'manual', 'crop'].forEach(id => { detail(id).open = false; });
  setOverlay(false);
  showSlider('opacity', 50);
  canvas('frame-1').style.removeProperty('--opacity');
  syncManualControls();
  invalidateExports();
}

async function load(i: number, file: File) {
  const slot = slots[i];
  const ticket = ++slot.ticket;
  slot.loading = true;
  el(`import-message-${i}`).textContent = 'Открываем фото…';
  renderPreview();
  try {
    const photo = await importPhoto(file);
    if (ticket !== slot.ticket) { release(photo); return; }
    const rev = ++revision;
    release(slot.photo);
    slot.photo = photo;
    slot.original = file;
    el('pair-source-message').textContent = '';
    el(`import-message-${i}`).textContent = '';
    resetPairSettings();
    slots.forEach((_, index) => paintSource(index));
    fittedCrop();
    if (photos()) void propose(rev);
  } catch (error) {
    if (ticket === slot.ticket) {
      const message = error instanceof Error ? error.message : 'Не удалось открыть фото.';
      el(`import-message-${i}`).textContent = slot.photo ? `${message} Предыдущее фото осталось в слоте.` : message;
    }
  } finally {
    if (ticket === slot.ticket) {
      slot.loading = false;
      renderPreview();
    }
  }
}

function finishManualMode(message: string) {
  waitingForModel = false;
  autoStatus(message);
}

function setAnchor(i: number, j: number, point: Point | null) {
  if (!slots[i].photo) return;
  slots[i].anchors[j] = point;
  changedPoints = true;
  finishManualMode('Точки отредактированы вручную. Проверьте пару.');
  showPoints(i);
  const pair = photos();
  if (!cropEdited && pair && anchorTransform(pair)) fittedCrop();
  invalidateExports();
  renderPreview();
}

slots.forEach((slot, i) => {
  const chooser = input(`photo-${i}`);
  chooser.addEventListener('change', () => {
    const file = chooser.files?.[0];
    chooser.value = '';
    if (file) void load(i, file);
  });

  const target = el(`point-image-${i}`);
  let drag: { pointer: number; index: number; offset: Point } | null = null;
  const location = ({ clientX, clientY }: PointerEvent): Point => {
    const bounds = target.getBoundingClientRect();
    const photo = slot.photo!;
    return {
      x: clamp((clientX - bounds.left) / bounds.width, 0, 1) * photo.width,
      y: clamp((clientY - bounds.top) / bounds.height, 0, 1) * photo.height,
    };
  };
  target.addEventListener('pointerdown', event => {
    if (!slot.photo || !event.isPrimary || event.button !== 0) return;
    const point = location(event);
    const touchRadius = slot.photo.width / target.clientWidth * 17;
    const hit = slot.anchors.findIndex(p => p !== null && distance(point, p) <= touchRadius);
    const index = hit >= 0 ? hit : slot.active;
    const anchor = hit >= 0 ? slot.anchors[index] : null;
    const offset = anchor ? { x: anchor.x - point.x, y: anchor.y - point.y } : { x: 0, y: 0 };
    drag = { pointer: event.pointerId, index, offset };
    slot.active = index;
    target.setPointerCapture(event.pointerId);
    if (anchor) showPoints(i);
    else setAnchor(i, index, point);
  });
  target.addEventListener('pointermove', event => {
    if (!slot.photo || drag?.pointer !== event.pointerId) return;
    const point = location(event);
    setAnchor(i, drag.index, {
      x: clamp(point.x + drag.offset.x, 0, slot.photo.width),
      y: clamp(point.y + drag.offset.y, 0, slot.photo.height),
    });
  });
  target.addEventListener('pointerup', event => {
    if (drag?.pointer !== event.pointerId) return;
    const next = slot.anchors.findIndex(point => !point);
    if (next >= 0) { slot.active = next; showPoints(i); }
    drag = null;
  });
  target.addEventListener('lostpointercapture', () => { drag = null; });
  target.addEventListener('keydown', event => {
    const photo = slot.photo;
    if (!photo || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    const point = slot.anchors[slot.active] ?? { x: photo.width / 2, y: photo.height / 2 };
    const step = photo.width / target.clientWidth * (event.shiftKey ? 8 : 1);
    const x = point.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0);
    const y = point.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0);
    setAnchor(i, slot.active, { x: clamp(x, 0, photo.width), y: clamp(y, 0, photo.height) });
  });
  labels.eyes.names.forEach((_, j) => {
    button(`select-${i}-${j}`).addEventListener('click', () => {
      slot.active = j;
      showPoints(i);
      target.focus({ preventScroll: true });
    });
    button(`reset-${i}-${j}`).addEventListener('click', () => {
      slot.active = j;
      setAnchor(i, j, null);
      target.focus({ preventScroll: true });
    });
  });
});

function syncViews() {
  const options = operations[operation].views.map(option => new Option(option.label, option.id));
  select('view').replaceChildren(...options);
  select('view').value = view.id;
}

function syncScenario(restart: boolean) {
  const alignment = anchorMode === 'auto' ? faceAlignment(operation, view.id) : null;
  const modeHint = anchorMode === 'manual'
    ? 'Укажите соответствующие точки или подгоните фото вручную.'
    : alignment?.anchors === 'forehead' ? 'Автоопоры по меткам A/B или контуру лба.'
      : alignment ? 'Автоопоры по меткам, уголкам глаз или верхнему контуру лица.'
        : 'Автоопоры по меткам A/B. Без меток доступны ручные точки.';
  el('profile-hint').textContent = `${modeHint} Стороны ракурса указаны со стороны пациента.`;
  el('view-notice').textContent = (operations[operation].face
    ? 'Разный поворот головы, высоту камеры или перспективу выравнивание не исправляет.' :
      'Разную позу, высоту камеры или перспективу выравнивание не исправляет.') +
    ' Если ракурсы отличаются, выберите другую пару.';
  if (!restart) { showAnchorHelp(); return; }
  const rev = ++revision;
  resetPairSettings();
  slots.forEach((_, i) => showPoints(i));
  fittedCrop();
  renderPreview();
  void propose(rev);
}

select('operation').addEventListener('change', () => {
  operation = select('operation').value as Operation;
  view = operations[operation].views[0];
  syncViews();
  syncScenario(true);
});
select('view').addEventListener('change', () => {
  view = operations[operation].views.find(option => option.id === select('view').value) ?? operations[operation].views[0];
  syncScenario(true);
});
select('anchor-mode').addEventListener('change', () => {
  anchorMode = select('anchor-mode').value as AnchorMode;
  syncScenario(true);
});

button('side').addEventListener('click', () => setOverlay(false));
button('overlay').addEventListener('click', () => setOverlay(true));
input('opacity').addEventListener('input', () => {
  const value = input('opacity').valueAsNumber;
  canvas('frame-1').style.setProperty('--opacity', String(1 - value / 100));
  showSlider('opacity', value);
});

function changeAdjustment(next: Adjustment) {
  adjustment = next;
  finishManualMode(changedPoints ? 'Точки и подгонка отредактированы вручную. Проверьте пару.' :
    'Ручная подгонка применена. Проверьте пару.');
  syncManualControls();
  invalidateExports();
  renderPreview();
}

manual.forEach(id => input(id).addEventListener('input', () => {
  const before = slots[0].photo;
  if (!before) return;
  changeAdjustment({
    x: input('shift-x').valueAsNumber / 100 * before.width,
    y: input('shift-y').valueAsNumber / 100 * before.height,
    angle: input('angle').valueAsNumber,
    scale: input('scale').valueAsNumber / 100,
  });
}));
button('reset-manual').addEventListener('click', () => changeAdjustment({ ...neutral }));
button('pair-adjust').addEventListener('click', () => {
  const manual = detail('manual');
  manual.open = true;
  manual.querySelector('summary')!.focus();
});

// Update only the edited dimension, preserving the other exact crop coordinates.
cropped.forEach(id => input(id).addEventListener('input', () => {
  const before = slots[0].photo;
  if (!before || !crop) return;
  const midpoint = center(crop);
  const value = input(id).valueAsNumber / 100;
  if (id === 'crop-x') midpoint.x = value * before.width;
  if (id === 'crop-y') midpoint.y = value * before.height;
  const width = id === 'crop-size' ? value * Math.min(before.width, before.height * comparisonCrop.aspect) : crop.width;
  crop = cropAt(midpoint, width, comparisonCrop.aspect);
  cropEdited = true;
  invalidateExports();
  renderPreview();
}));
button('refit-crop').addEventListener('click', () => {
  cropEdited = false;
  fittedCrop();
  invalidateExports();
  renderPreview();
});

function showDownloads(jpegs: Jpegs, rev: number) {
  const area = el('downloads');
  urls = renderResultSaving(area, {
    results: [{ file: jpegs.pair, title: 'Коллаж' }],
    separate: [{ file: jpegs.before, title: 'До' }, { file: jpegs.after, title: 'После' }],
    onShareError: () => {
      if (rev === exportRevision) el('export-status').textContent = 'Не удалось открыть меню сохранения. Можно скачать JPEG.';
    },
  });
  area.hidden = false;
}

button('export').addEventListener('click', async () => {
  const pair = photos();
  if (!pair || !crop || exporting) return;
  const transform = currentTransform(pair);
  if (uncovered(pair, transform, crop).length) return;
  invalidateExports();
  const rev = exportRevision;
  exporting = true;
  el('export-status').textContent = '';
  renderPreview();
  try {
    const files = await exportJpegs(pair.before, pair.after, transform, crop, branding.appearance(`${operation}:${view.id}`, ''));
    if (rev !== exportRevision) return;
    showDownloads(files, rev);
    el('export-status').textContent = 'JPEG готовы.';
  } catch {
    if (rev === exportRevision) el('export-status').textContent = 'Не удалось подготовить JPEG. Повторите попытку.';
  } finally {
    if (rev === exportRevision) {
      exporting = false;
      renderPreview();
    }
  }
});

let showingSeries = true;

function syncClear() {
  el('workspace-tabs').hidden = showingSeries && !series.hasResults();
  button('clear').disabled = !series.hasContent() && !slots.some(slot => slot.photo || slot.loading) &&
    !slots.some((_, i) => el(`import-message-${i}`).textContent);
}

function showWelcome() {
  live.close();
  el('welcome').hidden = false;
  el('app-top').hidden = true;
  el('app-workspace').hidden = true;
  button('start-live').focus();
}

const brandEditor = mountBrandEditor(detail('pair-branding'), branding, () => {
  const pair = photos();
  const bounds = crop;
  if (!pair || !bounds) return [];
  return [{
    key: `${operation}:${view.id}`,
    label: view.label,
    caption: '',
    preview(canvas, appearance) {
      paintBrandPreview(canvas, pair.before, pair.after, currentTransform(pair), bounds, appearance);
    },
  }];
});
branding.subscribe(() => {
  const pair = photos();
  if (!pair) return;
  invalidateExports();
  button('export').disabled = !crop || !!uncovered(pair, currentTransform(pair), crop).length;
});
function openLive(start = true) {
  el('welcome').hidden = true;
  el('app-top').hidden = true;
  el('app-workspace').hidden = true;
  void live.open(start);
}

const series = mountSeries(el('series-workspace'), syncClear, branding, () => openLive(false));
const live = mountLiveCamera(el('live-workspace'), showWelcome, plan => {
  series.openGallery(plan);
  openWorkspace(true);
}, comparison => {
  openWorkspace(true);
  series.loadCapturedSeries(comparison);
}, series.hasContent, count => {
  el('hint-live').textContent = count ? `Продолжить черновик · кадров: ${count}` : 'Камера с направляющими';
});
function setWorkspace(showSeries: boolean) {
  showingSeries = showSeries;
  if (showSeries) brandEditor.close();
  else series.closeBrandEditor();
  el('pair-workspace').hidden = showSeries;
  el('series-workspace').hidden = !showSeries;
  button('mode-pair').setAttribute('aria-pressed', String(!showSeries));
  button('mode-series').setAttribute('aria-pressed', String(showSeries));
  syncClear();
}

function openWorkspace(showSeries: boolean) {
  live.close();
  el('welcome').hidden = true;
  el('app-top').hidden = false;
  el('app-workspace').hidden = false;
  setWorkspace(showSeries);
  if (showSeries) el('series-title').focus();
}

button('start-gallery').addEventListener('click', () => {
  series.openGallery();
  openWorkspace(true);
});
button('start-live').addEventListener('click', () => openLive());
if (new URLSearchParams(location.search).get('mode') === 'pair') openWorkspace(false);

button('mode-pair').addEventListener('click', () => setWorkspace(false));
button('mode-series').addEventListener('click', () => setWorkspace(true));

button('clear').addEventListener('click', () => {
  revision++;
  releaseDetector?.();
  series.clear();
  slots.forEach((slot, i) => {
    slot.ticket++;
    release(slot.photo);
    slot.photo = null;
    slot.original = null;
    slot.loading = false;
    input(`photo-${i}`).value = '';
    el(`import-message-${i}`).textContent = '';
  });
  resetPairSettings();
  el('pair-source-message').textContent = '';
  slots.forEach((_, i) => paintSource(i));
  [canvas('frame-0'), canvas('frame-1')].forEach(release);
  autoStatus('');
  renderPreview();
});

syncViews();
syncScenario(false);
showSlider('opacity', 50);
syncManualControls();
