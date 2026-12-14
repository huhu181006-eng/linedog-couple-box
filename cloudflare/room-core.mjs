// Shared domain core for 线条小狗恋爱日记 v4.0
// Pure Web Standard APIs ONLY (zero Node.js built-ins) — runs identically in Cloudflare Workers and Node.js 24.

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MEDIA_ID_RE = /^(img|aud)_[a-zA-Z0-9_-]{4,64}$/;
const ROOM_ID_RE = /^[a-zA-Z0-9_-]{3,40}$/;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const DEFAULT_STARTER_COUPONS = [
  {
    id: "cp-massage",
    dogSlug: "pat-head",
    icon: "💆",
    title: "肩颈按摩 20 分钟券",
    desc: "累了随时出示此券，本小狗立刻提供五星级捏肩捶背服务，绝不敷衍！",
    from: "A",
    createdBy: "A",
    status: "active",
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    isScratch: false,
    scratched: true,
    used: false,
    usedAt: null,
    usedBy: null,
    deleted: false,
    createdAt: 1733900001000,
    updatedAt: 1733900001000,
  },
  {
    id: "cp-milktea",
    dogSlug: "drink-coffee",
    icon: "🧋",
    title: "全糖去冰奶茶召唤券",
    desc: "无论何时何地，凭此券可立刻召唤一杯你指定口味的快乐奶茶～",
    from: "B",
    createdBy: "B",
    status: "active",
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    isScratch: false,
    scratched: true,
    used: false,
    usedAt: null,
    usedBy: null,
    deleted: false,
    createdAt: 1733900002000,
    updatedAt: 1733900002000,
  },
  {
    id: "cp-hugpeace",
    dogSlug: "will-be-ok",
    icon: "🛡️",
    title: "免生闷气 · 先抱抱和好券",
    desc: "隐藏王牌券！吵架拌嘴时亮出此券，双方暂停讲道理，先抱紧 1 分钟再好好说 💕",
    from: "A",
    createdBy: "A",
    status: "active",
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    isScratch: true,
    scratched: false,
    used: false,
    usedAt: null,
    usedBy: null,
    deleted: false,
    createdAt: 1733900003000,
    updatedAt: 1733900003000,
  },
  {
    id: "cp-feast",
    dogSlug: "eat-noodle",
    icon: "🍽️",
    title: "钦点大餐买单券",
    desc: "今晚吃什么你说了算，本小狗乖乖买单外加剥虾夹菜一条龙服务！",
    from: "B",
    createdBy: "B",
    status: "active",
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    isScratch: true,
    scratched: false,
    used: false,
    usedAt: null,
    usedBy: null,
    deleted: false,
    createdAt: 1733900004000,
    updatedAt: 1733900004000,
  },
  {
    id: "cp-movie",
    dogSlug: "play-game",
    icon: "🎬",
    title: "周末电影绝对选片券",
    desc: "不管多冷门或多甜腻的片子，对方都要全程认真陪看外加准备零食！",
    from: "A",
    createdBy: "A",
    status: "active",
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    isScratch: false,
    scratched: true,
    used: false,
    usedAt: null,
    usedBy: null,
    deleted: false,
    createdAt: 1733900005000,
    updatedAt: 1733900005000,
  },
  {
    id: "cp-boss",
    dogSlug: "proud",
    icon: "👑",
    title: "今日听我的 · 小狗乖乖券",
    desc: "稀有隐藏款！限期一天内，你的话就是圣旨，小狗全程乖巧说“好嘞” 🐾",
    from: "B",
    createdBy: "B",
    status: "active",
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    isScratch: true,
    scratched: false,
    used: false,
    usedAt: null,
    usedBy: null,
    deleted: false,
    createdAt: 1733900006000,
    updatedAt: 1733900006000,
  },
];

const STARTER_COUPON_MAP = new Map(DEFAULT_STARTER_COUPONS.map((c) => [c.id, c]));

