import { adjust, center, centeredFit, covers, cropAt, identity, initialCrop, neutral, solve,
  type Adjustment, type Rect, type Transform } from './alignment.ts';
import { exportPairJpeg } from './export-jpeg.ts';
import { importPhoto, release } from './import-photo.ts';
import { comparisonCrop, operations, rhinoplastyFrontal, type Operation } from './profile.ts';
import { paintFrame } from './render.ts';
import { seriesViewFromYaw, seriesViewLabel, seriesViews, uniqueSeriesViews, type SeriesView } from './series.ts';
import type { Detection } from './auto-landmarks.ts';
import type { MarkerPair } from './auto-markers.ts';

const sideLabels = ['До', 'После'];
const seriesMaxEdge = 1600;
const nextFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0));

type Shot = {
  photo: HTMLCanvasElement;
  angle: SeriesView | null;
  marker: MarkerPair | null;
  face: Detection | null;
};
type SeriesPair = {
  before: Shot;
  after: Shot;
  base: Transform;
  source: 'markers' | 'eyes' | 'centered';
  adjustment: Adjustment;
  crop: Rect;
};

const sliderSpecs = [
  ['shift-x', 'Горизонталь', -125, 125, 0.1],
  ['shift-y', 'Вертикаль', -125, 125, 0.1],
  ['rotation', 'Поворот', -180, 180, 0.1],
  ['scale', 'Масштаб', 20, 500, 1],
  ['crop-x', 'Центр кропа по горизонтали', 0, 100, 0.1],
  ['crop-y', 'Центр кропа по вертикали', 0, 100, 0.1],
  ['crop-width', 'Ширина кропа', 5, 100, 0.1],
] as const;

const markup = `
<section class="card" aria-labelledby="series-title">
  <h2 id="series-title">Серия из трёх ракурсов</h2>
  <p class="profile-hint">Загрузите по три фото «До» и «После»: спереди, слева и справа под 45°. Порядок файлов свободный.</p>
  <label class="series-operation" for="series-operation">Операция для серии
    <select id="series-operation" aria-label="Операция для серии">${Object.entries(operations).map(([id, op]) => `<option value="${id}">${op.label}</option>`).join('')}</select>
  </label>
  <div class="two slots">
    ${sideLabels.map((label, index) => `<div>
      <label class="slot" for="series-input-${index}">
        <span class="slot-empty" aria-hidden="true"><i>+</i></span>
        <span class="slot-label"><strong>${label}</strong><span id="series-action-${index}">Выбрать 3 фото</span></span>
        <input class="sr-only" id="series-input-${index}" aria-label="Три фото «${label}»" type="file" multiple
          accept="image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif">
      </label>
      <p class="field-error" id="series-error-${index}" role="status"></p>
    </div>`).join('')}
  </div>
  <p class="privacy"><span aria-hidden="true">✓</span> Все шесть фото обрабатываются в браузере.</p>
  <details class="marker-help"><summary>Метки для трёх ракурсов</summary>
    <p>Снимайте каждый ракурс с его листом. Центры A и B должны соответствовать тем же ориентирам вне области операции на фото до и после. Для груди и живота эти метки позволяют автоматически разобрать серию. Старые общие метки помогают выровнять уже выбранную пару.</p>
    <div class="series-sheets">${seriesViews.map(id =>
      `<a href="${import.meta.env.BASE_URL}markers/series-${id}.png" download>Метки · ${seriesViewLabel('abdomen', id)}</a>`).join('')}</div>
  </details>
  <p id="series-status" class="status" role="status" hidden></p>
  <details id="series-classification" hidden>
    <summary>Проверить или исправить ракурсы</summary>
    <div id="series-shots" class="two"></div>
  </details>
</section>
<section class="card" id="series-results" aria-labelledby="series-review-title" hidden>
  <div class="section-head series-result-head">
    <h2 id="series-review-title">Результат серии</h2>
    <button id="series-edit" class="quiet" aria-pressed="false">Исправить результат</button>
  </div>
  <p id="series-export-status" class="profile-hint" role="status"></p>
  <div id="series-downloads" class="series-downloads"></div>
  <button id="series-retry" class="quiet" hidden>Повторить подготовку</button>
  <div id="series-pairs"></div>
</section>`;

function currentTransform(pair: SeriesPair) {
  return adjust(pair.base, pair.adjustment, { x: pair.before.photo.width / 2, y: pair.before.photo.height / 2 });
}

function hasCoverage(pair: SeriesPair) {
  return covers(pair.before.photo, identity, pair.crop) && covers(pair.after.photo, currentTransform(pair), pair.crop);
}

