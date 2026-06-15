export type MetadataValue = string | number | boolean | null;
export type MetadataMap = Record<string, MetadataValue>;
export type IfdBlock = { [tag: number]: unknown };

export type ExifDataShape = {
  "0th": IfdBlock;
  Exif: IfdBlock;
  GPS: IfdBlock;
  Interop: IfdBlock;
  "1st": IfdBlock;
  thumbnail: string | null;
};

export type ReadResult = {
  previewUrl: string;
  fileName: string;
  fileType: string;
  metadata: MetadataMap;
  dataUrl: string;
  originalType: string;
  convertedToJpeg: boolean;
  fileSize: number;
  sourceFile: File;
  metadataNotice: string | null;
  aiDetected: boolean;
  editorDetected: boolean;
};

export type MetadataSection = {
  title: string;
  entries: Array<[string, MetadataValue]>;
};
