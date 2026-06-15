import piexif from "piexifjs";
import { ExifDataShape, MetadataMap, MetadataSection, MetadataValue } from "@/types";
import { AI_TOOL_PATTERNS, EDITOR_TOOL_PATTERNS } from "../constants";
import { devicePresets } from "@/lib/device-presets";
import { formatMetadata, normalizeExifDateValue, sanitizeMetadataText, randomDigits } from "./formatters";
import { fileToArrayBuffer, inferMimeType } from "./file";

export const safeExifLoad = (dataUrl: string): ExifDataShape => {
  try {
    return piexif.load(dataUrl);
  } catch {
    return {
      "0th": {},
      Exif: {},
      GPS: {},
      Interop: {},
      "1st": {},
      thumbnail: null,
    };
  }
};

export const extractPiexifMetadata = (dataUrl: string): MetadataMap => {
  try {
    const exifData = piexif.load(dataUrl);

    return {
      Make:
        typeof exifData["0th"][piexif.ImageIFD.Make] === "string"
          ? String(sanitizeMetadataText(exifData["0th"][piexif.ImageIFD.Make]))
          : null,
      Model:
        typeof exifData["0th"][piexif.ImageIFD.Model] === "string"
          ? String(sanitizeMetadataText(exifData["0th"][piexif.ImageIFD.Model]))
          : null,
      Software:
        typeof exifData["0th"][piexif.ImageIFD.Software] === "string"
          ? String(sanitizeMetadataText(exifData["0th"][piexif.ImageIFD.Software]))
          : null,
      DateTime:
        typeof exifData["0th"][piexif.ImageIFD.DateTime] === "string"
          ? normalizeExifDateValue(exifData["0th"][piexif.ImageIFD.DateTime])
          : null,
      DateTimeOriginal:
        typeof exifData.Exif[piexif.ExifIFD.DateTimeOriginal] === "string"
          ? normalizeExifDateValue(exifData.Exif[piexif.ExifIFD.DateTimeOriginal])
          : null,
      DateTimeDigitized:
        typeof exifData.Exif[piexif.ExifIFD.DateTimeDigitized] === "string"
          ? normalizeExifDateValue(exifData.Exif[piexif.ExifIFD.DateTimeDigitized])
          : null,
      LensModel:
        typeof exifData.Exif[piexif.ExifIFD.LensModel] === "string"
          ? String(sanitizeMetadataText(exifData.Exif[piexif.ExifIFD.LensModel]))
          : null,
    };
  } catch {
    return {};
  }
};

export const detectAiMetadata = (metadata: MetadataMap): MetadataMap => {
  const matchedSignals = Object.entries(metadata)
    .filter(([, value]) => value !== null)
    .filter(([, value]) => AI_TOOL_PATTERNS.some((pattern) => String(value).toLowerCase().includes(pattern)));

  if (!matchedSignals.length) {
    return {};
  }

  return {
    AIContentDetected: "Yes",
    AIDetectionSource: matchedSignals.map(([key]) => key).join(", "),
    AIDetectionMatch: matchedSignals.map(([, value]) => String(value)).join(" | ").slice(0, 300),
  };
};

export const detectAiBinaryTrace = async (file: File): Promise<MetadataMap> => {
  try {
    const buffer = await fileToArrayBuffer(file);
    const latin1 = new TextDecoder("latin1").decode(new Uint8Array(buffer)).toLowerCase();
    const matches = AI_TOOL_PATTERNS.filter((pattern) => latin1.includes(pattern));

    if (!matches.length) {
      return {};
    }

    return {
      AIContentDetected: "Yes",
      AIDetectionSource: "Binary/XMP scan",
      AIDetectionMatch: matches.slice(0, 6).join(", "),
    };
  } catch {
    return {};
  }
};