function fittedCrop(pair: SeriesPair) {
  return initialCrop(pair.before.photo, pair.after.photo, currentTransform(pair), comparisonCrop.aspect,
    pair.source === 'eyes' ? pair.before.face?.face ?? null : null, comparisonCrop.facePadding);
}

function makePair(before: Shot, after: Shot, operation: Operation, view: SeriesView, markerTransform?: Transform): SeriesPair {
  const scaleBase = centeredFit(before.photo, after.photo);
  let transform = markerTransform;
  let source: SeriesPair['source'] = 'markers';
  if (!transform && operation === 'rhinoplasty' && before.face && after.face &&
    seriesViewFromYaw(before.face.yaw) === view && seriesViewFromYaw(after.face.yaw) === view &&
    Math.abs(before.face.yaw - after.face.yaw) <= 12) {
    source = 'eyes';
    transform = solve(before.face.anchors, after.face.anchors, before.photo, after.photo, rhinoplastyFrontal.minAnchorDistance) ?? undefined;
  }
  if (transform) {
    const ratio = Math.hypot(transform.a, transform.b) / scaleBase.a;
    if (ratio < 0.2 || ratio > 5) transform = undefined;
  }
  const base = transform ?? scaleBase;
  const pair: SeriesPair = {
    before, after, base, source: transform ? source : 'centered',
    adjustment: { ...neutral }, crop: cropAt({ x: 0, y: 0 }, 1, comparisonCrop.aspect),
  };
  pair.crop = fittedCrop(pair);
  return pair;
}

