# 🐶 Linedog Couple Box (线条小狗恋爱日记 v4.0)

[![CI](https://github.com/huhu181006-eng/linedog-couple-box/actions/workflows/ci.yml/badge.svg)](https://github.com/huhu181006-eng/linedog-couple-box/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node Tests](https://img.shields.io/badge/Tests-26%20passing-brightgreen.svg)](#testing)

A lightweight, self-hostable **couple daily interaction & memory PWA** built with zero-framework vanilla JavaScript and **Cloudflare Workers + D1 (SQLite) + Workers KV**.

Designed around a **3-URL split frontend/admin architecture** with strict role isolation, server-enforced mutual coupon approval, anti-spoiler daily surprise overrides, optimistic concurrency (`adminEpoch` + `409 Conflict`), and 100% shared domain logic between local Node dev and Cloudflare Edge.

---

## ✨ Key Architectural Features

- **🔒 3-URL Split Architecture (`/a/<room>`, `/b/<room>`, `/admin`)**
  - Each partner receives a role-locked URL (`/a/<roomId>` or `/b/<roomId>`) with dynamic route-aware PWA manifests (`/api/manifest?role=a|b&room=<roomId>`) so adding to mobile home screen always opens their locked role.
  - Server-side ACL prevents role switching, cross-partner mood edits, and accidental room creation on invalid slugs.
- **🎟️ Mutual-Approval Coupon State Machine**
  - Coupons created by one partner enter `pending_approval` and notify the partner's inbox; scratching and redeeming are server-blocked until the partner explicitly approves (`active`) or declines (`rejected`).
- **🛠️ Visual Admin Console (`/admin`) with Optimistic Concurrency**
  - Protected by first-run password setup (salted SHA-256 hash stored in D1 `admin_auth` + `HttpOnly` HMAC session cookie).
  - 7 management panels with section-scoped PATCH updates (`adminEpoch` conflict protection returning `409 Conflict` to stale clients).
  - Anti-spoiler controls: secretly preset a specific date's blind-box dog & love note (`dailyOverrides`) or force the next gacha draw (`nextGachaOverride`) without exposing overrides in client payloads.
  - Automatic KV orphan-media garbage collection when deleting memories or rooms, plus full JSON backup/restore.
- **🧪 Shared Core & Full Test Coverage**
  - `cloudflare/room-core.mjs` is shared verbatim between `cloudflare/worker.mjs` (Edge) and `dev-server.mjs` (local Node server), covered by 26 automated unit, API, Worker-parity, and static DOM contract tests (`node:test`).

---

## 🏗️ Project Structure

```text
linedog-couple-box/
├── cloudflare/
│   ├── room-core.mjs         # Pure domain logic: ACL, coupon state machine, admin auth, merge, orphan-media GC
│   └── worker.mjs            # Cloudflare Worker entrypoint (D1 + KV + Assets routing)
├── public/
│   ├── index.html / app.js / styles.css   # Partner A/B locked PWA frontend
│   ├── admin.html / admin.js / admin.css  # 7-panel visual admin console
│   ├── data.js / dogs-catalog.js / qr.js  # Presets, 90+12 catalog, QR generator
│   └── sw.js                              # Service Worker (skips /api/* and /admin*)
├── tests/
│   ├── room-core.test.mjs                 # Domain logic & ACL unit tests
│   ├── server-api.test.mjs                # End-to-end API & Worker parity tests
│   └── frontend-static.test.mjs           # DOM ID & static contract verification
├── dev-server.mjs            # Zero-dependency local Node server mirroring Worker routes
├── wrangler.example.jsonc    # Cloudflare Workers + D1 + KV configuration template
└── .github/workflows/ci.yml
```

---

## 🚀 Quick Start (Local)

Requires **Node.js 20+** (zero build step, zero cloud credentials needed for local mode):

```bash
git clone https://github.com/huhu181006-eng/linedog-couple-box.git
cd linedog-couple-box
npm start
```

Then open:
- Admin Console (first-run password setup & room creation): `http://localhost:8788/admin`
- Partner A Frontend: `http://localhost:8788/a/sweet-puppies`
- Partner B Frontend: `http://localhost:8788/b/sweet-puppies`

---

## 🧪 Testing

```bash
npm test
```

Runs all 26 automated tests across `tests/room-core.test.mjs`, `tests/server-api.test.mjs`, and `tests/frontend-static.test.mjs`.

---

## ☁️ Self-Hosting on Cloudflare Workers

1. Copy the template config:
   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   ```
2. Create a D1 database and a KV namespace via Wrangler:
   ```bash
   npx wrangler d1 create linedog-love-db
   npx wrangler kv namespace create MEDIA_KV
   ```
3. Paste the generated `database_id` and KV `id` into your local `wrangler.jsonc` (gitignored by default).
4. Deploy:
   ```bash
   npx wrangler deploy
   ```
5. Open `https://<your-worker>.workers.dev/admin` to set your initial 6–32 character admin password, create your room, and generate QR codes for `/a/<room>` and `/b/<room>`.

---

## 中文说明

**线条小狗恋爱日记 v4.0** 是一套轻量、可完全自托管的情侣日常互动手账 PWA，基于 **Cloudflare Workers + D1 + Workers KV** 构建（无前端框架依赖，本地 Node 与云端 Worker 100% 共用同一份 `cloudflare/room-core.mjs` 核心逻辑）。

### 核心特性
1. **三网址前后端分离**：`/a/<房间号>`（小白锁定）、`/b/<房间号>`（小金毛锁定）、`/admin`（独立密码可视化后台），支持动态 PWA `manifest` 添加手机主屏幕不串号。
2. **兑换券双向同意状态机**：任意一方发出的新券须由对方点击「同意生效」后方可刮开和核销，服务端强制校验 ACL。
3. **7 大可视化后台面板**：支持调骨头余额、防剧透悄悄预设某天盲盒小狗与下一次扭蛋必中项、管理恋爱清单与记忆照片/15 秒语音、删除记忆自动清理 KV 孤立媒体、JSON 备份导入导出、一键生成 3 网址二维码。
4. **并发保护与完整测试**：分模块局部保存 + `adminEpoch` 乐观锁（`409 Conflict` 防旧端覆盖），内置 26 项 `node:test` 自动化测试。

### 本地运行与测试
```bash
npm test   # 运行 26 项核心逻辑、API、Worker 一致性与前端静态契约测试
npm start  # 启动本地服务，访问 http://localhost:8788/admin
```

---

## 📄 License & Assets Notice

- **Code**: [MIT License](LICENSE) © 2026 huhu181006-eng
- **Sticker Assets**: Third-party character GIF files under `public/assets/dogs/` are included for personal/non-commercial demo use only and are not covered by the MIT License. You can freely replace them with your own illustrations.
