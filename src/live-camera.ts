import { planLabels, type CapturePlan } from './framing.ts';
import { importPhoto, release } from './import-photo.ts';
import { drawCameraFrame, drawGuide, drawReferenceContour, guideHeight, guideWidth } from './live-guides.ts';
import { operations, type Operation, type View } from './profile.ts';

const stages = [
  { label: 'До', slug: 'do' },
  { label: 'После', slug: 'posle' },
] as const;
type Stage = 0 | 1;
type Shot = { file: File; url: string };
export type LivePair = { before: File; after: File; operation: Operation; view: View['id']; plan: CapturePlan };

const markup = `
<section class="card live-card" aria-labelledby="live-title">
  <div class="section-head"><h2 id="live-title" tabindex="-1">Лайв-фото</h2><button id="live-back" class="quiet">На главную</button></div>
  <div class="profile-settings live-settings">
    <label>Операция<select id="live-operation">${Object.entries(operations).map(([id, op]) => `<option value="${id}">${op.label}</option>`).join('')}</select></label>
    <label>Ракурс<select id="live-view"></select></label>
    <label>Кадрирование<select id="live-plan">${Object.entries(planLabels).map(([id, label]) => `<option value="${id}"${id === 'wide' ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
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
  <div id="live-retry-actions" class="live-actions" hidden>
    <button id="live-retry" class="primary">Включить камеру</button>
    <button id="live-gallery" class="quiet">Выбрать фото из галереи</button>
  </div>
  <div id="live-capture-actions" class="live-capture-actions" hidden>
    <button id="live-capture" class="primary">Снять фото «До»</button>
    <label class="slider"><span>Видимость направляющих</span><input id="live-opacity" type="range" min="0" max="100" value="68"></label>
  </div>
  <div class="live-actions" id="live-reference-actions" hidden>
    <button id="live-load-reference" class="quiet">Загрузить фото «До»</button>
    <input id="live-reference" type="file" accept="image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif" hidden>
  </div>
  <p id="live-feedback" class="field-error" role="status"></p>
  <div class="live-shots" id="live-shots" hidden>
    ${stages.map(({ label }, i) => `<div id="live-shot-${i}" class="live-shot" hidden>
      <img id="live-thumb-${i}" alt="Снимок «${label}»"><div><strong>${label}</strong>
      <button id="live-share-${i}" class="quiet" aria-label="Поделиться фото «${label}»" hidden>Поделиться</button>
      <a id="live-download-${i}" aria-label="Скачать фото «${label}» в JPEG">Скачать JPEG</a></div></div>`).join('')}
  </div>
  <div class="live-actions live-next" id="live-next" hidden>
    <button id="live-next-stage" class="primary" hidden>Перейти к «После»</button>
    <button id="live-compare" class="primary" hidden>Сравнить снятую пару</button>
    <button id="live-clear" class="quiet">Очистить кадры</button>
  </div>
</section>`;

function makeJpeg(source: CanvasImageSource, width: number, height: number, stage: Stage) {
  const frame = document.createElement('canvas');
  const units = Math.floor(Math.min(300, width / 4, height / 5));
  if (units < 1) throw new Error('Кадр ещё не готов. Попробуйте снова.');
  frame.width = units * 4;
  frame.height = units * 5;
  drawCameraFrame(frame, source, width, height);
  const jpeg = new Promise<File>((resolve, reject) => {
    frame.toBlob(blob => {
      if (!blob) reject(new Error('Не удалось подготовить JPEG.'));
      else resolve(new File([blob], `${stages[stage].slug}-camera.jpg`, { type: 'image/jpeg' }));
    }, 'image/jpeg', .94);
  });
  return { frame, jpeg };
}

function cameraError(error: unknown) {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Камера недоступна. Разрешите доступ к камере в настройках браузера или выберите фото из галереи.';
  }
  if (name === 'NotFoundError') return 'Камера не найдена. Можно выбрать фото из галереи.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'Камера занята или не запустилась. Закройте другие приложения с камерой и попробуйте снова.';
  return 'Не удалось открыть камеру. Попробуйте ещё раз или выберите фото из галереи.';
}

export function mountLiveCamera(root: HTMLElement, onBack: () => void, onGallery: (plan: CapturePlan) => void,
  onCompare: (pair: LivePair) => void, hasComparison: () => boolean) {
  root.innerHTML = markup;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#live-${id}`)!;
  const button = (id: string) => el<HTMLButtonElement>(id);
  const input = (id: string) => el<HTMLInputElement>(id);
  const select = (id: string) => el<HTMLSelectElement>(id);
  const video = el<HTMLVideoElement>('video');
  const guide = el<HTMLCanvasElement>('guide');
  const contour = document.createElement('canvas');
  const shots: [Shot | null, Shot | null] = [null, null];
  let open = false;
  let running = false;
  let stream: MediaStream | null = null;
  let cameraTicket = 0;
  let shotTicket = 0;
  let busy = false;
  let stage: Stage = 0;
  let message = '';
  const operation = () => select('operation').value as Operation;
  const view = () => select('view').value as View['id'];
  const plan = () => select('plan').value as CapturePlan;

  function syncViews() {
    select('view').replaceChildren(...operations[operation()].views.map(({ id, label }) => new Option(label, id)));
  }

  function paintGuide() {
    const usesReference = stage === 1 && shots[0];
    el('guide-kind').textContent = usesReference ? 'Контур кадра «До»' : 'Направляющие ракурса';
    if (usesReference) {
      const ctx = guide.getContext('2d')!;
      ctx.clearRect(0, 0, guide.width, guide.height);
      ctx.drawImage(contour, 0, 0);
    } else {
      drawGuide(guide, operation(), view(), plan());
    }
  }

  function render() {
    el('frame').hidden = !running;
    el('capture-actions').hidden = !running;
    el('retry-actions').hidden = running || !message;
    el('reference-actions').hidden = stage !== 1;
    el('status').textContent = message || (stage === 1 && shots[0] ?
      'Совместите видимые ориентиры с контуром кадра «До».' : 'Расположите лицо или нужную область по направляющим.');
    const some = shots.some(Boolean);
    for (const field of ['operation', 'view', 'plan']) select(field).disabled = some || busy;
    stages.forEach(({ label }, i) => {
      button(`stage-${i}`).setAttribute('aria-pressed', String(i === stage));
      button(`stage-${i}`).disabled = busy;
      const shot = shots[i];
      el(`shot-${i}`).hidden = !shot;
      if (!shot) {
        el(`thumb-${i}`).removeAttribute('src');
        el(`download-${i}`).removeAttribute('href');
        return;
      }
      el<HTMLImageElement>(`thumb-${i}`).src = shot.url;
      const download = el<HTMLAnchorElement>(`download-${i}`);
      download.href = shot.url;
      download.download = shot.file.name;
      button(`share-${i}`).hidden = !navigator.canShare?.({ files: [shot.file] });
      button(`share-${i}`).textContent = `Поделиться «${label}»`;
    });
    button('capture').textContent = `${shots[stage] ? 'Переснять' : 'Снять фото'} «${stages[stage].label}»`;
    button('capture').disabled = busy || !running;
    button('load-reference').disabled = busy;
    button('next-stage').hidden = stage !== 0 || !shots[0] || !!shots[1];
    button('compare').hidden = !shots[0] || !shots[1];
    button('compare').disabled = busy;
    button('compare').textContent = hasComparison() ? 'Заменить текущее сравнение' : 'Сравнить снятую пару';
    el('shots').hidden = !some;
    el('next').hidden = !some;
    paintGuide();
  }

  function stopCamera() {
    cameraTicket++;
    running = false;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
  }

  async function startCamera() {
    stopCamera();
    const ticket = cameraTicket;
    if (!navigator.mediaDevices?.getUserMedia) {
      message = 'Камера доступна в поддерживаемом браузере по защищённой ссылке HTTPS. Можно выбрать фото из галереи.';
      render();
      return;
    }
    message = '';
    render();
    el('status').textContent = 'Ожидаем доступ к камере…';
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
      });
      if (ticket !== cameraTicket) {
        next.getTracks().forEach(track => track.stop());
        return;
      }
      stream = next;
      next.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (ticket !== cameraTicket) return;
        stopCamera();
        message = 'Доступ к камере прервался. Включите её снова, чтобы продолжить.';
        render();
      }, { once: true });
      // Show the viewport before play() so Safari can start the inline video.
      el('frame').hidden = false;
      video.srcObject = next;
      await video.play();
      if (ticket !== cameraTicket) return;
      running = true;
    } catch (error) {
      if (ticket !== cameraTicket) return;
      stopCamera();
      message = cameraError(error);
    }
    render();
  }

  function pickStage(next: Stage) {
    stage = next;
    el('feedback').textContent = '';
    render();
  }

  function replaceShot(next: Stage, file: File) {
    const previous = shots[next];
    if (previous) URL.revokeObjectURL(previous.url);
    shots[next] = { file, url: URL.createObjectURL(file) };
  }

  async function saveShot(next: Stage, source: () => Promise<ReturnType<typeof makeJpeg>>) {
    if (busy) return;
    const ticket = ++shotTicket;
    busy = true;
    el('feedback').textContent = '';
    render();
    try {
      const { frame, jpeg } = await source();
      try {
        const file = await jpeg;
        if (ticket !== shotTicket) return;
        if (next === 0) {
          contour.width = guideWidth;
          contour.height = guideHeight;
          drawReferenceContour(contour, frame);
        }
        replaceShot(next, file);
      } finally {
        release(frame);
      }
    } catch (error) {
      if (ticket === shotTicket) el('feedback').textContent = error instanceof Error ? error.message : 'Не удалось сохранить кадр.';
    } finally {
      if (ticket === shotTicket) {
        busy = false;
        render();
      }
    }
  }

  function clearShots() {
    shotTicket++;
    busy = false;
    for (const shot of shots) if (shot) URL.revokeObjectURL(shot.url);
    shots[0] = shots[1] = null;
    release(contour);
    pickStage(0);
  }

  el('back').addEventListener('click', onBack);
  el('gallery').addEventListener('click', () => onGallery(plan()));
  el('retry').addEventListener('click', () => void startCamera());
  el('clear').addEventListener('click', clearShots);
  el('next-stage').addEventListener('click', () => {
    pickStage(1);
    button('stage-1').focus();
  });
  select('operation').addEventListener('change', () => { syncViews(); paintGuide(); });
  select('view').addEventListener('change', paintGuide);
  select('plan').addEventListener('change', paintGuide);
  input('opacity').addEventListener('input', () => { guide.style.opacity = String(input('opacity').valueAsNumber / 100); });
  el('load-reference').addEventListener('click', () => input('reference').click());
  input('reference').addEventListener('change', () => {
    const file = input('reference').files?.[0];
    input('reference').value = '';
    if (!file) return;
    void saveShot(0, async () => {
      const photo = await importPhoto(file, 1500);
      try { return makeJpeg(photo, photo.width, photo.height, 0); }
      finally { release(photo); }
    });
  });
  el('capture').addEventListener('click', () => {
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      el('feedback').textContent = 'Кадр ещё не готов. Попробуйте снова.';
      return;
    }
    void saveShot(stage, async () => makeJpeg(video, video.videoWidth, video.videoHeight, stage));
  });
  stages.forEach(({ label }, i) => {
    el(`stage-${i}`).addEventListener('click', () => pickStage(i as Stage));
    el(`share-${i}`).addEventListener('click', async () => {
      const shot = shots[i];
      if (!shot) return;
      try {
        await navigator.share({ files: [shot.file], title: `Фото «${label}»` });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          el('feedback').textContent = 'Не удалось открыть меню сохранения. Можно скачать JPEG.';
        }
      }
    });
  });
  el('compare').addEventListener('click', () => {
    const [before, after] = shots;
    if (before && after) onCompare({ before: before.file, after: after.file, operation: operation(), view: view(), plan: plan() });
  });

  function suspend() {
    if (!open) return;
    stopCamera();
    message = 'Камера остановлена. Включите её снова, чтобы продолжить.';
    render();
  }
  window.addEventListener('pagehide', suspend);
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
  syncViews();
  guide.style.opacity = String(input('opacity').valueAsNumber / 100);
  return {
    open() {
      open = true;
      root.hidden = false;
      el('title').focus();
      void startCamera();
    },
    close() {
      if (!open) return;
      open = false;
      stopCamera();
      shotTicket++;
      busy = false;
      root.hidden = true;
    },
    clear: clearShots,
  };
}
