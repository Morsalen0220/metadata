"use client";

import { ChangeEvent, useMemo, useState, useEffect } from "react";
import dynamic from "next/dynamic";
import piexif from "piexifjs";
import { devicePresets } from "@/lib/device-presets";
import { MetadataMap, ReadResult } from "@/types";
import { formatDateTime, formatBytes } from "@/lib/utils/formatters";
import { fileToDataUrl, inferMimeType, toBlob } from "@/lib/utils/file";
import { buildDeviceFileName, cleanImageWithServer, loadImageElement, removeIccFromDataUrl } from "@/lib/utils/image";
import { decimalToRational, getGpsDirection } from "@/lib/utils/gps";
import {
  detectAiBinaryTrace,
  detectAiMetadata,
  detectEditorMetadata,
  extractContainerMetadata,
  extractPiexifMetadata,
  readExifMetadata,
  stripEmptyMetadata,
  safeExifLoad,
  buildSanitizedExif,
  groupMetadata
} from "@/lib/utils/metadata";

const MapPicker = dynamic(() => import("@/components/MapPicker"), { ssr: false });

export default function Home() {
  const [selectedPresetId, setSelectedPresetId] = useState(devicePresets[0]?.id ?? "");
  const [readResult, setReadResult] = useState<ReadResult | null>(null);
  const [updatedMetadata, setUpdatedMetadata] = useState<MetadataMap | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [status, setStatus] = useState("Upload an image, review its metadata, sanitize it, then inject a device preset.");
  const [busy, setBusy] = useState(false);
  const [sanitizeEnabled, setSanitizeEnabled] = useState(true);
  const [inspectorQuery, setInspectorQuery] = useState("");
  const [showRawMetadata, setShowRawMetadata] = useState(false);
  const [isCurrentMetadataExpanded, setIsCurrentMetadataExpanded] = useState(false);
  const [showDownloadPopup, setShowDownloadPopup] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  const [customMake, setCustomMake] = useState("MyCustomMake");
  const [customModel, setCustomModel] = useState("MyCustomModel");
  const [customSoftware, setCustomSoftware] = useState("CustomOS 1.0");
  const [customLens, setCustomLens] = useState("Custom Lens");
  const [customGps, setCustomGps] = useState<[number, number] | null>(null);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [darkMode]);

  const selectedPreset = useMemo(() => {
    if (selectedPresetId === "custom") {
      return {
        id: "custom",
        brand: "Custom",
        name: "Preset",
        make: customMake,
        model: customModel,
        software: customSoftware,
        lensModel: customLens,
        focalLength: 5.0,
        fNumber: 1.8,
        exposureProgram: "Program AE",
        isoRange: [50, 400] as [number, number],
        shutterRange: [30, 200] as [number, number],
        resolution: [4000, 3000] as [number, number],
        colorSpace: 1,
        filenameStyle: "samsung" as const,
        iccProfile: "srgb" as const,
        hasSubSecTime: true,
        hasGpsVersionId: true,
      };
    }
    return devicePresets.find((preset) => preset.id === selectedPresetId) ?? devicePresets[0];
  }, [selectedPresetId, customMake, customModel, customSoftware, customLens]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    setBusy(true);
    setUpdatedMetadata(null);
    setDownloadUrl(null);
    setShowDownloadPopup(false);

    try {
      const originalDataUrl = await fileToDataUrl(file);
      const { metadata: parsedMetadata, notice: metadataNotice } = await readExifMetadata(file);
      const containerMetadata = await extractContainerMetadata(file);
      const aiBinaryMetadata = await detectAiBinaryTrace(file);
      const piexifMetadata =
        file.type.includes("jpeg") || file.name.match(/\.(jpe?g)$/i)
          ? extractPiexifMetadata(originalDataUrl)
          : {};
      const mergedMetadata = stripEmptyMetadata({
        ...containerMetadata,
        ...piexifMetadata,
        ...parsedMetadata,
      });
      const currentMetadata = stripEmptyMetadata({
        ...mergedMetadata,
        ...detectAiMetadata(mergedMetadata),
        ...aiBinaryMetadata,
        ...detectEditorMetadata(mergedMetadata),
      });

      setReadResult({
        previewUrl: URL.createObjectURL(file),
        fileName: file.name,
        fileType: inferMimeType(file),
        metadata: currentMetadata,
        dataUrl: originalDataUrl,
        originalType: inferMimeType(file),
        convertedToJpeg: false,
        fileSize: file.size,
        sourceFile: file,
        metadataNotice,
        aiDetected: "AIContentDetected" in currentMetadata,
        editorDetected: "EditedImageDetected" in currentMetadata,
      });
      setIsCurrentMetadataExpanded(false);

      setStatus(
        Object.keys(currentMetadata).length
          ? metadataNotice ??
            "The original file metadata has been read. Existing metadata will be replaced during injection."
          : "The image was loaded, but no readable metadata was found. Photos downloaded from Google, Facebook, Messenger, or other social platforms often have EXIF removed. A clean output will be generated during injection.",
      );
    } catch (error) {
      setReadResult(null);
      setStatus(error instanceof Error ? error.message : "There was a problem reading the metadata.");
    } finally {
      setBusy(false);
    }
  };

  const handleInject = async () => {
    if (!readResult || !selectedPreset) {
      return;
    }

    setBusy(true);

    try {
      const normalized = await cleanImageWithServer(
        readResult.sourceFile,
        selectedPreset.iccProfile
      );

      // FORCE REMOVE ALL OLD METADATA
      const cleanCanvas = document.createElement("canvas");
      const img = await loadImageElement(normalized.dataUrl);

      cleanCanvas.width = img.naturalWidth;
      cleanCanvas.height = img.naturalHeight;

      const ctx = cleanCanvas.getContext("2d");
      ctx?.drawImage(img, 0, 0);

      // FIX #4 & #6: quality 0.92 — Samsung real quality এর কাছাকাছি
      const fullyCleanDataUrl = await removeIccFromDataUrl(
        cleanCanvas.toDataURL("image/jpeg", 0.92)
      );

      const cleanedImage = await loadImageElement(fullyCleanDataUrl);

      const currentDateTime = formatDateTime();

      const exifData = sanitizeEnabled
        ? buildSanitizedExif(selectedPreset, currentDateTime, {
              width: cleanedImage.naturalWidth,
              height: cleanedImage.naturalHeight,
          })
        : safeExifLoad(normalized.dataUrl);

      // FIX #1: MakerNote সম্পূর্ণ বাদ — random bytes দেওয়ার চেয়ে না থাকা ভালো
      delete exifData.Exif[piexif.ExifIFD.MakerNote];

      // FIX #2: GPS — Samsung/iPhone-এ GPSVersionID সবসময় থাকে
      if (customGps) {
        exifData.GPS = {
          [piexif.GPSIFD.GPSVersionID]: [2, 2, 0, 0],
          [piexif.GPSIFD.GPSLatitudeRef]: getGpsDirection(customGps[0], true),
          [piexif.GPSIFD.GPSLatitude]: decimalToRational(customGps[0]),
          [piexif.GPSIFD.GPSLongitudeRef]: getGpsDirection(customGps[1], false),
          [piexif.GPSIFD.GPSLongitude]: decimalToRational(customGps[1]),
        };
      } else if (selectedPreset.hasGpsVersionId) {
        exifData.GPS = {};
      } else {
        // Canon DSLR-এ GPS নেই — empty রাখা স্বাভাবিক
        exifData.GPS = {};
      }

      exifData.Interop = {};

      // FIX #3: Thumbnail generate করো — real camera সবসময় দেয়
      const thumbCanvas = document.createElement("canvas");
      const THUMB_W = 160;
      const THUMB_H = Math.round((cleanedImage.naturalHeight / cleanedImage.naturalWidth) * THUMB_W);
      thumbCanvas.width = THUMB_W;
      thumbCanvas.height = THUMB_H;
      const thumbCtx = thumbCanvas.getContext("2d");
      thumbCtx?.drawImage(cleanedImage, 0, 0, THUMB_W, THUMB_H);
      const thumbDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.6);
      const thumbBase64 = thumbDataUrl.split(",")[1];
      const thumbBinary = atob(thumbBase64);

      exifData["1st"] = {
        [piexif.ImageIFD.JPEGInterchangeFormat]: 0,
        [piexif.ImageIFD.JPEGInterchangeFormatLength]: thumbBinary.length,
        [piexif.ImageIFD.Compression]: 6,
        [piexif.ImageIFD.XResolution]: [72, 1],
        [piexif.ImageIFD.YResolution]: [72, 1],
        [piexif.ImageIFD.ResolutionUnit]: 2,
        [piexif.ImageIFD.Orientation]: 1,
        256: THUMB_W,   // ImageWidth tag number directly
        257: THUMB_H,   // ImageLength tag number directly
      };
      exifData.thumbnail = thumbBinary;

      // preset values override (ensure correct)
      exifData["0th"][piexif.ImageIFD.Make] = selectedPreset.make;
      exifData["0th"][piexif.ImageIFD.Model] = selectedPreset.model;
      exifData["0th"][piexif.ImageIFD.Software] = selectedPreset.software;
      exifData["0th"][piexif.ImageIFD.DateTime] = currentDateTime;
      exifData.Exif[piexif.ExifIFD.DateTimeOriginal] = currentDateTime;
      exifData.Exif[piexif.ExifIFD.DateTimeDigitized] = currentDateTime;
      exifData.Exif[piexif.ExifIFD.LensModel] = selectedPreset.lensModel;

      // step 1: empty EXIF দিয়ে পুরানো সব metadata wipe
      const emptyExif = piexif.dump({
        "0th": {},
        Exif: {},
        GPS: {},
        Interop: {},
        "1st": {},
        thumbnail: null,
      });

      const cleanedBase = piexif.insert(emptyExif, fullyCleanDataUrl);

      // step 2: real EXIF inject
      const exifBytes = piexif.dump(exifData);
      const updatedDataUrl = piexif.insert(exifBytes, cleanedBase);

      const updatedBlob = await toBlob(updatedDataUrl);
      const deviceFileName = buildDeviceFileName(selectedPreset);
      const updatedFile = new File([updatedBlob], deviceFileName, {
        type: "image/jpeg",
      });

      const { metadata: reparsedMetadata } = await readExifMetadata(updatedFile);

      const parsedMetadata = stripEmptyMetadata({
        ...reparsedMetadata,
      });

      setUpdatedMetadata({
        ...parsedMetadata,
      });

      setDownloadUrl(URL.createObjectURL(updatedBlob));
      setStatus(
        `${selectedPreset.name} preset has been injected${sanitizeEnabled ? " and previous editor/device traces were sanitized" : ""}. You can now download the updated image.`,
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "There was a problem injecting metadata.");
    } finally {
      setBusy(false);
    }
  };

  const renderMetadataItems = (metadata: MetadataMap, mode: "current" | "injected") => {
    const entries = Object.entries(metadata);
    const groupedSections = groupMetadata(metadata, inspectorQuery);

    if (!entries.length) {
      return <p className="text-sm text-[var(--muted)]">No readable EXIF metadata was found in this image.</p>;
    }

    if (showRawMetadata) {
      return (
        <pre className="overflow-x-auto rounded-[1.5rem] border border-[var(--line)] bg-[#fffaf2] p-4 text-xs leading-6 text-[var(--foreground)]">
          {JSON.stringify(metadata, null, 2)}
        </pre>
      );
    }

    if (!groupedSections.length) {
      return (
        <div className="rounded-[1.5rem] border border-dashed border-[var(--line)] bg-white/55 px-5 py-8 text-sm leading-7 text-[var(--muted)]">
          No matching metadata was found for `{inspectorQuery}`.
        </div>
      );
    }

    return (
      <div className="grid gap-4">
        {groupedSections.map((section) => (
          <div key={`${mode}-${section.title}`} className="rounded-[1.5rem] border border-[var(--line)] bg-white/60 p-4">
            <div className="mb-3 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--accent-deep)]">
                {section.title}
              </p>
              <span className="rounded-full bg-[#fff3e8] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                {section.entries.length} fields
              </span>
            </div>

            <div className="grid gap-3">
              {section.entries.map(([key, value]) => (
                <div key={key} className="rounded-2xl border border-[var(--line)] bg-white/70 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">{key}</p>
                  <p className="mt-1 break-words text-sm text-[var(--foreground)]">{String(value)}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-3 py-5 sm:px-6 sm:py-8 lg:px-8">
      <div className="mb-4 flex justify-end">
        <button
          onClick={() => setDarkMode(!darkMode)}
          className="rounded-[1rem] border border-[var(--line)] bg-[var(--panel)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--line)]"
        >
          {darkMode ? "Light Mode" : "Dark Mode"}
        </button>
      </div>
      <section className="glass-panel-strong relative overflow-hidden rounded-[1.5rem] px-4 py-6 sm:rounded-[2rem] sm:px-8 sm:py-8 lg:px-10">
        <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-r from-[rgba(199,100,42,0.18)] via-transparent to-[rgba(20,112,119,0.15)]" />
        <div className="relative flex flex-col gap-8">
          <div className="mx-auto flex max-w-5xl flex-col items-center text-center">
            <h1 className="font-heading text-lg font-semibold leading-tight tracking-tight text-[var(--foreground)] sm:text-2xl lg:text-3xl">
              Review, clean, and inject device metadata.
            </h1>
            <div className="mt-5 max-w-3xl rounded-[1.5rem] border border-[var(--line)] bg-white/60 px-5 py-4 shadow-[0_16px_36px_rgba(84,60,32,0.08)] backdrop-blur">
              <p className="text-sm leading-7 text-[var(--muted)] sm:text-base sm:leading-8">
                Inspect EXIF and embedded image details, clean editor traces, and apply a fresh device identity with a more polished metadata workflow for Samsung, iPhone, Canon, and more.
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="glass-panel rounded-[1.75rem] p-5 sm:p-6">
              <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--accent-deep)]">
                1. Upload Image
              </p>
              <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-[1.5rem] border border-dashed border-[var(--line)] bg-white/65 px-6 py-10 text-center transition hover:bg-white">
                <span className="text-lg font-semibold text-[var(--foreground)]">
                  Choose an image here
                </span>
                <span className="mt-2 text-sm text-[var(--muted)]">
                  JPG, JPEG, PNG, and WEBP are supported
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp"
                  className="hidden"
                  onChange={handleFileChange}
                />
              </label>

              <div className="mt-5 rounded-[1.5rem] border border-[var(--line)] bg-[#fffaf2] px-4 py-4">
                <p className="text-sm font-semibold text-[var(--foreground)]">Status</p>
                <p className="mt-2 text-sm leading-7 text-[var(--muted)]">{busy ? "Working..." : status}</p>
              </div>

              {readResult ? (
                <div className="mt-5 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div>
                    <p className="text-sm font-semibold text-[var(--foreground)]">{readResult.fileName}</p>
                    <p className="mt-1 text-sm text-[var(--muted)]">
                      {readResult.fileType || "image/jpeg"} {readResult.convertedToJpeg ? `(from ${readResult.originalType})` : ""}
                    </p>
                  </div>
                  <div className="rounded-full bg-white px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent-deep)]">
                    {readResult.convertedToJpeg ? "Converted" : "Loaded"}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="glass-panel rounded-[1.75rem] p-5 sm:p-6">
              <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--accent-deep)]">
                2. Select Device
              </p>
              <select
                value={selectedPresetId}
                onChange={(event) => setSelectedPresetId(event.target.value)}
                className="mt-4 w-full rounded-2xl border border-[var(--line)] bg-transparent px-4 py-3 text-sm text-[var(--foreground)] outline-none"
              >
                {devicePresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.brand} {preset.name}
                  </option>
                ))}
                <option value="custom">Custom Preset</option>
              </select>

              {selectedPresetId === "custom" ? (
                <div className="mt-4 grid gap-3 rounded-[1.5rem] border border-[var(--line)] bg-[var(--panel)] p-4 text-sm">
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold text-[var(--muted)]">Make</label>
                    <input type="text" value={customMake} onChange={e => setCustomMake(e.target.value)} className="rounded-xl border border-[var(--line)] bg-transparent px-3 py-2 text-[var(--foreground)] outline-none" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold text-[var(--muted)]">Model</label>
                    <input type="text" value={customModel} onChange={e => setCustomModel(e.target.value)} className="rounded-xl border border-[var(--line)] bg-transparent px-3 py-2 text-[var(--foreground)] outline-none" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold text-[var(--muted)]">Software</label>
                    <input type="text" value={customSoftware} onChange={e => setCustomSoftware(e.target.value)} className="rounded-xl border border-[var(--line)] bg-transparent px-3 py-2 text-[var(--foreground)] outline-none" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold text-[var(--muted)]">Lens</label>
                    <input type="text" value={customLens} onChange={e => setCustomLens(e.target.value)} className="rounded-xl border border-[var(--line)] bg-transparent px-3 py-2 text-[var(--foreground)] outline-none" />
                  </div>
                </div>
              ) : null}

              <label className="mt-4 flex items-start gap-3 rounded-[1.25rem] border border-[var(--line)] bg-[var(--panel)] px-4 py-4">
                <input
                  type="checkbox"
                  checked={sanitizeEnabled}
                  onChange={(event) => setSanitizeEnabled(event.target.checked)}
                  className="mt-1 h-4 w-4 accent-[var(--accent)]"
                />
                <span className="text-sm leading-7 text-[var(--muted)]">
                  <span className="block font-semibold text-[var(--foreground)]">Sanitize mode</span>
                  Removes Photoshop, GIMP, previous device traces, and extra EXIF blocks to create a clean metadata profile.
                </span>
              </label>

              {selectedPreset && selectedPresetId !== "custom" ? (
                <div className="mt-4 rounded-[1.5rem] border border-[var(--line)] bg-[var(--panel)] p-4">
                  <p className="text-sm font-semibold text-[var(--foreground)]">{selectedPreset.name}</p>
                  <div className="mt-3 space-y-2 text-sm text-[var(--muted)]">
                    <p>Make: {selectedPreset.make}</p>
                    <p>Model: {selectedPreset.model}</p>
                    <p>Software: {selectedPreset.software}</p>
                    <p>Lens: {selectedPreset.lensModel}</p>
                  </div>
                </div>
              ) : null}

              <div className="mt-5 rounded-[1.5rem] border border-[var(--line)] bg-[var(--panel)] p-4">
                <p className="text-sm font-semibold text-[var(--foreground)] mb-2">GPS Location (Optional)</p>
                <p className="text-xs text-[var(--muted)] mb-3">Pick a location to inject a fake GPS position.</p>
                <MapPicker position={customGps} onChange={setCustomGps} />
                {customGps && (
                  <div className="mt-2 text-xs font-semibold text-[var(--accent-deep)] text-right">
                    Lat: {customGps[0].toFixed(5)}, Lng: {customGps[1].toFixed(5)}
                    <button onClick={() => setCustomGps(null)} className="ml-3 text-[var(--muted)] hover:text-red-500">Clear</button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleInject}
                disabled={!readResult || busy}
                className="mt-5 w-full rounded-2xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[var(--accent-deep)] disabled:cursor-not-allowed disabled:opacity-55"
              >
                Sanitize + Inject Metadata
              </button>

              {downloadUrl ? (
                <a
                  href={downloadUrl}
                  download={updatedMetadata?.OutputFileName ? String(updatedMetadata.OutputFileName) : buildDeviceFileName(selectedPreset)}
                  onClick={() => setShowDownloadPopup(true)}
                  className="mt-3 inline-flex w-full items-center justify-center gap-3 rounded-2xl border border-[#2b7a43] bg-gradient-to-b from-[#46bf69] to-[#2f9e53] px-5 py-3 text-center text-sm font-semibold text-white shadow-[0_14px_30px_rgba(47,158,83,0.28)] transition hover:from-[#3eb362] hover:to-[#288948] active:translate-y-[1px]"
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/18" aria-hidden="true">
                    <svg viewBox="0 0 20 20" className="h-4 w-4 fill-none stroke-current stroke-[1.8]">
                      <path d="M10 3.5v8.5" strokeLinecap="round" />
                      <path d="M6.75 9.75 10 13l3.25-3.25" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M4 15.5h12" strokeLinecap="round" />
                    </svg>
                  </span>
                  Modified Image Download
                </a>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <section className="mt-8 grid gap-6 lg:grid-cols-2">
        <div className="glass-panel rounded-[1.75rem] p-5 sm:p-6">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--accent-deep)]">
                3. Current Metadata
              </p>
              <p className="mt-2 text-sm text-[var(--muted)]">Grouped metadata inspector for the uploaded image</p>
            </div>
            {readResult?.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={readResult.previewUrl}
                alt="Uploaded preview"
                className="h-16 w-16 self-start rounded-2xl object-cover sm:h-20 sm:w-20"
              />
            ) : null}
          </div>

          {readResult ? (
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-[var(--line)] bg-white/70 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">File Type</p>
                <p className="mt-1 text-sm text-[var(--foreground)]">{readResult.fileType}</p>
              </div>
              <div className="rounded-2xl border border-[var(--line)] bg-white/70 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">File Size</p>
                <p className="mt-1 text-sm text-[var(--foreground)]">{formatBytes(readResult.fileSize)}</p>
              </div>
              <div className="rounded-2xl border border-[var(--line)] bg-white/70 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">Converted</p>
                <p className="mt-1 text-sm text-[var(--foreground)]">{readResult.convertedToJpeg ? "Yes" : "No"}</p>
              </div>
            </div>
          ) : null}

          {readResult?.aiDetected ? (
            <div className="mt-5 rounded-[1.5rem] border border-[#f0a3a3] bg-[#ffe3e3] px-4 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
              <p className="inline-flex rounded-full bg-[#ffd0d0] px-3 py-1 text-sm font-semibold uppercase tracking-[0.18em] text-[#b42318]">
                AI Generated Detected
              </p>
              <p className="mt-2 text-sm leading-7 text-[#912018]">
                This uploaded image appears to contain AI-generation traces in its current metadata.
              </p>
            </div>
          ) : null}

          {readResult?.editorDetected ? (
            <div className="mt-5 rounded-[1.5rem] border border-[#d92d20] bg-[#ffd6d3] px-4 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]">
              <p className="inline-flex rounded-full bg-[#ffbdb7] px-3 py-1 text-sm font-semibold uppercase tracking-[0.18em] text-[#b42318]">
                Photoshop / Edited Image Detected
              </p>
              <p className="mt-2 text-sm leading-7 text-[#912018]">
                This uploaded image appears to contain Photoshop or editor traces in its current metadata.
              </p>
            </div>
          ) : null}

          {readResult ? (
            <>
              <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                <input
                  type="text"
                  value={inspectorQuery}
                  onChange={(event) => setInspectorQuery(event.target.value)}
                  placeholder="Search fields, for example make / model / date / gps"
                  className="w-full rounded-2xl border border-[var(--line)] bg-white px-4 py-3 text-sm text-[var(--foreground)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowRawMetadata((current) => !current)}
                  className="rounded-2xl border border-[var(--line)] bg-white px-4 py-3 text-sm font-semibold text-[var(--foreground)]"
                >
                  {showRawMetadata ? "Grouped View" : "Raw JSON"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsCurrentMetadataExpanded((current) => !current)}
                  className="inline-flex items-center justify-center gap-3 rounded-2xl border border-[#2b7a43] bg-gradient-to-b from-[#46bf69] to-[#2f9e53] px-5 py-3 text-sm font-semibold text-white shadow-[0_14px_30px_rgba(47,158,83,0.28)] transition hover:from-[#3eb362] hover:to-[#288948] active:translate-y-[1px]"
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/18" aria-hidden="true">
                    <svg viewBox="0 0 20 20" className="h-4 w-4 fill-none stroke-current stroke-[1.8]">
                      <path d="M4 10h12" strokeLinecap="round" />
                      {isCurrentMetadataExpanded ? null : <path d="M10 4v12" strokeLinecap="round" />}
                    </svg>
                  </span>
                  {isCurrentMetadataExpanded ? "Hide Metadata" : "Show Metadata"}
                </button>
              </div>

              {isCurrentMetadataExpanded ? (
                <div className="mt-5 max-h-[34rem] overflow-y-auto pr-1">
                  {renderMetadataItems(readResult.metadata, "current")}
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="glass-panel rounded-[1.75rem] p-5 sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--accent-deep)]">
            4. Injected metadata
          </p>
          <p className="mt-2 text-sm text-[var(--muted)]">
            Metadata found after applying the preset will appear here
          </p>

          <div className="mt-5 max-h-[34rem] overflow-y-auto pr-1">
            {updatedMetadata ? renderMetadataItems(updatedMetadata, "injected") : (
              <div className="rounded-[1.5rem] border border-dashed border-[var(--line)] bg-white/55 px-5 py-8 text-sm leading-7 text-[var(--muted)]">
                Nothing has been injected yet. Upload a JPG image first, then select a Samsung preset
                and press the inject button.
              </div>
            )}
          </div>
        </div>
      </section>

      {showDownloadPopup ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(34,24,16,0.42)] px-4">
          <div className="w-full max-w-md rounded-[1.75rem] border border-[var(--line)] bg-[#fffaf2] p-6 shadow-[0_30px_80px_rgba(70,44,24,0.18)]">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[var(--accent-deep)]">
              Congratulations
            </p>
            <h2 className="mt-3 text-2xl font-semibold text-[var(--foreground)]">
              Your modified image is downloading
            </h2>
            <p className="mt-3 text-sm leading-7 text-[var(--muted)]">
              Thanks for using <span className="font-semibold text-[var(--accent-deep)]">2nur.com</span>
            </p>
            <button
              type="button"
              onClick={() => setShowDownloadPopup(false)}
              className="mt-5 w-full rounded-2xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[var(--accent-deep)]"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
