import { mountOriginalSaving, renderResultSaving, type ResultFile } from './result-saving.ts';
import { adjust, center, centeredFit, covers, cropAt, identity, initialCrop, neutral,
  type Adjustment, type Rect, type Transform } from './alignment.ts';
import { exportPairJpeg, paintBrandPreview } from './export-jpeg.ts';
import { mountBrandEditor, type Branding } from './branding.ts';
import { importPhoto, release } from './import-photo.ts';
import { comparisonCrop, faceAlignment, operations, rhinoplastyFrontal, type Operation } from './profile.ts';
import { paintFrame } from './render.ts';
import { seriesViewLabel, seriesViews, uniqueSeriesViews, viewsForOperation, type SeriesView } from './series.ts';
import type { LiveComparison } from './live-series.ts';
import { closeSeriesDetector, inspectSeriesPhoto, matchSeriesMarkers } from './series-analysis.ts';
import { pairFraming, planLabels, type CapturePlan } from './framing.ts';
import { matchFace } from './face-alignment.ts';
import type { Detection } from './auto-landmarks.ts';
import type { MarkerPair } from './auto-markers.ts';

const sideLabels = ['До', 'После'];
const seriesMaxEdge = 1600;
const nextFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0));

type Shot = {
  file: File;
  photo: HTMLCanvasElement;
  angle: SeriesView | null;
  marker: MarkerPair | null;
  face: Detection | null;
};
type ResultKey = SeriesView | 'single';
type SeriesPair = {
  view: SeriesView | null;
  before: Shot;
  after: Shot;
  base: Transform;
  source: 'markers' | 'eyes' | 'forehead' | 'centered';
  framing: ReturnType<typeof pairFraming>;
  adjustment: Adjustment;
  crop: Rect;
};

const sliderSpecs = [
  ['shift-x', 'Горизонталь', -125, 125, 0.1],
  ['shift-y', 'Вертикаль', -125, 125, 0.1],
  ['rotation', 'Поворот', -180, 180, 0.1],
  ['scale', 'Масштаб «После»', 20, 500, 1],
  ['crop-x', 'Центр кропа по горизонтали', 0, 100, 0.1],
  ['crop-y', 'Центр кропа по вертикали', 0, 100, 0.1],
  ['crop-width', 'Ширина кропа', 5, 100, 0.1],
] as const;