export function buildDynamicManifest(roleRaw, roomIdRaw) {
  const role = String(roleRaw || "").trim().toLowerCase();
  const roomId = sanitizeRoomId(roomIdRaw);
  const isLocked = (role === "a" || role === "b") && Boolean(roomId);
  const startUrl = isLocked ? `/${role}/${encodeURIComponent(roomId)}` : "/";
  const shortName = role === "a" ? "小白恋爱记" : role === "b" ? "小金毛恋爱记" : "小狗恋爱记";
  return {
    name: isLocked ? `线条小狗恋爱日记 · ${shortName}` : "线条小狗恋爱日记 · 私密相册与每日图鉴",
    short_name: shortName,
    description: "活页方格手账风情侣日常私密互动空间：102张零重复线条小狗动图、每日签到盲盒、自定义扭蛋机与真实合照语音手账。",
    start_url: startUrl,
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#fffcf6",
    theme_color: "#ff6b93",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
    ],
  };
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(byteLen) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function base64UrlEncodeBytes(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecodeToBytes(str) {
  const norm = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function base64UrlEncodeJson(obj) {
  return base64UrlEncodeBytes(textEncoder.encode(JSON.stringify(obj)));
}

function base64UrlDecodeJson(str) {
  return JSON.parse(textDecoder.decode(base64UrlDecodeToBytes(str)));
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(String(text)));
  return bytesToHex(new Uint8Array(digest));
}

async function hmacSha256Bytes(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(String(message)));
  return new Uint8Array(sig);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function pickNewer(a, b, key = "updatedAt") {
  if (!a) return b || null;
  if (!b) return a || null;
  return num(b[key]) >= num(a[key]) ? b : a;
}

/* ========== 1. 房间基础与密码 ========== */

export function sanitizeRoomId(raw) {
  const s = String(raw || "").trim();
  if (!ROOM_ID_RE.test(s)) return null;
  return s.toLowerCase();
}

export async function hashRoomPin(roomId, pin) {
  const cleanPin = String(pin || "").trim();
  if (!cleanPin) return "";
  return sha256Hex(`${roomId}::linedog-v3-salt::${cleanPin}`);
}

export function timingSafeHexEqual(a, b) {
  const s1 = String(a || "");
  const s2 = String(b || "");
  if (!s1 || s1.length !== s2.length) return false;
  const buf1 = textEncoder.encode(s1);
  const buf2 = textEncoder.encode(s2);
  if (buf1.length !== buf2.length) return false;
  if (typeof crypto?.subtle?.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(buf1, buf2);
  }
  let diff = 0;
  for (let i = 0; i < buf1.length; i++) diff |= buf1[i] ^ buf2[i];
  return diff === 0;
}

export function maskToken(t) {
  const s = String(t || "").trim();
  if (!s) return "";
  if (s.length <= 6) return "***";
  return `${s.slice(0, 3)}••••${s.slice(-3)}`;
}

export async function checkPinAuth(existing, roomId, suppliedPin) {
  if (!existing || !existing.pinHash) return true;
  if (!suppliedPin) return false;
  const candidate = await hashRoomPin(roomId, suppliedPin);
  return timingSafeHexEqual(candidate, existing.pinHash);
}

/* ========== 2. 管理员密码与 HMAC 会话 ========== */

export async function createAdminAuthRecord(password) {
  const pwd = String(password ?? "");
  if (pwd.length < 6 || pwd.length > 32) {
    throw new Error("管理员密码长度需在 6~32 位之间");
  }
  const password_salt = randomHex(16);
  const password_hash = await sha256Hex(`${password_salt}::${pwd}`);
  const signing_secret = randomHex(32);
  return {
    id: "default",
    password_salt,
    password_hash,
    signing_secret,
    updated_at: Date.now(),
  };
}

export async function verifyAdminPassword(authRow, password) {
  if (!authRow || typeof authRow !== "object") return false;
  const salt = authRow.password_salt || authRow.passwordSalt;
  const expectedHash = authRow.password_hash || authRow.passwordHash;
  const pwd = String(password ?? "");
  if (!salt || !expectedHash || !pwd) return false;
  const actualHash = await sha256Hex(`${salt}::${pwd}`);
  return timingSafeHexEqual(actualHash, expectedHash);
}

export async function signAdminToken(signingSecret, ttlSec = 86400) {
  const secret = String(signingSecret || "");
  if (!secret) throw new Error("Missing signing secret");
  const now = Date.now();
  const ttl = Number.isFinite(Number(ttlSec)) ? Number(ttlSec) : 86400;
  const payload = {
    v: 1,
    iat: now,
    exp: now + Math.round(ttl * 1000),
    jti: randomHex(8),
  };
  const payloadB64 = base64UrlEncodeJson(payload);
  const sigBytes = await hmacSha256Bytes(secret, payloadB64);
  const sigB64 = base64UrlEncodeBytes(sigBytes);
  return `${payloadB64}.${sigB64}`;
}

export async function verifyAdminToken(token, signingSecret) {
  try {
    const raw = String(token || "").trim();
    const secret = String(signingSecret || "");
    if (!raw || !secret) return false;
    const parts = raw.split(".");
    if (parts.length !== 2) return false;
    const [payloadB64, sigB64] = parts;
    if (!payloadB64 || !sigB64) return false;

    const expectedSigBytes = await hmacSha256Bytes(secret, payloadB64);
    const expectedSigB64 = base64UrlEncodeBytes(expectedSigBytes);
    if (!timingSafeHexEqual(sigB64, expectedSigB64)) return false;

    const payload = base64UrlDecodeJson(payloadB64);
    if (!payload || typeof payload !== "object") return false;
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return false;
    return Date.now() < payload.exp;
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader) {
  const out = {};
  const str = String(cookieHeader || "");
  if (!str) return out;
  for (const part of str.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function buildAdminCookie(token, isHttps = false, maxAgeSec = 86400) {
  const val = token ? String(token) : "";
  const age = Number.isFinite(Number(maxAgeSec)) ? Math.max(0, Math.trunc(Number(maxAgeSec))) : 86400;
  const parts = [
    `linedog_admin=${val}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${age}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

/* ========== 3. 视图脱敏与配置归一化 ========== */

function sanitizeDailyOverrides(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [dateKey, val] of Object.entries(raw)) {
    if (!DATE_KEY_RE.test(dateKey) || !isPlainObject(val)) continue;
    const dogSlug = String(val.dogSlug || "").trim();
    if (!dogSlug) continue;
    out[dateKey] = {
      dogSlug: dogSlug.slice(0, 80),
      customQuote: String(val.customQuote || "").trim().slice(0, 300),
    };
  }
  return out;
}

function sanitizeNextGachaOverride(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [poolId, val] of Object.entries(raw)) {
    const cleanPool = String(poolId || "").trim().slice(0, 60);
    if (!cleanPool || UNSAFE_KEYS.has(cleanPool) || !isPlainObject(val)) continue;
    const text = String(val.text || "").trim().slice(0, 200);
    if (!text) continue;
    out[cleanPool] = {
      text,
      once: val.once !== false,
    };
  }
  return out;
}

function isBlankString(v) {
  return typeof v === "string" && !v.trim();
}

export function normalizeAdminConfig(cfg) {
  const src = isPlainObject(cfg) ? cfg : {};
  const rawBoneOffset = src.boneOffset;
  const boneOffset =
    typeof rawBoneOffset !== "boolean" && rawBoneOffset !== null && !isBlankString(rawBoneOffset) && Number.isFinite(Number(rawBoneOffset))
      ? Math.trunc(Number(rawBoneOffset))
      : 0;

  const rawMakeup = src.makeupBoneCost;
  const makeupParsed =
    typeof rawMakeup !== "boolean" && rawMakeup !== null && !isBlankString(rawMakeup) && Number.isFinite(Number(rawMakeup))
      ? Math.trunc(Number(rawMakeup))
      : 3;
  const makeupBoneCost = Math.min(20, Math.max(0, makeupParsed));

  return {
    allowFrontendEdit: Boolean(src.allowFrontendEdit),
    boneOffset,
    makeupBoneCost,
    dailyOverrides: sanitizeDailyOverrides(src.dailyOverrides),
    nextGachaOverride: sanitizeNextGachaOverride(src.nextGachaOverride),
  };
}

function buildNotifyStatus(notifySecrets) {
  const secA = notifySecrets?.A;
  const secB = notifySecrets?.B;
  return {
    A: {
      provider: secA?.provider || "none",
      configured: Boolean(secA?.token && secA?.provider && secA.provider !== "none"),
      masked: maskToken(secA?.token),
    },
    B: {
      provider: secB?.provider || "none",
      configured: Boolean(secB?.token && secB?.provider && secB.provider !== "none"),
      masked: maskToken(secB?.token),
    },
  };
}

export function sanitizeClientView(stored) {
  if (!stored || typeof stored !== "object") return null;
  const clone = { ...stored };
  const hasPin = Boolean(clone.pinHash);
  delete clone.pinHash;
  const notifyStatus = buildNotifyStatus(clone.notifySecrets);
  delete clone.notifySecrets;

  const normCfg = normalizeAdminConfig(clone.adminConfig);
  clone.adminConfig = {
    allowFrontendEdit: normCfg.allowFrontendEdit,
    boneOffset: normCfg.boneOffset,
    makeupBoneCost: normCfg.makeupBoneCost,
  };
  clone.adminEpoch = num(clone.adminEpoch);
  clone.hasPin = hasPin;
  clone.notifyStatus = notifyStatus;
  return clone;
}

export function sanitizeAdminView(stored) {
  if (!stored || typeof stored !== "object") return null;
  const clone = { ...stored };
  const hasPin = Boolean(clone.pinHash);
  delete clone.pinHash;
  const notifyStatus = buildNotifyStatus(clone.notifySecrets);
  delete clone.notifySecrets;

  clone.adminConfig = normalizeAdminConfig(clone.adminConfig);
  clone.adminEpoch = num(clone.adminEpoch);
  clone.hasPin = hasPin;
  clone.notifyStatus = notifyStatus;
  return clone;
}

export function createEmptyRoomState(roomId, profilePatch = {}, opts = {}) {
  const cleanId = sanitizeRoomId(roomId) || String(roomId || "").trim().toLowerCase();
  const now = Date.now();
  const p = isPlainObject(profilePatch) ? profilePatch : {};
  const dogA = String(p.dogA || "").trim() || "小白";
  const dogB = String(p.dogB || "").trim() || "小金毛";
  const startDate = DATE_KEY_RE.test(String(p.startDate || "").trim())
    ? String(p.startDate).trim()
    : "2026-01-01";

  return {
    roomId: cleanId,
    version: 3,
    updatedAt: now,
    serverSavedAt: now,
    adminEpoch: now,
    pinHash: "",
    notifySecrets: { A: null, B: null },
    adminConfig: normalizeAdminConfig({}),
    profile: {
      dogA,
      dogB,
      startDate,
      updatedAt: now,
    },
    checkin: { days: {} },
    anniversaries: [],
    moods: { A: null, B: null },
    inbox: [],
    lastSignal: null,
    coupons: opts?.emptyCoupons ? [] : DEFAULT_STARTER_COUPONS.map((c) => ({ ...c })),
    checklist: {},
    customTasks: [],
    gachaCategories: [],
    gachaPools: {},
    lastGacha: null,
    memories: [],
  };
}

/* ========== 4. 房间合并、补签成本、兑换券审批状态机与写保护 ========== */

function mergeByIdArray(arrA = [], arrB = [], limit = 300, sortAsc = true) {
  const map = new Map();
  for (const item of Array.isArray(arrA) ? arrA : []) {
    if (item && typeof item.id === "string") map.set(item.id, item);
  }
  for (const item of Array.isArray(arrB) ? arrB : []) {
    if (!item || typeof item.id !== "string") continue;
    const prev = map.get(item.id);
    if (!prev || num(item.updatedAt) >= num(prev.updatedAt)) {
      map.set(item.id, item);
    }
  }
  const list = Array.from(map.values()).sort((x, y) =>
    sortAsc ? num(x.createdAt) - num(y.createdAt) : num(y.createdAt) - num(x.createdAt)
  );
  return sortAsc ? list.slice(-limit) : list.slice(0, limit);
}

function mergeAppendOnlyByIdArray(arrA = [], arrB = [], limit = 300, sortAsc = true, allowPinToggle = false) {
  const map = new Map();
  for (const item of Array.isArray(arrA) ? arrA : []) {
    if (item && typeof item.id === "string") map.set(item.id, item);
  }
  for (const item of Array.isArray(arrB) ? arrB : []) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) continue;
    const prev = map.get(item.id);
    if (!prev) {
      if (item.deleted) continue;
      map.set(item.id, { ...item, deleted: false });
    } else if (allowPinToggle && !item.deleted && num(item.updatedAt) >= num(prev.updatedAt) && item.pinned !== prev.pinned) {
      map.set(item.id, { ...prev, pinned: Boolean(item.pinned), updatedAt: num(item.updatedAt) });
    }
  }
  const list = Array.from(map.values()).sort((x, y) =>
    sortAsc ? num(x.createdAt) - num(y.createdAt) : num(y.createdAt) - num(x.createdAt)
  );
  return sortAsc ? list.slice(-limit) : list.slice(0, limit);
}

function mergeInboxArray(arrA = [], arrB = [], limit = 80, enforceAcl = false) {
  const map = new Map();
  for (const item of Array.isArray(arrA) ? arrA : []) {
    if (item && typeof item.id === "string") map.set(item.id, item);
  }
  for (const item of Array.isArray(arrB) ? arrB : []) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) continue;
    const prev = map.get(item.id);
    if (!prev) {
      if (enforceAcl && item.deleted) continue;
      map.set(item.id, enforceAcl ? { ...item, deleted: false } : item);
    } else if (enforceAcl) {
      map.set(item.id, {
        ...prev,
        readByA: Boolean(prev.readByA || item.readByA),
        readByB: Boolean(prev.readByB || item.readByB),
        deleted: Boolean(prev.deleted),
        updatedAt: Math.max(num(prev.updatedAt), num(item.updatedAt)),
      });
    } else {
      const newer = num(item.updatedAt) >= num(prev.updatedAt) ? item : prev;
      map.set(item.id, {
        ...newer,
        readByA: Boolean(prev.readByA || item.readByA),
        readByB: Boolean(prev.readByB || item.readByB),
        deleted: Boolean(prev.deleted || item.deleted),
      });
    }
  }
  return Array.from(map.values())
    .sort((x, y) => num(y.createdAt) - num(x.createdAt))
    .slice(0, limit);
}

function mergeKeyedRecords(recA = {}, recB = {}) {
  const out = {};
  const a = isPlainObject(recA) ? recA : {};
  const b = isPlainObject(recB) ? recB : {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (UNSAFE_KEYS.has(k)) continue;
    out[k] = pickNewer(a[k], b[k], "updatedAt");
  }
  return out;
}

export function mergeCheckinDays(daysA = {}, daysB = {}, defaultMakeupCost = 3) {
  const out = {};
  const a = isPlainObject(daysA) ? daysA : {};
  const b = isPlainObject(daysB) ? daysB : {};
  const fallbackCost =
    typeof defaultMakeupCost === "number" && Number.isFinite(defaultMakeupCost) && defaultMakeupCost >= 0
      ? Math.trunc(defaultMakeupCost)
      : 3;

  for (const dateKey of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!DATE_KEY_RE.test(dateKey)) continue;
    const da = isPlainObject(a[dateKey]) ? a[dateKey] : null;
    const db = isPlainObject(b[dateKey]) ? b[dateKey] : null;
    if (!da && !db) continue;
    if (!da) {
      const cloned = { ...db, date: dateKey, isMakeup: Boolean(db.isMakeup) };
      if (cloned.isMakeup) {
        if (typeof db.makeupCost === "number" && Number.isFinite(db.makeupCost) && db.makeupCost >= 0) {
          cloned.makeupCost = Math.trunc(db.makeupCost);
        } else {
          cloned.makeupCost = fallbackCost;
        }
      }
      out[dateKey] = cloned;
      continue;
    }
    if (!db) {
      out[dateKey] = da;
      continue;
    }

    const first =
      num(da.unlockedAt) > 0 && (num(db.unlockedAt) === 0 || num(da.unlockedAt) <= num(db.unlockedAt))
        ? da
        : db;

    const mergedDay = {
      ...first,
      date: dateKey,
      isMakeup: Boolean(first.isMakeup),
      signedA: Math.max(num(da.signedA), num(db.signedA)),
      signedB: Math.max(num(da.signedB), num(db.signedB)),
      noteA: num(db.signedA) >= num(da.signedA) && db.noteA ? db.noteA : da.noteA || db.noteA || "",
      noteB: num(db.signedB) >= num(da.signedB) && db.noteB ? db.noteB : da.noteB || db.noteB || "",
      updatedAt: Math.max(num(da.updatedAt), num(db.updatedAt)),
    };

    if (da.makeupCost !== undefined) {
      mergedDay.makeupCost = da.makeupCost;
    } else if (da.isMakeup) {
      // Historical makeup record without makeupCost stays undefined (frontend defaults to 3)
      delete mergedDay.makeupCost;
    } else if (mergedDay.isMakeup) {
      mergedDay.makeupCost =
        typeof db.makeupCost === "number" && Number.isFinite(db.makeupCost) && db.makeupCost >= 0
          ? Math.trunc(db.makeupCost)
          : fallbackCost;
    }

    out[dateKey] = mergedDay;
  }
  return out;
}

function getEffectiveCouponStatus(c) {
  if (!c || typeof c !== "object") return "active";
  if (c.status === "pending" || c.status === "active" || c.status === "rejected") {
    return c.status;
  }
  return "active";
}

function normalizeRole(role) {
  if (role === "A" || role === "B") return role;
  return null;
}

export function mergeCouponsWithPolicy(existingList = [], incomingList = [], opts = {}) {
  const actorRole = normalizeRole(opts?.actorRole);
  const enforceAcl = Boolean(opts?.enforceAcl);
  const isNewRoom = Boolean(opts?.isNewRoom);
  const limit = 150;
  const now = Date.now();

  const map = new Map();
  for (const item of Array.isArray(existingList) ? existingList : []) {
    if (item && typeof item.id === "string") map.set(item.id, item);
  }

  for (const inc of Array.isArray(incomingList) ? incomingList : []) {
    if (!inc || typeof inc.id !== "string" || !inc.id.trim()) continue;
    const prev = map.get(inc.id);

    if (!prev) {
      if (inc.deleted) continue;
      const starter = isNewRoom ? STARTER_COUPON_MAP.get(inc.id) : null;
      if (starter && inc.status !== "pending" && !inc.used) {
        map.set(inc.id, {
          ...starter,
          ...inc,
          id: starter.id,
          from: starter.from,
          createdBy: starter.from,
          status: "active",
          approvedBy: null,
          approvedAt: null,
          rejectedBy: null,
          rejectedAt: null,
          scratched: starter.isScratch ? Boolean(inc.scratched) : true,
          used: false,
          usedAt: null,
          usedBy: null,
          deleted: false,
          createdAt: num(inc.createdAt) || starter.createdAt,
          updatedAt: num(inc.updatedAt) || starter.updatedAt,
        });
        continue;
      }
      const creator = actorRole || normalizeRole(inc.createdBy) || (inc.from === "B" ? "B" : "A");
      map.set(inc.id, {
        ...inc,
        createdBy: creator,
        status: "pending",
        approvedBy: null,
        approvedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        scratched: inc.isScratch ? false : true,
        used: false,
        usedAt: null,
        usedBy: null,
        deleted: false,
        createdAt: num(inc.createdAt) || now,
        updatedAt: num(inc.updatedAt) || now,
      });
      continue;
    }

    const prevStatus = getEffectiveCouponStatus(prev);
    const creator = normalizeRole(prev.createdBy) || (prev.from === "B" ? "B" : "A");
    const allowMetadataEdit = !enforceAcl && num(inc.updatedAt) >= num(prev.updatedAt);
    const nextDeleted = allowMetadataEdit ? Boolean(prev.deleted || inc.deleted) : Boolean(prev.deleted);

    if (prevStatus === "pending") {
      if (inc.status === "active") {
        const approver = actorRole || normalizeRole(inc.approvedBy);
        const canApprove = Boolean(approver && approver !== creator);
        if (canApprove) {
          map.set(inc.id, {
            ...(allowMetadataEdit ? { ...prev, ...inc } : prev),
            id: prev.id,
            createdBy: creator,
            status: "active",
            approvedBy: approver,
            approvedAt: num(inc.approvedAt) || now,
            rejectedBy: null,
            rejectedAt: null,
            scratched: prev.isScratch ? false : Boolean(prev.scratched !== false),
            used: false,
            usedAt: null,
            usedBy: null,
            deleted: nextDeleted,
            createdAt: num(prev.createdAt),
            updatedAt: Math.max(num(prev.updatedAt), num(inc.updatedAt), now),
          });
        }
        // Self-approval or invalid approver is silently ignored; stays pending.
        continue;
      }

      if (inc.status === "rejected") {
        const rejecter = actorRole || normalizeRole(inc.rejectedBy);
        const canReject = Boolean(rejecter && rejecter !== creator);
        if (canReject) {
          map.set(inc.id, {
            ...(allowMetadataEdit ? { ...prev, ...inc } : prev),
            id: prev.id,
            createdBy: creator,
            status: "rejected",
            approvedBy: null,
            approvedAt: null,
            rejectedBy: rejecter,
            rejectedAt: num(inc.rejectedAt) || now,
            scratched: prev.isScratch ? false : Boolean(prev.scratched),
            used: false,
            usedAt: null,
            usedBy: null,
            deleted: nextDeleted,
            createdAt: num(prev.createdAt),
            updatedAt: Math.max(num(prev.updatedAt), num(inc.updatedAt), now),
          });
        }
        continue;
      }

      // Any other mutation on pending coupon (e.g. trying to redeem or scratch) is blocked.
      if (allowMetadataEdit && nextDeleted !== Boolean(prev.deleted)) {
        map.set(inc.id, { ...prev, deleted: nextDeleted, updatedAt: Math.max(num(prev.updatedAt), num(inc.updatedAt)) });
      }
      continue;
    }

    if (prevStatus === "rejected") {
      // Rejected coupons cannot be activated or redeemed from frontend.
      if (allowMetadataEdit && nextDeleted !== Boolean(prev.deleted)) {
        map.set(inc.id, { ...prev, deleted: nextDeleted, updatedAt: Math.max(num(prev.updatedAt), num(inc.updatedAt)) });
      }
      continue;
    }

    // prevStatus === "active" (includes legacy coupons without explicit status)
    const scratchTransition = !prev.scratched && Boolean(inc.scratched || inc.used);
    const useTransition = !prev.used && Boolean(inc.used);
    const hasMonotonicTransition = scratchTransition || useTransition;
    if (!hasMonotonicTransition && !allowMetadataEdit) {
      continue;
    }

    const baseObj = allowMetadataEdit ? { ...prev, ...inc } : { ...prev };
    const nextUsed = Boolean(prev.used || inc.used);
    const nextScratched = Boolean(prev.scratched || inc.scratched || nextUsed);

    let nextUsedAt = prev.usedAt ?? null;
    let nextUsedBy = prev.usedBy ?? null;
    if (useTransition) {
      nextUsedAt = num(inc.usedAt) || now;
      nextUsedBy = actorRole || normalizeRole(inc.usedBy) || null;
    }

    map.set(inc.id, {
      ...baseObj,
      id: prev.id,
      status: "active",
      createdBy: prev.createdBy ?? baseObj.createdBy,
      approvedBy: prev.approvedBy ?? null,
      approvedAt: prev.approvedAt ?? null,
      rejectedBy: null,
      rejectedAt: null,
      scratched: nextScratched,
      used: nextUsed,
      usedAt: nextUsedAt,
      usedBy: nextUsedBy,
      deleted: nextDeleted,
      createdAt: num(prev.createdAt),
      updatedAt: hasMonotonicTransition
        ? Math.max(num(prev.updatedAt), num(inc.updatedAt), now)
        : Math.max(num(prev.updatedAt), num(inc.updatedAt)),
    });
  }

  return Array.from(map.values())
    .sort((x, y) => num(x.createdAt) - num(y.createdAt))
    .slice(-limit);
}

export function mergeRoomState(existing, incoming, roomId, opts = {}) {
  const hasExisting = isPlainObject(existing);
  const base = hasExisting ? existing : {};
  const patch = isPlainObject(incoming) ? incoming : {};
  const now = Date.now();

  const actorRole = normalizeRole(opts?.actorRole);
  const adminConfig = normalizeAdminConfig(base.adminConfig);
  const enforceAcl =
    typeof opts?.enforceAcl === "boolean"
      ? opts.enforceAcl
      : hasExisting
        ? !adminConfig.allowFrontendEdit
        : false;

  const defaultProfile = {
    dogA: "小白",
    dogB: "小金毛",
    startDate: "2026-01-01",
    updatedAt: 0,
  };
  const nextProfile =
    enforceAcl && base.profile
      ? base.profile
      : pickNewer(base.profile, patch.profile, "updatedAt") || defaultProfile;

  let nextMoodA = pickNewer(base.moods?.A, patch.moods?.A, "updatedAt");
  let nextMoodB = pickNewer(base.moods?.B, patch.moods?.B, "updatedAt");
  if (actorRole === "A") {
    nextMoodB = base.moods?.B || null;
  } else if (actorRole === "B") {
    nextMoodA = base.moods?.A || null;
  }

  return {
    roomId,
    version: 3,
    updatedAt: now,
    serverSavedAt: now,
    adminEpoch: num(base.adminEpoch),
    adminConfig,
    pinHash: base.pinHash || "",
    notifySecrets: base.notifySecrets || { A: null, B: null },
    profile: nextProfile,
    checkin: {
      days: mergeCheckinDays(base.checkin?.days, patch.checkin?.days, adminConfig.makeupBoneCost),
    },
    anniversaries: enforceAcl
      ? mergeAppendOnlyByIdArray(base.anniversaries, patch.anniversaries, 50, true, false)
      : mergeByIdArray(base.anniversaries, patch.anniversaries, 50, true),
    moods: {
      A: nextMoodA,
      B: nextMoodB,
    },
    inbox: mergeInboxArray(base.inbox, patch.inbox, 80, enforceAcl),
    lastSignal: pickNewer(base.lastSignal, patch.lastSignal, "ts"),
    coupons: mergeCouponsWithPolicy(base.coupons, patch.coupons, { actorRole, enforceAcl, isNewRoom: !hasExisting }),
    checklist: mergeKeyedRecords(base.checklist, patch.checklist),
    customTasks: enforceAcl
      ? mergeAppendOnlyByIdArray(base.customTasks, patch.customTasks, 150, true, false)
      : mergeByIdArray(base.customTasks, patch.customTasks, 150, true),
    gachaCategories: mergeByIdArray(base.gachaCategories, patch.gachaCategories, 40, true),
    gachaPools: mergeKeyedRecords(base.gachaPools, patch.gachaPools),
    lastGacha: pickNewer(base.lastGacha, patch.lastGacha, "ts"),
    memories: enforceAcl
      ? mergeAppendOnlyByIdArray(base.memories, patch.memories, 300, false, true)
      : mergeByIdArray(base.memories, patch.memories, 300, false),
  };
}

/* ========== 5. 后台分模块权威更新 ========== */

function validateStrictInt(raw, fieldName) {
  if (typeof raw === "boolean" || raw === null || isBlankString(raw)) {
    throw new Error(`${fieldName} 必须是有限整数`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`${fieldName} 必须是有限整数`);
  }
  return n;
}

function applyNotifyUpdateItem(secrets, item, now) {
  if (!isPlainObject(item)) return;
  const role = normalizeRole(item.role);
  if (!role) return;
  const provider = String(item.provider || "none").trim();
  const token = String(item.token || "").trim();
  if (provider === "none" || !token) {
    secrets[role] = null;
  } else if (provider === "pushplus" || provider === "bark") {
    secrets[role] = { provider, token, updatedAt: now };
  }
}

export async function applyAdminSectionPatch(existing, section, data, roomId) {
  const cleanRoomId =
    sanitizeRoomId(roomId || existing?.roomId) ||
    String(roomId || existing?.roomId || "").trim().toLowerCase();
  const base = isPlainObject(existing)
    ? { ...existing }
    : createEmptyRoomState(cleanRoomId);

  const now = Date.now();
  const nextAdminEpoch = Math.max(now, num(base.adminEpoch) + 1);
  const payload = isPlainObject(data) ? data : {};

  const next = {
    ...base,
    roomId: cleanRoomId,
    version: 3,
    updatedAt: now,
    serverSavedAt: now,
    adminEpoch: nextAdminEpoch,
    adminConfig: normalizeAdminConfig(base.adminConfig),
    pinHash: base.pinHash || "",
    notifySecrets: {
      A: base.notifySecrets?.A || null,
      B: base.notifySecrets?.B || null,
    },
  };

  switch (section) {
    case "profile": {
      const p = isPlainObject(payload.profile) ? payload.profile : payload;
      const cur = isPlainObject(base.profile)
        ? base.profile
        : { dogA: "小白", dogB: "小金毛", startDate: "2026-01-01", updatedAt: 0 };
      const dogA = p.dogA !== undefined ? String(p.dogA || "").trim() || "小白" : cur.dogA;
      const dogB = p.dogB !== undefined ? String(p.dogB || "").trim() || "小金毛" : cur.dogB;
      const rawDate = p.startDate !== undefined ? String(p.startDate || "").trim() : cur.startDate;
      const startDate = DATE_KEY_RE.test(rawDate) ? rawDate : cur.startDate || "2026-01-01";
      next.profile = { ...cur, dogA, dogB, startDate, updatedAt: now };
      if (Array.isArray(payload.anniversaries)) {
        next.anniversaries = payload.anniversaries
          .filter((a) => isPlainObject(a) && typeof a.id === "string" && a.id.trim())
          .slice(0, 50)
          .map((a) => ({
            ...a,
            deleted: Boolean(a.deleted),
            createdAt: num(a.createdAt) || now,
            updatedAt: num(a.updatedAt) || now,
          }));
      }
      break;
    }

    case "adminConfig": {
      const cfgIn = isPlainObject(payload.adminConfig) ? payload.adminConfig : payload;
      const curCfg = normalizeAdminConfig(base.adminConfig);
      const mergedCfg = { ...curCfg };

      if (cfgIn.allowFrontendEdit !== undefined) {
        mergedCfg.allowFrontendEdit = Boolean(cfgIn.allowFrontendEdit);
      }
      if (cfgIn.boneOffset !== undefined) {
        mergedCfg.boneOffset = validateStrictInt(cfgIn.boneOffset, "boneOffset");
      }
      if (cfgIn.makeupBoneCost !== undefined) {
        const cost = validateStrictInt(cfgIn.makeupBoneCost, "makeupBoneCost");
        if (cost < 0 || cost > 20) {
          throw new Error("makeupBoneCost 必须在 0~20 之间");
        }
        mergedCfg.makeupBoneCost = cost;
      }
      if (cfgIn.dailyOverrides !== undefined) {
        mergedCfg.dailyOverrides = sanitizeDailyOverrides(cfgIn.dailyOverrides);
      }
      if (cfgIn.nextGachaOverride !== undefined) {
        mergedCfg.nextGachaOverride = sanitizeNextGachaOverride(cfgIn.nextGachaOverride);
      }

      next.adminConfig = normalizeAdminConfig(mergedCfg);
      break;
    }

    case "checkin": {
      const rawDays = isPlainObject(payload.checkin?.days)
        ? payload.checkin.days
        : isPlainObject(payload.days)
          ? payload.days
          : {};
      const cleanedDays = {};
      for (const [dateKey, rec] of Object.entries(rawDays)) {
        if (!DATE_KEY_RE.test(dateKey) || !isPlainObject(rec)) continue;
        cleanedDays[dateKey] = {
          ...rec,
          date: dateKey,
          isMakeup: Boolean(rec.isMakeup),
          unlockedAt: num(rec.unlockedAt) || num(rec.signedA) || num(rec.signedB) || now,
          updatedAt: num(rec.updatedAt) || now,
        };
      }
      next.checkin = { days: cleanedDays };
      break;
    }

    case "gacha": {
      if (Array.isArray(payload.gachaCategories)) {
        next.gachaCategories = payload.gachaCategories
          .filter((c) => isPlainObject(c) && typeof c.id === "string" && c.id.trim())
          .slice(0, 40);
      }
      if (isPlainObject(payload.gachaPools)) {
        next.gachaPools = payload.gachaPools;
      }
      if ("lastGacha" in payload) {
        next.lastGacha = payload.lastGacha || null;
      }
      break;
    }

    case "coupons": {
      const rawList = Array.isArray(data) ? data : Array.isArray(payload.coupons) ? payload.coupons : [];
      next.coupons = rawList
        .filter((c) => isPlainObject(c) && typeof c.id === "string" && c.id.trim())
        .slice(0, 150)
        .map((c) => {
          const used = Boolean(c.used);
          const status =
            c.status === "pending" || c.status === "rejected" || c.status === "active"
              ? c.status
              : "active";
          const isPending = status === "pending";
          const isRejected = status === "rejected";
          return {
            ...c,
            status,
            approvedBy: isPending || isRejected ? null : c.approvedBy ?? null,
            approvedAt: isPending || isRejected ? null : c.approvedAt ?? null,
            rejectedBy: isRejected ? c.rejectedBy ?? null : null,
            rejectedAt: isRejected ? c.rejectedAt ?? null : null,
            used,
            usedAt: used ? num(c.usedAt) || now : null,
            usedBy: used ? c.usedBy || null : null,
            scratched: c.isScratch ? Boolean(c.scratched) : c.scratched !== false,
            deleted: Boolean(c.deleted),
            createdAt: num(c.createdAt) || now,
            updatedAt: num(c.updatedAt) || now,
          };
        });
      break;
    }

    case "checklist": {
      if (isPlainObject(payload.checklist)) {
        next.checklist = payload.checklist;
      }
      if (Array.isArray(payload.customTasks)) {
        next.customTasks = payload.customTasks
          .filter((t) => isPlainObject(t) && typeof t.id === "string" && t.id.trim())
          .slice(0, 150);
      }
      break;
    }

    case "memories": {
      const rawList = Array.isArray(data) ? data : Array.isArray(payload.memories) ? payload.memories : [];
      next.memories = rawList
        .filter((m) => isPlainObject(m) && typeof m.id === "string" && m.id.trim())
        .slice(0, 300)
        .map((m) => ({
          ...m,
          deleted: Boolean(m.deleted),
          createdAt: num(m.createdAt) || now,
          updatedAt: num(m.updatedAt) || now,
        }));
      break;
    }

    case "inbox": {
      const rawList = Array.isArray(data) ? data : Array.isArray(payload.inbox) ? payload.inbox : [];
      next.inbox = rawList
        .filter((m) => isPlainObject(m) && typeof m.id === "string" && m.id.trim())
        .slice(0, 80);
      if ("lastSignal" in payload) {
        next.lastSignal = payload.lastSignal || null;
      }
      break;
    }

    case "security": {
      if (isPlainObject(payload.pinAction)) {
        if (payload.pinAction.action === "set") {
          const np = String(payload.pinAction.newPin || "").trim();
          if (np.length < 2 || np.length > 16) {
            throw new Error("甜蜜口令长度需在 2~16 位之间");
          }
          next.pinHash = await hashRoomPin(cleanRoomId, np);
        } else if (payload.pinAction.action === "clear") {
          next.pinHash = "";
        }
      }
      if (isPlainObject(payload.notifyUpdate)) {
        applyNotifyUpdateItem(next.notifySecrets, payload.notifyUpdate, now);
      }
      if (Array.isArray(payload.notifyUpdates)) {
        for (const item of payload.notifyUpdates) {
          applyNotifyUpdateItem(next.notifySecrets, item, now);
        }
      }
      if (isPlainObject(payload.notify)) {
        for (const role of ["A", "B"]) {
          if (isPlainObject(payload.notify[role])) {
            applyNotifyUpdateItem(next.notifySecrets, { role, ...payload.notify[role] }, now);
          }
        }
      }
      break;
    }

    case "replace": {
      const src = isPlainObject(payload.state) ? payload.state : payload;
      const fallback = createEmptyRoomState(cleanRoomId);
      const replaced = {
        ...fallback,
        ...src,
        roomId: cleanRoomId,
        version: 3,
        updatedAt: now,
        serverSavedAt: now,
        adminEpoch: nextAdminEpoch,
        pinHash: base.pinHash || "",
        notifySecrets: next.notifySecrets,
        adminConfig: normalizeAdminConfig(src.adminConfig ?? base.adminConfig),
        profile: isPlainObject(src.profile) ? { ...fallback.profile, ...src.profile } : fallback.profile,
        checkin: { days: isPlainObject(src.checkin?.days) ? src.checkin.days : {} },
        anniversaries: Array.isArray(src.anniversaries) ? src.anniversaries.slice(0, 50) : [],
        moods: { A: src.moods?.A || null, B: src.moods?.B || null },
        inbox: Array.isArray(src.inbox) ? src.inbox.slice(0, 80) : [],
        lastSignal: src.lastSignal || null,
        coupons: Array.isArray(src.coupons) ? src.coupons.slice(0, 150) : [],
        checklist: isPlainObject(src.checklist) ? src.checklist : {},
        customTasks: Array.isArray(src.customTasks) ? src.customTasks.slice(0, 150) : [],
        gachaCategories: Array.isArray(src.gachaCategories) ? src.gachaCategories.slice(0, 40) : [],
        gachaPools: isPlainObject(src.gachaPools) ? src.gachaPools : {},
        lastGacha: src.lastGacha || null,
        memories: Array.isArray(src.memories) ? src.memories.slice(0, 300) : [],
      };
      delete replaced.hasPin;
      delete replaced.notifyStatus;
      return replaced;
    }

    default:
      throw new Error(`Unsupported admin section: ${section}`);
  }

  return next;
}

/* ========== 6. 媒体引用追踪 ========== */

function extractMediaIdFromRef(ref) {
  if (typeof ref !== "string") return null;
  const s = ref.trim();
  if (!s) return null;
  if (MEDIA_ID_RE.test(s)) return s;
  if (s.includes("id=") || s.includes("/api/media")) {
    try {
      const parsed = new URL(s, "https://local.invalid");
      const id = (parsed.searchParams.get("id") || "").trim();
      if (MEDIA_ID_RE.test(id)) return id;
    } catch {
      // fall through
    }
  }
  return null;
}

function collectMediaFromObj(obj, set) {
  if (!isPlainObject(obj)) return;
  for (const field of ["photoUrl", "audioUrl", "mediaId"]) {
    const id = extractMediaIdFromRef(obj[field]);
    if (id) set.add(id);
  }
}

export function extractMediaIdsFromRoom(roomDoc) {
  const ids = new Set();
  if (!isPlainObject(roomDoc)) return [];

  if (Array.isArray(roomDoc.memories)) {
    for (const m of roomDoc.memories) {
      if (!isPlainObject(m) || m.deleted) continue;
      collectMediaFromObj(m, ids);
    }
  }

  if (isPlainObject(roomDoc.checklist)) {
    for (const rec of Object.values(roomDoc.checklist)) {
      collectMediaFromObj(rec, ids);
    }
  }

  if (Array.isArray(roomDoc.inbox)) {
    for (const item of roomDoc.inbox) {
      if (!isPlainObject(item) || item.deleted) continue;
      collectMediaFromObj(item, ids);
    }
  }

  if (isPlainObject(roomDoc.checkin?.days)) {
    for (const day of Object.values(roomDoc.checkin.days)) {
      collectMediaFromObj(day, ids);
    }
  }

  return Array.from(ids);
}

export function findOrphanedMediaIds(prevDoc, nextDoc) {
  const prevIds = extractMediaIdsFromRoom(prevDoc);
  const nextSet = new Set(extractMediaIdsFromRoom(nextDoc));
  return prevIds.filter((id) => !nextSet.has(id));
}

/* ========== 7. 外部推送 ========== */

export async function dispatchExternalPush(secretCfg, { title, content, linkUrl }) {
  if (!secretCfg || !secretCfg.token || !secretCfg.provider || secretCfg.provider === "none") {
    return { sent: false, reason: "not_configured" };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    if (secretCfg.provider === "pushplus") {
      const res = await fetch("https://www.pushplus.plus/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          token: secretCfg.token.trim(),
          title: title || "🐶 线条小狗恋爱提醒",
          content: `${content}<br/><br/><a href="${linkUrl}">👉 点击打开我们的小狗小窝查看</a>`,
          template: "html",
        }),
      });
      const data = await res.json().catch(() => ({}));
      return { sent: res.ok && (data.code === 200 || !data.code), provider: "pushplus", detail: data.msg || "ok" };
    }
    if (secretCfg.provider === "bark") {
      const raw = secretCfg.token.trim().replace(/\/+$/, "");
      const endpoint = raw.startsWith("http") ? raw : `https://api.day.app/${encodeURIComponent(raw)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        signal: ctrl.signal,
        body: JSON.stringify({
          title: title || "🐶 线条小狗恋爱提醒",
          body: content,
          group: "线条小狗",
          url: linkUrl,
        }),
      });
      return { sent: res.ok, provider: "bark" };
    }
    return { sent: false, reason: "unknown_provider" };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "push_error" };
  } finally {
    clearTimeout(timer);
  }
}
