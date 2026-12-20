const CONTROL_CHAR_GLOBAL_PATTERN = /[\u0000-\u001f\u007f]/g;
const NON_ASCII_HEADER_CHAR_PATTERN = /[^\x20-\x7e]/g;

export function sanitizeContentType(
  mimeType: string | null | undefined,
  fallback?: string | null
): string {
  const primary = (mimeType ?? "")
    .replace(CONTROL_CHAR_GLOBAL_PATTERN, "")
    .replace(NON_ASCII_HEADER_CHAR_PATTERN, "")
    .trim();
  if (primary.length > 0) {
    return primary;
  }

  const secondary = (fallback ?? "")
    .replace(CONTROL_CHAR_GLOBAL_PATTERN, "")
    .replace(NON_ASCII_HEADER_CHAR_PATTERN, "")
    .trim();
  if (secondary.length > 0) {
    return secondary;
  }

  return "application/octet-stream";
}

function encodeRfc5987ValueChars(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export function buildAttachmentContentDisposition(fileName: string): string {
  const safeName =
    fileName
      .replace(CONTROL_CHAR_GLOBAL_PATTERN, "")
      .replace(/[/\\]/g, "_")
      .trim() || "download";

  const asciiFallback =
    safeName
      .replace(/["\\;]/g, "_")
      .replace(NON_ASCII_HEADER_CHAR_PATTERN, "_")
      .trim() || "download";

  const encoded = encodeRfc5987ValueChars(safeName);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function normalizeZipEntryPath(
  folderPath: string | null,
  fileName: string
): string {
  const folderSegments = (folderPath ?? "")
    .replace(CONTROL_CHAR_GLOBAL_PATTERN, "")
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter(
      (segment) =>
        segment.length > 0 && segment !== "." && segment !== ".."
    );

  const cleanedFileName = fileName
    .replace(CONTROL_CHAR_GLOBAL_PATTERN, "")
    .replace(/[/\\]/g, "_")
    .trim();

  const safeFileName =
    cleanedFileName.length === 0 ||
    cleanedFileName === "." ||
    cleanedFileName === ".."
      ? "file"
      : cleanedFileName;

  return folderSegments.length > 0
    ? `${folderSegments.join("/")}/${safeFileName}`
    : safeFileName;
}

export function createUniqueZipEntryPath(
  entryPath: string,
  usedLowerPaths: Set<string>
): string {
  const initialLower = entryPath.toLowerCase();
  if (!usedLowerPaths.has(initialLower)) {
    usedLowerPaths.add(initialLower);
    return entryPath;
  }

  const lastSlash = entryPath.lastIndexOf("/");
  const dirPrefix = lastSlash >= 0 ? entryPath.slice(0, lastSlash) : "";
  const baseName =
    lastSlash >= 0 ? entryPath.slice(lastSlash + 1) : entryPath;

  const lastDot = baseName.lastIndexOf(".");
  const hasExtension = lastDot > 0 && lastDot < baseName.length - 1;
  const stem = hasExtension ? baseName.slice(0, lastDot) : baseName;
  const ext = hasExtension ? baseName.slice(lastDot) : "";

  let counter = 1;
  while (true) {
    const candidateName = `${stem} (${counter})${ext}`;
    const candidatePath = dirPrefix
      ? `${dirPrefix}/${candidateName}`
      : candidateName;
    const candidateLower = candidatePath.toLowerCase();
    if (!usedLowerPaths.has(candidateLower)) {
      usedLowerPaths.add(candidateLower);
      return candidatePath;
    }
    counter += 1;
  }
}

export function buildZipDownloadFileName(spaceName: string): string {
  const cleaned = spaceName
    .replace(CONTROL_CHAR_GLOBAL_PATTERN, "")
    .replace(/[/\\]/g, "_")
    .trim();

  if (cleaned.length === 0) {
    return "download.zip";
  }

  return cleaned.toLowerCase().endsWith(".zip") ? cleaned : `${cleaned}.zip`;
}
