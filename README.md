# picgo-plugin-hash-deduplication

**English** | [简体中文](./README.zh-CN.md)

A production-ready **PicGo uploader plugin** with **SHA-256 content-based, cross-device deduplication** for **GitHub**, **Aliyun OSS**, and **Tencent Cloud COS**.

Before uploading an image, the plugin computes the SHA-256 hash directly from the raw image binary, looks up a shared remote hash index stored in your repository or object storage bucket (`.picgo/index.json`), verifies that the referenced image still exists, and reuses the existing URL instead of uploading duplicate files—across different filenames, folders, and computers.

### Registered Uploaders

| Uploader ID | Display Name (PicGo) | Storage Backend | Concurrency Mechanism |
| --- | --- | --- | --- |
| `github-dedup` | `GitHub (SHA-256 Dedup)` | GitHub Repository | GitHub Blob SHA (`409` / `422`) |
| `aliyun-dedup` | `Aliyun OSS (SHA-256 Dedup)` | Aliyun OSS | `x-oss-forbid-overwrite` (`409`) & `If-Match` ETag (`412`) |
| `tcyun-dedup` | `Tencent COS (SHA-256 Dedup)` | Tencent Cloud COS | `If-None-Match: *` (`412`) & `If-Match` ETag (`412`) |

---

## Features

- **True Content-Based Deduplication**: Computes SHA-256 directly from original binary bytes—never from filenames, timestamps, file sizes, or EXIF metadata.
- **Cross-Device Shared Index**: Stores a schema-validated `.picgo/index.json` inside your GitHub repository so all your machines (macOS, Windows, Linux) share the same deduplication index.
- **Optimistic Concurrency & Zero Lost Updates**: Uses GitHub's SHA-based optimistic locking (`409` / `422` conflict detection) with exponential backoff, remote refresh, and atomic re-merge so concurrent uploads from multiple clients never overwrite each other's index entries.
- **Two-Layer Failure Recovery**:
  - If an image uploads successfully but updating `.picgo/index.json` fails, the entry is saved to a local pending-recovery journal and automatically reconciled on the next upload.
  - Cross-device self-healing detects unindexed remote images at the target path by comparing Git Blob SHA-1 metadata (without downloading the image) and repairs the index automatically.
- **Remote Verification & Stale-Entry Repair**: Optionally checks that cached remote paths still exist via lightweight `HEAD` requests (zero image download) and transparently re-uploads & repairs stale entries if an image was deleted manually.
- **Performance Optimized**: Local disk/memory TTL cache + HTTP `ETag` (`If-None-Match` -> `304 Not Modified`) conditional requests, in-batch deduplication, single-commit batch index updates, and automatic Git Blobs API fallback if `.picgo/index.json` exceeds GitHub's 1 MB Contents API limit.
- **Flexible Naming & CDN Support**: Supports `{sha256}.{ext}`, `{sha256}`, original filename (with automatic collision disambiguation), custom templates, and custom CDN URL prefixes (e.g. jsDelivr, Cloudflare, Statically).
- **Internationalization (i18n)**: Built-in English (`en`), Simplified Chinese (`zh-CN`), and Traditional Chinese (`zh-TW`) locales synced automatically with PicGo's active language via `ctx.i18n`.
- **Zero Runtime Dependencies**: Built with strict TypeScript using native Node.js 18+ `fetch`, `crypto`, and `fs/promises`.

---

## Requirements

- **Node.js**: `>= 18.0.0`
- **PicGo-Core**: `>= 1.5.0` (or PicGo Desktop GUI built on PicGo-Core 1.5+)

---

## Installation

### Option 1: Install via PicGo CLI (from npm once published)

```bash
picgo install hash-deduplication
```

### Option 2: Install from Local Source

1. Clone and build this repository:

```bash
git clone <repository-url> picgo-hash-deduplication-plugin
cd picgo-hash-deduplication-plugin
npm install
npm run build
```

2. Install the built plugin into your PicGo plugin directory:

