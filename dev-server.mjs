import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  sanitizeRoomId,
  hashRoomPin,
  checkPinAuth,
  createAdminAuthRecord,
  verifyAdminPassword,
  signAdminToken,
  verifyAdminToken,
  parseCookies,
  buildAdminCookie,
  normalizeAdminConfig,
  sanitizeClientView,
  sanitizeAdminView,
  createEmptyRoomState,
  mergeRoomState,
  applyAdminSectionPatch,
  findOrphanedMediaIds,
  dispatchExternalPush,
  buildDynamicManifest,
} from "./cloudflare/room-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = process.env.LINEDOG_PUBLIC_DIR
  ? path.resolve(process.env.LINEDOG_PUBLIC_DIR)
  : path.join(__dirname, "public");
const DATA_DIR = process.env.LINEDOG_DATA_DIR
  ? path.resolve(process.env.LINEDOG_DATA_DIR)
  : path.join(__dirname, ".data");
const MEDIA_DIR = path.join(DATA_DIR, "media");
const ADMIN_AUTH_FILE = path.join(DATA_DIR, ".admin-auth.json");
fs.mkdirSync(MEDIA_DIR, { recursive: true });

const ALLOWED_MIME = /^(image\/(webp|jpeg|png|gif)|audio\/(webm|mp4|ogg|mpeg|wav))/i;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MEDIA_ID_RE = /^(img|aud)_[a-f0-9]{32}$/;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".gif": "image/gif",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function calcLoveDays(startDateStr) {
  const parts = String(startDateStr || "2026-01-01").split("-").map(Number);
  const startUtc = Date.UTC(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1);
  const cnNow = new Date(Date.now() + 8 * 3600 * 1000);
  const todayUtc = Date.UTC(cnNow.getUTCFullYear(), cnNow.getUTCMonth(), cnNow.getUTCDate());
  const diffDays = Math.floor((todayUtc - startUtc) / 86400000) + 1;
  return Math.max(1, diffDays);
}

function buildRoomSummary(roomId, doc, updatedAtFallback = 0) {
  const daysObj = doc?.checkin?.days && typeof doc.checkin.days === "object" ? doc.checkin.days : {};
  const memoriesArr = Array.isArray(doc?.memories) ? doc.memories.filter((m) => m && !m.deleted) : [];
  const couponsArr = Array.isArray(doc?.coupons) ? doc.coupons.filter((c) => c && !c.deleted) : [];
  const pendingCouponCount = couponsArr.filter((c) => c.status === "pending").length;
  const startDate = doc?.profile?.startDate || "2026-01-01";
  return {
    roomId,
    dogA: doc?.profile?.dogA || "小白",
    dogB: doc?.profile?.dogB || "小金毛",
    startDate,
    loveDays: calcLoveDays(startDate),
    unlockedCount: Object.keys(daysObj).length,
    memoryCount: memoriesArr.length,
    pendingCouponCount,
    hasPin: Boolean(doc?.pinHash),
    allowFrontendEdit: Boolean(doc?.adminConfig?.allowFrontendEdit),
    adminEpoch: Number(doc?.adminEpoch || 0),
    updatedAt: Number(doc?.serverSavedAt || doc?.updatedAt || updatedAtFallback || 0),
  };
}

/* ========== Local Storage Helpers ========== */

function readLocalRoom(roomId) {
  const file = path.join(DATA_DIR, `${roomId}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeLocalRoom(roomId, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, `${roomId}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

function deleteLocalRoom(roomId) {
  const file = path.join(DATA_DIR, `${roomId}.json`);
  fs.rmSync(file, { force: true });
}

function listLocalRooms() {
  if (!fs.existsSync(DATA_DIR)) return [];
  const entries = fs.readdirSync(DATA_DIR, { withFileTypes: true });
  const rooms = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith(".") || !entry.name.endsWith(".json")) continue;
    const rawId = entry.name.slice(0, -5);
    const roomId = sanitizeRoomId(rawId);
    if (!roomId || roomId !== rawId) continue;
    const filePath = path.join(DATA_DIR, entry.name);
    let doc = null;
    let mtimeMs = 0;
    try {
      mtimeMs = Math.trunc(fs.statSync(filePath).mtimeMs);
      doc = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      doc = null;
    }
    rooms.push(buildRoomSummary(roomId, doc, mtimeMs));
  }
  rooms.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  return rooms;
}

