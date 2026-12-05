export const comparisonCrop = { aspect: 4 / 5, width: 960, height: 1200, facePadding: 1.28 } as const;

export const rhinoplastyFrontal = {
  id: 'rhinoplasty-frontal',
  anchors: [
    { label: 'Уголок слева на фото', landmark: 33, inner: 133, upper: 159, lower: 145 },
    { label: 'Уголок справа на фото', landmark: 263, inner: 362, upper: 386, lower: 374 },
  ],
  minAnchorDistance: 0.04,
  maxAutoTilt: 40,
  minEyeOpening: 0.1,
  minEyeContrast: 14,
  crop: comparisonCrop,
} as const;

const faceViews = [
  { id: 'frontal', label: 'Анфас' },
  { id: 'quarter-left', label: 'Левый полупрофиль' },
  { id: 'quarter-right', label: 'Правый полупрофиль' },
  { id: 'profile-left', label: 'Левый профиль' },
  { id: 'profile-right', label: 'Правый профиль' },
] as const;

const bodyViews = [
  { id: 'frontal', label: 'Спереди' },
  { id: 'quarter-left', label: 'Слева под 45°' },
  { id: 'quarter-right', label: 'Справа под 45°' },
  { id: 'profile-left', label: 'Слева сбоку' },
  { id: 'profile-right', label: 'Справа сбоку' },
] as const;

export const operations = {
  rhinoplasty: {
    label: 'Ринопластика',
    views: [...faceViews, { id: 'basal', label: 'Базальный вид снизу' }, { id: 'superior', label: 'Сверху со стороны головы' }],
    anchorHint: 'Выбирайте устойчивые ориентиры вне области носа. Включите в обрезку нужную часть лица.',
    face: 'eyes',
  },
  blepharoplasty: {
    label: 'Веки',
    views: faceViews,
    anchorHint: 'Ставьте опоры вне зоны век и бровей, например на устойчивых ориентирах лба или висков. Сравнивайте кадры с одинаковым направлением взгляда и положением век.',
    face: 'forehead',
  },
  smas: {
    label: 'СМАС',
    views: faceViews,
    anchorHint: 'Выбирайте ориентиры вне области подтяжки. Проверьте, что сравниваемая часть лица и шеи попала в оба кадра.',
    face: 'classify',
  },
  breast: {
    label: 'Грудь',
    views: bodyViews,
    anchorHint: 'Выбирайте ориентиры вне области груди и проверьте, что поза и положение рук совпадают.',
    face: null,
  },
  abdomen: {
    label: 'Живот',
    views: [...bodyViews, { id: 'rear', label: 'Сзади' }],
    anchorHint: 'Выбирайте ориентиры вне области живота и проверьте, что положение корпуса совпадает.',
    face: null,
  },
} as const;

export type Operation = keyof typeof operations;
export type View = typeof operations[Operation]['views'][number];
export type EyeView = 'frontal' | 'quarter-left' | 'quarter-right';
export type FaceAlignment = { view: EyeView; anchors: 'eyes' | 'forehead' };

export const anchorModes = {
  auto: 'Автоматически',
  markers: 'Только метки A/B',
  manual: 'Вручную',
} as const;
export type AnchorMode = keyof typeof anchorModes;

export function faceAlignment(operation: Operation, view: View['id'] | null): FaceAlignment | null {
  const anchors = operations[operation].face;
  if (anchors !== 'eyes' && anchors !== 'forehead') return null;
  switch (view) {
    case 'frontal':
    case 'quarter-left':
    case 'quarter-right':
      return { view, anchors };
    default:
      return null;
  }
}
