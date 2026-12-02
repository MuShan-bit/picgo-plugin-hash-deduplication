# picgo-plugin-hash-deduplication

[English](./README.md) | **简体中文**

一个生产级的 **PicGo 图床上传插件**，为 **GitHub**、**阿里云 OSS** 与 **腾讯云 COS** 提供基于 **SHA-256 二进制内容哈希** 的**跨设备图片去重**能力。

在上传图片前，插件直接对原始图片二进制字节计算 SHA-256 哈希，查询保存在仓库或对象存储桶中的共享远程哈希索引（`.picgo/index.json`），校验远程图片是否有效，命中时直接复用已有图片链接并跳过上传——跨不同文件名、不同目录、不同电脑均可稳定去重，无需改变原有 PicGo 使用习惯。

### 支持的图床后端

| Uploader ID | PicGo 图床名称 | 存储后端 | 并发乐观锁机制 |
| --- | --- | --- | --- |
| `github-dedup` | `GitHub 去重图床 (SHA-256)` | GitHub 仓库 | GitHub Blob SHA（`409` / `422`） |
| `aliyun-dedup` | `阿里云 OSS 去重图床 (SHA-256)` | 阿里云 OSS | `x-oss-forbid-overwrite`（`409`）与 `If-Match` ETag（`412`） |
| `tcyun-dedup` | `腾讯云 COS 去重图床 (SHA-256)` | 腾讯云 COS | `If-None-Match: *`（`412`）与 `If-Match` ETag（`412`） |

---

## 核心特性

- **严格基于内容的去重**：直接对原始图片二进制数据计算 SHA-256 哈希，绝不以文件名、时间戳、文件大小或 EXIF 元数据作为去重键。
- **跨设备共享索引**：在 GitHub 仓库内维护带严格 Schema 校验的 `.picgo/index.json`，macOS、Windows、Linux 多台设备共用同一份去重索引。
- **并发安全与零丢更新**：基于 GitHub SHA 乐观锁（`409` / `422` 冲突检测）实现指数退避 + 抖动重试，每次冲突都会重新拉取最新远程索引并原子合并，防止多端同时上传互相覆盖索引。
- **双重失败恢复机制**：
  - 若图片已上传成功但更新 `.picgo/index.json` 失败，条目会自动写入本地待恢复队列，在下次上传时自动补偿入库。
  - 支持跨设备自愈：当远程目标路径已存在相同内容但索引缺失时，通过 Git Trees API 校验 **Git Blob SHA-1**（无需下载整张图片），直接复用远程图片并补录索引。
- **复用前远程校验与断链自修复**：默认在复用链接前通过轻量 `HEAD` 请求校验远程图片是否存在（不下载图片本体）；若原图已被手动删除，则自动重新上传并修复索引条目。
- **性能优化**：本地内存 + 磁盘 TTL 缓存结合 HTTP `ETag`（`If-None-Match` -> `304 Not Modified`，不消耗 GitHub API 限额），支持单批次去重、整批单次提交索引，并在索引文件超过 GitHub Contents API 1 MB 限制时自动回退到 Git Blobs API。
- **多语言同步（i18n）**：完整内置简体中文（`zh-CN`）、繁体中文（`zh-TW`）与英文（`en`），通过 `ctx.i18n` 与 PicGo 桌面版和 CLI 语言实时同步。
- **灵活命名与 CDN 加速**：支持 `{sha256}.{ext}`、`{sha256}`、原文件名（不同内容同名自动消歧）及自定义命名模板，支持 jsDelivr / Cloudflare 等自定义 CDN 前缀。
- **零运行时依赖**：使用严格 TypeScript 与 Node.js 18+ 原生 `fetch` / `crypto` / `fs/promises` 实现。

---

## 运行环境要求

- **Node.js**：`>= 18.0.0`
- **PicGo-Core**：`>= 1.5.0`（或基于 PicGo-Core 1.5+ 的 PicGo 桌面版，如 PicGo 3.x）

---

## 安装方式

### 方式一：通过 PicGo CLI 安装（发布到 npm 后）

```bash
picgo install hash-deduplication
```

### 方式二：从本地源码安装

1. 克隆并构建项目：

```bash
git clone <repository-url> picgo-hash-deduplication-plugin
cd picgo-hash-deduplication-plugin
npm install
npm run build
```

2. 安装到 PicGo 插件目录：

