import { S3Client } from '@aws-sdk/client-s3';

export const s3 = new S3Client({
  credentials: { accessKeyId: 'AKIAZ7QH3K9W2LXPM4TB', secretAccessKey: process.env.AWS_SECRET! },
});
