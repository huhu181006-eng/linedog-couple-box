# Contributing to Linedog Couple Box

Contributions, bug reports, and architecture improvements are welcome!

## Local Development & Testing

```bash
git clone https://github.com/huhu181006-eng/linedog-couple-box.git
cd linedog-couple-box
npm test
npm start
```

- Local dev server (`dev-server.mjs`) shares 100% of domain logic (`cloudflare/room-core.mjs`) with the Cloudflare Worker (`cloudflare/worker.mjs`).
- Please ensure all 26+ tests in `tests/*.test.mjs` pass before opening a PR.
- Never commit personal `wrangler.jsonc` files, Cloudflare resource IDs, or `.data/` local storage directories.

---

## 参与贡献（中文）

欢迎提交 Issue 或 Pull Request：

1. 本地无需配置云服务即可直接运行 `npm test`（26 项核心与接口自动化测试）和 `npm start`。
2. `dev-server.mjs` 与 `cloudflare/worker.mjs` 共用同一份 `cloudflare/room-core.mjs` 领域核心，请确保两边行为一致并补充对应单元测试。
3. 请勿提交包含个人 Cloudflare D1/KV ID 的 `wrangler.jsonc` 或本地 `.data/` 数据目录。