const markup = `
<section id="series-intake" class="card" aria-labelledby="series-title">
  <h2 id="series-title" tabindex="-1">Загрузите фото</h2>
  <p id="series-upload-hint" class="profile-hint">Выберите одинаковое количество снимков «До» и «После». Порядок файлов свободный.</p>
  <div id="series-live-notice" class="live-next" hidden>
    <p id="series-live-summary" class="profile-hint"></p>
    <p id="series-live-error" class="field-error" role="status"></p>
    <button id="series-resume-live" class="quiet">К кадрам серии</button>
  </div>
  <details id="series-intake-tools" class="series-intake-tools" open>
  <summary id="series-intake-summary" hidden>Фото и настройки серии</summary>
  <div id="series-upload-slots" class="two slots">
    ${sideLabels.map((label, index) => `<div>
      <label class="slot" for="series-input-${index}">
        <span class="slot-empty" aria-hidden="true"><i>+</i></span>
        <span class="slot-label"><strong>${label}</strong><span id="series-action-${index}">Выбрать фото</span></span>
        <input class="sr-only" id="series-input-${index}" aria-label="Фото для сравнения «${label}»" type="file" multiple
          accept="image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif">
      </label>
      <p class="field-error" id="series-error-${index}" role="status"></p>
    </div>`).join('')}
  </div>
  <p class="privacy"><span aria-hidden="true">✓</span> Фото обрабатываются в браузере.</p>
  <div class="series-settings" id="series-settings" hidden>
    <label for="series-operation" id="series-operation-control">Операция для серии
      <select id="series-operation">${Object.entries(operations).map(([id, op]) => `<option value="${id}">${op.label}</option>`).join('')}</select>
    </label>
    <label for="series-plan">План съёмки
      <select id="series-plan">${Object.entries(planLabels).map(([id, label]) => `<option value="${id}"${id === 'wide' ? ' selected' : ''}>${label}</option>`).join('')}</select>
    </label>
  </div>
  <details class="marker-help" id="series-marker-help" hidden><summary>Метки для ракурсов</summary>
    <p>Снимайте каждый ракурс с его листом. Центры A и B должны соответствовать тем же ориентирам вне области операции на фото до и после. Для груди и живота эти метки позволяют автоматически разобрать серию. Старые общие метки помогают выровнять уже выбранную пару.</p>
    <div class="series-sheets">${seriesViews.map(id =>
      `<a id="series-sheet-${id}" href="${import.meta.env.BASE_URL}markers/series-${id}.png" download>Метки · ${seriesViewLabel('rhinoplasty', id)}</a>`).join('')}</div>
  </details>
  </details>
  <div id="series-source-panel" class="source-panel"><div id="series-originals"></div><p id="series-source-message" class="field-error" role="status"></p></div>
  <p id="series-status" class="status" role="status" hidden></p>
  <details id="series-classification" hidden>
    <summary>Проверить или исправить ракурсы</summary>
    <div id="series-shots" class="two"></div>
  </details>
</section>
<section class="card" id="series-results" aria-labelledby="series-review-title" hidden>
  <div class="section-head series-result-head">
    <h2 id="series-review-title">Результат</h2>
    <button id="series-edit" class="quiet" aria-pressed="false">Исправить результат</button>
  </div>
  <p id="series-eyelid-note" class="profile-hint" hidden>Сверьте направление взгляда и положение век на кадрах «До» и «После».</p>
  <div id="series-pairs"></div>
  <p id="series-export-status" class="profile-hint" role="status"></p>
  <div id="series-delivery" class="series-delivery"><div id="series-downloads" class="result-saving"></div></div>
  <details id="series-branding" class="brand-settings"></details>
  <button id="series-retry" class="quiet" hidden>Повторить подготовку</button>
</section>`;

function currentTransform(pair: SeriesPair) {
  return adjust(pair.base, pair.adjustment, { x: pair.before.photo.width / 2, y: pair.before.photo.height / 2 });
}

function hasCoverage(pair: SeriesPair) {
  return covers(pair.before.photo, identity, pair.crop) && covers(pair.after.photo, currentTransform(pair), pair.crop);
}

function fittedCrop(pair: SeriesPair) {
  const fullFace = pair.framing.plan === 'wide' && !pair.framing.mismatch &&
    (pair.before.face?.framing === 'whole' || pair.source === 'eyes' || pair.source === 'forehead');
  return initialCrop(pair.before.photo, pair.after.photo, currentTransform(pair), pair.framing.crop.aspect,
    fullFace ? pair.before.face?.face ?? null : null, comparisonCrop.facePadding);
}

function makePair(
  before: Shot, after: Shot, operation: Operation, view: SeriesView | null, plan: CapturePlan, markerTransform?: Transform,
): SeriesPair {
  const framing = pairFraming(plan, before.photo, after.photo, before.face?.framing ?? 'unknown', after.face?.framing ?? 'unknown');
  const scaleBase = centeredFit(before.photo, after.photo);
  let transform = markerTransform;
  let source: SeriesPair['source'] = 'markers';
  const supported = faceAlignment(operation, view);
  if (!transform && supported) {
    const fit = matchFace(before.face, after.face, before.photo, after.photo, supported);
    if (fit) {
      source = fit.kind;
      transform = fit.transform;
    }
  }
  if (transform) {
    const ratio = Math.hypot(transform.a, transform.b) / scaleBase.a;
    if (ratio < 0.2 || ratio > 5) transform = undefined;
  }
  const base = transform ?? scaleBase;
  const pair: SeriesPair = {
    before, after, view, base, framing, source: transform ? source : 'centered',
    adjustment: { ...neutral }, crop: cropAt({ x: 0, y: 0 }, 1, framing.crop.aspect),
  };
  pair.crop = fittedCrop(pair);
  return pair;
}

