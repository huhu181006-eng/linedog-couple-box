import crypto from "node:crypto";

export function sanitizeRoomId(raw) {
  const s = String(raw || "").trim();
  if (!/^[a-zA-Z0-9_-]{3,40}$/.test(s)) return null;
  return s.toLowerCase();
}

export function hashRoomPin(roomId, pin) {
  const cleanPin = String(pin || "").trim();
  if (!cleanPin) return "";
  return crypto
    .createHash("sha256")
    .update(`${roomId}::linedog-v3-salt::${cleanPin}`)
    .digest("hex");
}

function maskToken(t) {
  const s = String(t || "").trim();
  if (!s) return "";
  if (s.length <= 6) return "***";
  return `${s.slice(0, 3)}••••${s.slice(-3)}`;
}

export function sanitizeClientView(stored) {
  if (!stored || typeof stored !== "object") return null;
  const clone = { ...stored };
  const hasPin = Boolean(clone.pinHash);
  delete clone.pinHash;

  const secA = clone.notifySecrets?.A;
  const secB = clone.notifySecrets?.B;
  delete clone.notifySecrets;

  clone.hasPin = hasPin;
  clone.notifyStatus = {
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
  return clone;
}

function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function pickNewer(a, b, key = "updatedAt") {
  if (!a) return b || null;
  if (!b) return a || null;
  return num(b[key]) >= num(a[key]) ? b : a;
}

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

// 未读互动信箱合并：readByA / readByB 一旦为 true 永不回退为 false，确保绝不漏读也不重复弹窗
function mergeInboxArray(arrA = [], arrB = [], limit = 80) {
  const map = new Map();
  for (const item of Array.isArray(arrA) ? arrA : []) {
    if (item && typeof item.id === "string") map.set(item.id, item);
  }
  for (const item of Array.isArray(arrB) ? arrB : []) {
    if (!item || typeof item.id !== "string") continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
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
  const a = recA && typeof recA === "object" ? recA : {};
  const b = recB && typeof recB === "object" ? recB : {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    out[k] = pickNewer(a[k], b[k], "updatedAt");
  }
  return out;
}

function mergeCheckinDays(daysA = {}, daysB = {}) {
  const out = {};
  const a = daysA && typeof daysA === "object" ? daysA : {};
  const b = daysB && typeof daysB === "object" ? daysB : {};
  for (const dateKey of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const da = a[dateKey];
    const db = b[dateKey];
    if (!da) {
      out[dateKey] = db;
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
    out[dateKey] = {
      ...first,
      date: dateKey,
      isMakeup: Boolean(first.isMakeup),
      signedA: Math.max(num(da.signedA), num(db.signedA)),
      signedB: Math.max(num(da.signedB), num(db.signedB)),
      noteA: num(db.signedA) >= num(da.signedA) && db.noteA ? db.noteA : da.noteA || db.noteA || "",
      noteB: num(db.signedB) >= num(da.signedB) && db.noteB ? db.noteB : da.noteB || db.noteB || "",
      updatedAt: Math.max(num(da.updatedAt), num(db.updatedAt)),
    };
  }
  return out;
}

export function mergeRoomState(existing, incoming, roomId) {
  const base = existing && typeof existing === "object" ? existing : {};
  const patch = incoming && typeof incoming === "object" ? incoming : {};
  const now = Date.now();

  const merged = {
    roomId,
    version: 3,
    updatedAt: now,
    serverSavedAt: now,
    // Preserve server-side secrets unless explicitly modified by room handler
    pinHash: base.pinHash || "",
    notifySecrets: base.notifySecrets || { A: null, B: null },
    profile: pickNewer(base.profile, patch.profile, "updatedAt") || {
      dogA: "小白",
      dogB: "小金毛",
      startDate: "2026-01-01",
      updatedAt: 0,
    },
    checkin: {
      days: mergeCheckinDays(base.checkin?.days, patch.checkin?.days),
    },
    anniversaries: mergeByIdArray(base.anniversaries, patch.anniversaries, 50, true),
    moods: {
      A: pickNewer(base.moods?.A, patch.moods?.A, "updatedAt"),
      B: pickNewer(base.moods?.B, patch.moods?.B, "updatedAt"),
    },
    inbox: mergeInboxArray(base.inbox, patch.inbox, 80),
    lastSignal: pickNewer(base.lastSignal, patch.lastSignal, "ts"),
    coupons: mergeByIdArray(base.coupons, patch.coupons, 150, true),
    checklist: mergeKeyedRecords(base.checklist, patch.checklist),
    customTasks: mergeByIdArray(base.customTasks, patch.customTasks, 150, true),
    gachaCategories: mergeByIdArray(base.gachaCategories, patch.gachaCategories, 40, true),
    gachaPools: mergeKeyedRecords(base.gachaPools, patch.gachaPools),
    lastGacha: pickNewer(base.lastGacha, patch.lastGacha, "ts"),
    memories: mergeByIdArray(base.memories, patch.memories, 300, false),
  };

  return merged;
}
