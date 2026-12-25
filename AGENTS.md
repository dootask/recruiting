# recruiting — DooTask 轻量招聘与面试看板插件

TanStack Start（Vite + Nitro SSR）+ React 19 + Tailwind v4 + SQLite（`better-sqlite3` WAL）单进程全栈插件，协议 v2，挂载路径 `/apps/recruiting`。

## 常用命令（均在 `src/` 下执行）

- `npx tsc --noEmit` — 类型检查（`pnpm build` 不做类型检查，改完务必自查）
- `pnpm test` — Vitest 单元测试
- `pnpm build` — 构建客户端与 Nitro SSR 产物（构建后核对 `.output/public/assets/styles-*.css` 与服务端引用哈希一致）
- `pnpm generate-routes` — 增删 `src/src/routes/` 路由文件后重新生成 `routeTree.gen.ts`
- 本地镜像：`docker build -t dootask/recruiting:0.1.0 -f src/Dockerfile src`

## 目录结构

- `config.yml`、`logo.svg`、`README*.md` — 顶层商店元数据
- `0.1.0/` — A 型真实版本目录（`config.yml`、`docker-compose.yml`、`nginx.conf`、`openapi.yaml`、`ai-kb/`、`CHANGELOG*.md`）
- `src/` — 全栈工程（业务代码在 `src/src/`，别名 `#/`）

## 关键约定与避坑

- **basePath 四处一致**：`vite.config.ts` 的 `base: '/apps/recruiting/'`、路由 `basepath: '/apps/recruiting'`、`nginx.conf`（`/apps/recruiting/assets/` 剥前缀在前，`/apps/recruiting/` 不剥在后，设 `client_max_body_size 16m`）、`config.yml` 的 `menu_items.url`。
- **鉴权与安全边界**：
  - 所有内部 `/api/*` 必须校验 `Authorization: Bearer <dta_...>`（无有效 Token 一律返回 HTTP 401）；
  - 免登录公开接口统一走 `/api/public/*`，仅返回最小脱敏职位字段；
  - 简历附件仅允许 `.pdf/.doc/.docx` 且 ≤ 10MB，严格拦截 `.html/.js/.svg/.php/.exe/.sh` 防 XSS；内部预览/下载必须先鉴权签发 60 秒一次性短链（`POST /api/downloads/sign` → `GET /api/downloads/:token`），绝不暴露无鉴权简历 URL；
  - 服务端 `DooTaskClient.get/post` 路径必须带 `/api/` 前缀（如 `/api/contacts/departments`），而 `0.1.0/config.yml` 的 `permissions` 不带 `api/` 前缀。
- **公开页与 `?embed=1` 嵌入**：公开汇总页 `/apps/recruiting/careers` 与单职位投递页 `/apps/recruiting/j/<slug>` 支持 `embed=1`、`hideHeader=1`、`theme=light|dark`、`lang=zh|en` 且跳转透传参数；`ResizeObserver` 发送 `{ type: 'dootask:recruiting:resize', height }`，投递成功发送 `{ type: 'dootask:recruiting:applied', jobSlug, applicationCode }`。
- **SQLite 与构建**：连接挂在 `globalThis[Symbol.for('recruiting.db.singleton')]`；`styles.css` 首行保留 `@import 'tailwindcss' source('./');`、自定义类放 `@layer components`；禁止原生 `<select>`（统一使用 `AppSelect`）；`Dockerfile` 含原生 `better-sqlite3`，保持 `FROM node:20 AS builder`。
- **UI 对齐宿主**：严格跟随宿主浅/深色主题与宿主语言（无手动语言切换按钮），顶栏通透无边框并对齐 `--capsule-top`/`--capsule-height`/`--capsule-inset`，关键操作走 `dialog.confirm`。