```bash
# Via PicGo CLI:
picgo install /absolute/path/to/picgo-hash-deduplication-plugin

# Or directly into PicGo's config directory (macOS/Linux: ~/.picgo, Windows: %APPDATA%\picgo):
cd ~/.picgo
npm install /absolute/path/to/picgo-hash-deduplication-plugin
```

3. Activate the uploader:

```bash
picgo use uploader
# Select: github-dedup
```

### Option 3: PicGo Desktop GUI

1. Open **PicGo -> Plugin Settings**.
2. Search for `hash-deduplication` (or install from local directory).
3. Go to **PicBeds Settings -> GitHub (SHA-256 Dedup)**, fill in your settings, and click **Set as Default PicBed**.

---

## GitHub Repository Setup

1. Create a GitHub repository for your images (e.g. `username/image-bed`).
2. Initialize it with at least one branch (e.g. `main`, by checking **"Add a README file"** during creation).
3. The plugin will automatically organize files using the following structure:

```text
image-bed/
├── images/
│   ├── 63ef318d96b5d0d0ceba6e04a4e622b1158335cdc67c49e27839132c6f655058.png
│   └── 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.webp
└── .picgo/
    └── index.json
```

> **Note:** Private repositories work for upload and deduplication, but unauthenticated `raw.githubusercontent.com` or public CDN URLs require a **public** repository (or an authenticated proxy/CDN).

---

## Token Permissions

Create a GitHub Personal Access Token (PAT) and **never hardcode it in source code**:

### Recommended: Fine-Grained Personal Access Token

1. Go to **GitHub -> Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens**.
2. Restrict **Repository access** to **Only select repositories** and choose your image repository.
3. Under **Repository permissions**, grant:
   - **Contents**: **Read and write**
   - *(Metadata: Read-only is selected automatically.)*

### Classic Personal Access Token

- For a **public** image repository: `public_repo`
- For a **private** image repository: `repo`

---

## PicGo Configuration

Configure via CLI (`picgo set uploader github-dedup`), PicGo GUI, or directly in `~/.picgo/config.json`:

### Settings Reference

| Setting | Config Key | Description | Required | Default |
| --- | --- | --- | --- | --- |
| **GitHub Token** | `token` | GitHub Personal Access Token with Contents read/write access | Yes | — |
| **Repository Owner** | `owner` | GitHub username or organization name | Yes | — |
| **Repository Name** | `repo` | Target GitHub repository name | Yes | — |
| **Branch** | `branch` | Target Git branch | Yes | `main` |
| **Image Directory** | `imageDir` | Directory path in repo where images are stored | Yes | `images` |
| **Index File Path** | `indexPath` | Remote SHA-256 hash index file path | Yes | `.picgo/index.json` |
| **CDN Prefix** | `cdnPrefix` | Optional custom URL/CDN prefix (supports `{owner}`, `{repo}`, `{branch}`, `{path}`) | No | `""` |
| **Naming Strategy** | `namingStrategy` | `hash-ext` \| `hash` \| `original` \| `template` | Yes | `hash-ext` |
| **Custom Naming Template** | `namingTemplate` | Filename template when `namingStrategy` is `template` | No | `{sha256}.{ext}` |
| **Enable Verification** | `enableVerification` | Verify that existing remote image still exists before reusing URL | Yes | `true` |
| **Retry Count** | `retryCount` | Conflict retry attempts for concurrent index updates (`0`–`20`) | No | `5` |
| **Index Cache TTL** | `cacheTtlSeconds` | Local index cache expiration time in seconds (`0`–`86400`; `0` disables TTL) | No | `60` |

### Example `~/.picgo/config.json` (GitHub, Aliyun OSS, and Tencent COS)