export const detectEditorMetadata = (metadata: MetadataMap): MetadataMap => {
  const matchedSignals = Object.entries(metadata)
    .filter(([, value]) => value !== null)
    .filter(([, value]) => EDITOR_TOOL_PATTERNS.some((pattern) => String(value).toLowerCase().includes(pattern)));

  const photoshopBlockDetected =
    String(metadata.PhotoshopResourceDetected ?? "").toLowerCase() === "yes" ||
    String(metadata.XmpPacketDetected ?? "").toLowerCase() === "yes" ||
    String(metadata.IptcBlockDetected ?? "").toLowerCase() === "yes";

  if (!matchedSignals.length && !photoshopBlockDetected) {
    return {};
  }

  return {
    EditedImageDetected: "Yes",
    EditDetectionSource: matchedSignals.length
      ? matchedSignals.map(([key]) => key).join(", ")
      : "Photoshop/XMP resource blocks",
    EditDetectionMatch: matchedSignals.length
      ? matchedSignals.map(([, value]) => String(value)).join(" | ").slice(0, 300)
      : "Photoshop/XMP resource blocks detected",
  };
};

export const extractFirstMatch = (input: string, pattern: RegExp) => {
  const match = input.match(pattern);
  return match?.[1]?.trim() || null;
};

export const decodeXmlValue = (value: string | null) => {
  if (!value) {
    return null;
  }

  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
};

export const extractContainerMetadata = async (file: File): Promise<MetadataMap> => {
  try {
    const buffer = await fileToArrayBuffer(file);
    const bytes = new Uint8Array(buffer);
    const latin1 = new TextDecoder("latin1").decode(bytes);
    const upperType = inferMimeType(file).toUpperCase();

    const hasIccProfile =
      latin1.includes("ICC_PROFILE") ||
      latin1.includes("iCCP") ||
      latin1.includes("ICCP");
    const hasXmpPacket =
      latin1.includes("http://ns.adobe.com/xap/1.0/") ||
      latin1.includes("<x:xmpmeta") ||
      latin1.includes("XML:com.adobe.xmp");
    const hasPhotoshopResource = latin1.includes("Photoshop 3.0");
    const hasIptcBlock =
      latin1.includes("8BIM") ||
      latin1.includes("IPTC") ||
      latin1.includes("http://ns.adobe.com/photoshop/1.0/");
    const hasExifSegment = latin1.includes("Exif");
    const hasGpsHints =
      latin1.includes("GPSLatitude") ||
      latin1.includes("GPSLongitude") ||
      latin1.includes("gps");
    const creatorTool = decodeXmlValue(
      extractFirstMatch(latin1, /(?:xmp:)?CreatorTool="([^"]+)"/i) ||
        extractFirstMatch(latin1, /<xmp:CreatorTool>([^<]+)<\/xmp:CreatorTool>/i),
    );
    const metadataDate = decodeXmlValue(
      extractFirstMatch(latin1, /<(?:xmp:)?MetadataDate>([^<]+)<\/(?:xmp:)?MetadataDate>/i),
    );
    const modifyDate = decodeXmlValue(
      extractFirstMatch(latin1, /<(?:xmp:)?ModifyDate>([^<]+)<\/(?:xmp:)?ModifyDate>/i),
    );
    const photoshopDateCreated = decodeXmlValue(
      extractFirstMatch(latin1, /<photoshop:DateCreated>([^<]+)<\/photoshop:DateCreated>/i),
    );
    const documentId = decodeXmlValue(
      extractFirstMatch(latin1, /<xmpMM:DocumentID>([^<]+)<\/xmpMM:DocumentID>/i),
    );
    const instanceId = decodeXmlValue(
      extractFirstMatch(latin1, /<xmpMM:InstanceID>([^<]+)<\/xmpMM:InstanceID>/i),
    );
    const historySoftwareAgent = decodeXmlValue(
      extractFirstMatch(latin1, /<stEvt:softwareAgent>([^<]+)<\/stEvt:softwareAgent>/i),
    );
    const derivedFromSoftware = decodeXmlValue(
      extractFirstMatch(latin1, /<stRef:softwareAgent>([^<]+)<\/stRef:softwareAgent>/i),
    );
    const adobeSoftwareTrace =
      creatorTool ||
      historySoftwareAgent ||
      derivedFromSoftware ||
      (latin1.match(/Adobe (?:Photoshop|Lightroom|Illustrator|Camera Raw)[^<\0\r\n]*/i)?.[0] ?? null);
    const editingTraceSummary = [
      creatorTool,
      historySoftwareAgent,
      derivedFromSoftware,
      hasPhotoshopResource ? "Photoshop resource block" : null,
      hasXmpPacket ? "XMP packet" : null,
      hasIptcBlock ? "IPTC/8BIM block" : null,
    ]
      .filter((value, index, list): value is string => Boolean(value) && list.indexOf(value) === index)
      .join(" | ");

    return stripEmptyMetadata({
      ContainerType: upperType,
      ExifSegmentDetected: hasExifSegment ? "Yes" : "No",
      XmpPacketDetected: hasXmpPacket ? "Yes" : "No",
      IccProfileDetected: hasIccProfile ? "Yes" : "No",
      PhotoshopResourceDetected: hasPhotoshopResource ? "Yes" : "No",
      IptcBlockDetected: hasIptcBlock ? "Yes" : "No",
      GpsHintDetected: hasGpsHints ? "Yes" : "No",
      CreatorTool: creatorTool,
      AdobeSoftwareTrace: adobeSoftwareTrace,
      EditingTraceSummary: editingTraceSummary || null,
      MetadataDate: metadataDate,
      ModifyDate: modifyDate,
      PhotoshopDateCreated: photoshopDateCreated,
      XmpDocumentId: documentId,
      XmpInstanceId: instanceId,
      HistorySoftwareAgent: historySoftwareAgent,
      DerivedFromSoftwareAgent: derivedFromSoftware,
    });
  } catch {
    return {};
  }
};

