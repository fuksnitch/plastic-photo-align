import { planLabels } from './framing.ts';
import { anchorModes, operations, rhinoplastyFrontal } from './profile.ts';

const slots = ['До', 'После'];
function slider(id: string, label: string, min: number, max: number, step: number, value: number) {
  return `<label class="slider" for="${id}"><span>${label}<output id="${id}-value" for="${id}"></output></span>
    <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
}

export const template = `
<main id="welcome" class="welcome">
  <section class="card welcome-card" aria-labelledby="welcome-title">
    <span class="brand welcome-mark" aria-hidden="true"><i></i></span>
    <h1 id="welcome-title">Фото до/после</h1>
    <div class="welcome-plans">
      <button id="start-live" aria-label="Лайв-фото" aria-describedby="hint-live">
        <strong>Лайв-фото</strong><span id="hint-live">Снять «До» и «После» с направляющими</span>
      </button>
      <button id="start-close" aria-label="${planLabels.close}" aria-describedby="hint-close">
        <strong>${planLabels.close}</strong><span id="hint-close">Нос или зона операции крупно</span>
      </button>
      <button id="start-wide" aria-label="${planLabels.wide}" aria-describedby="hint-wide">
        <strong>${planLabels.wide}</strong><span id="hint-wide">Лицо целиком или область с окружением</span>
      </button>
    </div>
    <footer class="welcome-creator">
      <span>Создатель <strong>Высоцкий Лев Ильич</strong></span>
      <div><a href="https://t.me/LVplastics">@LVplastics</a><a href="mailto:LVsurgeon@yandex.ru">LVsurgeon@yandex.ru</a></div>
    </footer>
  </section>
</main>
<main id="live-workspace" hidden></main>
<header id="app-top" class="top" hidden><div class="bar"><a class="brand" href="./"><i aria-hidden="true"></i> Фото до/после</a>
  <button id="clear" class="quiet" disabled>Очистить</button></div></header>
<main id="app-workspace" hidden>
  <div id="workspace-tabs" class="segmented workspace-tabs" role="group" aria-label="Режим работы" hidden>
    <button id="mode-series" aria-pressed="true">Сравнение</button>
    <button id="mode-pair" aria-pressed="false">Одна пара</button>
  </div>
  <div id="series-workspace"></div>
  <div id="pair-workspace" hidden>
  <section id="pair-intake" class="card" aria-labelledby="import-title">
    <h2 id="import-title">Пара фотографий</h2>
    <div class="profile-settings">
      <label for="operation">Операция
        <select id="operation" aria-label="Операция">${Object.entries(operations).map(([id, entry]) => `<option value="${id}">${entry.label}</option>`).join('')}</select>
      </label>
      <label for="view">Ракурс<select id="view" aria-label="Ракурс"></select></label>
      <label for="anchor-mode">Опоры
        <select id="anchor-mode" aria-label="Опоры">${Object.entries(anchorModes).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select>
      </label>
    </div>
    <p id="profile-hint" class="profile-hint"></p>
    <div class="two slots">
    ${slots.map((label, i) => `<div>
      <label class="slot" for="photo-${i}">
        <canvas id="thumb-${i}" width="320" height="240" hidden aria-hidden="true"></canvas>
        <span class="slot-empty" id="empty-${i}" aria-hidden="true"><i>+</i></span>
        <span class="slot-label"><strong>${label}</strong><span id="slot-action-${i}">Выбрать фото</span></span>
        <input class="sr-only" id="photo-${i}" aria-label="Фото «${label}»" type="file" accept="image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif">
      </label><p id="import-message-${i}" class="field-error" role="status"></p></div>`).join('')}
    </div>
    <p class="privacy"><span aria-hidden="true">✓</span> Фото обрабатываются в этой вкладке и никуда не отправляются.</p>
    <details class="marker-help"><summary>Метки для выравнивания</summary>
      <p>Если используете метки, обе должны полностью помещаться в кадре вместе с белыми полями. Для «До» и «После» метки A и B должны соответствовать одним и тем же ориентирам вне области операции. Метки внутри обрезки будут видны в JPEG.</p>
      <a class="marker-download" href="${import.meta.env.BASE_URL}markers/markers-a-b.png" download="metki-a-b.png">Скачать метки A и B (PNG)</a>
    </details>
    <div id="pair-source-panel" class="source-panel"><div id="pair-originals"></div><p id="pair-source-message" class="field-error" role="status"></p></div>
  </section>
  <section id="editor" class="card" aria-labelledby="review-title" hidden>
    <div class="section-head"><h2 id="review-title">Проверьте пару</h2><span class="ratio">4:5 на кадр</span></div>
    <p class="status" id="auto-status" role="status"></p>
    <div class="segmented" role="group" aria-label="Режим просмотра">
      <button id="side" aria-pressed="true">Рядом</button>
      <button id="overlay" aria-pressed="false">Наложение</button>
    </div>
    <div id="preview" class="preview">
      ${slots.map((label, i) => `<figure><div class="frame"><canvas id="frame-${i}" width="480" height="600" role="img" aria-label="Обрезка «${label}»"></canvas></div>
      <figcaption>${label}</figcaption></figure>`).join('')}
    </div>
    <div id="opacity-control" hidden>${slider('opacity', 'Прозрачность «После»', 0, 100, 1, 50)}</div>
    <p id="crop-warning" class="field-error" role="status" hidden></p>
    <p class="notice" id="view-notice"></p>
    <div class="tools">
      <details id="points"><summary>Поправить точки</summary>
        <p id="points-hint"></p>
        <div class="two point-grid">
        ${slots.map((label, i) => `<div class="point-pane"><h3>${label}</h3>
          <div id="point-image-${i}" class="point-image" tabindex="0" role="group" aria-label="Разметка «${label}»">
            <canvas id="points-${i}" aria-hidden="true"></canvas>
            <span class="point pin-left" id="pin-${i}-0" hidden>Л</span><span class="point pin-right" id="pin-${i}-1" hidden>П</span>
          </div>
          ${rhinoplastyFrontal.anchors.map((anchor, j) => `<div class="point-row">
            <button id="select-${i}-${j}" aria-pressed="${j === 0}">${anchor.label}</button>
            <button id="reset-${i}-${j}" class="reset-point" title="Сбросить точку" aria-label="Сбросить: ${anchor.label}, «${label}»">×</button>
          </div>`).join('')}
        </div>`).join('')}
        </div>
        <p id="points-status" class="field-error" role="status"></p>
      </details>
      <details id="manual"><summary>Ручная подгонка «После»</summary>
        <div class="two controls">
          ${slider('shift-x', 'Сдвиг по горизонтали', -125, 125, 0.1, 0)}
          ${slider('shift-y', 'Сдвиг по вертикали', -125, 125, 0.1, 0)}
          ${slider('angle', 'Поворот', -180, 180, 0.1, 0)}
          ${slider('scale', 'Масштаб', 20, 500, 1, 100)}
        </div><button class="quiet" id="reset-manual">Сбросить подгонку</button>
      </details>
      <details id="crop"><summary>Изменить обрезку</summary>
        <div class="two controls">
          ${slider('crop-x', 'Центр по горизонтали', 0, 100, 0.01, 50)}
          ${slider('crop-y', 'Центр по вертикали', 0, 100, 0.01, 50)}
          ${slider('crop-size', 'Ширина обрезки', 5, 100, 0.01, 100)}
        </div><button class="quiet" id="refit-crop">Подобрать обрезку</button>
      </details>
    </div>
  </section>
  <section id="save" class="card save" hidden aria-labelledby="save-title">
    <h2 id="save-title">Сохранение</h2>
    <button id="export" class="primary">Подготовить JPEG</button>
    <p id="export-status" role="status"></p>
    <div id="downloads" class="result-saving" hidden></div>
    <details id="pair-branding" class="brand-settings"></details>
  </section>
  </div>
</main>`;
