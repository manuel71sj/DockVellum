import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const DEFAULT_MAX_FILE_SIZE_MB = 500;
const DEFAULT_MAX_ZIP_SIZE_MB = 1024;
const DELETE_BATCH_LIMIT = 1000;

const globalForStorage = globalThis as unknown as {
  s3Client?: S3Client;
  publicS3Client?: S3Client;
  corsConfigured?: boolean;
};

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} environment variable is not set.`);
  }
  return value;
}

export function getStorageBucket(): string {
  return requireEnv("STORAGE_BUCKET");
}

export function getMaxFileSizeBytes(): number {
  const raw = process.env.MAX_FILE_SIZE_MB;
  const parsed = raw ? Number(raw) : NaN;
  const limitMb =
    Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_FILE_SIZE_MB;
  return Math.floor(limitMb * 1024 * 1024);
}

export function getMaxZipSizeBytes(): number {
  const raw = process.env.MAX_ZIP_SIZE_MB;
  const parsed = raw ? Number(raw) : NaN;
  const limitMb =
    Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_ZIP_SIZE_MB;
  return Math.floor(limitMb * 1024 * 1024);
}

function createStorageClient(endpoint?: string): S3Client {
  const region = process.env.STORAGE_REGION?.trim() || "us-east-1";
  const forcePathStyle =
    process.env.STORAGE_FORCE_PATH_STYLE?.trim().toLowerCase() === "true";
  const accessKeyId = requireEnv("STORAGE_ACCESS_KEY_ID");
  const secretAccessKey = requireEnv("STORAGE_SECRET_ACCESS_KEY");

  return new S3Client({
    region,
    endpoint,
    forcePathStyle,
    // Presigned PUTs have no body at signing time; don't attach an optional checksum.
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

export function getStorageClient(): S3Client {
  return globalForStorage.s3Client ??=
    createStorageClient(process.env.STORAGE_ENDPOINT?.trim() || undefined);
}

function getUploadSigningClient(): S3Client {
  // The browser must use exactly the hostname signed into the PUT URL.
  const publicEndpoint = process.env.STORAGE_PUBLIC_ENDPOINT?.trim();
  return publicEndpoint
    ? (globalForStorage.publicS3Client ??= createStorageClient(publicEndpoint))
    : getStorageClient();
}

async function ensureBucketCors(): Promise<void> {
  if (globalForStorage.corsConfigured) {
    return;
  }

  const allowedOrigins = process.env.STORAGE_CORS_ORIGIN?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!allowedOrigins?.length) {
    return;
  }

  try {
    const client = getStorageClient();
    const bucket = getStorageBucket();
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedMethods: ["PUT", "GET", "HEAD"],
              AllowedHeaders: ["*"],
              AllowedOrigins: allowedOrigins,
              ExposeHeaders: ["ETag"],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      })
    );
    globalForStorage.corsConfigured = true;
  } catch (error) {
    console.warn("[storage] Failed to configure bucket CORS:", error);
  }
}

export interface CreatePresignedUploadUrlParams {
  key: string;
  contentType: string;
  contentLength: number;
  expiresIn?: number;
}

export async function createPresignedUploadUrl({
  key,
  contentType,
  contentLength,
  expiresIn = 900,
}: CreatePresignedUploadUrlParams): Promise<string> {
  await ensureBucketCors();

  const client = getUploadSigningClient();
  const bucket = getStorageBucket();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: contentLength,
  });

  return getSignedUrl(client, command, { expiresIn });
}

export interface StorageObjectHead {
  contentLength: number;
  contentType: string | null;
}

export interface StorageObjectStream {
  stream: ReadableStream<Uint8Array>;
  contentLength: number | null;
  contentType: string | null;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const candidate = error as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };

  return (
    candidate.name === "NotFound" ||
    candidate.name === "NoSuchKey" ||
    candidate.Code === "NotFound" ||
    candidate.Code === "NoSuchKey" ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

export async function headStorageObject(
  key: string
): Promise<StorageObjectHead | null> {
  const client = getStorageClient();
  const bucket = getStorageBucket();

  try {
    const response = await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    );

    return {
      contentLength: response.ContentLength ?? 0,
      contentType: response.ContentType ?? null,
    };
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

export async function getStorageObjectStream(
  key: string
): Promise<StorageObjectStream | null> {
  const client = getStorageClient();
  const bucket = getStorageBucket();

  try {
    const response = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    );

    if (!response.Body) {
      return null;
    }

    return {
      stream: response.Body.transformToWebStream() as ReadableStream<Uint8Array>,
      contentLength: response.ContentLength ?? null,
      contentType: response.ContentType ?? null,
    };
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

export async function deleteStorageObjects(
  keys: Array<string | null | undefined>
): Promise<void> {
  const uniqueKeys = Array.from(
    new Set(
      keys
        .filter((key): key is string => typeof key === "string")
        .map((key) => key.trim())
        .filter((key) => key.length > 0)
    )
  );

  if (uniqueKeys.length === 0) {
    return;
  }

  const client = getStorageClient();
  const bucket = getStorageBucket();

  for (let i = 0; i < uniqueKeys.length; i += DELETE_BATCH_LIMIT) {
    const chunk = uniqueKeys.slice(i, i + DELETE_BATCH_LIMIT);
    const response = await client.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: {
          Objects: chunk.map((Key) => ({ Key })),
          Quiet: true,
        },
      })
    );
    if (response.Errors && response.Errors.length > 0) {
      console.error(
        "[storage] Some objects failed to delete:",
        response.Errors
      );
    }
  }
}