function readLocalAdminAuth() {
  if (!fs.existsSync(ADMIN_AUTH_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(ADMIN_AUTH_FILE, "utf8"));
  } catch {
    return null;
  }
}

function writeLocalAdminAuthOnce(record) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record, null, 2), { encoding: "utf8", flag: "wx" });
    return true;
  } catch (err) {
    if (err && err.code === "EEXIST") return false;
    throw err;
  }
}

function writeLocalAdminAuth(record) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record, null, 2), "utf8");
}

function deleteLocalMediaIds(roomId, mediaIds) {
  if (!Array.isArray(mediaIds) || mediaIds.length === 0) return 0;
  const roomMediaDir = path.join(MEDIA_DIR, roomId);
  let deleted = 0;
  for (const id of mediaIds) {
    const binPath = path.join(roomMediaDir, id);
    const metaPath = path.join(roomMediaDir, `${id}.json`);
    if (fs.existsSync(binPath)) deleted += 1;
    fs.rmSync(binPath, { force: true });
    fs.rmSync(metaPath, { force: true });
  }
  return deleted;
}

function purgeLocalRoomMedia(roomId) {
  const roomMediaDir = path.join(MEDIA_DIR, roomId);
  if (!fs.existsSync(roomMediaDir)) return 0;
  let count = 0;
  try {
    const files = fs.readdirSync(roomMediaDir);
    count = files.filter((f) => !f.endsWith(".json")).length;
  } catch {
    count = 0;
  }
  fs.rmSync(roomMediaDir, { recursive: true, force: true });
  return count;
}

/* ========== HTTP Helpers ========== */

function sendJson(res, status, obj, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    ...extraHeaders,
  });
  res.end(JSON.stringify(obj));
}

function sendRedirect(res, location) {
  res.writeHead(302, {
    Location: location,
    "Cache-Control": "no-store",
  });
  res.end();
}

function serveHtmlFile(req, res, filename, noStore = false) {
  const filePath = path.join(PUBLIC_DIR, filename);
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    const headers = { "Content-Type": "text/html; charset=utf-8" };
    if (noStore) headers["Cache-Control"] = "no-store, no-cache, must-revalidate";
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

function sendBodyError(res, err) {
  if (err && err.message === "Payload too large") {
    return sendJson(res, 413, { ok: false, error: "数据体积超出限制" }, { Connection: "close" });
  }
  return sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : "服务器开小差啦" });
}

function collectBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const contentLen = Number(req.headers["content-length"] || "0");
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      req.resume();
      return reject(new Error("Payload too large"));
    }
    const chunks = [];
    let totalBytes = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (tooLarge) return reject(new Error("Payload too large"));
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

function parseJsonSafe(rawText) {
  if (!rawText) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, data: null };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, data: null };
  }
}

function isHttpsReq(req, url) {
  return url.protocol === "https:" || String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
}

function extractAdminToken(req) {
  const authHeader = String(req.headers.authorization || "").trim();
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (m && m[1]) return m[1].trim();
  const cookies = parseCookies(req.headers.cookie || "");
  return cookies.linedog_admin || "";
}

/* ========== Route Handlers ========== */

