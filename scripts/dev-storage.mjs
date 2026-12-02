// Prepares the LOCAL asset bucket (the `storage` service in docker-compose.yml):
// creates it if missing and allows the browser's direct uploads to it.
//
//   docker compose up -d storage && node scripts/dev-storage.mjs
//
// It refuses to touch anything but a localhost endpoint: development must never
// use the production R2 bucket (docs/CHANGELOG.md, 2026-12-02).

import fs from "node:fs";

import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  S3Client,
} from "@aws-sdk/client-s3";

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, "")];
      }),
  );
}

const env = { ...readEnvFile(".env.local"), ...process.env };
const endpoint = env.R2_ENDPOINT;
const bucket = env.R2_BUCKET;

if (!endpoint || !bucket) {
  console.error("R2_ENDPOINT and R2_BUCKET must be set (see .env.example).");
  process.exit(1);
}

const host = new URL(endpoint).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  console.error(`Refusing: R2_ENDPOINT points at ${host}, not a local bucket.`);
  process.exit(1);
}

const s3 = new S3Client({
  region: "auto",
  endpoint,
  forcePathStyle: true,
  credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
});

try {
  await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  console.log(`Bucket ${bucket} exists.`);
} catch {
  await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  console.log(`Created bucket ${bucket}.`);
}

const origin = env.NEXTAUTH_URL ? new URL(env.NEXTAUTH_URL).origin : "http://localhost:3000";
try {
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: [origin],
            AllowedMethods: ["PUT", "GET", "HEAD"],
            AllowedHeaders: ["*"],
            ExposeHeaders: ["ETag"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
  console.log(`Allowed browser uploads from ${origin}.`);
} catch (error) {
  console.warn(`Could not set CORS (${error.name}); direct browser uploads may fail.`);
}