```json
{
  "picBed": {
    "current": "github-dedup",
    "uploader": "github-dedup",
    "github-dedup": {
      "token": "github_pat_xxxxxxxxxxxxxxxxxxxxxxxx",
      "owner": "octocat",
      "repo": "image-bed",
      "branch": "main",
      "imageDir": "images",
      "indexPath": ".picgo/index.json",
      "cdnPrefix": "https://cdn.jsdelivr.net/gh/octocat/image-bed@main",
      "namingStrategy": "hash-ext",
      "enableVerification": true,
      "retryCount": 5,
      "cacheTtlSeconds": 60
    },
    "aliyun-dedup": {
      "accessKeyId": "LTAIxxxxxxxxxxxxxxxx",
      "accessKeySecret": "xxxxxxxxxxxxxxxxxxxxxxxx",
      "bucket": "my-image-bucket",
      "area": "oss-cn-hangzhou",
      "imageDir": "images",
      "indexPath": ".picgo/index.json",
      "cdnPrefix": "https://img.example.com",
      "options": "?x-oss-process=image/format,webp",
      "namingStrategy": "hash-ext",
      "enableVerification": true,
      "retryCount": 5,
      "cacheTtlSeconds": 60
    },
    "tcyun-dedup": {
      "secretId": "AKIDxxxxxxxxxxxxxxxx",
      "secretKey": "xxxxxxxxxxxxxxxxxxxxxxxx",
      "bucket": "my-image-bucket-1250000000",
      "area": "ap-guangzhou",
      "imageDir": "images",
      "indexPath": ".picgo/index.json",
      "cdnPrefix": "https://cos-img.example.com",
      "options": "?imageMogr2/format/webp",
      "namingStrategy": "hash-ext",
      "enableVerification": true,
      "retryCount": 5,
      "cacheTtlSeconds": 60
    }
  },
  "picgoPlugins": {
    "picgo-plugin-hash-deduplication": true
  }
}
```

### Aliyun OSS (`aliyun-dedup`) Additional Settings

| Setting | Config Key | Description | Required |
| --- | --- | --- | --- |
| **AccessKeyId** | `accessKeyId` | Aliyun RAM/OSS AccessKeyId | Yes |
| **AccessKeySecret** | `accessKeySecret` | Aliyun RAM/OSS AccessKeySecret | Yes |
| **Bucket** | `bucket` | Aliyun OSS bucket name | Yes |
| **Region / Area** | `area` | Region code (e.g. `oss-cn-hangzhou`) | Yes |
| **Custom Endpoint** | `endpoint` | Optional custom OSS endpoint | No |
| **URL Suffix / Image Options** | `options` | Optional query suffix (e.g. `?x-oss-process=image/format,webp`) | No |

### Tencent Cloud COS (`tcyun-dedup`) Additional Settings

| Setting | Config Key | Description | Required |
| --- | --- | --- | --- |
| **SecretId** | `secretId` | Tencent Cloud API SecretId | Yes |
| **SecretKey** | `secretKey` | Tencent Cloud API SecretKey | Yes |
| **Bucket** | `bucket` | COS bucket name (e.g. `my-images-1250000000` or `my-images`) | Yes |
| **AppId** | `appId` | Optional AppId (auto-appended to `bucket` if not already suffixed) | No |
| **Region / Area** | `area` | Region code (e.g. `ap-guangzhou`, `ap-shanghai`) | Yes |
| **Custom Endpoint** | `endpoint` | Optional custom COS endpoint | No |
| **URL Suffix / Image Options** | `options` | Optional query suffix (e.g. `?imageMogr2/format/webp`) | No |

---

## Naming Strategy Examples

Suppose an uploaded PNG image named `My Screenshot.png` has SHA-256 `63ef318d96b5d0d0ceba6e04a4e622b1158335cdc67c49e27839132c6f655058`:

| Strategy | Template | Resulting Repo Path |
| --- | --- | --- |
| `hash-ext` *(default)* | — | `images/63ef318d96b5d0d0...058.png` |
| `hash` | — | `images/63ef318d96b5d0d0...058` |
| `original` | — | `images/My_Screenshot.png` |
| `template` | `{year}/{month}/{sha256:16}-{origin}.{ext}` | `images/2026/12/63ef318d96b5d0d0-My_Screenshot.png` |
| `template` | `{shortHash}{extname}` | `images/63ef318d96b5.png` |

