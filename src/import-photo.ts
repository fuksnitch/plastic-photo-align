const MAX_EDGE = 2560;
const isHeic = (file: File) => /\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf]/i.test(file.type);

async function withImage(file: File, use: (source: CanvasImageSource, width: number, height: number) => HTMLCanvasElement) {
  if (typeof createImageBitmap === 'function') {
    // The decoder applies orientation once, before we copy pixels to the working canvas.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (bitmap) {
      try {
        return use(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = url;
    });
    return use(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function importPhoto(file: File, maxEdge = MAX_EDGE) {
  if (!file.size) throw new Error('Файл пуст. Выберите другое фото.');
  const bytes = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
  const brands = String.fromCharCode(...bytes.slice(4));
  const heic = brands.startsWith('ftyp') && (/hei[cfxms]|mif1|msf1/.test(brands) || isHeic(file));
  if (!jpeg && !png && !heic) {
    throw new Error(isHeic(file) ? 'Не удалось открыть HEIC. Выберите или экспортируйте фото в JPEG.' : 'Выберите фото в формате JPEG или PNG.');
  }

  try {
    return await withImage(file, (source, width, height) => {
      if (!width || !height) throw new Error('Invalid dimensions');
      const scale = Math.min(1, maxEdge / Math.max(width, height));
      const photo = document.createElement('canvas');
      photo.width = Math.max(1, Math.round(width * scale));
      photo.height = Math.max(1, Math.round(height * scale));
      photo.getContext('2d')!.drawImage(source, 0, 0, photo.width, photo.height);
      return photo;
    });
  } catch {
    throw new Error(heic ? 'Этот браузер не смог открыть HEIC. Выберите или экспортируйте фото в JPEG.' :
      'Не удалось открыть фото. Попробуйте другой JPEG или PNG.');
  }
}

export function release(canvas: HTMLCanvasElement | null) {
  if (canvas) canvas.width = canvas.height = 0;
}