export function mountSeries(root: HTMLElement, onChange: () => void) {
  root.innerHTML = markup;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const field = (id: string) => el<HTMLInputElement>(id);
  const button = (id: string) => el<HTMLButtonElement>(id);
  const operationField = el<HTMLSelectElement>('series-operation');
  const shots: [Shot[], Shot[]] = [[], []];
  const pairs = new Map<SeriesView, SeriesPair>();
  const loading = [false, false];
  const tickets = [0, 0];
  let operation: Operation = 'rhinoplasty';
  let exportGeneration = 0;
  let exporting = false;
  let exportFailed = false;
  let editing = false;
  let pendingExport: ReturnType<typeof setTimeout> | null = null;
  let urls: string[] = [];
  let closeModel: (() => void) | null = null;
  let markers: typeof import('./auto-markers.ts') | null = null;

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
    const unresolved = shots.some(group => group.some(shot => !shot.angle));
    const classification = el<HTMLDetailsElement>('series-classification');
    const showAngles = shots.some(group => group.length) && (editing || unresolved);
    classification.hidden = !showAngles;
    classification.open = showAngles;
    const toggle = button('series-edit');
    toggle.textContent = editing ? 'Готово' : 'Исправить результат';
    toggle.setAttribute('aria-pressed', String(editing));
    root.querySelectorAll<HTMLDetailsElement>('[data-series-edit]').forEach(details => {
      details.hidden = !editing;
      if (!editing) details.open = false;
    });
  }

  function requestExports() {
    const status = el('series-export-status');
    if (loading.some(Boolean)) {
      status.textContent = 'Обрабатываем фотографии…';
      return;
    }
    if (pairs.size !== seriesViews.length) {
      status.textContent = `Собрано ${pairs.size} из трёх пар. Уточните оставшиеся ракурсы.`;
      return;
    }
    const currentPairs = [...pairs.values()];
    if (currentPairs.some(pair => !hasCoverage(pair))) {
      status.textContent = 'Исправьте обрезку, чтобы сохранить серию целиком.';
      return;
    }
    if (urls.length || exportFailed) return;
    if (editing) {
      status.textContent = 'Нажмите «Готово», чтобы сохранить новую версию серии.';
      return;
    }

    status.textContent = 'Готовим три JPEG…';
    if (exporting || pendingExport !== null) return;
    pendingExport = setTimeout(() => {
      pendingExport = null;
      void prepareExports();
    }, 0);
  }

  function paintPair(id: SeriesView, pair: SeriesPair, updateControls: boolean) {
    paintFrame(el<HTMLCanvasElement>(`series-frame-${id}-0`), pair.before.photo, pair.crop);
    paintFrame(el<HTMLCanvasElement>(`series-frame-${id}-1`), pair.after.photo, pair.crop, currentTransform(pair));
    el(`series-coverage-${id}`).hidden = hasCoverage(pair);
    if (!updateControls) return;

    const { width, height } = pair.before.photo;
    const midpoint = center(pair.crop);
    const values = [pair.adjustment.x / width * 100, pair.adjustment.y / height * 100,
      pair.adjustment.angle, pair.adjustment.scale * 100, midpoint.x / width * 100, midpoint.y / height * 100,
      pair.crop.width / Math.min(width, height * comparisonCrop.aspect) * 100];
    sliderSpecs.forEach(([key], i) => { field(`series-${id}-${key}`).value = String(values[i]); });
  }

  function updatePair(id: SeriesView, pair: SeriesPair, key: typeof sliderSpecs[number][0], next: number) {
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
        const cropWidth = key === 'crop-width' ? next / 100 * Math.min(width, height * comparisonCrop.aspect) : pair.crop.width;
        pair.crop = cropAt(midpoint, cropWidth, comparisonCrop.aspect);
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
    area.querySelectorAll('canvas').forEach(release);
    area.innerHTML = seriesViews.filter(id => pairs.has(id)).map(id => {
      const pair = pairs.get(id)!;
      const label = seriesViewLabel(operation, id);
      const status = pair.source === 'markers' ? 'Выравнивание по меткам A/B' :
        pair.source === 'eyes' ? 'Выравнивание по внешним уголкам глаз' : 'Кадры отцентрированы. Точные опоры не найдены.';
      return `<article class="series-pair">
        <h3>${label}</h3><p class="profile-hint">${status}</p>
        <div class="preview">${sideLabels.map((side, i) => `<figure>
          <div class="frame"><canvas id="series-frame-${id}-${i}" width="240" height="300" role="img" aria-label="${label}, ${side}"></canvas></div>
          <figcaption>${side}</figcaption></figure>`).join('')}</div>
        <p id="series-coverage-${id}" class="field-error" hidden>Обрезка выходит за границы кадра. Подгоните пару или уменьшите кроп.</p>
        <details data-series-edit hidden><summary>Подогнать пару и кроп</summary>
          <div class="two controls">${sliderSpecs.map(([key, text, min, max, step]) => `<label class="slider"><span>${text}</span>
            <input id="series-${id}-${key}" type="range" min="${min}" max="${max}" step="${step}"></label>`).join('')}</div>
          <button id="series-refit-${id}" class="quiet">Подобрать кроп</button>
          <button id="series-reset-${id}" class="quiet">Сбросить подгонку</button>
        </details>
      </article>`;
    }).join('');

    for (const [id, pair] of pairs) {
      for (const [key] of sliderSpecs) {
        const slider = field(`series-${id}-${key}`);
        slider.addEventListener('input', () => updatePair(id, pair, key, slider.valueAsNumber));
      }
      button(`series-refit-${id}`).addEventListener('click', () => {
        pair.crop = fittedCrop(pair);
        forgetExports();
        paintPair(id, pair, true);
        requestExports();
      });
      button(`series-reset-${id}`).addEventListener('click', () => {
        pair.adjustment = { ...neutral };
        pair.crop = fittedCrop(pair);
        forgetExports();
        paintPair(id, pair, true);
        requestExports();
      });
      paintPair(id, pair, true);
    }
    syncEditing();
    requestExports();
  }

  function updatePairs() {
    for (const id of seriesViews) {
      const before = shots[0].find(shot => shot.angle === id);
      const after = shots[1].find(shot => shot.angle === id);
      const current = pairs.get(id);
      if (!before || !after) pairs.delete(id);
      else if (current?.before !== before || current.after !== after) {
        const marker = markers?.matchMarkers(before.marker, after.marker, before.photo, after.photo, rhinoplastyFrontal.minAnchorDistance);
        pairs.set(id, makePair(before, after, operation, id, marker?.transform));
      }
    }
    forgetExports();
    renderPairs();
  }

  function render() {
    const ready = shots.some(group => group.length);
    const busy = loading.some(Boolean);
    operationField.disabled = busy;
    const block = el('series-shots');
    const unresolved = shots.some(group => group.some(shot => !shot.angle));
    block.querySelectorAll('canvas').forEach(release);
    block.replaceChildren();
    for (let group = 0; group < shots.length; group++) {
      const list = shots[group];
      el(`series-action-${group}`).textContent = loading[group] ? 'Открываем фото…' : list.length ? 'Заменить 3 фото' : 'Выбрать 3 фото';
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
        picker.append(new Option('Указать ракурс', ''), ...seriesViews.map(id => new Option(seriesViewLabel(operation, id), id)));
        picker.value = shot.angle ?? '';
        picker.disabled = busy;
        picker.addEventListener('change', () => {
          const selected = seriesViews.find(id => id === picker.value) ?? null;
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
    status.hidden = !busy && !ready;
    status.textContent = busy ? 'Распознаём ракурсы…' :
      unresolved ? 'Укажите ракурс для кадров, которые не удалось разбить на пары.' :
        shots.every(group => group.length === 3) ? '' : 'Добавьте оставшиеся три фото.';
    status.hidden = !status.textContent;
    syncEditing();
    requestExports();
    onChange();
  }

  async function classify(group: Shot[], isCurrent: () => boolean) {
    try { markers ??= await import('./auto-markers.ts'); } catch { markers = null; }
    let observer: Awaited<ReturnType<typeof import('./auto-landmarks.ts')['getDetector']>> | null = null;
    const guesses: (SeriesView | null)[] = [];
    for (const shot of group) {
      await nextFrame();
      if (!isCurrent()) return;
      shot.marker = null;
      shot.face = null;
      try { shot.marker = markers?.readMarkerPair(shot.photo) ?? null; } catch { /* Leave manual selection available. */ }
      let guess = shot.marker?.view ?? null;
      if (!guess && (operation === 'rhinoplasty' || operation === 'smas')) {
        try {
          if (!observer) {
            const { getDetector, closeDetector } = await import('./auto-landmarks.ts');
            if (!isCurrent()) return;
            closeModel = closeDetector;
            observer = await getDetector();
            if (!isCurrent()) return;
          }
          shot.face = observer(shot.photo, 'any');
          if (shot.face) guess = seriesViewFromYaw(shot.face.yaw);
        } catch { /* Unsupported models do not prevent manual pairing. */ }
      }
      guesses.push(guess);
    }
    uniqueSeriesViews(guesses).forEach((view, i) => { group[i].angle = view; });
  }

  async function load(group: number, files: File[]) {
    const error = el(`series-error-${group}`);
    if (files.length !== 3) {
      error.textContent = `Выберите ровно три фото «${sideLabels[group]}».`;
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
      for (const file of files) {
        const photo = await importPhoto(file, seriesMaxEdge);
        next.push({ photo, angle: null, marker: null, face: null });
        if (!current()) return;
      }
      await classify(next, current);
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

  function link(file: Blob, label: string, name: string) {
    const anchor = document.createElement('a');
    anchor.download = name;
    const url = URL.createObjectURL(file);
    urls.push(url);
    anchor.href = url;
    anchor.textContent = label;
    if (name.endsWith('.zip')) anchor.className = 'primary series-archive';
    el('series-downloads').append(anchor);
  }

  async function prepareExports() {
    if (editing || loading.some(Boolean) || pairs.size !== seriesViews.length ||
      [...pairs.values()].some(pair => !hasCoverage(pair))) return;
    exporting = true;
    const generation = exportGeneration;
    try {
      const files: File[] = [];
      for (const id of seriesViews) {
        const pair = pairs.get(id)!;
        files.push(await exportPairJpeg(
          pair.before.photo, pair.after.photo, currentTransform(pair), pair.crop, `do-posle-${id}.jpg`, seriesViewLabel(operation, id),
        ));
        if (generation !== exportGeneration) return;
      }
      const { zipSync } = await import('fflate');
      const entries: Record<string, Uint8Array> = {};
      for (const file of files) entries[file.name] = new Uint8Array(await file.arrayBuffer());
      if (generation !== exportGeneration) return;
      const archive = zipSync(entries, { level: 0 });
      link(new Blob([new Uint8Array(archive)], { type: 'application/zip' }), 'Скачать три JPEG одним ZIP', 'do-posle-seriya.zip');
      files.forEach((file, i) => link(file, `Скачать · ${seriesViewLabel(operation, seriesViews[i])}`, file.name));
      const data: ShareData = { files };
      if (navigator.canShare?.(data)) {
        const share = document.createElement('button');
        share.textContent = 'Поделиться тремя JPEG';
        share.addEventListener('click', () => {
          void navigator.share(data).catch(error => {
            if (generation === exportGeneration && error.name !== 'AbortError') {
              el('series-export-status').textContent = 'Системное сохранение недоступно. Воспользуйтесь скачиванием.';
            }
          });
        });
        el('series-downloads').append(share);
      }
      el('series-export-status').textContent = 'Три JPEG готовы. Проверьте пары перед сохранением.';
    } catch {
      if (generation === exportGeneration) {
        exportFailed = true;
        button('series-retry').hidden = false;
        el('series-export-status').textContent = 'Не удалось подготовить серию.';
      }
    } finally {
      exporting = false;
      requestExports();
    }
  }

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
  return {
    hasContent,
    clear() {
      editing = false;
      closeModel?.();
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
    },
  };
}
