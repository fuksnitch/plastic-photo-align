type ResultFile = { file: File; title: string };
type SavingOptions = {
  main: { file: File; label: string };
  share: File[];
  separate: ResultFile[];
  shareFirst?: boolean;
  onShareError: () => void;
};

export function renderResultSaving(root: HTMLElement, options: SavingOptions) {
  const urls: string[] = [];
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
    if (!navigator.share || !navigator.canShare?.(data)) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'save-action primary' : 'save-action';
    button.textContent = label;
    button.addEventListener('click', async () => {
      try { await navigator.share(data); }
      catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) options.onShareError();
      }
    });
    return button;
  }

  const actions = document.createElement('div');
  actions.className = 'save-actions';
  const mainShare = share(options.share, options.share.length > 1 ? 'Поделиться коллажами' : 'Поделиться', options.shareFirst);
  const mainDownload = download(options.main.file, options.main.label, !options.shareFirst || !mainShare);
  if (mainShare && options.shareFirst) actions.append(mainShare, mainDownload);
  else {
    actions.append(mainDownload);
    if (mainShare) actions.append(mainShare);
  }
  root.replaceChildren(actions);

  if (options.separate.length) {
    const files = document.createElement('details');
    files.className = 'save-separate';
    const summary = document.createElement('summary');
    summary.textContent = `Отдельные JPEG · ${options.separate.length}`;
    files.append(summary);
    for (const { file, title } of options.separate) {
      const row = document.createElement('div');
      row.className = 'save-file';
      const name = document.createElement('span');
      name.textContent = title;
      const save = download(file, 'Скачать');
      save.setAttribute('aria-label', `Скачать «${title}»`);
      row.append(name, save);
      const shareFile = share([file], 'Поделиться');
      if (shareFile) {
        shareFile.setAttribute('aria-label', `Поделиться «${title}»`);
        row.append(shareFile);
      }
      files.append(row);
    }
    root.append(files);
  }
  return urls;
}
