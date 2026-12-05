interface Marker {
  id: number;
  corners: { x: number; y: number }[];
  hammingDistance: number;
}

export const AR: {
  Detector: new (options: { dictionaryName: string; maxHammingDistance: number }) => {
    detect(image: ImageData): Marker[];
  };
};
