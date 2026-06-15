import { MetadataMap, MetadataValue } from "@/types";

export const formatDateTime = () => {
  const now = new Date();
  const pad = (value: number) => value.toString().padStart(2, "0");

  return `${now.getFullYear()}:${pad(now.getMonth() + 1)}:${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
};

export const sanitizeMetadataText = (value: unknown) => {
  if (typeof value !== "string") {
    return value;
  }

  const withoutControls = value.replace(/[\u0000-\u001F\u007F-\u009F\uFFFD]+/g, "").trim();
  const exifDateMatch = withoutControls.match(/\d{4}:\d{1,2}:\d{1,2}(?: \d{1,2}:\d{1,2}:\d{1,2})?/);

  if (exifDateMatch) {
    return exifDateMatch[0];
  }

  return withoutControls;
};

export const normalizeExifDateValue = (value: unknown) => {
  const sanitized = sanitizeMetadataText(value);

  if (typeof sanitized !== "string") {
    return null;
  }

  const match = sanitized.match(
    /(\d{4}):(\d{1,2}):(\d{1,2})(?: (\d{1,2}):(\d{1,2}):(\d{1,2}))?/,
  );

  if (!match) {
    return sanitized || null;
  }

  const [, year, month, day, hour = "0", minute = "0", second = "0"] = match;
  const pad = (input: string) => input.padStart(2, "0");

  return `${year}:${pad(month)}:${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
};

export const isDateLikeMetadataKey = (key: string) => /date|time/i.test(key);

export const isPlausibleMetadataDate = (date: Date) => {
  const year = date.getFullYear();

  return Number.isFinite(date.getTime()) && year >= 1990 && year <= 2100;
};

export const formatDisplayDate = (date: Date) =>
  date.toLocaleString("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

export const normalizeGenericDateString = (value: string) => {
  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime()) || !isPlausibleMetadataDate(parsed)) {
    return null;
  }

  return formatDisplayDate(parsed);
};

export const formatMetadata = (raw: Record<string, unknown> | null | undefined): MetadataMap => {
  if (!raw) {
    return {};
  }

  return Object.entries(raw).reduce<MetadataMap>((acc, [key, value]) => {
    // ExposureTime কে fraction হিসেবে দেখাও
    if (key === "ExposureTime" && typeof value === "number" && value < 1) {
      const denominator = Math.round(1 / value);
      acc[key] = `1/${denominator}`;
      return acc;
    }

    if (value instanceof Date) {
      if (!isDateLikeMetadataKey(key) || isPlausibleMetadataDate(value)) {
        acc[key] = formatDisplayDate(value);
      }
      return acc;
    }

    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      if (typeof value === "string" && isDateLikeMetadataKey(key)) {
        const exifDate = normalizeExifDateValue(value);

        if (exifDate) {
          acc[key] = exifDate;
          return acc;
        }

        const genericDate = normalizeGenericDateString(value);

        if (genericDate) {
          acc[key] = genericDate;
          return acc;
        }

        return acc;
      }

      acc[key] = sanitizeMetadataText(value) as MetadataValue;
      return acc;
    }

    if (Array.isArray(value)) {
      acc[key] = value.join(", ");
      return acc;
    }

    if (value && typeof value === "object") {
      acc[key] = JSON.stringify(value);
    }

    return acc;
  }, {});
};

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const randomDigits = (length: number) => {
  let result = "";

  for (let index = 0; index < length; index += 1) {
    result += Math.floor(Math.random() * 10).toString();
  }

  return result;
};