- **PicGo 桌面版（macOS）**：

```bash
npm install --prefix "$HOME/Library/Application Support/picgo" /绝对路径/picgo-hash-deduplication-plugin
```

- **PicGo 桌面版（Windows PowerShell）**：

```powershell
npm install --prefix "$env:APPDATA\picgo" C:\绝对路径\picgo-hash-deduplication-plugin
```

- **PicGo CLI**：

```bash
picgo install /绝对路径/picgo-hash-deduplication-plugin
# 或直接安装到 ~/.picgo
npm install --prefix "$HOME/.picgo" /绝对路径/picgo-hash-deduplication-plugin
```

3. 重启 PicGo 桌面版（或 CLI 执行 `picgo use uploader` 选择 `github-dedup`）。

---

## GitHub 仓库准备

1. 创建一个用于图床的 GitHub 仓库（例如 `username/image-bed`）。
2. 初始化至少一个分支（例如勾选 **Add a README file** 创建 `main` 分支）。
3. 上传后仓库目录结构如下：

```text
image-bed/
├── images/
│   ├── 63ef318d96b5d0d0ceba6e04a4e622b1158335cdc67c49e27839132c6f655058.png
│   └── 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.webp
└── .picgo/
    └── index.json
```

> **提示**：私有仓库同样支持上传与去重，但公开访问 `raw.githubusercontent.com` 或公共 CDN（如 jsDelivr）需要仓库为 **Public**（或配置带鉴权的自建反向代理/CDN）。

---

## Token 权限配置

请创建 GitHub Personal Access Token（切勿在代码中硬编码凭证）：

### 推荐：Fine-grained Personal Access Token（细粒度令牌）

1. 打开 **GitHub -> Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens**。
2. **Repository access** 选择 **Only select repositories**，仅勾选你的图床仓库。
3. 在 **Repository permissions** 中授予：
   - **Contents**：**Read and write**
   - *（Metadata: Read-only 会自动附带勾选）*

### Classic Personal Access Token（经典令牌）

- 公开图床仓库：勾选 `public_repo`
- 私有图床仓库：勾选 `repo`

---

## PicGo 配置说明

在 **PicGo 桌面版 -> 图床设置 -> GitHub 去重图床 (SHA-256)** 或 CLI 执行 `picgo set uploader github-dedup` 进行配置：

### 配置项一览

| 显示名称（中文） | 配置键 | 说明 | 是否必填 | 默认值 |
| --- | --- | --- | --- | --- |
| **GitHub Token** | `token` | 具有目标仓库 Contents 读写权限的 PAT | 是 | — |
| **仓库所有者** | `owner` | GitHub 用户名或组织名 | 是 | — |
| **仓库名** | `repo` | 目标图床仓库名称 | 是 | — |
| **分支名** | `branch` | 目标分支名 | 是 | `main` |
| **图片存储目录** | `imageDir` | 图片在仓库中的存储目录 | 是 | `images` |
| **哈希索引文件路径** | `indexPath` | 远程哈希索引 JSON 文件路径 | 是 | `.picgo/index.json` |
| **自定义域名 / CDN 前缀** | `cdnPrefix` | 可选 CDN 前缀（支持 `{owner}`、`{repo}`、`{branch}`、`{path}` 占位符） | 否 | `""` |
| **文件命名策略** | `namingStrategy` | `hash-ext` \| `hash` \| `original` \| `template` | 是 | `hash-ext` |
| **自定义命名模板** | `namingTemplate` | 命名策略为 `template` 时生效 | 否 | `{sha256}.{ext}` |
| **复用前校验远程图片** | `enableVerification` | 命中索引时先校验远程图片是否仍存在 | 是 | `true` |
| **冲突重试次数** | `retryCount` | 并发更新索引冲突时的最大重试次数（`0`–`20`） | 否 | `5` |
| **本地索引缓存时间（秒）** | `cacheTtlSeconds` | 本地索引缓存 TTL 秒数（设为 `0` 禁用 TTL 缓存） | 否 | `60` |

### 配置文件示例（GitHub / 阿里云 OSS / 腾讯云 COS）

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

### 阿里云 OSS（`aliyun-dedup`）专有配置