### Supported Template Tokens

- `{sha256}` / `{hash}` — Full 64-character lowercase SHA-256 hex digest
- `{sha256:N}` / `{hash:N}` — First `N` characters of SHA-256 (`4`–`64`)
- `{shortHash}` — First 12 characters of SHA-256
- `{origin}` / `{name}` — Sanitized original basename (without extension)
- `{ext}` — File extension without leading dot (e.g. `png`, `webp`)
- `{extname}` — File extension with leading dot (e.g. `.png`)
- `{year}` / `{YYYY}`, `{month}` / `{MM}`, `{day}` / `{DD}`, `{hour}` / `{HH}`, `{minute}` / `{mm}`, `{second}` / `{ss}` (UTC)
- `{timestamp}` — Unix timestamp in milliseconds

### Automatic Filename Collision Avoidance

When using `original` or a custom `template` that does not include the full hash, uploading a **different** image with an already-occupied filename automatically appends a deterministic short hash suffix (e.g. `images/My_Screenshot-a1b2c3d4.png`) instead of overwriting existing files or failing.

---

## Deduplication Mechanism

### 1. Remote Index Schema (`.picgo/index.json`)

```json
{
  "version": 1,
  "images": {
    "63ef318d96b5d0d0ceba6e04a4e622b1158335cdc67c49e27839132c6f655058": {
      "path": "images/63ef318d96b5d0d0ceba6e04a4e622b1158335cdc67c49e27839132c6f655058.png",
      "url": "https://raw.githubusercontent.com/octocat/image-bed/main/images/63ef318d96b5d0d0ceba6e04a4e622b1158335cdc67c49e27839132c6f655058.png",
      "size": 102400,
      "mimeType": "image/png",
      "createdAt": "2026-12-02T00:00:00.000Z"
    }
  }
}
```

### 2. Upload Lifecycle

1. PicGo passes image binaries (`ctx.output`) from its normal transformer (`path` or `base64`) to `github-dedup`.
2. The plugin extracts raw binary bytes and computes `SHA-256` and `Git Blob SHA-1` locally.
3. Any previously queued pending recovery entries are reconciled into `.picgo/index.json`.
4. The remote index is loaded once per batch (from TTL cache or via conditional `ETag` fetch).
5. For each image:
   - **Batch hit**: Identical images in the same batch share the same result immediately.
   - **Index hit**: If `enableVerification` is `true`, a lightweight `HEAD` request verifies the remote file exists (without downloading the image).
     - If valid -> reuses the existing URL and skips uploading.
     - If missing -> logs a warning, re-uploads the image, and repairs the stale index entry.
   - **Index miss**: Uploads the binary to GitHub. If a file already exists at the target path, checks its Git Blob SHA-1 metadata via the Git Trees API:
     - Matching binary -> reuses the existing remote file and self-heals `.picgo/index.json`.
     - Different binary -> disambiguates the filename and uploads cleanly.
6. All newly uploaded/recovered entries in the batch are committed to `.picgo/index.json` in a single atomic optimistic-concurrency update.

---

## Cache Behavior

- **Two-tier cache**: In-memory + atomic disk cache in the OS temporary directory (`<tmpdir>/picgo-plugin-hash-deduplication-cache/`), keyed by a hash of `owner/repo@branch:indexPath`.
- **TTL expiration**: Controlled by `cacheTtlSeconds` (default `60`). Within TTL, lookups avoid redundant index fetches. Set `cacheTtlSeconds: 0` to always check GitHub.
- **ETag revalidation**: When TTL expires, the plugin sends `If-None-Match: <etag>`. If `.picgo/index.json` has not changed on GitHub, GitHub returns `304 Not Modified`, which **does not consume GitHub API rate-limit quota** and transfers zero payload bytes.
- **Cross-device consistency**: Because cache TTL is short and every index write forces a fresh fetch on `409`/`422` conflict, cross-device uploads stay consistent without relying on local caches as a source of truth.

