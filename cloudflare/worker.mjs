// Cloudflare Worker for 线条小狗恋爱日记 v4.0
// Storage: D1 (strong consistency rooms JSON + admin_auth) + Workers KV (immutable photo/voice binary blobs) + Static Assets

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
} from "./room-core.mjs";

const ALLOWED_MIME = /^(image\/(webp|jpeg|png|gif)|audio\/(webm|mp4|ogg|mpeg|wav))/i;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MEDIA_ID_RE = /^(img|aud)_[a-f0-9]{32}$/;
const ADMIN_AUTH_DDL =
  "CREATE TABLE IF NOT EXISTS admin_auth (id TEXT PRIMARY KEY, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, signing_secret TEXT NOT NULL, updated_at INTEGER NOT NULL)";

function jsonResp(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...extraHeaders,
    },
  });
}

function redirectResp(location) {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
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

async function readTextWithLimit(request, maxBytes) {
  const contentLen = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    return { tooLarge: true, text: "" };
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { tooLarge: true, text: "" };
  }
  return { tooLarge: false, text: new TextDecoder().decode(buf) };
}

function isHttpsRequest(request, url) {
  return url.protocol === "https:" || String(request.headers.get("x-forwarded-proto") || "").toLowerCase() === "https";
}

function extractAdminToken(request) {
  const authHeader = String(request.headers.get("authorization") || "").trim();
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (m && m[1]) return m[1].trim();
  const cookies = parseCookies(request.headers.get("cookie") || "");
  return cookies.linedog_admin || "";
}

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

/* ========== D1 Storage Helpers ========== */

async function readRoom(db, roomId) {
  const row = await db.prepare("SELECT data FROM rooms WHERE room_id = ?").bind(roomId).first();
  if (!row || !row.data) return null;
  try {
    return JSON.parse(row.data);
  } catch {
    return null;
  }
}

async function writeRoom(db, roomId, data) {
  const jsonStr = JSON.stringify(data);
  const now = Date.now();
  await db
    .prepare(
      "INSERT INTO rooms (room_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(room_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
    )
    .bind(roomId, jsonStr, now)
    .run();
}

async function deleteRoom(db, roomId) {
  await db.prepare("DELETE FROM rooms WHERE room_id = ?").bind(roomId).run();
}

async function listRooms(db) {
  const res = await db.prepare("SELECT room_id, data, updated_at FROM rooms ORDER BY updated_at DESC").all();
  const rows = Array.isArray(res?.results) ? res.results : [];
  const out = [];
  for (const row of rows) {
    let doc = null;
    try {
      doc = row.data ? JSON.parse(row.data) : null;
    } catch {
      doc = null;
    }
    out.push(buildRoomSummary(row.room_id, doc, Number(row.updated_at || 0)));
  }
  return out;
}

async function readAdminAuth(db) {
  try {
    const row = await db
      .prepare("SELECT id, password_salt, password_hash, signing_secret, updated_at FROM admin_auth WHERE id = ?")
      .bind("default")
      .first();
    if (row) return row;
    return await db
      .prepare("SELECT id, password_salt, password_hash, signing_secret, updated_at FROM admin_auth LIMIT 1")
      .first();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      return null;
    }
    throw err;
  }
}

async function insertAdminAuthOnce(db, record) {
  const id = record.id || "default";
  const sql =
    "INSERT OR IGNORE INTO admin_auth (id, password_salt, password_hash, signing_secret, updated_at) VALUES (?, ?, ?, ?, ?)";
  let result;
  try {
    result = await db
      .prepare(sql)
      .bind(id, record.password_salt, record.password_hash, record.signing_secret, record.updated_at)
      .run();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await db.prepare(ADMIN_AUTH_DDL).run();
      result = await db
        .prepare(sql)
        .bind(id, record.password_salt, record.password_hash, record.signing_secret, record.updated_at)
        .run();
    } else {
      throw err;
    }
  }
  return Number(result?.meta?.changes || 0) > 0;
}

async function writeAdminAuth(db, record) {
  const id = record.id || "default";
  const sql =
    "INSERT INTO admin_auth (id, password_salt, password_hash, signing_secret, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET password_salt = excluded.password_salt, password_hash = excluded.password_hash, signing_secret = excluded.signing_secret, updated_at = excluded.updated_at";
  try {
    await db
      .prepare(sql)
      .bind(id, record.password_salt, record.password_hash, record.signing_secret, record.updated_at)
      .run();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await db.prepare(ADMIN_AUTH_DDL).run();
      await db
        .prepare(sql)
        .bind(id, record.password_salt, record.password_hash, record.signing_secret, record.updated_at)
        .run();
      return;
    }
    throw err;
  }
}

