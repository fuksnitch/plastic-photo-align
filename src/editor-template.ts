import { rhinoplastyFrontal as profile } from './profile.ts';

const slots = ['До', 'После'];
function slider(id: string, label: string, min: number, max: number, step: number, value: number) {
  return `<label class="slider" for="${id}"><span>${label}<output id="${id}-value" for="${id}"></output></span>
    <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
}

export const template = `
<header class="top"><div class="bar"><a class="brand" href="./"><i aria-hidden="true"></i> Фото до/после</a>
  <button id="clear" class="quiet" disabled>Очистить</button></div></header>
<main>
  <section class="intro"><p class="profile">${profile.label}</p><h1>Фото до/после</h1>
  <p>Сопоставьте два снимка и сохраните их в одной обрезке.</p></section>
  <section class="card" aria-labelledby="import-title">
    <h2 id="import-title">Выберите фотографии</h2>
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
    <p class="notice">Разный поворот головы, высоту камеры или перспективу выравнивание не исправляет. Если ракурсы отличаются, выберите другую пару.</p>
    <div class="tools">
      <details id="points"><summary>Поправить точки</summary>
        <p>Выберите внешний уголок глаза и коснитесь его на фото. Точку можно перетащить или подвинуть стрелками на клавиатуре.</p>
        <div class="two point-grid">
        ${slots.map((label, i) => `<div class="point-pane"><h3>${label}</h3>
          <div id="point-image-${i}" class="point-image" tabindex="0" role="group" aria-label="Разметка «${label}»">
            <canvas id="points-${i}" aria-hidden="true"></canvas>
            <span class="point pin-left" id="pin-${i}-0" hidden>Л</span><span class="point pin-right" id="pin-${i}-1" hidden>П</span>
          </div>
          ${profile.anchors.map((anchor, j) => `<div class="point-row">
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
    <div><h2 id="save-title">Сохраните результат</h2><p>Один JPEG с парой и два отдельных JPEG.</p></div>
    <button id="export" class="primary">Подготовить JPEG</button>
    <p id="export-status" role="status"></p>
    <div id="downloads" hidden></div>
  </section>
</main>`;
