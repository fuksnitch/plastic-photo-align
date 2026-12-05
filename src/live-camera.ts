import { planLabels, type CapturePlan } from './framing.ts';
import { importPhoto, release } from './import-photo.ts';
import { drawCameraFrame, drawGuide, drawReferenceContour, guideHeight, guideWidth } from './live-guides.ts';
import { operations, type Operation } from './profile.ts';
import { seriesViewLabel, viewsForOperation, type SeriesView } from './series.ts';
import { createLiveDraft } from './live-draft.ts';
import { matchLiveSeries, selectLiveShots, type LiveComparison, type LiveSetup, type LiveShot, type Stage } from './live-series.ts';
import { inspectSeriesPhoto } from './series-analysis.ts';
import { isFixedCamera, isUsableRearCamera, MainCameraUnavailable, openMainRearCamera, type RearCamera } from './camera-stream.ts';
import { mountOriginalSaving } from './result-saving.ts';

const stages = [
  { label: 'До', slug: 'do' },
  { label: 'После', slug: 'posle' },
] as const;

const markup = `
<section class="card live-card" aria-labelledby="live-title">
  <div class="section-head"><h2 id="live-title" tabindex="-1">Лайв-фото</h2><button id="live-back" class="quiet">На главную</button></div>
  <div class="profile-settings live-settings">
    <label>Операция<select id="live-operation">${Object.entries(operations).map(([id, op]) => `<option value="${id}">${op.label}</option>`).join('')}</select></label>
    <label>Кадрирование<select id="live-plan">${Object.entries(planLabels).map(([id, label]) => `<option value="${id}"${id === 'wide' ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    <label>Ракурс / подсказка<select id="live-view"></select></label>
  </div>
  <div class="segmented live-stages" role="group" aria-label="Какой кадр снимаем">
    ${stages.map(({ label }, i) => `<button id="live-stage-${i}" aria-pressed="${i === 0}">${label}</button>`).join('')}
  </div>
  <div class="live-frame" id="live-frame" hidden>
    <video id="live-video" muted autoplay playsinline aria-label="Изображение с камеры"></video>
    <canvas id="live-guide" width="${guideWidth}" height="${guideHeight}" aria-hidden="true"></canvas>
    <span id="live-guide-kind" class="live-guide-kind"></span>
  </div>
  <p id="live-status" class="profile-hint live-status" role="status"></p>
  <div id="live-capture-actions" class="live-capture-actions" hidden>
    <button id="live-capture" class="primary">Снять фото «До»</button>
    <label class="slider"><span>Направляющие</span><input id="live-opacity" type="range" min="0" max="100" value="68"></label>
  </div>
  <div id="live-lens-actions" class="live-actions" hidden>
    <button id="live-native" class="primary">Снять системной камерой</button>
    <button id="live-allow-auto" class="quiet" hidden>Снимать в браузере</button>
    <input id="live-native-input" type="file" accept="image/*" capture="environment" hidden>
  </div>
  <div id="live-retry-actions" class="live-actions" hidden>
    <button id="live-retry" class="quiet">Включить камеру</button>
    <button id="live-gallery" class="quiet">Выбрать фото из галереи</button>
  </div>
  <div class="live-actions" id="live-reference-actions" hidden>
    <button id="live-load-reference" class="quiet">Загрузить фото «До»</button>
    <input id="live-reference" type="file" accept="image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif" hidden>
  </div>
  <p id="live-feedback" class="field-error" role="status"></p>
  <p id="live-storage" class="profile-hint live-status" role="status"></p>
  <div class="live-actions live-next" id="live-next" hidden>
    <button id="live-next-stage" class="quiet" hidden>Перейти к «После»</button>
    <button id="live-compare" class="primary" hidden>Собрать коллажи</button>
    <button id="live-check" class="quiet" hidden>Проверить ракурсы</button>
  </div>
  <p id="live-match-status" class="profile-hint live-status" role="status" hidden></p>
  <ul id="live-gaps" class="live-gaps profile-hint" hidden></ul>
  <div id="live-originals" class="source-panel"></div>
  <details id="live-review" hidden><summary id="live-review-title">Кадры серии</summary>
    <div class="live-shots" id="live-shots"></div>
    <button id="live-clear" class="quiet">Удалить черновик</button>
  </details>
</section>`;

function makeJpeg(source: CanvasImageSource, width: number, height: number, name: string) {
  const frame = document.createElement('canvas');
  const units = Math.floor(Math.min(300, width / 4, height / 5));
  if (units < 1) throw new Error('Кадр ещё не готов. Попробуйте снова.');
  frame.width = units * 4;
  frame.height = units * 5;
  drawCameraFrame(frame, source, width, height);
  const jpeg = new Promise<File>((resolve, reject) => {
    frame.toBlob(blob => {
      if (!blob) reject(new Error('Не удалось подготовить JPEG.'));
      else resolve(new File([blob], name, { type: 'image/jpeg' }));
    }, 'image/jpeg', .94);
  });
  return jpeg.finally(() => release(frame));
}

function cameraError(error: unknown) {
  if (error instanceof MainCameraUnavailable) {
    return 'Для съёмки на 1× откройте системную камеру. Кадр вернётся в эту серию.';
  }
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Камера недоступна. Разрешите доступ к камере в настройках браузера или выберите фото из галереи.';
  }
  if (name === 'NotFoundError') return 'Камера не найдена. Можно выбрать фото из галереи.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'Камера занята или не запустилась. Закройте другие приложения с камерой и попробуйте снова.';
  return 'Не удалось открыть камеру. Попробуйте ещё раз или выберите фото из галереи.';
}

export function mountLiveCamera(root: HTMLElement, onBack: () => void, onGallery: (plan: CapturePlan) => void,
  onCompare: (comparison: LiveComparison) => void, hasComparison: () => boolean, onDraft: (count: number) => void) {
  root.innerHTML = markup;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#live-${id}`)!;
  const button = (id: string) => el<HTMLButtonElement>(id);
  const input = (id: string) => el<HTMLInputElement>(id);
  const select = (id: string) => el<HTMLSelectElement>(id);
  const video = el<HTMLVideoElement>('video');
  const guide = el<HTMLCanvasElement>('guide');
  const review = el<HTMLDetailsElement>('review');
  const draft = createLiveDraft();
  const shots: LiveShot[] = [];
  const stored = new Set<string>();
  const urls = new Map<string, string>();
  const cards = new Map<string, ReturnType<typeof shotCard>>();
  let setup: LiveSetup | null = null;
  let open = false;
  let running = false;
  let starting = false;
  let stream: MediaStream | null = null;
  let cameraRequest: AbortController | null = null;
  let activeDeviceId: string | undefined;
  let cameraMode: RearCamera['mode'] | null = null;
  let allowAutomatic = false;
  let nativeShot: { stage: Stage; view: SeriesView | null } | null = null;
  let busy = false;
  let scanning = false;
  let stage: Stage = 0;
  let message = '';
  let storageError = '';
  let pendingEdits = 0;
  let guideId: string | null = null;
  let shotNumber = 0;
  let reviewVersion = 0;
  let shownVersion = -1;
  const operation = () => select('operation').value as Operation;
  const view = () => (select('view').value || null) as SeriesView | null;
  const plan = () => select('plan').value as CapturePlan;
  const feedback = (message: string) => { el('feedback').textContent = message; };
  const updateOriginals = mountOriginalSaving(el('originals'), () => {
    feedback('Меню отправки недоступно. Исходники можно скачать отдельно.');
  });
  const compare = () => setup ? matchLiveSeries(shots, setup) : null;

  function syncViews() {
    select('view').replaceChildren(new Option('Автоматически', ''),
      ...operations[operation()].views.map(({ id, label }) => new Option(label, id)));
  }

  function urlFor(shot: LiveShot, original = false) {
    const key = original && shot.original ? `${shot.id}:original` : shot.id;
    let url = urls.get(key);
    if (!url) {
      url = URL.createObjectURL(original ? shot.original ?? shot.file : shot.file);
      urls.set(key, url);
    }
    return url;
  }

  function releaseUrl(id: string) {
    for (const key of [id, `${id}:original`]) {
      const url = urls.get(key);
      if (url) URL.revokeObjectURL(url);
      urls.delete(key);
    }
  }

  function referenceShot() {
    if (stage !== 1) return null;
    const selected = view();
    if (selected) return selectLiveShots(shots, 0, operation()).get(selected) ?? null;
    const before = shots.filter(shot => shot.stage === 0);
    return before.length === 1 ? before[0] : null;
  }

  function paintGuide() {
    if (!open) return;
    const reference = referenceShot();
    if (reference && guideId === reference.id) return;
    guideId = reference?.id ?? null;
    el('guide-kind').textContent = 'Направляющие ракурса';
    drawGuide(guide, operation(), view() ?? 'frontal', plan());
    if (!reference) return;
    void importPhoto(reference.file, 500).then(photo => {
      try {
        if (guideId !== reference.id || !open) return;
        drawReferenceContour(guide, photo);
        el('guide-kind').textContent = 'Контур кадра «До»';
      } finally { release(photo); }
    }).catch(() => { /* The guides remain usable if the reference cannot be decoded. */ });
  }

  function shotCard(shot: LiveShot) {
    const row = document.createElement('article');
    row.className = 'live-shot';
    row.dataset.stage = String(shot.stage);
    const label = stages[shot.stage].label;
    const image = document.createElement('img');
    image.src = urlFor(shot);
    image.alt = `Кадр «${label}»`;
    image.loading = 'lazy';
    const detail = document.createElement('div');
    const title = document.createElement('strong');
    const picker = document.createElement('select');
    picker.setAttribute('aria-label', `Ракурс кадра «${label}»`);
    const unassigned = new Option('', '');
    picker.append(unassigned,
      ...viewsForOperation(operation()).map(id => new Option(seriesViewLabel(operation(), id), id)));
    picker.addEventListener('change', () => {
      const angle = viewsForOperation(operation()).find(id => id === picker.value) ?? null;
      void editShot(shot, { angle, scanned: true, manualAngle: true, preferredAt: Date.now() });
    });
    picker.addEventListener('blur', () => { picker.value = shot.angle ?? ''; });
    const download = document.createElement('a');
    const original = shot.original ?? shot.file;
    download.href = urlFor(shot, true);
    download.download = original.name;
    download.className = 'save-action';
    download.textContent = 'Скачать';
    const actions = document.createElement('div');
    actions.className = 'live-shot-actions';
    actions.append(download);
    if (navigator.share && navigator.canShare?.({ files: [original] })) {
      const share = document.createElement('button');
      share.className = 'save-action';
      share.textContent = 'Поделиться';
      share.addEventListener('click', () => {
        void navigator.share({ files: [original], title: `Фото «${label}»` }).catch(error => {
          if (error.name !== 'AbortError') feedback('Не удалось открыть меню отправки. Можно скачать исходник.');
        });
      });
      actions.append(share);
    }
    const use = document.createElement('button');
    use.textContent = 'Выбрать для коллажа';
    use.addEventListener('click', () => void editShot(shot, { preferredAt: Date.now() }));
    actions.append(use);
    const remove = document.createElement('button');
    remove.textContent = 'Удалить кадр';
    remove.addEventListener('click', () => void removeShot(shot));
    actions.append(remove);
    detail.append(title, picker, actions);
    row.append(image, detail);
    return { row, title, picker, unassigned, use };
  }

  function renderShots() {
    if (!open || !review.open || shownVersion === reviewVersion) return;
    shownVersion = reviewVersion;
    const area = el('shots');
    const ids = new Set(shots.map(shot => shot.id));
    for (const [id, { row }] of cards) {
      if (ids.has(id)) continue;
      row.remove();
      cards.delete(id);
    }
    let cursor = area.firstElementChild;
    for (const next of [0, 1] as const) {
      const selected = selectLiveShots(shots, next, operation());
      const group = shots.filter(shot => shot.stage === next);
      const totals = new Map<SeriesView, number>();
      for (const { angle } of group) if (angle) totals.set(angle, (totals.get(angle) ?? 0) + 1);
      for (const shot of group) {
        let card = cards.get(shot.id);
        if (!card) {
          card = shotCard(shot);
          cards.set(shot.id, card);
        }
        const { row, title, picker, unassigned, use } = card;
        const duplicate = !!shot.angle && (totals.get(shot.angle) ?? 0) > 1;
        const chosen = !!shot.angle && selected.get(shot.angle)?.id === shot.id;
        title.textContent = `«${stages[next].label}»${duplicate ? chosen ? ' · для коллажа' : ' · запасной' : ''}`;
        unassigned.text = shot.scanned ? 'Укажите ракурс' : 'Определяем ракурс…';
        if (document.activeElement !== picker) picker.value = shot.angle ?? '';
        use.hidden = !duplicate || chosen;
        if (row !== cursor) area.insertBefore(row, cursor);
        cursor = row.nextElementSibling;
      }
    }
  }

  function render() {
    const some = shots.length > 0;
    const before = shots.filter(shot => shot.stage === 0).length;
    const after = shots.length - before;
    const pending = shots.filter(shot => !shot.scanned).length;
    const result = compare();
    const canShoot = running && (cameraMode === 'fixed' || allowAutomatic);
    el('frame').hidden = !stream;
    el('capture-actions').hidden = !canShoot;
    el('lens-actions').hidden = starting || (running && cameraMode !== 'automatic');
    button('native').disabled = busy;
    button('native').className = canShoot ? 'quiet' : 'primary';
    button('allow-auto').hidden = !running || cameraMode !== 'automatic' || allowAutomatic;
    el('retry-actions').hidden = starting || running || !message;
    el('status').classList.toggle('loading-text', starting);
    el('reference-actions').hidden = stage !== 1;
    const chosen = view();
    el('status').textContent = message || (cameraMode === 'automatic' ?
      'Браузер может переключиться на 0,5× при приближении. Для контроля объектива используйте системную камеру.' :
      referenceShot() ? 'Совместите ориентиры с контуром кадра «До».' :
      chosen ? `Следующий кадр будет отмечен как «${seriesViewLabel(operation(), chosen)}».` :
        'Снимайте ракурсы в любом порядке. Если ракурс сложный, выберите его в подсказке.');
    select('operation').disabled = some || busy;
    select('plan').disabled = some || busy;
    select('view').disabled = busy;
    [before, after].forEach((count, i) => {
      button(`stage-${i}`).textContent = `${stages[i].label}${count ? ` · ${count}` : ''}`;
      button(`stage-${i}`).setAttribute('aria-pressed', String(i === stage));
      button(`stage-${i}`).disabled = busy;
    });
    button('capture').textContent = busy ? 'Сохраняем…' : `Снять фото «${stages[stage].label}»`;
    button('capture').classList.toggle('loading-text', busy);
    button('capture').disabled = busy || !canShoot;
    button('load-reference').disabled = busy;
    button('next-stage').hidden = stage !== 0 || !before;
    button('compare').hidden = !before || !after;
    button('compare').disabled = busy || !!pending || !result?.pairs.length;
    button('compare').textContent = result?.missing && result.pairs.length && before && after ? 'Собрать найденные пары' :
      hasComparison() ? 'Пересобрать коллажи' : 'Собрать коллажи';
    button('check').hidden = !!pending || !result?.missing || !before || !after;
    button('clear').disabled = busy;
    el('next').hidden = !some;
    review.hidden = !some;
    el('review-title').textContent = `Кадры серии · ${shots.length}`;
    el('storage').textContent = storageError || (pendingEdits ? 'Сохраняем изменения в черновике…' :
      some ? 'Черновик сохранён в этом браузере и останется после закрытия вкладки.' :
        'Кадры серии сохраняются в черновике в этом браузере. Его можно удалить после экспорта.');
    const matchStatus = el('match-status');
    matchStatus.hidden = !some;
    matchStatus.classList.toggle('loading-text', pending > 0);
    const unknown = shots.filter(shot => shot.scanned && !shot.angle).length;
    matchStatus.textContent = pending ? `Определяем ракурсы · ${pending}` : before && after ?
      [`Пар готово: ${result?.pairs.length ?? 0}.`, result?.missing ? `Кадров без пары: ${result.missing}.` : '',
        result?.alternates ? `Запасных кадров: ${result.alternates}.` : '', unknown ? 'Укажите неизвестные ракурсы в «Кадрах серии».' : ''].filter(Boolean).join(' ') :
      unknown ? 'Укажите неизвестные ракурсы в «Кадрах серии».' : before ? 'Можно закрыть вкладку и вернуться к съёмке «После» позже.' : 'Добавьте кадры «До».';
    const gaps = el('gaps');
    gaps.hidden = !!pending || !result?.missing || !before || !after;
    if (!gaps.hidden && result) {
      const descriptions = result.gaps.map(({ view, stage }) => `${seriesViewLabel(operation(), view)} — добавьте «${stages[stage].label}».`);
      for (const next of [0, 1] as const) {
        if (result.unknown[next]) descriptions.push(`Без ракурса в группе «${stages[next].label}»: ${result.unknown[next]}.`);
      }
      gaps.replaceChildren(...descriptions.map(description => {
        const item = document.createElement('li');
        item.textContent = description;
        return item;
      }));
    }
    onDraft(shots.length);
    updateOriginals(shots.map((shot, i) => ({ file: shot.original ?? shot.file,
      title: `${stages[shot.stage].label} · ${shot.angle ? seriesViewLabel(operation(), shot.angle) : i + 1}`,
    })));
    renderShots();
    paintGuide();
  }

  function stopCamera() {
    cameraRequest?.abort();
    cameraRequest = null;
    activeDeviceId = undefined;
    cameraMode = null;
    allowAutomatic = false;
    starting = false;
    running = false;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
  }

  async function startCamera() {
    stopCamera();
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      message = 'Камера доступна в поддерживаемом браузере по защищённой ссылке HTTPS. Можно выбрать фото из галереи.';
      render();
      return;
    }
    cameraRequest = new AbortController();
    const { signal } = cameraRequest;
    starting = true;
    message = 'Ожидаем доступ к камере…';
    render();
    try {
      const camera = await openMainRearCamera(media, signal);
      if (!camera) return;
      const { stream: next, mode } = camera;
      if (signal.aborted) {
        next.getTracks().forEach(track => track.stop());
        return;
      }
      stream = next;
      cameraMode = mode;
      const track = next.getVideoTracks()[0];
      activeDeviceId = track?.getSettings().deviceId;
      track?.addEventListener('ended', () => {
        if (signal.aborted) return;
        stopCamera();
        message = 'Доступ к камере прервался. Включите её снова, чтобы продолжить.';
        render();
      }, { once: true });
      // Show the viewport before play() so Safari can start the inline video.
      el('frame').hidden = false;
      video.srcObject = next;
      await video.play();
      if (signal.aborted) return;
      starting = false;
      running = true;
      message = '';
    } catch (error) {
      if (signal.aborted) return;
      stopCamera();
      message = cameraError(error);
    }
    render();
  }

  function pickStage(next: Stage) {
    stage = next;
    feedback('');
    render();
  }

  async function scanPending() {
    if (scanning) return;
    scanning = true;
    try {
      for (let shot = shots.find(entry => !entry.scanned); shot && setup; shot = shots.find(entry => !entry.scanned)) {
        const currentSetup = setup;
        const current = () => setup === currentSetup && shots.includes(shot!) && !shot!.scanned;
        let angle: SeriesView | null = null;
        try {
          const photo = await importPhoto(shot.file, 1000);
          try {
            if (current()) angle = (await inspectSeriesPhoto(photo, currentSetup.operation, currentSetup.plan, current))?.angle ?? null;
          } finally { release(photo); }
        } catch { /* The user can assign the angle manually. */ }
        if (!current()) continue;
        Object.assign(shot, { angle, scanned: true });
        if (stored.has(shot.id)) {
          try { await draft.update(currentSetup, shot); }
          catch { storageError = 'Не удалось сохранить распознанный ракурс. Кадр остаётся в черновике.'; }
        }
        reviewVersion++;
        render();
      }
    } finally { scanning = false; }
  }

  async function saveShot(next: Stage, source: (name: string) => Promise<File>, original?: File, chosen = view()) {
    if (busy) return;
    busy = true;
    feedback('');
    render();
    try {
      const currentSetup = setup ?? { id: crypto.randomUUID(), operation: operation(), plan: plan() };
      const file = await source(`${stages[next].slug}-${++shotNumber}.jpg`);
      const shot: LiveShot = { id: crypto.randomUUID(), stage: next, file, original, angle: chosen, scanned: !!chosen, manualAngle: !!chosen,
        takenAt: Date.now(), preferredAt: 0 };
      try {
        await draft.append(currentSetup, shot);
        stored.add(shot.id);
        if (stored.size === shots.length + 1) storageError = '';
      } catch {
        storageError = 'Этот кадр остался только во вкладке. Хранилище недоступно, заполнено или черновик изменён в другой вкладке. Скачайте важные кадры перед выходом.';
      }
      setup = currentSetup;
      shots.push(shot);
      reviewVersion++;
      void scanPending();
    } catch (error) {
      feedback(error instanceof Error ? error.message : 'Не удалось сохранить кадр.');
    } finally {
      busy = false;
      render();
    }
  }

  async function editShot(shot: LiveShot, changes: Partial<Pick<LiveShot, 'angle' | 'scanned' | 'manualAngle' | 'preferredAt'>>) {
    if (!setup || !shots.includes(shot)) return;
    // Apply the manual choice before awaiting storage so a pending detector cannot overwrite it.
    Object.assign(shot, changes);
    reviewVersion++;
    const persisted = stored.has(shot.id);
    if (persisted) pendingEdits++;
    render();
    if (persisted) {
      try { await draft.update(setup, shot); }
      catch { storageError = 'Не удалось сохранить изменения в черновике.'; }
      finally { pendingEdits--; render(); }
    }
  }

  async function removeShot(shot: LiveShot) {
    if (!setup || busy) return;
    busy = true;
    try {
      if (stored.has(shot.id)) await draft.remove(setup, shot, stored.size === 1);
      stored.delete(shot.id);
      shots.splice(shots.indexOf(shot), 1);
      releaseUrl(shot.id);
      if (!shots.length) resetShots();
      reviewVersion++;
    } catch { feedback('Не удалось удалить кадр из черновика. Попробуйте ещё раз.'); }
    finally { busy = false; render(); }
  }

  function resetShots() {
    for (const shot of shots) releaseUrl(shot.id);
    shots.length = 0;
    stored.clear();
    setup = null;
    stage = 0;
    shotNumber = 0;
    storageError = '';
    review.open = false;
    cards.clear();
    el('shots').replaceChildren();
    feedback('');
  }

  async function clearShots() {
    if (!setup || busy) return;
    busy = true;
    try {
      if (stored.size) await draft.clear(setup);
      resetShots();
      reviewVersion++;
    } catch { feedback('Не удалось удалить черновик. Попробуйте ещё раз.'); }
    finally { busy = false; render(); }
  }

  el('back').addEventListener('click', onBack);
  el('gallery').addEventListener('click', () => onGallery(plan()));
  el('retry').addEventListener('click', () => void startCamera());
  el('allow-auto').addEventListener('click', () => {
    allowAutomatic = true;
    render();
    button('capture').focus();
  });
  el('native').addEventListener('click', () => {
    nativeShot = { stage, view: view() };
    stopCamera();
    message = 'Системная камера. Выберите 1×, если доступен выбор объектива.';
    render();
    input('native-input').click();
  });
  input('native-input').addEventListener('change', () => {
    const file = input('native-input').files?.[0];
    input('native-input').value = '';
    const shot = nativeShot;
    nativeShot = null;
    if (!file || !shot || !open) return;
    message = 'Можно снять ещё кадр системной камерой или включить предпросмотр.';
    saveImportedShot(shot.stage, file, shot.view);
  });
  el('clear').addEventListener('click', () => void clearShots());
  el('next-stage').addEventListener('click', () => {
    pickStage(1);
    button('stage-1').focus();
  });
  select('operation').addEventListener('change', () => { syncViews(); render(); });
  select('view').addEventListener('change', render);
  select('plan').addEventListener('change', paintGuide);
  review.addEventListener('toggle', renderShots);
  input('opacity').addEventListener('input', () => { guide.style.opacity = String(input('opacity').valueAsNumber / 100); });
  el('load-reference').addEventListener('click', () => input('reference').click());
  input('reference').addEventListener('change', () => {
    const file = input('reference').files?.[0];
    input('reference').value = '';
    if (file) saveImportedShot(0, file, view());
  });
  function saveImportedShot(next: Stage, file: File, chosen: SeriesView | null) {
    void saveShot(next, async name => {
      const photo = await importPhoto(file, 1500);
      try { return await makeJpeg(photo, photo.width, photo.height, name); }
      finally { release(photo); }
    }, file, chosen);
  }
  el('capture').addEventListener('click', () => {
    const track = stream?.getVideoTracks()[0];
    const usable = cameraMode === 'automatic' ? isUsableRearCamera : isFixedCamera;
    if (track && !usable(track, activeDeviceId)) {
      stopCamera();
      message = 'Браузер сменил объектив. Снимите системной камерой или включите предпросмотр снова.';
      render();
      return;
    }
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      feedback('Кадр ещё не готов. Попробуйте снова.');
      return;
    }
    void saveShot(stage, name => makeJpeg(video, video.videoWidth, video.videoHeight, name));
  });
  stages.forEach((_, i) => el(`stage-${i}`).addEventListener('click', () => pickStage(i as Stage)));
  el('compare').addEventListener('click', () => {
    const result = compare();
    if (result?.pairs.length) onCompare(result);
  });
  el('check').addEventListener('click', () => {
    review.open = true;
    renderShots();
    el('review-title').focus();
  });

  function suspend() {
    if (!open || !cameraRequest) return;
    stopCamera();
    message = 'Камера остановлена. Включите её снова, чтобы продолжить.';
    render();
  }
  window.addEventListener('pagehide', suspend);
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
  syncViews();
  guide.style.opacity = String(input('opacity').valueAsNumber / 100);
  const ready = draft.read().then(saved => {
    if (!saved.setup || !saved.shots.length) return;
    setup = saved.setup;
    shots.push(...saved.shots);
    for (const shot of shots) stored.add(shot.id);
    shotNumber = shots.reduce((last, shot) => Math.max(last, Number(shot.file.name.match(/-(\d+)\.jpg$/)?.[1] ?? 0)), 0);
    select('operation').value = setup.operation;
    select('plan').value = setup.plan;
    syncViews();
    if (shots.some(shot => shot.stage === 0)) stage = 1;
  }).catch(() => {
    storageError = 'Хранилище черновика недоступно. Скачайте кадры перед закрытием вкладки.';
  }).finally(render);
  return {
    async open(start = true) {
      open = true;
      root.hidden = false;
      el('title').focus();
      await ready;
      if (!open) return;
      if (start && shots.some(shot => shot.stage === 0)) stage = 1;
      render();
      void scanPending();
      if (start) void startCamera();
      else {
        review.open = true;
        message = 'Включите камеру, чтобы продолжить съёмку.';
        render();
      }
    },
    close() {
      if (!open) return;
      open = false;
      stopCamera();
      nativeShot = null;
      guideId = null;
      root.hidden = true;
    },
  };
}
