export const rhinoplastyFrontal = {
  id: 'rhinoplasty-frontal',
  label: 'Ринопластика · анфас',
  anchors: [
    { label: 'Уголок слева на фото', landmark: 33, inner: 133, upper: 159, lower: 145 },
    { label: 'Уголок справа на фото', landmark: 263, inner: 362, upper: 386, lower: 374 },
  ],
  minAnchorDistance: 0.04,
  maxAutoTilt: 40,
  minEyeOpening: 0.1,
  minEyeContrast: 14,
  crop: { aspect: 4 / 5, width: 960, height: 1200, facePadding: 1.28 },
} as const;
