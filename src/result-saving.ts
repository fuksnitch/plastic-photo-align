export type ResultFile = { file: File; title: string };

type SavingOptions = {
  results: ResultFile[];
  separate?: ResultFile[];
  onShareError: () => void;
};

function actions(urls: string[], onShareError: () => void) {
  function download(file: File, label: string, primary = false) {
    const link = document.createElement('a');
    const url = URL.createObjectURL(file);
    urls.push(url);
    link.className = primary ? 'save-action primary' : 'save-action';
    link.href = url;
    link.download = file.name;
    link.textContent = label;
    return link;
  }

  function share(files: File[], label: string, primary = false) {
    const data = { files };
    try {
      if (!navigator.share || !navigator.canShare?.(data)) return null;
    } catch { return null; }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'save-action primary' : 'save-action';
    button.textContent = label;
    button.addEventListener('click', async () => {
      try { await navigator.share(data); }
      catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) onShareError();
      }
    });
    return button;
  }

  function row({ file, title }: ResultFile, showFilename = false) {
    const row = document.createElement('div');
    row.className = 'save-file';
    const name = document.createElement('span');
    name.textContent = title;
    if (showFilename) {
      const filename = document.createElement('small');
      filename.textContent = file.name;
      filename.title = file.name;
      name.append(filename);
    }
    const save = download(file, 'Скачать');
    save.setAttribute('aria-label', `Скачать «${title}»`);
    row.append(name, save);
    const shareFile = share([file], 'Поделиться');
    if (shareFile) {
      shareFile.setAttribute('aria-label', `Поделиться «${title}»`);
      row.append(shareFile);
    }
    return row;
  }

  return { download, share, row };
}

function fileGroup(title: string, count: number) {
  const details = document.createElement('details');
  details.className = 'save-separate';
  const summary = document.createElement('summary');
  const label = document.createElement('span');
  label.textContent = title;
  const total = document.createElement('span');
  total.className = 'save-count';
  total.textContent = String(count);
  total.setAttribute('aria-hidden', 'true');
  summary.append(label, total);
  details.append(summary);
  return details;
}

export function renderResultSaving(root: HTMLElement, { results, separate = [], onShareError }: SavingOptions) {
  const urls: string[] = [];
  const { download, share, row } = actions(urls, onShareError);
  const toolbar = document.createElement('div');
  toolbar.className = 'save-actions';
  const mainShare = share(results.map(result => result.file), results.length > 1 ? 'Поделиться коллажами' : 'Поделиться', true);
  if (mainShare) toolbar.append(mainShare);
  if (results.length === 1) toolbar.append(download(results[0].file, 'Скачать JPEG', !mainShare));
  root.replaceChildren();
  if (toolbar.childElementCount) root.append(toolbar);
  const items = results.length > 1 ? results : separate;
  if (items.length) {
    const files = fileGroup(results.length > 1 ? 'Скачать коллажи' : 'Отдельные JPEG', items.length);
    files.append(...items.map(item => row(item)));
    root.append(files);
  }
  return urls;
}

export function mountOriginalSaving(root: HTMLElement, onShareError: () => void) {
  let files: ResultFile[] = [];
  let urls: string[] = [];
  return (next: ResultFile[]) => {
    if (next.length === files.length && next.every((entry, i) => entry.file === files[i].file && entry.title === files[i].title)) return;
    const open = root.querySelector('details')?.open ?? false;
    urls.forEach(url => URL.revokeObjectURL(url));
    urls = [];
    files = next;
    root.replaceChildren();
    if (!files.length) return;
    const details = fileGroup('Сохранить исходники', files.length);
    details.open = open;
    const { share, row } = actions(urls, onShareError);
    // Keep large drafts light until the controls are opened.
    const populate = () => {
      if (files !== next || !details.open || details.childElementCount > 1) return;
      const batch = share(next.map(entry => entry.file), 'Поделиться исходниками', true);
      if (batch) {
        const toolbar = document.createElement('div');
        toolbar.className = 'save-actions';
        toolbar.append(batch);
        details.append(toolbar);
      }
      const note = document.createElement('p');
      note.className = 'profile-hint';
      note.textContent = 'Сохраняются исходный формат и метаданные файла.';
      details.append(note, ...next.map(item => row(item, true)));
    };
    if (open) populate();
    else details.addEventListener('toggle', populate);
    root.append(details);
  };
}