export const readExifMetadata = async (file: File): Promise<{ metadata: MetadataMap; notice: string | null }> => {
  try {
    const exifr = await import("exifr/dist/full.esm.mjs");
    const parsed = await exifr.parse(file, {
      tiff: true,
      xmp: true,
      icc: false,
      iptc: true,
      jfif: false,
      ihdr: true,
      exif: true,
      gps: true,
      interop: true,
    });

    return {
      metadata: formatMetadata(parsed),
      notice: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";

    if (message.includes("unknown file format")) {
      return {
        metadata: {},
        notice:
          "This image format could be loaded, but its embedded metadata could not be parsed fully. You can still sanitize and inject new metadata.",
      };
    }

    return {
      metadata: {},
      notice: "Embedded metadata could not be read from this file, but you can still continue.",
    };
  }
};

export const stripEmptyMetadata = (metadata: MetadataMap) =>
  Object.fromEntries(
    Object.entries(metadata).filter(([key, value]) => {
      const normalizedKey = key.trim().toLowerCase();

      if (
        normalizedKey === "profile_copyright" ||
        normalizedKey === "profilecopyright" ||
        normalizedKey === "profile copyright"
      ) {
        return false;
      }

      return value !== null && value !== "" && value !== "undefined";
    }),
  );

export const groupMetadata = (metadata: MetadataMap, query: string): MetadataSection[] => {
  const normalizedQuery = query.trim().toLowerCase();
  const filteredEntries = Object.entries(metadata).filter(([key, value]) => {
    if (!normalizedQuery) {
      return true;
    }

    return `${key} ${String(value)}`.toLowerCase().includes(normalizedQuery);
  });

  const sections: Record<string, Array<[string, MetadataValue]>> = {
    Identity: [],
    DateTime: [],
    Camera: [],
    File: [],
    GPS: [],
    Other: [],
  };

  filteredEntries.forEach(([key, value]) => {
    const lowerKey = key.toLowerCase();

    if (["make", "model", "software", "artist", "ownername", "creatortool", "adobesoftwaretrace", "historysoftwareagent", "derivedfromsoftwareagent", "editingtracesummary", "injectedbrand", "injecteddevice", "injectedpresetid"].some((token) => lowerKey.includes(token))) {
      sections.Identity.push([key, value]);
      return;
    }

    if (lowerKey.includes("date") || lowerKey.includes("time")) {
      sections.DateTime.push([key, value]);
      return;
    }

    if (
      ["lens", "iso", "fnumber", "exposure", "focal", "whitebalance", "flash", "orientation", "metering", "scene"].some((token) =>
        lowerKey.includes(token),
      )
    ) {
      sections.Camera.push([key, value]);
      return;
    }

    if (["width", "height", "dimension", "colorspace", "format", "mime", "file", "outputfilename", "autoconvertedtojpeg", "originalfiletype"].some((token) =>
      lowerKey.includes(token),
    )) {
      sections.File.push([key, value]);
      return;
    }

    if (lowerKey.includes("gps") || lowerKey.includes("latitude") || lowerKey.includes("longitude")) {
      sections.GPS.push([key, value]);
      return;
    }

    sections.Other.push([key, value]);
  });

  return Object.entries(sections)
    .map(([title, entries]) => ({ title, entries }))
    .filter((section) => section.entries.length > 0);
};

export const randomInRange = (min: number, max: number) =>
  Math.floor(Math.random() * (max - min + 1)) + min;

export const buildSanitizedExif = (
  preset: (typeof devicePresets)[number],
  currentDateTime: string,
  dimensions?: { width: number; height: number }
): ExifDataShape => {
  const iso = randomInRange(...preset.isoRange);
  const exposureDenominator = randomInRange(...preset.shutterRange);

  const subSec = String(randomInRange(100, 999));
  const subSec2 = String(randomInRange(100, 999));
  const subSec3 = String(randomInRange(100, 999));

  const exif: ExifDataShape = {
    "0th": {
      [piexif.ImageIFD.Make]: preset.make,
      [piexif.ImageIFD.Model]: preset.model,
      [piexif.ImageIFD.Software]: preset.software,
      [piexif.ImageIFD.DateTime]: currentDateTime,

      [piexif.ImageIFD.Orientation]: 1,
      [piexif.ImageIFD.XResolution]: [72, 1],
      [piexif.ImageIFD.YResolution]: [72, 1],
      [piexif.ImageIFD.ResolutionUnit]: 2,
      [piexif.ImageIFD.YCbCrPositioning]: 1,

      ...(preset.artist
        ? { [piexif.ImageIFD.Artist]: preset.artist }
        : {}),
    },

    Exif: {
      [piexif.ExifIFD.DateTimeOriginal]: currentDateTime,
      [piexif.ExifIFD.DateTimeDigitized]: currentDateTime,

      ...(preset.hasSubSecTime && {
        [piexif.ExifIFD.SubSecTime]: subSec,
        [piexif.ExifIFD.SubSecTimeOriginal]: subSec2,
        [piexif.ExifIFD.SubSecTimeDigitized]: subSec3,
      }),

      [piexif.ExifIFD.FNumber]: [Math.round(preset.fNumber * 100), 100],
      [piexif.ExifIFD.FocalLength]: [Math.round(preset.focalLength * 100), 100],
      [piexif.ExifIFD.ISOSpeedRatings]: iso,
      [piexif.ExifIFD.ExposureTime]: [1, exposureDenominator],

      [piexif.ExifIFD.ExposureProgram]:
        preset.exposureProgram === "Manual" ? 1 : 2,

      [piexif.ExifIFD.SceneCaptureType]: randomInRange(0, 2),
      [piexif.ExifIFD.SensingMethod]: 2,
      [piexif.ExifIFD.ExposureMode]: 0,
      [piexif.ExifIFD.CustomRendered]: 0,
      [piexif.ExifIFD.ExposureBiasValue]: [0, 1],
      [piexif.ExifIFD.MaxApertureValue]: [Math.round(preset.fNumber * 100), 100],

      [piexif.ExifIFD.MeteringMode]: 5,
      [piexif.ExifIFD.LightSource]: 0,
      [piexif.ExifIFD.Flash]: 0,
      [piexif.ExifIFD.WhiteBalance]: 0,
      [piexif.ExifIFD.SceneType]: "\x01",
      [piexif.ExifIFD.FileSource]: "\x03",

      [piexif.ExifIFD.LensModel]: preset.lensModel,
      ...(preset.lensMake && {
        [piexif.ExifIFD.LensMake]: preset.lensMake,
      }),

      [piexif.ExifIFD.ColorSpace]: preset.colorSpace,
      [piexif.ExifIFD.PixelXDimension]: dimensions?.width ?? preset.resolution[0],
      [piexif.ExifIFD.PixelYDimension]: dimensions?.height ?? preset.resolution[1],

      [piexif.ExifIFD.BodySerialNumber]: randomDigits(10),
    },

    GPS: {},
    Interop: {},
    "1st": {},
    thumbnail: null,
  };

  return exif;
};