/* ========== KV Media Helpers ========== */

async function deleteMediaIdsKv(kv, roomId, mediaIds) {
  if (!kv || !Array.isArray(mediaIds) || mediaIds.length === 0) return 0;
  let deleted = 0;
  await Promise.all(
    mediaIds.map(async (id) => {
      try {
        await kv.delete(`${roomId}/${id}`);
        deleted += 1;
      } catch {
        // best-effort cleanup
      }
    })
  );
  return deleted;
}

async function purgeRoomMediaKv(kv, roomId) {
  if (!kv) return 0;
  let cursor = undefined;
  const allKeys = [];
  const prefix = `${roomId}/`;
  do {
    const page = await kv.list(cursor ? { prefix, cursor } : { prefix });
    const keys = Array.isArray(page?.keys) ? page.keys : [];
    for (const k of keys) {
      if (k && typeof k.name === "string") allKeys.push(k.name);
    }
    cursor = page?.list_complete ? undefined : page?.cursor;
  } while (cursor);

  let deleted = 0;
  for (let i = 0; i < allKeys.length; i += 20) {
    const batch = allKeys.slice(i, i + 20);
    await Promise.all(
      batch.map(async (name) => {
        try {
          await kv.delete(name);
          deleted += 1;
        } catch {
          // best-effort cleanup
        }
      })
    );
  }
  return deleted;
}

/* ========== /api/room Handler ========== */

