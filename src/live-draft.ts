import type { LiveSetup, LiveShot } from './live-series.ts';

const seriesStore = 'series';
const jpegStore = 'jpegs';
const setupKey = 'setup';
type ShotMetadata = Omit<LiveShot, 'file' | 'original'> & { filename: string; original?: { name: string; type: string } };
type Draft = { setup: LiveSetup | null; shots: LiveShot[] };

function metadata({ file, original, ...shot }: LiveShot): ShotMetadata {
  return { ...shot, filename: file.name, original: original && { name: original.name, type: original.type } };
}

export function createLiveDraft() {
  let database: Promise<IDBDatabase> | undefined;

  function connect() {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('plastic-photo-align-live', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(seriesStore);
        request.result.createObjectStore(jpegStore);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          database = undefined;
        };
        resolve(request.result);
      };
    }).catch(error => {
      database = undefined;
      throw error;
    });
    return database;
  }

  async function run<T>(mode: IDBTransactionMode, perform: (transaction: IDBTransaction, set: (value: T) => void) => void) {
    const db = await connect();
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction([seriesStore, jpegStore], mode);
      let result: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = event => reject((event.target as IDBRequest).error ?? new Error('Live draft could not be stored'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Live draft was changed in another tab'));
      perform(transaction, value => { result = value; });
    });
  }

  function mutate(setup: LiveSetup, allowCreate: boolean, change: (series: IDBObjectStore, jpegs: IDBObjectStore) => void) {
    return run<void>('readwrite', transaction => {
      const series = transaction.objectStore(seriesStore);
      const get = series.get(setupKey);
      get.onsuccess = () => {
        const stored = get.result as LiveSetup | undefined;
        if (stored ? stored.id !== setup.id : !allowCreate) {
          transaction.abort();
          return;
        }
        if (!stored) series.put(setup, setupKey);
        change(series, transaction.objectStore(jpegStore));
      };
    });
  }

  return {
    read() {
      return run<Draft>('readonly', (transaction, set) => {
        const draft: Draft = { setup: null, shots: [] };
        set(draft);
        const all = transaction.objectStore(seriesStore).getAll();
        const jpegs = transaction.objectStore(jpegStore);
        all.onsuccess = () => {
          const entries = all.result as Array<LiveSetup | ShotMetadata>;
          draft.setup = entries.find((entry): entry is LiveSetup => 'operation' in entry) ?? null;
          const photos = entries.filter((entry): entry is ShotMetadata => 'filename' in entry).sort((a, b) => a.takenAt - b.takenAt);
          const next = (index: number) => {
            const photo = photos[index];
            if (!photo) return;
            const { filename, original, ...shot } = photo;
            const jpeg = jpegs.get(shot.id);
            jpeg.onsuccess = () => {
              if (!(jpeg.result instanceof ArrayBuffer)) { next(index + 1); return; }
              const restored: LiveShot = { ...shot, file: new File([jpeg.result], filename, { type: 'image/jpeg' }) };
              draft.shots.push(restored);
              if (original) {
                const source = jpegs.get(`original:${shot.id}`);
                source.onsuccess = () => {
                  if (source.result instanceof ArrayBuffer) restored.original = new File([source.result], original.name, { type: original.type });
                  next(index + 1);
                };
              } else {
                next(index + 1);
              }
            };
          };
          next(0);
        };
      });
    },
    async append(setup: LiveSetup, shot: LiveShot) {
      // Use raw JPEG bytes so storing a frame does not depend on the browser's Blob storage backend.
      const [bytes, original] = await Promise.all([shot.file.arrayBuffer(), shot.original?.arrayBuffer()]);
      return mutate(setup, true, (series, jpegs) => {
        series.add(metadata(shot), shot.id);
        jpegs.add(bytes, shot.id);
        if (original) jpegs.add(original, `original:${shot.id}`);
      });
    },
    update(setup: LiveSetup, shot: LiveShot) {
      const updated = metadata(shot);
      return mutate(setup, false, series => {
        const get = series.getKey(shot.id);
        get.onsuccess = () => { if (get.result !== undefined) series.put(updated, shot.id); };
      });
    },
    remove(setup: LiveSetup, shot: LiveShot, empty: boolean) {
      return mutate(setup, false, (series, jpegs) => {
        series.delete(shot.id);
        jpegs.delete(shot.id);
        if (shot.original) jpegs.delete(`original:${shot.id}`);
        if (!empty) return;
        const count = series.count();
        count.onsuccess = () => { if (count.result === 1) series.delete(setupKey); };
      });
    },
    clear(setup: LiveSetup) {
      return mutate(setup, false, (series, jpegs) => { series.clear(); jpegs.clear(); });
    },
  };
}