| 显示名称 | 配置键 | 说明 | 是否必填 |
| --- | --- | --- | --- |
| **AccessKeyId** | `accessKeyId` | 阿里云 RAM / OSS AccessKeyId | 是 |
| **AccessKeySecret** | `accessKeySecret` | 阿里云 RAM / OSS AccessKeySecret | 是 |
| **存储空间名 (Bucket)** | `bucket` | 阿里云 OSS Bucket 名称 | 是 |
| **存储区域代号** | `area` | 地域节点代号（例如 `oss-cn-hangzhou`） | 是 |
| **自定义 Endpoint** | `endpoint` | 可选，自定义 OSS 接入域名 | 否 |
| **图片处理后缀** | `options` | 可选，追加到图片链接后的参数（例如 `?x-oss-process=image/format,webp`） | 否 |

### 腾讯云 COS（`tcyun-dedup`）专有配置

| 显示名称 | 配置键 | 说明 | 是否必填 |
| --- | --- | --- | --- |
| **SecretId** | `secretId` | 腾讯云 API SecretId | 是 |
| **SecretKey** | `secretKey` | 腾讯云 API SecretKey | 是 |
| **存储桶名 (Bucket)** | `bucket` | COS 存储桶名称（如 `my-images-1250000000` 或 `my-images`） | 是 |
| **AppId** | `appId` | 可选，腾讯云 AppId（若存储桶未带 `-AppId` 后缀会自动拼接） | 否 |
| **存储区域** | `area` | 所属地域（例如 `ap-guangzhou`、`ap-shanghai`） | 是 |
| **自定义 Endpoint** | `endpoint` | 可选，自定义 COS 接入域名 | 否 |
| **图片处理后缀** | `options` | 可选，追加到图片链接后的万象参数（例如 `?imageMogr2/format/webp`） | 否 |

---

## 命名策略示例

假设上传一张名为 `My Screenshot.png` 的 PNG 图片，其 SHA-256 哈希为 `63ef318d96b5d0d0ceba6e04a4e622b1158335cdc67c49e27839132c6f655058`：

| 命名策略 | 模板示例 | 最终仓库路径 |
| --- | --- | --- |
| `hash-ext` *（推荐默认）* | — | `images/63ef318d96b5d0d0...058.png` |
| `hash` | — | `images/63ef318d96b5d0d0...058` |
| `original` | — | `images/My_Screenshot.png` |
| `template` | `{year}/{month}/{sha256:16}-{origin}.{ext}` | `images/2026/12/63ef318d96b5d0d0-My_Screenshot.png` |
| `template` | `{shortHash}{extname}` | `images/63ef318d96b5.png` |

### 支持的模板变量

- `{sha256}` / `{hash}`：完整 64 位小写 SHA-256 哈希
- `{sha256:N}` / `{hash:N}`：前 `N` 位 SHA-256（范围 `4`–`64`）
- `{shortHash}`：前 12 位 SHA-256
- `{origin}` / `{name}`：清洗后的原始文件名（不含扩展名）
- `{ext}`：不含点的扩展名（如 `png`、`webp`）
- `{extname}`：含点的扩展名（如 `.png`）
- `{year}` / `{YYYY}`、`{month}` / `{MM}`、`{day}` / `{DD}`、`{hour}` / `{HH}`、`{minute}` / `{mm}`、`{second}` / `{ss}`（UTC 时间）
- `{timestamp}`：毫秒级 Unix 时间戳

### 同名文件冲突自动消歧

当使用 `original` 或未包含完整哈希的 `template` 时，如果两张**内容不同**的图片恰好同名（如两张不同的 `screenshot.png`），插件不会覆盖旧图，而是自动追加短哈希后缀（例如 `images/screenshot-a1b2c3d4.png`）安全上传。

---

## 去重与索引机制

### 远程索引格式（`.picgo/index.json`）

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

### 上传流程

1. 接收 PicGo 标准上传管道传入的原始图片二进制数据。
2. 在本地计算 `SHA-256` 与 `Git Blob SHA-1`（绝不修改原图字节）。
3. 若本地待恢复队列中存在上次失败的条目，先尝试自动补偿入库。
4. 读取远程 `.picgo/index.json`（优先命中 TTL 缓存，过期后带 `ETag` 条件请求）。
5. 逐张检查：
   - **同批次命中**：单次批量上传中包含相同图片时直接复用。
   - **索引命中**：开启 `enableVerification` 时发送轻量 `HEAD` 请求确认远程图片仍存在：
     - 存在 -> 直接返回已有链接（若配置了 `cdnPrefix` 则自动套用），跳过上传；
     - 已丢失 -> 自动重新上传并修复该哈希对应的索引记录。
   - **索引未命中**：上传图片到 GitHub；若目标路径已有文件，通过 Git Trees API 比对 `Git Blob SHA-1`：
     - 二进制一致 -> 视为未入索引的已有图片，跳过重复上传并补录索引；
     - 二进制不同 -> 自动追加短哈希消歧后上传。