async function handleRoomApi(req, res, url, origin, headerPin) {
  const queryRoom = url.searchParams.get("room");

  if (req.method === "GET") {
    const roomId = sanitizeRoomId(queryRoom);
    if (!roomId) return sendJson(res, 400, { ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" });
    const stored = readLocalRoom(roomId);
    if (!(await checkPinAuth(stored, roomId, headerPin))) {
      return sendJson(res, 401, { ok: false, locked: true, roomId, error: "🔒 这个小窝已上锁，请输入甜蜜口令解锁" });
    }
    if (url.searchParams.get("download") === "1") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="linedog-memory-${roomId}.json"`,
        "Cache-Control": "no-store",
      });
      return res.end(JSON.stringify(sanitizeClientView(stored) || { roomId }, null, 2));
    }
    return sendJson(res, 200, {
      ok: true,
      roomId,
      hasPin: Boolean(stored?.pinHash),
      state: sanitizeClientView(stored),
      serverTime: Date.now(),
    });
  }

  if (req.method === "POST") {
    try {
      const raw = await collectBody(req, 620_000);
      const parsed = parseJsonSafe(raw);
      if (!parsed.ok) return sendJson(res, 400, { ok: false, error: "无效的 JSON 请求体" });
      const payload = parsed.data;

      const rId = sanitizeRoomId(queryRoom || payload.roomId);
      if (!rId) return sendJson(res, 400, { ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" });

      const suppliedPin = headerPin || payload.pin || "";
      const existing = readLocalRoom(rId);
      if (!(await checkPinAuth(existing, rId, suppliedPin))) {
        return sendJson(res, 401, { ok: false, locked: true, roomId: rId, error: "🔒 口令不正确，无法修改加密小窝" });
      }

      // resolve_checkin_override (read-only lookup)
      if (payload.action === "resolve_checkin_override") {
        const date = String(payload.date || "").trim();
        if (!DATE_KEY_RE.test(date)) {
          return sendJson(res, 400, { ok: false, error: "无效的日期格式" });
        }
        const normCfg = existing ? normalizeAdminConfig(existing.adminConfig) : null;
        const dailyOverrides = normCfg?.dailyOverrides;
        const ov = dailyOverrides && Object.hasOwn(dailyOverrides, date) ? dailyOverrides[date] : null;
        return sendJson(res, 200, {
          ok: true,
          roomId: rId,
          date,
          override: ov ? { dogSlug: ov.dogSlug, customQuote: ov.customQuote || "" } : null,
        });
      }

      // consume_gacha_override (lookup + consume once)
      if (payload.action === "consume_gacha_override") {
        const poolId = String(payload.poolId || "").trim();
        if (!poolId) {
          return sendJson(res, 400, { ok: false, error: "缺少扭蛋池标识" });
        }
        if (!existing) {
          return sendJson(res, 200, { ok: true, roomId: rId, poolId, override: null });
        }
        const normCfg = normalizeAdminConfig(existing.adminConfig);
        const overrides = normCfg.nextGachaOverride;
        const ov = overrides && Object.hasOwn(overrides, poolId) ? overrides[poolId] : null;
        if (!ov) {
          return sendJson(res, 200, { ok: true, roomId: rId, poolId, override: null });
        }
        if (ov.once !== false) {
          delete normCfg.nextGachaOverride[poolId];
          const now = Date.now();
          writeLocalRoom(rId, {
            ...existing,
            adminConfig: normCfg,
            updatedAt: now,
            serverSavedAt: now,
          });
        }
        return sendJson(res, 200, {
          ok: true,
          roomId: rId,
          poolId,
          override: { text: ov.text },
        });
      }

      // Locked frontend guard: refuse to auto-create nonexistent room
      if (payload.lockedFrontend === true && !existing) {
        return sendJson(res, 404, { ok: false, notFound: true, error: "小窝不存在或已被移除" });
      }

      // Anti-resurrection guard: reject stale client pushes when adminEpoch advanced
      const existingEpoch = Number(existing?.adminEpoch || 0);
      const clientEpoch = Number(payload.clientAdminEpoch || 0);
      if (existing && existingEpoch > 0 && (!Number.isFinite(clientEpoch) || clientEpoch < existingEpoch)) {
        return sendJson(res, 409, {
          ok: false,
          conflict: true,
          roomId: rId,
          hasPin: Boolean(existing.pinHash),
          state: sanitizeClientView(existing),
          serverTime: Date.now(),
        });
      }

      const enforceAcl = existing ? !normalizeAdminConfig(existing.adminConfig).allowFrontendEdit : false;
      const actorRole = payload.actorRole === "A" || payload.actorRole === "B" ? payload.actorRole : null;
      const merged = mergeRoomState(existing, payload.state || payload, rId, { actorRole, enforceAcl });

      // Auto-clean dailyOverrides once corresponding checkin date is persisted
      if (merged.adminConfig?.dailyOverrides && merged.checkin?.days) {
        for (const dateKey of Object.keys(merged.adminConfig.dailyOverrides)) {
          if (merged.checkin.days[dateKey]) {
            delete merged.adminConfig.dailyOverrides[dateKey];
          }
        }
      }

      if (!enforceAcl && payload.pinAction && typeof payload.pinAction === "object") {
        if (payload.pinAction.action === "set") {
          const np = String(payload.pinAction.newPin || "").trim();
          if (np.length < 2 || np.length > 16) {
            return sendJson(res, 400, { ok: false, error: "甜蜜口令长度需在 2~16 位之间" });
          }
          merged.pinHash = await hashRoomPin(rId, np);
        } else if (payload.pinAction.action === "clear") {
          merged.pinHash = "";
        }
      }

      if (!enforceAcl && payload.notifyUpdate && typeof payload.notifyUpdate === "object") {
        const { role, provider, token } = payload.notifyUpdate;
        if (role === "A" || role === "B") {
          if (!merged.notifySecrets) merged.notifySecrets = { A: null, B: null };
          if (provider === "none" || !String(token || "").trim()) {
            merged.notifySecrets[role] = null;
          } else if (provider === "pushplus" || provider === "bark") {
            merged.notifySecrets[role] = { provider, token: String(token).trim(), updatedAt: Date.now() };
          }
        }
      }

      writeLocalRoom(rId, merged);

      let pushResult = null;
      if (payload.pushNotify && typeof payload.pushNotify === "object") {
        const targetRole = payload.pushNotify.targetRole === "B" ? "B" : "A";
        const cfg = merged.notifySecrets?.[targetRole];
        const linkUrl =
          payload.lockedFrontend === true
            ? `${origin}/${targetRole === "B" ? "b" : "a"}/${encodeURIComponent(rId)}`
            : `${origin}/?room=${encodeURIComponent(rId)}`;
        pushResult = await dispatchExternalPush(cfg, {
          title: payload.pushNotify.title,
          content: payload.pushNotify.content,
          linkUrl,
        });
      }

      return sendJson(res, 200, {
        ok: true,
        roomId: rId,
        hasPin: Boolean(merged.pinHash),
        pushResult,
        state: sanitizeClientView(merged),
        serverTime: merged.serverSavedAt,
      });
    } catch (e) {
      return sendBodyError(res, e);
    }
  }

  return sendJson(res, 405, { ok: false, error: "Method not allowed" });
}

async function handleAdminApi(req, res, url) {
  const pathname = url.pathname;
  const isHttps = isHttpsReq(req, url);
  const token = extractAdminToken(req);

  if (pathname === "/api/admin/status") {
    if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "Method not allowed" });
    const authRow = readLocalAdminAuth();
    const initialized = Boolean(authRow);
    const authenticated = initialized ? await verifyAdminToken(token, authRow.signing_secret) : false;
    return sendJson(res, 200, { ok: true, initialized, authenticated });
  }

  if (pathname === "/api/admin/setup") {
    if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Method not allowed" });
    const existingAuth = readLocalAdminAuth();
    if (existingAuth) {
      return sendJson(res, 403, { ok: false, error: "管理员密码已初始化，禁止重复设置" });
    }
    try {
      const raw = await collectBody(req, 32_000);
      const parsed = parseJsonSafe(raw);
      if (!parsed.ok) return sendJson(res, 400, { ok: false, error: "无效的 JSON 请求体" });
      let authRecord;
      try {
        authRecord = await createAdminAuthRecord(parsed.data.password);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "密码格式不正确" });
      }
      if (!writeLocalAdminAuthOnce(authRecord)) {
        return sendJson(res, 403, { ok: false, error: "管理员密码已初始化，禁止重复设置" });
      }
      const newToken = await signAdminToken(authRecord.signing_secret, 86400);
      return sendJson(
        res,
        200,
        { ok: true, initialized: true, authenticated: true, token: newToken },
        { "Set-Cookie": buildAdminCookie(newToken, isHttps, 86400) }
      );
    } catch (e) {
      return sendBodyError(res, e);
    }
  }

  if (pathname === "/api/admin/login") {
    if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Method not allowed" });
    const authRow = readLocalAdminAuth();
    if (!authRow) {
      return sendJson(res, 400, { ok: false, initialized: false, error: "尚未初始化管理员密码，请先设置密码" });
    }
    try {
      const raw = await collectBody(req, 32_000);
      const parsed = parseJsonSafe(raw);
      if (!parsed.ok) return sendJson(res, 400, { ok: false, error: "无效的 JSON 请求体" });
      const valid = await verifyAdminPassword(authRow, parsed.data.password);
      if (!valid) {
        return sendJson(res, 401, { ok: false, error: "管理员密码不正确" });
      }
      const newToken = await signAdminToken(authRow.signing_secret, 86400);
      return sendJson(
        res,
        200,
        { ok: true, authenticated: true, token: newToken },
        { "Set-Cookie": buildAdminCookie(newToken, isHttps, 86400) }
      );
    } catch (e) {
      return sendBodyError(res, e);
    }
  }

  if (pathname === "/api/admin/logout") {
    if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return sendJson(
      res,
      200,
      { ok: true, authenticated: false },
      { "Set-Cookie": buildAdminCookie("", isHttps, 0) }
    );
  }

  // Protected admin routes
  const authRow = readLocalAdminAuth();
  const authenticated = authRow ? await verifyAdminToken(token, authRow.signing_secret) : false;
  if (!authenticated) {
    return sendJson(res, 401, { ok: false, error: "请先登录管理员后台" });
  }

  if (pathname === "/api/admin/password") {
    if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Method not allowed" });
    try {
      const raw = await collectBody(req, 32_000);
      const parsed = parseJsonSafe(raw);
      if (!parsed.ok) return sendJson(res, 400, { ok: false, error: "无效的 JSON 请求体" });
      const okOld = await verifyAdminPassword(authRow, parsed.data.oldPassword);
      if (!okOld) {
        return sendJson(res, 401, { ok: false, error: "原密码不正确" });
      }
      let nextAuth;
      try {
        nextAuth = await createAdminAuthRecord(parsed.data.newPassword);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "新密码格式不正确" });
      }
      writeLocalAdminAuth(nextAuth);
      const newToken = await signAdminToken(nextAuth.signing_secret, 86400);
      return sendJson(
        res,
        200,
        { ok: true, authenticated: true, token: newToken },
        { "Set-Cookie": buildAdminCookie(newToken, isHttps, 86400) }
      );
    } catch (e) {
      return sendBodyError(res, e);
    }
  }

  if (pathname === "/api/admin/rooms") {
    if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return sendJson(res, 200, { ok: true, rooms: listLocalRooms(), serverTime: Date.now() });
  }

  if (pathname === "/api/admin/room") {
    const queryRoom = url.searchParams.get("room");

    if (req.method === "GET") {
      const roomId = sanitizeRoomId(queryRoom);
      if (!roomId) return sendJson(res, 400, { ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" });
      const existing = readLocalRoom(roomId);
      if (!existing) {
        return sendJson(res, 404, { ok: false, notFound: true, roomId, error: "小窝不存在" });
      }
      return sendJson(res, 200, {
        ok: true,
        roomId,
        hasPin: Boolean(existing.pinHash),
        state: sanitizeAdminView(existing),
        serverTime: Date.now(),
      });
    }

    if (req.method === "POST") {
      try {
        const raw = await collectBody(req, 1_500_000);
        const parsed = parseJsonSafe(raw);
        if (!parsed.ok) return sendJson(res, 400, { ok: false, error: "无效的 JSON 请求体" });
        const payload = parsed.data;

        const roomId = sanitizeRoomId(queryRoom || payload.roomId);
        if (!roomId) return sendJson(res, 400, { ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" });

        const section = String(payload.section || "").trim();
        if (!section) return sendJson(res, 400, { ok: false, error: "缺少保存模块 section 参数" });

        const existing = readLocalRoom(roomId);

        if (section === "create") {
          if (existing) {
            return sendJson(res, 409, { ok: false, exists: true, roomId, error: "该小窝暗号已存在" });
          }
          const profileInput =
            payload.data && typeof payload.data === "object"
              ? payload.data.profile || payload.data
              : payload.profile || {};
          let created = createEmptyRoomState(roomId, profileInput);
          if (payload.pinAction || payload.notifyUpdate || payload.notifyUpdates || payload.notify) {
            try {
              created = await applyAdminSectionPatch(
                created,
                "security",
                {
                  pinAction: payload.pinAction,
                  notifyUpdate: payload.notifyUpdate,
                  notifyUpdates: payload.notifyUpdates,
                  notify: payload.notify,
                },
                roomId
              );
            } catch (err) {
              return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "安全配置无效" });
            }
          }
          writeLocalRoom(roomId, created);
          return sendJson(res, 200, {
            ok: true,
            roomId,
            created: true,
            hasPin: Boolean(created.pinHash),
            state: sanitizeAdminView(created),
            serverTime: created.serverSavedAt,
          });
        }

        if (!existing && section !== "replace") {
          return sendJson(res, 404, { ok: false, notFound: true, roomId, error: "小窝不存在" });
        }

        let patchData = payload.data !== undefined ? payload.data : payload;
        if (section === "security") {
          const baseSec =
            patchData && typeof patchData === "object" && !Array.isArray(patchData) ? patchData : {};
          patchData = {
            ...baseSec,
            ...(payload.pinAction !== undefined ? { pinAction: payload.pinAction } : {}),
            ...(payload.notifyUpdate !== undefined ? { notifyUpdate: payload.notifyUpdate } : {}),
            ...(payload.notifyUpdates !== undefined ? { notifyUpdates: payload.notifyUpdates } : {}),
            ...(payload.notify !== undefined ? { notify: payload.notify } : {}),
          };
        }

        let nextDoc;
        try {
          nextDoc = await applyAdminSectionPatch(existing, section, patchData, roomId);
          if (
            section !== "security" &&
            (payload.pinAction || payload.notifyUpdate || payload.notifyUpdates || payload.notify)
          ) {
            nextDoc = await applyAdminSectionPatch(
              nextDoc,
              "security",
              {
                pinAction: payload.pinAction,
                notifyUpdate: payload.notifyUpdate,
                notifyUpdates: payload.notifyUpdates,
                notify: payload.notify,
              },
              roomId
            );
          }
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "参数校验失败" });
        }

        writeLocalRoom(roomId, nextDoc);

        const orphanedIds = existing ? findOrphanedMediaIds(existing, nextDoc) : [];
        const cleanedMediaCount = deleteLocalMediaIds(roomId, orphanedIds);

        return sendJson(res, 200, {
          ok: true,
          roomId,
          hasPin: Boolean(nextDoc.pinHash),
          cleanedMediaCount,
          state: sanitizeAdminView(nextDoc),
          serverTime: nextDoc.serverSavedAt,
        });
      } catch (e) {
        return sendBodyError(res, e);
      }
    }

    if (req.method === "DELETE") {
      const roomId = sanitizeRoomId(queryRoom);
      if (!roomId) return sendJson(res, 400, { ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" });
      deleteLocalRoom(roomId);
      const deletedMediaCount = purgeLocalRoomMedia(roomId);
      return sendJson(res, 200, { ok: true, roomId, deleted: true, deletedMediaCount });
    }

    return sendJson(res, 405, { ok: false, error: "Method not allowed" });
  }

  return sendJson(res, 404, { ok: false, error: "Not found" });
}

async function handleMediaApi(req, res, url, headerPin) {
  const roomId = sanitizeRoomId(url.searchParams.get("room"));
  if (!roomId) return sendJson(res, 400, { ok: false, error: "无效的小窝暗号" });
  const roomMediaDir = path.join(MEDIA_DIR, roomId);

  if (req.method === "GET") {
    const mediaId = String(url.searchParams.get("id") || "").trim();
    if (!MEDIA_ID_RE.test(mediaId)) {
      res.writeHead(400);
      return res.end("Invalid media id");
    }
    const binPath = path.join(roomMediaDir, mediaId);
    const metaPath = path.join(roomMediaDir, `${mediaId}.json`);
    if (!fs.existsSync(binPath)) {
      res.writeHead(404);
      return res.end("Not found");
    }
    let mimeType = "application/octet-stream";
    if (fs.existsSync(metaPath)) {
      try {
        mimeType = JSON.parse(fs.readFileSync(metaPath, "utf8")).mimeType || mimeType;
      } catch {
        // default mime
      }
    }
    res.writeHead(200, {
      "Content-Type": mimeType,
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    return fs.createReadStream(binPath).pipe(res);
  }

  if (req.method === "POST") {
    try {
      const roomDoc = readLocalRoom(roomId);
      if (!(await checkPinAuth(roomDoc, roomId, headerPin))) {
        return sendJson(res, 401, { ok: false, locked: true, error: "🔒 需要正确的小窝口令才能上传照片或语音" });
      }
      const raw = await collectBody(req, 1_450_000);
      const parsed = parseJsonSafe(raw);
      if (!parsed.ok) return sendJson(res, 400, { ok: false, error: "无效的 JSON 请求体" });
      const payload = parsed.data;
      const mimeType = String(payload.mimeType || "").trim();
      if (!ALLOWED_MIME.test(mimeType)) {
        return sendJson(res, 400, { ok: false, error: "不支持的媒体格式" });
      }
      const cleanBase64 = String(payload.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
      const buf = Buffer.from(cleanBase64, "base64");
      if (buf.length < 32 || buf.length > 980_000) {
        return sendJson(res, 413, { ok: false, error: "媒体大小超出允许范围" });
      }
      fs.mkdirSync(roomMediaDir, { recursive: true });
      const prefix = mimeType.startsWith("audio/") ? "aud_" : "img_";
      const mediaId = prefix + crypto.randomUUID().replace(/-/g, "");
      fs.writeFileSync(path.join(roomMediaDir, mediaId), buf);
      fs.writeFileSync(path.join(roomMediaDir, `${mediaId}.json`), JSON.stringify({ mimeType, size: buf.length }));
      const mediaUrl = `/api/media?room=${encodeURIComponent(roomId)}&id=${mediaId}`;
      return sendJson(res, 200, { ok: true, mediaId, mimeType, size: buf.length, url: mediaUrl });
    } catch (e) {
      return sendBodyError(res, e);
    }
  }

  return sendJson(res, 405, { ok: false, error: "Method not allowed" });
}

const PORT = Number(process.env.PORT || 8788);

const server = http.createServer(async (req, res) => {
  try {
    const origin = `http://${req.headers.host || `localhost:${PORT}`}`;
    const url = new URL(req.url, origin);
    const headerPin = req.headers["x-room-pin"] || url.searchParams.get("pin") || "";

    // 0. /api/manifest (route-aware PWA manifest for /a/:room & /b/:room)
    if (url.pathname === "/api/manifest") {
      const manifest = buildDynamicManifest(url.searchParams.get("role"), url.searchParams.get("room"));
      res.writeHead(200, {
        "Content-Type": "application/manifest+json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      return res.end(JSON.stringify(manifest));
    }

    // 1. /api/room
    if (url.pathname === "/api/room") {
      return await handleRoomApi(req, res, url, origin, headerPin);
    }

    // 2. /api/media
    if (url.pathname === "/api/media") {
      return await handleMediaApi(req, res, url, headerPin);
    }

    // 3. /api/admin/*
    if (url.pathname.startsWith("/api/admin/")) {
      return await handleAdminApi(req, res, url);
    }

    // 4. Three-URL HTML routes: /a/:roomId, /b/:roomId, /admin, /admin/:roomId
    if (/^\/(a|b)(?:\/|$)/i.test(url.pathname)) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405);
        return res.end("Method not allowed");
      }
      const m = url.pathname.match(/^\/(a|b)\/([^/]+)\/?$/i);
      if (!m) return sendRedirect(res, "/");
      let decoded = "";
      try {
        decoded = decodeURIComponent(m[2]);
      } catch {
        return sendRedirect(res, "/");
      }
      if (!sanitizeRoomId(decoded)) return sendRedirect(res, "/");
      return serveHtmlFile(req, res, "index.html", false);
    }

    if (/^\/admin(?:\/|$)/i.test(url.pathname)) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405);
        return res.end("Method not allowed");
      }
      const m = url.pathname.match(/^\/admin(?:\/([^/]+))?\/?$/i);
      if (!m) return sendRedirect(res, "/admin");
      if (m[1]) {
        let decoded = "";
        try {
          decoded = decodeURIComponent(m[1]);
        } catch {
          return sendRedirect(res, "/admin");
        }
        if (!sanitizeRoomId(decoded)) return sendRedirect(res, "/admin");
      }
      return serveHtmlFile(req, res, "admin.html", true);
    }

    // 5. Static files
    let relPath = "";
    try {
      relPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    } catch {
      res.writeHead(400);
      return res.end("Bad request");
    }
    const safePath = path.resolve(PUBLIC_DIR, "." + relPath);
    if (safePath !== PUBLIC_DIR && !safePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      return res.end("Forbidden");
    }

    fs.stat(safePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Not found");
      }
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(safePath).pipe(res);
    });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : "服务器开小差啦" });
  }
});

server.listen(PORT, () => {
  console.log(`🐶 Line Puppy Couple Diary v4.0 running at http://localhost:${PORT}`);
});
