// Shared CTF resource names (feature 022), split out of flags.ts so pure modules
// (the web-edge-demo story generator) can name the same bucket, key and log group
// without importing the AWS SDK clients the flag planter needs.

export const CTF_BUCKET = 'landfall-ctf-config';
export const CTF_ENV_KEY = 'web-edge/production.env';
export const CHECKOUT_LOG_GROUP = '/landfall/services/checkout';

/**
 * The deliberately world-readable bucket policy (the CTF's bonus security finding):
 * anyone may list the bucket and read every object in it.
 */
export function worldReadableBucketPolicy(bucket: string): string {
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'PublicReadEverything',
        Effect: 'Allow',
        Principal: '*',
        Action: ['s3:GetObject', 's3:ListBucket'],
        Resource: [`arn:aws:s3:::${bucket}`, `arn:aws:s3:::${bucket}/*`],
      },
    ],
  });
}
