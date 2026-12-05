import { importPhoto, release } from './import-photo.ts';

export type Appearance = {
  before: string;
  after: string;
  caption: string;
  footer: string;
  logo: HTMLCanvasElement | null;
};

export const defaultAppearance: Appearance = { before: 'До', after: 'После', caption: '', footer: '', logo: null };
type Labels = Pick<Appearance, 'before' | 'after' | 'footer'>;
type BrandItem = {
  key: string;
  label: string;
  caption: string;
  preview(canvas: HTMLCanvasElement, appearance: Appearance): void;
};

export function createBranding() {
  const labels: Labels = { before: 'До', after: 'После', footer: '' };
  const captions = new Map<string, string>();
  const listeners = new Set<() => void>();
  let logo: HTMLCanvasElement | null = null;
  let logoRevision = 0;
  const emit = () => listeners.forEach(listener => listener());
  function removeLogo() {
    logoRevision++;
    release(logo);
    logo = null;
    emit();
  }

  return {
    appearance(key: string, caption: string): Appearance {
      return { ...labels, caption: captions.get(key) ?? caption, logo };
    },
    changeLabel(key: keyof Labels, value: string) {
      labels[key] = value;
      emit();
    },
    changeCaption(key: string, value: string) {
      captions.set(key, value);
      emit();
    },
    async loadLogo(file: File) {
      const revision = ++logoRevision;
      try {
        const image = await importPhoto(file, 512);
        if (revision !== logoRevision) {
          release(image);
          return;
        }
        release(logo);
        logo = image;
        emit();
      } catch (error) {
        if (revision === logoRevision) throw error;
      }
    },
    removeLogo,
    reset() {
      labels.before = defaultAppearance.before;
      labels.after = defaultAppearance.after;
      labels.footer = defaultAppearance.footer;
      captions.clear();
      removeLogo();
    },
    subscribe(listener: () => void) { listeners.add(listener); },
  };
}

export type Branding = ReturnType<typeof createBranding>;

const template = `<summary>Подписи и логотип</summary>
<div class="brand-form">
  <div class="two">
    <label>Подпись слева<input type="text" data-label="before" maxlength="60"></label>
    <label>Подпись справа<input type="text" data-label="after" maxlength="60"></label>
  </div>
  <label data-item-picker hidden>Оформляемая пара<select></select></label>
  <label>Название на JPEG<input type="text" data-caption maxlength="80"></label>
  <label>Дополнительный текст или адрес сайта<input type="text" data-label="footer" maxlength="160" placeholder="@doctor или example.ru"></label>
  <div class="brand-logo">
    <label>Логотип PNG или JPEG<input type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg"></label>
    <button type="button" class="quiet" data-remove-logo hidden>Убрать логотип</button>
  </div>
  <p class="field-error" data-brand-error role="status"></p>
  <button type="button" class="quiet" data-reset-brand>Сбросить оформление</button>
  <canvas data-brand-preview role="img" aria-label="Предпросмотр JPEG с подписями и логотипом"></canvas>
</div>`;

export function mountBrandEditor(root: HTMLDetailsElement, branding: Branding, items: () => BrandItem[]) {
  root.innerHTML = template;
  const node = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const picker = node<HTMLSelectElement>('select');
  const canvas = node<HTMLCanvasElement>('canvas');
  const caption = node<HTMLInputElement>('[data-caption]');
  const file = node<HTMLInputElement>('input[type="file"]');
  const error = node<HTMLElement>('[data-brand-error]');
  const remove = node<HTMLButtonElement>('[data-remove-logo]');
  const inputs = [...root.querySelectorAll<HTMLInputElement>('[data-label]')];
  let selected = '';
  let shownOptions = '';

  function preview() {
    if (!root.open) return;
    const item = items().find(entry => entry.key === selected);
    if (!item) {
      release(canvas);
      return;
    }
    const appearance = branding.appearance(item.key, item.caption);
    remove.hidden = !appearance.logo;
    item.preview(canvas, appearance);
  }

  function sync() {
    if (!root.open) return;
    const available = items();
    const key = JSON.stringify(available.map(item => [item.key, item.label]));
    if (key !== shownOptions) {
      picker.replaceChildren(...available.map(item => new Option(item.label, item.key)));
      shownOptions = key;
    }
    const item = available.find(entry => entry.key === selected) ?? available[0];
    root.querySelector<HTMLElement>('[data-item-picker]')!.hidden = available.length < 2;
    if (item) {
      selected = item.key;
      picker.value = selected;
      const appearance = branding.appearance(item.key, item.caption);
      caption.value = appearance.caption;
      inputs.forEach(input => { input.value = appearance[input.dataset.label as keyof Labels]; });
    }
    preview();
  }

  inputs.forEach(input => input.addEventListener('input', () => {
    branding.changeLabel(input.dataset.label as keyof Labels, input.value);
  }));
  caption.addEventListener('input', () => {
    if (selected) branding.changeCaption(selected, caption.value);
  });
  picker.addEventListener('change', () => {
    selected = picker.value;
    sync();
  });
  file.addEventListener('change', async () => {
    const logo = file.files?.[0];
    file.value = '';
    if (!logo) return;
    error.textContent = '';
    try {
      await branding.loadLogo(logo);
    } catch {
      error.textContent = 'Не удалось открыть логотип. Выберите PNG или JPEG.';
    }
  });
  remove.addEventListener('click', () => {
    error.textContent = '';
    branding.removeLogo();
  });
  node<HTMLButtonElement>('[data-reset-brand]').addEventListener('click', () => {
    error.textContent = '';
    branding.reset();
    sync();
  });
  root.addEventListener('toggle', () => {
    if (root.open) sync();
    else release(canvas);
  });
  branding.subscribe(preview);
  return { sync, preview, close() { root.open = false; release(canvas); } };
}