---

## Concurrency Handling

When multiple computers upload at the same time:

1. **Image uploads always commit before index updates**: `.picgo/index.json` never references an image that failed to upload.
2. **SHA-based optimistic locking**: Every index update sends the `sha` of the index version it read (`PUT /repos/{owner}/{repo}/contents/{indexPath}`).
3. **Automatic retry & re-merge**: If another client committed first, GitHub returns `409 Conflict` (or `422 Unprocessable Entity` on simultaneous initial index creation). The plugin backs off with jitter, fetches the latest remote `.picgo/index.json`, merges its entries without overwriting other clients' entries, and retries up to `retryCount` times.
4. **Simultaneous identical uploads**: If Client A and Client B upload the exact same image at the exact same millisecond, Client B detects the already-uploaded identical blob via Git Blob SHA-1 and adopts Client A's canonical index entry without creating duplicates or errors.
5. **Failure recovery journal**: If all index update retries fail after an image uploaded successfully, the plugin persists the uploaded entry in a local recovery journal and throws an actionable `IndexUpdateError` containing the uploaded image URL. The next upload automatically reconciles the pending entry.

---

## Troubleshooting

| Symptom / Error | Cause | Resolution |
| --- | --- | --- |
| `AuthenticationError (401/403)` | Invalid, expired, or under-scoped GitHub token | Regenerate your PAT with **Contents: Read and write** permission for the target repository. |
| `RepositoryNotFoundError` | Incorrect `owner`/`repo` or private repo inaccessible to token | Verify `owner` and `repo` spelling (do not put `owner/repo` inside `repo`) and ensure the token grants access to that repository. |
| `BranchNotFoundError` | Target branch does not exist yet | Create the branch (e.g. initialize `main` with a README) or update `branch` in settings. |
| `CorruptedIndexError` | `.picgo/index.json` contains invalid JSON or failed schema validation | Inspect `.picgo/index.json` on GitHub and fix the syntax/schema error. The plugin intentionally refuses to overwrite corrupted indexes to protect your data. |
| `RateLimitError (403/429)` | GitHub REST API rate limit reached | Wait until the reset timestamp shown in the error message, increase `cacheTtlSeconds`, and ensure you are using an authenticated PAT (5,000 req/hr). |
| `NetworkTimeoutError` | Network disruption or blocked access to `api.github.com` | Check internet connectivity or system proxy settings; increase `timeoutMs` if needed. |
| `IndexUpdateError` | Image uploaded to GitHub, but `.picgo/index.json` update failed | Your image is safe on GitHub (URL included in the error details) and queued locally for automatic recovery on the next upload. |

---

## Known Limitations

- **GitHub Repository & File Size Limits**: GitHub enforces a 100 MB per-file hard limit and recommends keeping repositories under ~1–5 GB.
- **Public URL Access**: `raw.githubusercontent.com` and public CDNs (such as jsDelivr) only serve files from **public** repositories without authentication.
- **High-Contention Burst Writes**: Because GitHub serializes commits on a branch head, very high concurrent write bursts (dozens of simultaneous clients) may require increasing `retryCount`.
- **Single-File Index Scaling**: While the plugin supports `.picgo/index.json` exceeding 1 MB via automatic Git Blobs API fallback, repositories with tens of thousands of images will eventually incur larger JSON serialization payloads per commit. Future versions may support sharded prefix indexes (e.g. `.picgo/index/<2-hex>.json`).

---

## Development & Testing

```bash
# Install dependencies
npm install

# Type-check & build
npm run typecheck
npm run build

# Run all unit & PicGo-Core compatibility tests
npm test

# Run optional live integration tests against a real GitHub test repository
RUN_GITHUB_INTEGRATION=1 \
GITHUB_TEST_TOKEN=ghp_your_token \
GITHUB_TEST_OWNER=your-username \
GITHUB_TEST_REPO=your-test-repo \
GITHUB_TEST_BRANCH=main \
npm run test:integration
```

---

## License

MIT