6. 将本批次新增/修复的索引条目通过一次原子乐观锁提交写入 `.picgo/index.json`。

---

## 缓存与并发控制

### 缓存策略
- 内存 + 原子磁盘两级缓存（位于系统临时目录 `picgo-plugin-hash-deduplication-cache/`）。
- TTL 有效期内直接复用本地快照；过期后携带 `If-None-Match` 向 GitHub 发起条件请求，索引未变更时返回 `304 Not Modified`，**不消耗 GitHub API 限额**。

### 并发控制
- **先传图、后写索引**：保证索引中绝不会出现未成功上传的脏记录。
- **SHA 乐观锁 + 冲突合并重试**：遇到 `409` / `422` 冲突后按指数退避等待，强制刷新最新远程索引，保留其他客户端写入的条目后再合并提交。
- **同图并发上传幂等**：多端同时上传同一张图片时，后提交的一方通过 Git Blob SHA-1 与最新索引自动收敛为同一条规范记录，不报错、不重复。

---

## 国际化说明（i18n）

插件通过 `ctx.i18n.addLocale()` 将内置多语言词典注册到 PicGo 国际化管理器，并在图床名称、配置项标题/提示/下拉选项、日志与错误通知中实时调用 `ctx.i18n.translate()`：

- 支持语言：`zh-CN`（简体中文）、`zh-TW`（繁体中文）、`en`（English）。
- 在 **PicGo 桌面版 -> PicGo 设置 -> 选择语言** 或 **PicGo CLI (`picgo i18n en` / `picgo i18n zh-CN`)** 切换语言后，插件文案自动同步切换。

---

## 常见问题排查

| 错误类型 | 常见原因 | 解决方法 |
| --- | --- | --- |
| `AuthenticationError (401/403)` | Token 无效、过期或权限不足 | 重新生成具备目标仓库 **Contents: Read and write** 权限的 PAT。 |
| `RepositoryNotFoundError` | 仓库名/所有者填写错误或 Token 无权访问私有库 | 检查 `owner` 与 `repo` 是否分开填写，确认 Token 勾选了目标仓库。 |
| `BranchNotFoundError` | 目标分支不存在 | 先在 GitHub 仓库初始化 `main` 分支，或修改 `branch` 配置。 |
| `CorruptedIndexError` | `.picgo/index.json` JSON 格式损坏或 Schema 异常 | 到仓库检查并修复该文件；插件为保护数据绝不会静默覆盖损坏索引。 |
| `RateLimitError (403/429)` | 触发 GitHub API 速率限制 | 等待错误提示中的重置时间，适当增大 `cacheTtlSeconds`。 |
| `IndexUpdateError` | 图片已上传成功，但更新索引失败 | 图片已安全保存在仓库（错误详情包含图片 URL），并已写入本地恢复队列，下次上传会自动补录索引。 |

---

## 已知限制

- 受 GitHub 单文件 100 MB 与单仓库推荐容量（约 1–5 GB）限制。
- 公开免鉴权访问图片需要仓库为 Public 或使用带鉴权的代理/CDN。
- 虽然已自动支持 `.picgo/index.json` 超过 1 MB 时通过 Git Blobs API 读写，但数万张图片规模下未来可演进为按哈希前缀分片索引（如 `.picgo/index/<2-hex>.json`）。

---

## 开发与测试

```bash
# 安装依赖
npm install

# 类型检查与编译
npm run typecheck
npm run build

# 运行全部单元测试、国际化测试与 PicGo-Core 兼容性测试
npm test

# 可选：连接真实 GitHub 测试仓库运行集成测试
RUN_GITHUB_INTEGRATION=1 \
GITHUB_TEST_TOKEN=ghp_your_token \
GITHUB_TEST_OWNER=your-username \
GITHUB_TEST_REPO=your-test-repo \
GITHUB_TEST_BRANCH=main \
npm run test:integration
```

---

## 开源协议

MIT
