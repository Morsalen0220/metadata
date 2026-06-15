import { devicePresets } from "@/lib/device-presets";
import { randomDigits } from "./formatters";
import { fileToDataUrl, toBlob, binaryStringToDataUrl } from "./file";

export const buildDeviceFileName = (preset: (typeof devicePresets)[number]) => {
  const now = new Date();
  const pad = (value: number) => value.toString().padStart(2, "0");
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  const day = pad(now.getDate());
  const hours = pad(now.getHours());
  const minutes = pad(now.getMinutes());
  const seconds = pad(now.getSeconds());

  if (preset.filenameStyle === "samsung") {
    return `${year}${month}${day}_${hours}${minutes}${seconds}.jpg`;
  }

  if (preset.filenameStyle === "iphone") {
    return `IMG_${randomDigits(4)}.JPG`;
  }

  if (preset.filenameStyle === "canon") {
    return `_MG_${randomDigits(4)}.JPG`;
  }

  return `IMG_${randomDigits(4)}.JPG`;
};

export const cleanImageWithServer = async (file: File,iccProfile: "srgb" | "p3" = "srgb") => {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("iccProfile", iccProfile);
  const response = await fetch("/api/clean-image", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error("Server-side image cleaning failed.");
  }

  const cleanedBlob = await response.blob();
  const normalizedName = file.name.replace(/\.[^.]+$/, "") || "image";
  const normalizedFile = new File([cleanedBlob], `${normalizedName}.jpg`, {
    type: "image/jpeg",
  });

  return {
    normalizedFile,
    dataUrl: await fileToDataUrl(normalizedFile),
    originalType: file.type || "application/octet-stream",
    convertedToJpeg: true,
  };
};

export const loadImageElement = (dataUrl: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not render the image."));
    image.src = dataUrl;
  });

export const removeIccFromDataUrl = async (dataUrl: string): Promise<string> => {
  const sourceBlob = await toBlob(dataUrl);
  const sourceBytes = new Uint8Array(await sourceBlob.arrayBuffer());

  if (sourceBytes.length < 4 || sourceBytes[0] !== 0xff || sourceBytes[1] !== 0xd8) {
    return dataUrl;
  }

  const chunks: Uint8Array[] = [sourceBytes.subarray(0, 2)];
  let offset = 2;

  while (offset < sourceBytes.length) {
    if (sourceBytes[offset] !== 0xff) {
      break;
    }

    const marker = sourceBytes[offset + 1];

    if (marker === 0xda) {
      chunks.push(sourceBytes.subarray(offset));
      break;
    }

    if (offset + 3 >= sourceBytes.length) {
      break;
    }

    const segmentLength = (sourceBytes[offset + 2] << 8) | sourceBytes[offset + 3];
    const segmentEnd = offset + 2 + segmentLength;

    if (segmentEnd > sourceBytes.length) {
      break;
    }

    if (marker === 0xe2) {
      const tagBytes = sourceBytes.subarray(offset + 4, offset + 16);
      const tag = new TextDecoder("ascii").decode(tagBytes);

      if (tag.startsWith("ICC_PROFILE")) {
        offset = segmentEnd;
        continue;
      }
    }

    chunks.push(sourceBytes.subarray(offset, segmentEnd));
    offset = segmentEnd;
  }

  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Uint8Array(totalLength);
  let writeOffset = 0;

  chunks.forEach((chunk) => {
    merged.set(chunk, writeOffset);
    writeOffset += chunk.length;
  });

  return binaryStringToDataUrl(merged, "image/jpeg");
};
