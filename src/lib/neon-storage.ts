import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';

export const getNeonS3Client = () => {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || 'us-east-2';
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error('Neon Object Storage environment variables (AWS_*) are not fully configured.');
  }

  return new S3Client({
    region,
    endpoint,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    forcePathStyle: true,
  });
};

export const DEFAULT_BUCKET = 'assets';

export async function checkStorageHealth() {
  try {
    const s3 = getNeonS3Client();
    const start = Date.now();

    // Verify bucket access
    await s3.send(new HeadBucketCommand({ Bucket: DEFAULT_BUCKET }));

    // List objects in bucket
    const listRes = await s3.send(
      new ListObjectsV2Command({
        Bucket: DEFAULT_BUCKET,
        MaxKeys: 10,
      })
    );

    const latencyMs = Date.now() - start;

    return {
      status: 'healthy' as const,
      latencyMs,
      bucket: DEFAULT_BUCKET,
      objectCount: listRes.KeyCount || 0,
      endpoint: process.env.AWS_ENDPOINT_URL_S3,
      region: process.env.AWS_REGION,
    };
  } catch (error) {
    return {
      status: 'error' as const,
      bucket: DEFAULT_BUCKET,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function uploadToNeonStorage(
  key: string,
  body: Buffer | Uint8Array | string,
  contentType: string = 'application/octet-stream',
  metadata?: Record<string, string>
) {
  const s3 = getNeonS3Client();
  const command = new PutObjectCommand({
    Bucket: DEFAULT_BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
    Metadata: metadata,
  });

  const res = await s3.send(command);
  const publicUrl = `${process.env.AWS_ENDPOINT_URL_S3}/${DEFAULT_BUCKET}/${key}`;

  return {
    etag: res.ETag,
    key,
    bucket: DEFAULT_BUCKET,
    url: publicUrl,
  };
}

export async function getFromNeonStorage(key: string) {
  const s3 = getNeonS3Client();
  const command = new GetObjectCommand({
    Bucket: DEFAULT_BUCKET,
    Key: key,
  });

  const res = await s3.send(command);
  const bytes = await res.Body?.transformToByteArray();
  return {
    contentType: res.ContentType,
    contentLength: res.ContentLength,
    bytes,
    metadata: res.Metadata,
  };
}