async function handleRoomApi(request, url, env) {
  const queryRoom = url.searchParams.get("room");
  const headerPin = request.headers.get("x-room-pin") || url.searchParams.get("pin") || "";

  if (request.method === "GET") {
    const roomId = sanitizeRoomId(queryRoom);
    if (!roomId) return jsonResp({ ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" }, 400);

    const existing = await readRoom(env.DB, roomId);
    if (!(await checkPinAuth(existing, roomId, headerPin))) {
      return jsonResp({ ok: false, locked: true, roomId, error: "🔒 这个小窝已上锁，请输入甜蜜口令解锁" }, 401);
    }

    if (url.searchParams.get("download") === "1") {
      return new Response(JSON.stringify(sanitizeClientView(existing) || { roomId }, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="linedog-memory-${roomId}.json"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return jsonResp({
      ok: true,
      roomId,
      hasPin: Boolean(existing?.pinHash),
      state: sanitizeClientView(existing),
      serverTime: Date.now(),
    });
  }

  if (request.method === "POST") {
    const contentLen = Number(request.headers.get("content-length") || "0");
    if (contentLen > 620_000) return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);

    const rawText = await request.text();
    if (rawText.length > 620_000) return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);

    const parsed = parseJsonSafe(rawText);
    if (!parsed.ok) return jsonResp({ ok: false, error: "无效的 JSON 请求体" }, 400);
    const payload = parsed.data;

    const roomId = sanitizeRoomId(queryRoom || payload.roomId);
    if (!roomId) return jsonResp({ ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" }, 400);

    const suppliedPin = headerPin || payload.pin || "";
    const existing = await readRoom(env.DB, roomId);
    if (!(await checkPinAuth(existing, roomId, suppliedPin))) {
      return jsonResp({ ok: false, locked: true, roomId, error: "🔒 口令不正确，无法修改加密小窝" }, 401);
    }

    // Lightweight anti-spoiler action: resolve_checkin_override (read-only lookup)
    if (payload.action === "resolve_checkin_override") {
      const date = String(payload.date || "").trim();
      if (!DATE_KEY_RE.test(date)) {
        return jsonResp({ ok: false, error: "无效的日期格式" }, 400);
      }
      const normCfg = existing ? normalizeAdminConfig(existing.adminConfig) : null;
      const dailyOverrides = normCfg?.dailyOverrides;
      const ov = dailyOverrides && Object.hasOwn(dailyOverrides, date) ? dailyOverrides[date] : null;
      return jsonResp({
        ok: true,
        roomId,
        date,
        override: ov ? { dogSlug: ov.dogSlug, customQuote: ov.customQuote || "" } : null,
      });
    }

    // Lightweight anti-spoiler action: consume_gacha_override (lookup + consume once)
    if (payload.action === "consume_gacha_override") {
      const poolId = String(payload.poolId || "").trim();
      if (!poolId) {
        return jsonResp({ ok: false, error: "缺少扭蛋池标识" }, 400);
      }
      if (!existing) {
        return jsonResp({ ok: true, roomId, poolId, override: null });
      }
      const normCfg = normalizeAdminConfig(existing.adminConfig);
      const overrides = normCfg.nextGachaOverride;
      const ov = overrides && Object.hasOwn(overrides, poolId) ? overrides[poolId] : null;
      if (!ov) {
        return jsonResp({ ok: true, roomId, poolId, override: null });
      }
      if (ov.once !== false) {
        delete normCfg.nextGachaOverride[poolId];
        const now = Date.now();
        const updated = {
          ...existing,
          adminConfig: normCfg,
          updatedAt: now,
          serverSavedAt: now,
        };
        await writeRoom(env.DB, roomId, updated);
      }
      return jsonResp({
        ok: true,
        roomId,
        poolId,
        override: { text: ov.text },
      });
    }

    // Locked frontend guard: never auto-create nonexistent or deleted room
    if (payload.lockedFrontend === true && !existing) {
      return jsonResp({ ok: false, notFound: true, error: "小窝不存在或已被移除" }, 404);
    }

    // Anti-resurrection guard: reject stale client pushes when adminEpoch advanced
    const existingEpoch = Number(existing?.adminEpoch || 0);
    const clientEpoch = Number(payload.clientAdminEpoch || 0);
    if (existing && existingEpoch > 0 && (!Number.isFinite(clientEpoch) || clientEpoch < existingEpoch)) {
      return jsonResp(
        {
          ok: false,
          conflict: true,
          roomId,
          hasPin: Boolean(existing.pinHash),
          state: sanitizeClientView(existing),
          serverTime: Date.now(),
        },
        409
      );
    }

    const enforceAcl = existing ? !normalizeAdminConfig(existing.adminConfig).allowFrontendEdit : false;
    const actorRole = payload.actorRole === "A" || payload.actorRole === "B" ? payload.actorRole : null;
    const merged = mergeRoomState(existing, payload.state || payload, roomId, { actorRole, enforceAcl });

    // Auto-clean dailyOverrides once corresponding checkin date is persisted
    if (merged.adminConfig?.dailyOverrides && merged.checkin?.days) {
      for (const dateKey of Object.keys(merged.adminConfig.dailyOverrides)) {
        if (merged.checkin.days[dateKey]) {
          delete merged.adminConfig.dailyOverrides[dateKey];
        }
      }
    }

    // Apply pinAction / notifyUpdate ONLY when frontend edit is allowed (!enforceAcl)
    if (!enforceAcl && payload.pinAction && typeof payload.pinAction === "object") {
      if (payload.pinAction.action === "set") {
        const np = String(payload.pinAction.newPin || "").trim();
        if (np.length < 2 || np.length > 16) {
          return jsonResp({ ok: false, error: "甜蜜口令长度需在 2~16 位之间" }, 400);
        }
        merged.pinHash = await hashRoomPin(roomId, np);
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

    await writeRoom(env.DB, roomId, merged);

    let pushResult = null;
    if (payload.pushNotify && typeof payload.pushNotify === "object") {
      const targetRole = payload.pushNotify.targetRole === "B" ? "B" : "A";
      const cfg = merged.notifySecrets?.[targetRole];
      const linkUrl =
        payload.lockedFrontend === true
          ? `${url.origin}/${targetRole === "B" ? "b" : "a"}/${encodeURIComponent(roomId)}`
          : `${url.origin}/?room=${encodeURIComponent(roomId)}`;
      pushResult = await dispatchExternalPush(cfg, {
        title: payload.pushNotify.title,
        content: payload.pushNotify.content,
        linkUrl,
      });
    }

    return jsonResp({
      ok: true,
      roomId,
      hasPin: Boolean(merged.pinHash),
      pushResult,
      state: sanitizeClientView(merged),
      serverTime: merged.serverSavedAt,
    });
  }

  return jsonResp({ ok: false, error: "Method not allowed" }, 405);
}

/* ========== /api/admin/* Handler ========== */

async function handleAdminApi(request, url, env) {
  const pathname = url.pathname;
  const isHttps = isHttpsRequest(request, url);
  const token = extractAdminToken(request);

  if (pathname === "/api/admin/status") {
    if (request.method !== "GET") return jsonResp({ ok: false, error: "Method not allowed" }, 405);
    const authRow = await readAdminAuth(env.DB);
    const initialized = Boolean(authRow);
    const authenticated = initialized ? await verifyAdminToken(token, authRow.signing_secret) : false;
    return jsonResp({ ok: true, initialized, authenticated });
  }

  if (pathname === "/api/admin/setup") {
    if (request.method !== "POST") return jsonResp({ ok: false, error: "Method not allowed" }, 405);
    const existingAuth = await readAdminAuth(env.DB);
    if (existingAuth) {
      return jsonResp({ ok: false, error: "管理员密码已初始化，禁止重复设置" }, 403);
    }
    const body = await readTextWithLimit(request, 32_000);
    if (body.tooLarge) return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);
    const parsed = parseJsonSafe(body.text);
    if (!parsed.ok) return jsonResp({ ok: false, error: "无效的 JSON 请求体" }, 400);

    let authRecord;
    try {
      authRecord = await createAdminAuthRecord(parsed.data.password);
    } catch (err) {
      return jsonResp({ ok: false, error: err instanceof Error ? err.message : "密码格式不正确" }, 400);
    }

    const inserted = await insertAdminAuthOnce(env.DB, authRecord);
    if (!inserted) {
      return jsonResp({ ok: false, error: "管理员密码已初始化，禁止重复设置" }, 403);
    }
    const newToken = await signAdminToken(authRecord.signing_secret, 86400);
    return jsonResp(
      { ok: true, initialized: true, authenticated: true, token: newToken },
      200,
      { "Set-Cookie": buildAdminCookie(newToken, isHttps, 86400) }
    );
  }

  if (pathname === "/api/admin/login") {
    if (request.method !== "POST") return jsonResp({ ok: false, error: "Method not allowed" }, 405);
    const authRow = await readAdminAuth(env.DB);
    if (!authRow) {
      return jsonResp({ ok: false, initialized: false, error: "尚未初始化管理员密码，请先设置密码" }, 400);
    }
    const body = await readTextWithLimit(request, 32_000);
    if (body.tooLarge) return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);
    const parsed = parseJsonSafe(body.text);
    if (!parsed.ok) return jsonResp({ ok: false, error: "无效的 JSON 请求体" }, 400);

    const valid = await verifyAdminPassword(authRow, parsed.data.password);
    if (!valid) {
      return jsonResp({ ok: false, error: "管理员密码不正确" }, 401);
    }
    const newToken = await signAdminToken(authRow.signing_secret, 86400);
    return jsonResp(
      { ok: true, authenticated: true, token: newToken },
      200,
      { "Set-Cookie": buildAdminCookie(newToken, isHttps, 86400) }
    );
  }

  if (pathname === "/api/admin/logout") {
    if (request.method !== "POST") return jsonResp({ ok: false, error: "Method not allowed" }, 405);
    return jsonResp(
      { ok: true, authenticated: false },
      200,
      { "Set-Cookie": buildAdminCookie("", isHttps, 0) }
    );
  }

  // All remaining /api/admin/* endpoints require valid admin session
  const authRow = await readAdminAuth(env.DB);
  const authenticated = authRow ? await verifyAdminToken(token, authRow.signing_secret) : false;
  if (!authenticated) {
    return jsonResp({ ok: false, error: "请先登录管理员后台" }, 401);
  }

  if (pathname === "/api/admin/password") {
    if (request.method !== "POST") return jsonResp({ ok: false, error: "Method not allowed" }, 405);
    const body = await readTextWithLimit(request, 32_000);
    if (body.tooLarge) return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);
    const parsed = parseJsonSafe(body.text);
    if (!parsed.ok) return jsonResp({ ok: false, error: "无效的 JSON 请求体" }, 400);

    const okOld = await verifyAdminPassword(authRow, parsed.data.oldPassword);
    if (!okOld) {
      return jsonResp({ ok: false, error: "原密码不正确" }, 401);
    }
    let nextAuth;
    try {
      nextAuth = await createAdminAuthRecord(parsed.data.newPassword);
    } catch (err) {
      return jsonResp({ ok: false, error: err instanceof Error ? err.message : "新密码格式不正确" }, 400);
    }

    await writeAdminAuth(env.DB, nextAuth);
    const newToken = await signAdminToken(nextAuth.signing_secret, 86400);
    return jsonResp(
      { ok: true, authenticated: true, token: newToken },
      200,
      { "Set-Cookie": buildAdminCookie(newToken, isHttps, 86400) }
    );
  }

  if (pathname === "/api/admin/rooms") {
    if (request.method !== "GET") return jsonResp({ ok: false, error: "Method not allowed" }, 405);
    const rooms = await listRooms(env.DB);
    return jsonResp({ ok: true, rooms, serverTime: Date.now() });
  }

  if (pathname === "/api/admin/room") {
    const queryRoom = url.searchParams.get("room");

    if (request.method === "GET") {
      const roomId = sanitizeRoomId(queryRoom);
      if (!roomId) return jsonResp({ ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" }, 400);
      const existing = await readRoom(env.DB, roomId);
      if (!existing) {
        return jsonResp({ ok: false, notFound: true, roomId, error: "小窝不存在" }, 404);
      }
      return jsonResp({
        ok: true,
        roomId,
        hasPin: Boolean(existing.pinHash),
        state: sanitizeAdminView(existing),
        serverTime: Date.now(),
      });
    }

    if (request.method === "POST") {
      const contentLen = Number(request.headers.get("content-length") || "0");
      if (contentLen > 1_500_000) return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);

      const rawText = await request.text();
      if (rawText.length > 1_500_000) return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);

      const parsed = parseJsonSafe(rawText);
      if (!parsed.ok) return jsonResp({ ok: false, error: "无效的 JSON 请求体" }, 400);
      const payload = parsed.data;

      const roomId = sanitizeRoomId(queryRoom || payload.roomId);
      if (!roomId) return jsonResp({ ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" }, 400);

      const section = String(payload.section || "").trim();
      if (!section) return jsonResp({ ok: false, error: "缺少保存模块 section 参数" }, 400);

      const existing = await readRoom(env.DB, roomId);

      if (section === "create") {
        if (existing) {
          return jsonResp({ ok: false, exists: true, roomId, error: "该小窝暗号已存在" }, 409);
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
            return jsonResp({ ok: false, error: err instanceof Error ? err.message : "安全配置无效" }, 400);
          }
        }
        await writeRoom(env.DB, roomId, created);
        return jsonResp({
          ok: true,
          roomId,
          created: true,
          hasPin: Boolean(created.pinHash),
          state: sanitizeAdminView(created),
          serverTime: created.serverSavedAt,
        });
      }

      if (!existing && section !== "replace") {
        return jsonResp({ ok: false, notFound: true, roomId, error: "小窝不存在" }, 404);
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
        return jsonResp({ ok: false, error: err instanceof Error ? err.message : "参数校验失败" }, 400);
      }

      await writeRoom(env.DB, roomId, nextDoc);

      const orphanedIds = existing ? findOrphanedMediaIds(existing, nextDoc) : [];
      const cleanedMediaCount = await deleteMediaIdsKv(env.MEDIA_KV, roomId, orphanedIds);

      return jsonResp({
        ok: true,
        roomId,
        hasPin: Boolean(nextDoc.pinHash),
        cleanedMediaCount,
        state: sanitizeAdminView(nextDoc),
        serverTime: nextDoc.serverSavedAt,
      });
    }

    if (request.method === "DELETE") {
      const roomId = sanitizeRoomId(queryRoom);
      if (!roomId) return jsonResp({ ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" }, 400);
      await deleteRoom(env.DB, roomId);
      const deletedMediaCount = await purgeRoomMediaKv(env.MEDIA_KV, roomId);
      return jsonResp({ ok: true, roomId, deleted: true, deletedMediaCount });
    }

    return jsonResp({ ok: false, error: "Method not allowed" }, 405);
  }

  return jsonResp({ ok: false, error: "Not found" }, 404);
}

/* ========== /api/media Handler ========== */

async function handleMediaApi(request, url, env) {
  const roomId = sanitizeRoomId(url.searchParams.get("room"));
  if (!roomId) return jsonResp({ ok: false, error: "无效的小窝暗号" }, 400);

  if (request.method === "GET") {
    const mediaId = String(url.searchParams.get("id") || "").trim();
    if (!MEDIA_ID_RE.test(mediaId)) {
      return new Response("Invalid media id", { status: 400 });
    }
    const { value, metadata } = await env.MEDIA_KV.getWithMetadata(`${roomId}/${mediaId}`, "arrayBuffer");
    if (!value) return new Response("Media not found", { status: 404 });
    return new Response(value, {
      status: 200,
      headers: {
        "Content-Type": metadata?.mimeType || "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }

  if (request.method === "POST") {
    const headerPin = request.headers.get("x-room-pin") || "";
    const roomDoc = await readRoom(env.DB, roomId);
    if (!(await checkPinAuth(roomDoc, roomId, headerPin))) {
      return jsonResp({ ok: false, locked: true, error: "🔒 需要正确的小窝口令才能上传照片或语音" }, 401);
    }

    const contentLen = Number(request.headers.get("content-length") || "0");
    if (contentLen > 1_450_000) return jsonResp({ ok: false, error: "媒体文件过大（请控制在 950KB 以内）" }, 413);

    const rawText = await request.text();
    if (rawText.length > 1_450_000) return jsonResp({ ok: false, error: "媒体文件过大（请控制在 950KB 以内）" }, 413);

    const parsed = parseJsonSafe(rawText);
    if (!parsed.ok) return jsonResp({ ok: false, error: "无效的 JSON 请求体" }, 400);
    const payload = parsed.data;

    const mimeType = String(payload.mimeType || "").trim();
    if (!ALLOWED_MIME.test(mimeType)) return jsonResp({ ok: false, error: "不支持的媒体格式" }, 400);

    const cleanBase64 = String(payload.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
    let bytes;
    try {
      bytes = base64ToBytes(cleanBase64);
    } catch {
      return jsonResp({ ok: false, error: "无效的媒体数据编码" }, 400);
    }
    if (bytes.byteLength < 32 || bytes.byteLength > 980_000) {
      return jsonResp({ ok: false, error: "媒体大小超出允许范围" }, 413);
    }

    const prefix = mimeType.startsWith("audio/") ? "aud_" : "img_";
    const mediaId = prefix + crypto.randomUUID().replace(/-/g, "");

    await env.MEDIA_KV.put(`${roomId}/${mediaId}`, bytes.buffer, {
      metadata: { mimeType, size: bytes.byteLength, createdAt: Date.now() },
    });

    const mediaUrl = `/api/media?room=${encodeURIComponent(roomId)}&id=${mediaId}`;
    return jsonResp({ ok: true, mediaId, mimeType, size: bytes.byteLength, url: mediaUrl });
  }

  return jsonResp({ ok: false, error: "Method not allowed" }, 405);
}

/* ========== Three-URL HTML Route Handler ========== */

async function handleHtmlRoutes(request, url, env) {
  const pathname = url.pathname;

  // /a/:roomId and /b/:roomId (dedicated locked frontends)
  if (/^\/(a|b)(?:\/|$)/i.test(pathname)) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405 });
    }
    const m = pathname.match(/^\/(a|b)\/([^/]+)\/?$/i);
    if (!m) return redirectResp("/");
    let decoded = "";
    try {
      decoded = decodeURIComponent(m[2]);
    } catch {
      return redirectResp("/");
    }
    if (!sanitizeRoomId(decoded)) return redirectResp("/");
    if (!env.ASSETS) return new Response("Not found", { status: 404 });
    return await env.ASSETS.fetch(
      new Request(new URL("/", url.origin), { method: request.method, headers: request.headers })
    );
  }

  // /admin and /admin/:roomId (visual admin console)
  if (/^\/admin(?:\/|$)/i.test(pathname)) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405 });
    }
    const m = pathname.match(/^\/admin(?:\/([^/]+))?\/?$/i);
    if (!m) return redirectResp("/admin");
    if (m[1]) {
      let decoded = "";
      try {
        decoded = decodeURIComponent(m[1]);
      } catch {
        return redirectResp("/admin");
      }
      if (!sanitizeRoomId(decoded)) return redirectResp("/admin");
    }
    if (!env.ASSETS) return new Response("Not found", { status: 404 });
    const assetRes = await env.ASSETS.fetch(
      new Request(new URL("/admin", url.origin), { method: request.method, headers: request.headers })
    );
    const headers = new Headers(assetRes.headers);
    headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers,
    });
  }

  return null;
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/api/manifest") {
        const manifest = buildDynamicManifest(url.searchParams.get("role"), url.searchParams.get("room"));
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: {
            "Content-Type": "application/manifest+json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }
      if (url.pathname === "/api/room") {
        return await handleRoomApi(request, url, env);
      }
      if (url.pathname === "/api/media") {
        return await handleMediaApi(request, url, env);
      }
      if (url.pathname.startsWith("/api/admin/")) {
        return await handleAdminApi(request, url, env);
      }

      const htmlResp = await handleHtmlRoutes(request, url, env);
      if (htmlResp) return htmlResp;

      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }
      return new Response("Not found", { status: 404 });
    } catch (err) {
      console.error(JSON.stringify({ level: "error", message: err instanceof Error ? err.message : String(err) }));
      return jsonResp({ ok: false, error: err instanceof Error ? err.message : "服务器开小差啦" }, 500);
    }
  },
};
