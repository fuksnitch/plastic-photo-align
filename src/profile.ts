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
  },
  smas: {
    label: 'СМАС',
    views: faceViews,
    anchorHint: 'Выбирайте ориентиры вне области подтяжки. Проверьте, что сравниваемая часть лица и шеи попала в оба кадра.',
  },
  breast: {
    label: 'Грудь',
    views: bodyViews,
    anchorHint: 'Выбирайте ориентиры вне области груди и проверьте, что поза и положение рук совпадают.',
  },
  abdomen: {
    label: 'Живот',
    views: [...bodyViews, { id: 'rear', label: 'Сзади' }],
    anchorHint: 'Выбирайте ориентиры вне области живота и проверьте, что положение корпуса совпадает.',
  },
} as const;

export type Operation = keyof typeof operations;
export type View = typeof operations[Operation]['views'][number];
export type EyeView = 'frontal' | 'quarter-left' | 'quarter-right';

export const anchorModes = {
  auto: 'Автоматически',
  markers: 'Только метки A/B',
  manual: 'Вручную',
} as const;
export type AnchorMode = keyof typeof anchorModes;

export function eyeView(operation: Operation, view: View): EyeView | null {
  if (operation !== 'rhinoplasty') return null;
  switch (view.id) {
    case 'frontal':
    case 'quarter-left':
    case 'quarter-right':
      return view.id;
    default:
      return null;
  }
}