export function mountSeries(root: HTMLElement, onChange: () => void, branding: Branding, resumeLive: () => void) {
  root.innerHTML = markup;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const field = (id: string) => el<HTMLInputElement>(id);
  const button = (id: string) => el<HTMLButtonElement>(id);
  const operationField = el<HTMLSelectElement>('series-operation');
  const planField = el<HTMLSelectElement>('series-plan');
  const shots: [Shot[], Shot[]] = [[], []];
  const pairs = new Map<ResultKey, SeriesPair>();
  const loading = [false, false];
  const tickets = [0, 0];
  let operation: Operation = 'rhinoplasty';
  let plan: CapturePlan = 'wide';
  let exportGeneration = 0;
  let exporting = false;
  let exportFailed = false;
  let editing = false;
  let captured = false;
  let capturedOriginals: ResultFile[] = [];
  let intakeCollapsed = false;
  let pendingExport: ReturnType<typeof setTimeout> | null = null;
  let urls: string[] = [];

  const views = () => viewsForOperation(operation);
  const single = () => shots.every(group => group.length === 1);
  const singleConflict = () => Boolean(single() && shots[0][0].angle && shots[1][0].angle && shots[0][0].angle !== shots[1][0].angle);
  const count = () => shots[0].length === shots[1].length ? shots[0].length : 0;
  const bothGroups = () => shots.every(group => group.length > 0);
  const ready = () => count() > 0 && pairs.size === count() && [...pairs.values()].every(hasCoverage);
  const pairLabel = (pair: SeriesPair) => pair.view ? seriesViewLabel(operation, pair.view) : 'Один ракурс';
  const brandKey = (pair: SeriesPair) => `${operation}:${pair.view ?? 'single'}`;
  const brandEditor = mountBrandEditor(el<HTMLDetailsElement>('series-branding'), branding, () =>
    [...pairs.values()].map(pair => ({
      key: brandKey(pair),
      label: pairLabel(pair),
      caption: pairLabel(pair),
      preview(canvas, appearance) {
        paintBrandPreview(canvas, pair.before.photo, pair.after.photo, currentTransform(pair),
          pair.crop, appearance, pair.framing.crop);
      },
    })),
  );

  const updateOriginals = mountOriginalSaving(el('series-originals'), () => {
    el('series-source-message').textContent = 'Меню отправки недоступно. Исходники можно скачать отдельно.';
  });

  function syncOriginals() {
    const files = captured ? capturedOriginals : shots.flatMap((group, stage) => group.map((shot, i) => ({
      file: shot.file,
      title: shot.angle ? `${sideLabels[stage]} · ${seriesViewLabel(operation, shot.angle)}` : `${sideLabels[stage]} · ${i + 1}`,
    })));
    const panel = el('series-source-panel');
    const home = el(pairs.size ? 'series-delivery' : 'series-intake');
    if (panel.parentElement !== home) home.append(panel);
    panel.hidden = !files.length;
    updateOriginals(files);
  }

  function showExportStatus(message: string, busy = false) {
    const status = el('series-export-status');
    status.textContent = message;
    status.classList.toggle('loading-text', busy);
  }

  function forgetExports() {
    exportGeneration++;
    if (pendingExport !== null) clearTimeout(pendingExport);
    pendingExport = null;
    exportFailed = false;
    urls.forEach(url => URL.revokeObjectURL(url));
    urls = [];
    el('series-downloads').replaceChildren();
    button('series-retry').hidden = true;
  }

  function syncEditing() {
    const unresolved = single() ? singleConflict() : shots.some(group => group.length > 1 && group.some(shot => !shot.angle));
    const classification = el<HTMLDetailsElement>('series-classification');
    const showAngles = !captured && bothGroups() && (editing || unresolved);
    classification.hidden = !showAngles;
    classification.open = showAngles;
    const toggle = button('series-edit');
    toggle.textContent = editing ? 'Готово' : 'Исправить результат';
    toggle.setAttribute('aria-pressed', String(editing));
    root.querySelectorAll<HTMLDetailsElement>('[data-series-edit]').forEach(details => {
      details.hidden = !editing;
      if (!editing) details.open = false;
    });
    root.querySelectorAll<HTMLButtonElement>('[data-adjust-pair]').forEach(shortcut => { shortcut.hidden = editing; });
  }

  function requestExports(delay = 0) {
    if (loading.some(Boolean)) {
      showExportStatus('Обрабатываем фотографии…', true);
      return;
    }
    if (pairs.size !== count() || !count()) {
      showExportStatus(!count() ? 'Для полного набора выберите одинаковое количество снимков «До» и «После».' :
        `Собрано пар: ${pairs.size} из ${count()}. Уточните оставшиеся ракурсы.`);
      return;
    }
    const currentPairs = [...pairs.values()];
    if (currentPairs.some(pair => !hasCoverage(pair))) {
      showExportStatus('Исправьте обрезку, чтобы сохранить серию целиком.');
      return;
    }
    if (urls.length || exportFailed) return;
    if (editing) {
      showExportStatus('Нажмите «Готово», чтобы сохранить новую версию серии.');
      return;
    }

    if (exporting || pendingExport !== null) return;
    showExportStatus('Готовим JPEG…', true);
    pendingExport = setTimeout(() => {
      pendingExport = null;
      void prepareExports();
    }, delay);
  }

  function paintPair(id: ResultKey, pair: SeriesPair, updateControls: boolean) {
    paintFrame(el<HTMLCanvasElement>(`series-frame-${id}-0`), pair.before.photo, pair.crop);
    paintFrame(el<HTMLCanvasElement>(`series-frame-${id}-1`), pair.after.photo, pair.crop, currentTransform(pair));
    el(`series-coverage-${id}`).hidden = hasCoverage(pair);
    if (!updateControls) {
      brandEditor.preview();
      return;
    }

    const { width, height } = pair.before.photo;
    const midpoint = center(pair.crop);
    const values = [pair.adjustment.x / width * 100, pair.adjustment.y / height * 100,
      pair.adjustment.angle, pair.adjustment.scale * 100, midpoint.x / width * 100, midpoint.y / height * 100,
      pair.crop.width / Math.min(width, height * pair.framing.crop.aspect) * 100];
    sliderSpecs.forEach(([key], i) => { field(`series-${id}-${key}`).value = String(values[i]); });
  }

  function updatePair(id: ResultKey, pair: SeriesPair, key: typeof sliderSpecs[number][0], next: number) {
    const { width, height } = pair.before.photo;
    switch (key) {
      case 'shift-x': pair.adjustment.x = next / 100 * width; break;
      case 'shift-y': pair.adjustment.y = next / 100 * height; break;
      case 'rotation': pair.adjustment.angle = next; break;
      case 'scale': pair.adjustment.scale = next / 100; break;
      case 'crop-x':
      case 'crop-y':
      case 'crop-width': {
        const midpoint = center(pair.crop);
        if (key === 'crop-x') midpoint.x = next / 100 * width;
        if (key === 'crop-y') midpoint.y = next / 100 * height;
        const cropWidth = key === 'crop-width' ? next / 100 * Math.min(width, height * pair.framing.crop.aspect) : pair.crop.width;
        pair.crop = cropAt(midpoint, cropWidth, pair.framing.crop.aspect);
        break;
      }
    }
    forgetExports();
    paintPair(id, pair, false);
    requestExports();
  }

  function renderPairs() {
    const area = el('series-pairs');
    el('series-results').hidden = !pairs.size;
    const eyelids = operation === 'blepharoplasty';
    el('series-eyelid-note').hidden = !eyelids;
    syncOriginals();
    area.querySelectorAll('canvas').forEach(release);
    area.innerHTML = [...pairs].map(([id, pair]) => {
      const label = pairLabel(pair);
      const fallback = pair.source === 'forehead' && !eyelids;
      const status = pair.source === 'markers' ? 'Выравнивание по меткам A/B' :
        pair.source === 'eyes' ? 'Выравнивание по внешним уголкам глаз' :
        pair.source === 'forehead' ? (eyelids ? 'Выравнивание по контуру лба' : 'Выравнивание по запасным опорам на лбу') :
          pair.framing.plan === 'close' ? 'Кадры отцентрированы. Проверьте масштаб съёмки.' : 'Кадры отцентрированы. Точные опоры не найдены.';
      const shadowNote = (pair.source === 'eyes' || pair.source === 'forehead') &&
        (pair.before.face?.relit || pair.after.face?.relit) ? ' · тени высветлены только для распознавания' : '';
      const { framing } = pair;
      const notice = framing.mismatch ? 'В одном кадре лицо целиком, в другом оно обрезано. Сверьте кадрирование и перспективу.' :
        framing.changed && framing.plan === 'wide' ? 'В обоих кадрах лицо целиком. Применён общий план.' :
          framing.changed ? 'В обоих кадрах лицо обрезано. Применён крупный план.' : '';
      const width = framing.crop.width / 4;
      const height = framing.crop.height / 4;
      return `<article class="series-pair">
        <div class="section-head"><h3>${label}</h3><span class="ratio">${width > height ? '5:4' : '4:5'}</span></div>
        <div class="preview">${sideLabels.map((side, i) => `<figure>
          <div class="frame"><canvas id="series-frame-${id}-${i}" width="${width}" height="${height}" role="img" aria-label="${label}, ${side}"></canvas></div>
          <figcaption>${side}</figcaption></figure>`).join('')}</div>
        <p class="profile-hint">${status}${shadowNote}</p>
        ${notice ? `<p class="notice">${notice}</p>` : ''}
        ${fallback ? `<div class="pair-check"><span>Проверьте совпадение</span>
          <button class="quiet" data-adjust-pair id="series-adjust-${id}" aria-controls="series-tools-${id}">Подогнать</button>
        </div>` : ''}
        <p id="series-coverage-${id}" class="field-error" hidden>Обрезка выходит за границы кадра. Подгоните пару или уменьшите кроп.</p>
        ${pair.source === 'centered' ? `<button class="quiet series-scale" data-adjust-pair id="series-adjust-${id}" aria-controls="series-tools-${id}">Подогнать масштаб</button>` : ''}
        <details id="series-tools-${id}" data-series-edit hidden><summary>Подогнать пару и кроп</summary>
          <div class="two controls">${sliderSpecs.map(([key, text, min, max, step]) => `<label class="slider"><span>${text}</span>
            <input id="series-${id}-${key}" type="range" min="${min}" max="${max}" step="${step}"></label>`).join('')}</div>
          <button id="series-refit-${id}" class="quiet">Подобрать кроп</button>
          <button id="series-reset-${id}" class="quiet">Сбросить подгонку</button>
        </details>
      </article>`;
    }).join('');

    for (const [id, pair] of pairs) {
      root.querySelector(`#series-adjust-${id}`)?.addEventListener('click', () => {
        editing = true;
        syncEditing();
        const tools = el<HTMLDetailsElement>(`series-tools-${id}`);
        tools.open = true;
        if (pair.source === 'centered') field(`series-${id}-scale`).focus();
        else tools.querySelector('summary')!.focus();
      });
      for (const [key] of sliderSpecs) {
        const slider = field(`series-${id}-${key}`);
        slider.addEventListener('input', () => updatePair(id, pair, key, slider.valueAsNumber));
      }
      button(`series-refit-${id}`).addEventListener('click', () => {
        pair.crop = fittedCrop(pair);
        forgetExports();
        paintPair(id, pair, true);
        brandEditor.preview();
        requestExports();
      });
      button(`series-reset-${id}`).addEventListener('click', () => {
        pair.adjustment = { ...neutral };
        pair.crop = fittedCrop(pair);
        forgetExports();
        paintPair(id, pair, true);
        brandEditor.preview();
        requestExports();
      });
      paintPair(id, pair, true);
    }
    syncEditing();
    if (pairs.size) brandEditor.sync();
    else brandEditor.close();
    requestExports();
    onChange();
  }

  function updatePairs() {
    const candidates = new Map<ResultKey, { before: Shot; after: Shot; view: SeriesView | null }>();
    if (single() && !singleConflict()) {
      const [before] = shots[0];
      const [after] = shots[1];
      candidates.set('single', { before, after, view: before.angle === after.angle ? before.angle : null });
    } else if (!single()) {
      for (const view of views()) {
        const before = shots[0].find(shot => shot.angle === view);
        const after = shots[1].find(shot => shot.angle === view);
        if (before && after) candidates.set(view, { before, after, view });
      }
    }
    const previous = new Map(pairs);
    pairs.clear();
    for (const [id, { before, after, view }] of candidates) {
      const current = previous.get(id);
      if (current?.before === before && current.after === after && current.view === view) {
        pairs.set(id, current);
      } else {
        const marker = matchSeriesMarkers(before.marker, after.marker, before.photo, after.photo, rhinoplastyFrontal.minAnchorDistance);
        pairs.set(id, makePair(before, after, operation, view, plan, marker?.transform));
      }
    }
    forgetExports();
    renderPairs();
  }

  function render() {
    const ready = shots.some(group => group.length);
    const busy = loading.some(Boolean);
    const intakeTools = el<HTMLDetailsElement>('series-intake-tools');
    intakeTools.hidden = captured;
    el('series-intake-summary').hidden = !bothGroups() || captured;
    if (!bothGroups()) intakeTools.open = true;
    else if (!busy && ready && pairs.size === count() && !intakeCollapsed) {
      intakeTools.open = false;
      intakeCollapsed = true;
    }
    syncOriginals();
    operationField.disabled = busy;
    planField.disabled = busy;
    el('series-title').textContent = captured ? 'Серия «До / После»' : 'Загрузите фото';
    el('series-upload-slots').hidden = captured;
    el('series-settings').hidden = !ready || captured;
    el('series-marker-help').hidden = !ready || captured;
    for (const id of seriesViews) {
      const sheet = el(`series-sheet-${id}`);
      sheet.hidden = !views().includes(id);
      if (!sheet.hidden) sheet.textContent = `Метки · ${seriesViewLabel(operation, id)}`;
    }
    const block = el('series-shots');
    const unresolved = single() ? singleConflict() : shots.some(group => group.length > 1 && group.some(shot => !shot.angle));
    block.querySelectorAll('canvas').forEach(release);
    block.replaceChildren();
    for (let group = 0; !captured && group < shots.length; group++) {
      const list = shots[group];
      field(`series-input-${group}`).parentElement?.classList.toggle('slot-loading', loading[group]);
      el(`series-action-${group}`).textContent = loading[group] ? 'Открываем фото…' : list.length ? 'Заменить фото' : 'Выбрать фото';
      const pane = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = sideLabels[group];
      pane.append(heading);
      list.forEach((shot, index) => {
        const row = document.createElement('div');
        row.className = 'series-shot';
        const thumbnail = document.createElement('canvas');
        thumbnail.width = 120;
        thumbnail.height = 100;
        thumbnail.setAttribute('role', 'img');
        thumbnail.setAttribute('aria-label', `Фото ${index + 1}, ${sideLabels[group]}`);
        const ctx = thumbnail.getContext('2d')!;
        const factor = Math.min(120 / shot.photo.width, 100 / shot.photo.height);
        const w = shot.photo.width * factor;
        const h = shot.photo.height * factor;
        ctx.drawImage(shot.photo, (120 - w) / 2, (100 - h) / 2, w, h);
        const picker = document.createElement('select');
        picker.setAttribute('aria-label', `Ракурс фото ${index + 1}, ${sideLabels[group]}`);
        picker.append(new Option('Указать ракурс', ''), ...views().map(id => new Option(seriesViewLabel(operation, id), id)));
        picker.value = shot.angle ?? '';
        picker.disabled = busy;
        picker.addEventListener('change', () => {
          const selected = views().find(id => id === picker.value) ?? null;
          const previous = list.find(entry => entry !== shot && entry.angle === selected);
          if (selected && previous) previous.angle = shot.angle;
          shot.angle = selected;
          render();
          updatePairs();
        });
        row.append(thumbnail, picker);
        pane.append(row);
      });
      block.append(pane);
    }
    const status = el('series-status');
    status.textContent = busy ? (captured ? 'Подготавливаем кадры…' : 'Распознаём ракурсы…') :
      ready && !bothGroups() ? 'Добавьте фотографии во вторую группу.' :
        unresolved ? 'Укажите ракурс для кадров, которые не удалось разбить на пары.' :
          ready && !count() ? 'Выберите одинаковое количество снимков в обеих группах.' : '';
    status.hidden = !status.textContent;
    status.classList.toggle('loading-text', busy);
    syncEditing();
    requestExports();
    onChange();
  }

  async function classify(group: Shot[], isCurrent: () => boolean, selectedViews?: SeriesView[]) {
    const guesses: (SeriesView | null)[] = [];
    for (const shot of group) {
      await nextFrame();
      if (!isCurrent()) return;
      const info = await inspectSeriesPhoto(shot.photo, operation, plan, isCurrent);
      if (!info || !isCurrent()) return;
      shot.marker = info.marker;
      shot.face = info.face;
      guesses.push(info.angle);
    }
    (selectedViews ?? uniqueSeriesViews(guesses)).forEach((view, i) => { group[i].angle = view; });
  }

  async function load(group: number, files: File[], selectedViews?: SeriesView[]) {
    const error = el(captured ? 'series-live-error' : `series-error-${group}`);
    if (files.length > views().length) {
      error.textContent = `Для этой операции выберите до ${views().length} фото в каждой группе, по одному на ракурс.`;
      onChange();
      return;
    }
    const ticket = ++tickets[group];
    const current = () => tickets[group] === ticket;
    const next: Shot[] = [];
    error.textContent = '';
    loading[group] = true;
    forgetExports();
    render();
    let used = false;
    try {
      // Keep the pixel budget per group close to three full-sized working canvases on mobile.
      const maxEdge = Math.floor(seriesMaxEdge * Math.min(1, Math.sqrt(3 / files.length)));
      for (const file of files) {
        const photo = await importPhoto(file, maxEdge);
        next.push({ file, photo, angle: null, marker: null, face: null });
        if (!current()) return;
      }
      await classify(next, current, selectedViews);
      if (!current()) return;
      shots[group].forEach(shot => release(shot.photo));
      shots[group] = next;
      used = true;
      updatePairs();
    } catch (reason) {
      if (current()) error.textContent = reason instanceof Error ? reason.message : 'Не удалось открыть серию.';
    } finally {
      if (!used) next.forEach(shot => release(shot.photo));
      if (current()) {
        loading[group] = false;
        render();
      }
    }
  }

  sideLabels.forEach((_, group) => {
    const picker = field(`series-input-${group}`);
    picker.addEventListener('change', () => {
      const files = Array.from(picker.files ?? []);
      picker.value = '';
      if (files.length) void load(group, files);
    });
  });
  operationField.addEventListener('change', async () => {
    operation = operationField.value as Operation;
    pairs.clear();
    forgetExports();
    renderPairs();
    const jobs = [0, 1].filter(group => shots[group].length).map(group => {
      loading[group] = true;
      return { group, ticket: ++tickets[group], shots: shots[group] };
    });
    render();
    for (const job of jobs) {
      const current = () => tickets[job.group] === job.ticket;
      if (!current()) continue;
      await classify(job.shots, current);
      if (current()) loading[job.group] = false;
    }
    render();
    updatePairs();
  });

  async function prepareExports() {
    if (editing || loading.some(Boolean) || !ready()) return;
    exporting = true;
    const generation = exportGeneration;
    try {
      const results: ResultFile[] = [];
      for (const [id, pair] of pairs) {
        const label = pairLabel(pair);
        showExportStatus(`Готовим JPEG · ${results.length + 1} из ${pairs.size}`, true);
        const file = await exportPairJpeg(
          pair.before.photo, pair.after.photo, currentTransform(pair), pair.crop,
          id === 'single' ? 'do-posle.jpg' : `do-posle-${id}.jpg`, branding.appearance(brandKey(pair), label), pair.framing.crop,
        );
        if (generation !== exportGeneration) return;
        results.push({ file, title: label });
      }
      urls = renderResultSaving(el('series-downloads'), {
        results,
        onShareError: () => {
          if (generation === exportGeneration) showExportStatus('Меню отправки недоступно. Коллажи можно скачать отдельно.');
        },
      });
      showExportStatus(results.length === 1 ? 'Сравнение готово' : `Коллажи готовы · ${results.length}`);
    } catch {
      if (generation === exportGeneration) {
        exportFailed = true;
        button('series-retry').hidden = false;
        showExportStatus('Не удалось подготовить серию.');
      }
    } finally {
      exporting = false;
      requestExports();
    }
  }

  branding.subscribe(() => {
    if (!pairs.size) return;
    forgetExports();
    requestExports(280);
  });

  planField.addEventListener('change', () => setPlan(planField.value as CapturePlan));
  button('series-resume-live').addEventListener('click', resumeLive);

  button('series-edit').addEventListener('click', () => {
    editing = !editing;
    syncEditing();
    requestExports();
  });

  button('series-retry').addEventListener('click', () => {
    exportFailed = false;
    button('series-retry').hidden = true;
    requestExports();
  });

  const hasContent = () => shots.some(group => group.length) || loading.some(Boolean) ||
    sideLabels.some((_, group) => el(`series-error-${group}`).textContent);
  function clear() {
    editing = false;
    captured = false;
    capturedOriginals = [];
    intakeCollapsed = false;
    el('series-source-message').textContent = '';
    closeSeriesDetector();
    el('series-live-notice').hidden = true;
    el('series-upload-hint').hidden = false;
    for (const group of [0, 1]) {
      tickets[group]++;
      loading[group] = false;
      shots[group].forEach(shot => release(shot.photo));
      shots[group] = [];
      field(`series-input-${group}`).value = '';
      el(`series-error-${group}`).textContent = '';
    }
    pairs.clear();
    forgetExports();
    render();
    renderPairs();
  }

  function setPlan(next: CapturePlan) {
    planField.value = next;
    if (next === plan) return;
    plan = next;
    pairs.clear();
    updatePairs();
  }

  return {
    hasContent,
    hasResults: () => pairs.size > 0,
    closeBrandEditor: brandEditor.close,
    openGallery(next?: CapturePlan) {
      if (captured) {
        clear();
        setPlan(next ?? 'wide');
      } else if (next) setPlan(next);
      el<HTMLDetailsElement>('series-intake-tools').open = true;
    },
    clear,
    loadCapturedSeries({ setup, pairs, shots: draftShots, missing, alternates }: LiveComparison) {
      clear();
      captured = true;
      operation = setup.operation;
      capturedOriginals = draftShots.map((shot, i) => ({ file: shot.original ?? shot.file,
        title: `${sideLabels[shot.stage]} · ${shot.angle ? seriesViewLabel(operation, shot.angle) : i + 1}`,
      }));
      operationField.value = operation;
      setPlan(setup.plan);
      el('series-live-notice').hidden = false;
      el('series-upload-hint').hidden = true;
      el('series-live-summary').textContent = [
        `Пар по ракурсам: ${pairs.length}.`,
        missing ? `Кадров без пары: ${missing}. Проверьте их в кадрах серии.` : '',
        alternates ? `Запасных кадров: ${alternates}.` : '',
      ].filter(Boolean).join(' ');
      const angles = pairs.map(pair => pair.view);
      void load(0, pairs.map(pair => pair.before.file), angles);
      void load(1, pairs.map(pair => pair.after.file), angles);
    },
  };
}
