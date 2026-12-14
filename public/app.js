import { CHECKIN_PUPPY_DEX, UI_MOOD_DOGS } from "./dogs-catalog.js";
import {
  resolveDogSrc,
  MEMORY_STICKER_SLUGS,
  GACHA_CELEBRATE_SLUGS,
  COUPON_DOG_CHOICES,
  DEFAULT_GACHA_POOLS,
  DEFAULT_COUPONS,
  CHECKLIST_CATEGORIES,
  DEFAULT_CHECKLIST,
  getLoveRank,
} from "./data.js";
import {
  soundEnabled,
  setSoundEnabled,
  playPop,
  playGachaTick,
  playWin,
  playStamp,
  spawnParticles,
  renderDailyCheckinCardPNG,
  renderCouponReceiptPNG,
  renderChecklistPosterPNG,
  renderInvitePosterPNG,
} from "./poster.js";
import { drawQrToCanvas } from "./qr.js";

const POOL_ICONS = ["🥤", "🎁", "🎬", "🍰", "✈️", "🎮", "🍜", "🎡", "🛍️", "🐾"];
const ANNIV_DOGS = ["happy-birthday", "hold-rose", "drive", "firework", "gift-you"];
const DEFAULT_ROOM_ID = "sweet-puppies";
const MAKEUP_BONE_COST = 3;

export function getLocalDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseLocalDate(str) {
  const parts = String(str || "2026-01-01").split("-").map(Number);
  return new Date(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1);
}

const WEEKDAY_NAMES = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

function sanitizeRoom(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return /^[a-z0-9_-]{3,40}$/.test(s) ? s : null;
}

export function parseLockedRoute(pathname = window.location.pathname) {
  const lockedMatch = String(pathname || "").match(/^\/(a|b)\/([a-z0-9_-]{3,40})\/?$/i);
  if (!lockedMatch) return null;
  return {
    role: lockedMatch[1].toUpperCase(),
    roomId: lockedMatch[2].toLowerCase(),
  };
}

const lockedRoute = parseLockedRoute();
const isLockedFrontend = Boolean(lockedRoute);
const urlParams = new URLSearchParams(window.location.search);
const urlRoomParam = isLockedFrontend ? null : sanitizeRoom(urlParams.get("room"));
const urlPinParam = String(urlParams.get("pin") || "").trim();

let currentRoomId = lockedRoute
  ? lockedRoute.roomId
  : urlRoomParam || sanitizeRoom(localStorage.getItem("linedog_room_id")) || DEFAULT_ROOM_ID;

if (!isLockedFrontend && urlRoomParam) {
  localStorage.setItem("linedog_room_id", currentRoomId);
  localStorage.setItem("linedog_claimed", "1");
}
if (urlPinParam) {
  localStorage.setItem(`linedog_pin_${currentRoomId}`, urlPinParam);
  // 从地址栏抹去明文 pin 参数，防止截图泄露
  const cleanUrl = isLockedFrontend
    ? window.location.pathname
    : `${window.location.pathname}?room=${encodeURIComponent(currentRoomId)}`;
  window.history.replaceState({}, "", cleanUrl);
}

function getRoomPin(roomId = currentRoomId) {
  return localStorage.getItem(`linedog_pin_${roomId}`) || "";
}

function setRoomPin(pin, roomId = currentRoomId) {
  const clean = String(pin || "").trim();
  if (clean) localStorage.setItem(`linedog_pin_${roomId}`, clean);
  else localStorage.removeItem(`linedog_pin_${roomId}`);
}

let myRole = lockedRoute
  ? lockedRoute.role
  : localStorage.getItem("linedog_my_role") === "B"
    ? "B"
    : "A";

function getSeenSignalStorageKey() {
  return isLockedFrontend ? `linedog_seen_signal_${currentRoomId}_${myRole}` : "linedog_seen_signal";
}

let activeTab = "checkin";
let activeDexSeries = "all";
let activeGachaPool = "food";
let activeCouponFilter = "all";
let activeChecklistCat = "all";
let activeMemoryFilter = "all";
let selectedCouponDog = COUPON_DOG_CHOICES[0].slug;
let selectedNewPoolIcon = POOL_ICONS[0];
let selectedMemoryDog = MEMORY_STICKER_SLUGS[0];
let selectedMoodId = UI_MOOD_DOGS[0].id;
let editingMoodRole = myRole;
let viewingDexRecord = null;
let pendingTaskPhotoId = null;
let stagedMemoryPhotoUrl = "";
let stagedMemoryAudioUrl = "";
let stagedMemoryAudioSec = 0;
let mediaRecorder = null;
let recTimer = null;
let recSeconds = 0;
let activeAudioEl = null;
let deferredPwaPrompt = null;
let isGachaSpinning = false;
let isCheckinBusy = false;
let roomLocked = false;
let roomMissing = false;
let localAdminEpoch = 0;
let lastSeenSignalId = localStorage.getItem(getSeenSignalStorageKey()) || "";
let cloudConnected = false;
let pendingDirty = false;
let lastSavedTimeStr = "";

function buildPresetCategories(legacyPools = {}) {
  let idx = 0;
  return Object.entries(DEFAULT_GACHA_POOLS).map(([key, meta]) => {
    const [iconPart, ...rest] = meta.name.split(" ");
    const rawList =
      Array.isArray(legacyPools?.[key]?.items) && legacyPools[key].items.length > 0
        ? legacyPools[key].items
        : meta.items;
    idx++;
    return {
      id: key,
      icon: rest.length > 0 ? iconPart : "🎰",
      name: rest.length > 0 ? rest.join(" ") : meta.name,
      isPreset: true,
      deleted: false,
      createdAt: 1733900000000 + idx * 100,
      updatedAt: legacyPools?.[key]?.updatedAt || 0,
      items: rawList.map((txt, i) =>
        typeof txt === "object" && txt !== null
          ? {
              id: txt.id || `${key}_${i}`,
              text: String(txt.text || ""),
              enabled: txt.enabled !== false,
              weight: [1, 2, 3].includes(Number(txt.weight)) ? Number(txt.weight) : 1,
            }
          : {
              id: `${key}_init_${i}`,
              text: String(txt),
              enabled: true,
              weight: 1,
            }
      ),
    };
  });
}

function createDefaultAnniversaries() {
  const nowYear = new Date().getFullYear();
  return [
    {
      id: "anniv_bday_a",
      title: "小白的生日 🎂",
      date: `${nowYear}-05-20`,
      yearly: true,
      dogSlug: "happy-birthday",
      deleted: false,
      createdAt: 1733900001000,
      updatedAt: 1733900001000,
    },
    {
      id: "anniv_bday_b",
      title: "小金毛的生日 🎁",
      date: `${nowYear}-10-18`,
      yearly: true,
      dogSlug: "gift-you",
      deleted: false,
      createdAt: 1733900002000,
      updatedAt: 1733900002000,
    },
  ];
}

function createDefaultState() {
  return {
    roomId: currentRoomId,
    version: 3,
    hasPin: false,
    adminEpoch: 0,
    adminConfig: {
      allowFrontendEdit: false,
      boneOffset: 0,
      makeupBoneCost: MAKEUP_BONE_COST,
    },
    notifyStatus: { A: { provider: "none", configured: false }, B: { provider: "none", configured: false } },
    updatedAt: 0,
    serverSavedAt: 0,
    profile: {
      dogA: "小白",
      dogB: "小金毛",
      startDate: "2026-01-01",
      updatedAt: 0,
    },
    checkin: { days: {} },
    anniversaries: createDefaultAnniversaries(),
    moods: {
      A: {
        id: UI_MOOD_DOGS[0].id,
        label: UI_MOOD_DOGS[0].label,
        src: UI_MOOD_DOGS[0].src,
        note: UI_MOOD_DOGS[0].defaultNote,
        updatedAt: 0,
      },
      B: {
        id: UI_MOOD_DOGS[2].id,
        label: UI_MOOD_DOGS[2].label,
        src: UI_MOOD_DOGS[2].src,
        note: UI_MOOD_DOGS[2].defaultNote,
        updatedAt: 0,
      },
    },
    inbox: [],
    lastSignal: null,
    coupons: DEFAULT_COUPONS.map((c) => ({
      ...c,
      createdBy: c.createdBy || c.from || "A",
      status: c.status || "active",
      approvedBy: c.approvedBy ?? null,
      approvedAt: c.approvedAt ?? null,
      rejectedBy: c.rejectedBy ?? null,
      rejectedAt: c.rejectedAt ?? null,
    })),
    checklist: {},
    customTasks: [],
    gachaCategories: buildPresetCategories(),
    gachaPools: {},
    lastGacha: null,
    memories: [
      {
        id: "mem_welcome",
        kind: "note",
        by: "A",
        dogImg: "snuggle",
        title: "开启了我们的「线条小狗恋爱日记 v4.0」🐾",
        detail: "支持每日不重复小狗签到、真实合照拍立得、15秒语音悄悄话与未读互动信箱～",
        pinned: true,
        deleted: false,
        createdAt: 1733900000000,
        updatedAt: 1733900000000,
      },
    ],
  };
}

function normalizeCategories(rawCats, legacyPools) {
  const presets = buildPresetCategories(legacyPools);
  if (!Array.isArray(rawCats) || rawCats.length === 0) return presets;
  const map = new Map();
  for (const p of presets) map.set(p.id, p);
  for (const c of rawCats) {
    if (!c || typeof c.id !== "string") continue;
    const prev = map.get(c.id);
    const items = Array.isArray(c.items)
      ? c.items.map((it, idx) => ({
          id: it.id || `${c.id}_${idx}_${Date.now()}`,
          text: String(it.text || it),
          enabled: it.enabled !== false,
          weight: [1, 2, 3].includes(Number(it.weight)) ? Number(it.weight) : 1,
        }))
      : prev?.items || [];
    map.set(c.id, {
      ...(prev || {}),
      ...c,
      isPreset: Boolean(prev?.isPreset || c.isPreset),
      items,
    });
  }
  return Array.from(map.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

function normalizeCoupons(rawCoupons, defCoupons) {
  if (!Array.isArray(rawCoupons)) {
    return defCoupons.map((c) => ({
      ...c,
      createdBy: c.createdBy || c.from || "A",
      status: c.status || "active",
      approvedBy: c.approvedBy ?? null,
      approvedAt: c.approvedAt ?? null,
      rejectedBy: c.rejectedBy ?? null,
      rejectedAt: c.rejectedAt ?? null,
    }));
  }
  const defMap = new Map(defCoupons.map((c) => [c.id, c]));
  return rawCoupons.map((c, idx) => {
    const status =
      c.status === "pending" || c.status === "active" || c.status === "rejected"
        ? c.status
        : "active";
    return {
      ...c,
      createdBy: c.createdBy || c.from || "A",
      status,
      approvedBy: c.approvedBy ?? null,
      approvedAt: c.approvedAt ?? null,
      rejectedBy: c.rejectedBy ?? null,
      rejectedAt: c.rejectedAt ?? null,
      dogSlug:
        c.dogSlug ||
        defMap.get(c.id)?.dogSlug ||
        COUPON_DOG_CHOICES[idx % COUPON_DOG_CHOICES.length].slug,
    };
  });
}

function hydrateState(parsed) {
  const def = createDefaultState();
  if (!parsed || typeof parsed !== "object") return def;
  const rawCfg = parsed.adminConfig && typeof parsed.adminConfig === "object" ? parsed.adminConfig : {};
  const parsedBoneOffset = Number(rawCfg.boneOffset);
  const parsedMakeupCost = Number(rawCfg.makeupBoneCost);
  return {
    ...def,
    ...parsed,
    adminEpoch: Number(parsed.adminEpoch || 0),
    adminConfig: {
      allowFrontendEdit: Boolean(rawCfg.allowFrontendEdit),
      boneOffset: Number.isFinite(parsedBoneOffset) ? Math.trunc(parsedBoneOffset) : 0,
      makeupBoneCost: Number.isFinite(parsedMakeupCost)
        ? Math.min(20, Math.max(0, Math.trunc(parsedMakeupCost)))
        : MAKEUP_BONE_COST,
    },
    profile: { ...def.profile, ...(parsed.profile || {}) },
    checkin: {
      days: parsed.checkin?.days && typeof parsed.checkin.days === "object" ? parsed.checkin.days : {},
    },
    anniversaries: Array.isArray(parsed.anniversaries) ? parsed.anniversaries : def.anniversaries,
    moods: {
      A: parsed.moods?.A || def.moods.A,
      B: parsed.moods?.B || def.moods.B,
    },
    inbox: Array.isArray(parsed.inbox) ? parsed.inbox : [],
    coupons: normalizeCoupons(parsed.coupons, def.coupons),
    checklist: parsed.checklist || {},
    customTasks: Array.isArray(parsed.customTasks) ? parsed.customTasks : [],
    gachaCategories: normalizeCategories(parsed.gachaCategories, parsed.gachaPools),
    memories: Array.isArray(parsed.memories) ? parsed.memories : def.memories,
  };
}

function loadLocalState() {
  try {
    const raw =
      localStorage.getItem(`linedog_v3_state_${currentRoomId}`) ||
      localStorage.getItem(`linedog_v2_state_${currentRoomId}`);
    if (!raw) return createDefaultState();
    return hydrateState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

let state = loadLocalState();
localAdminEpoch = Number(state.adminEpoch || 0);

function isPureMode() {
  return isLockedFrontend && !Boolean(state.adminConfig?.allowFrontendEdit);
}

function syncFrontendModeClasses() {
  document.body.classList.toggle("locked-frontend", isLockedFrontend);
  document.body.classList.toggle("pure-mode", isPureMode());
}

syncFrontendModeClasses();

function saveLocalState() {
  try {
    localStorage.setItem(`linedog_v3_state_${currentRoomId}`, JSON.stringify(state));
  } catch {}
}

const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(msg) {
  const el = $("toastMsg");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function getPartnerName(role) {
  return role === "B" ? state.profile.dogB : state.profile.dogA;
}

function formatTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatCouponUsedAt(val) {
  if (!val) return "";
  if (typeof val === "number" && Number.isFinite(val)) return formatTime(val);
  return String(val);
}

function formatHourMin(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ========== 确定性零冲突计算「爱心骨头 🦴」 ========== */
function getCurrentMakeupCost() {
  const v = Number(state.adminConfig?.makeupBoneCost);
  if (Number.isFinite(v) && v >= 0) return Math.min(20, Math.trunc(v));
  return MAKEUP_BONE_COST;
}

function calcBoneBalance() {
  let bones = 0;
  const daysMap = state.checkin?.days || {};
  for (const rec of Object.values(daysMap)) {
    if (!rec || !rec.dogSlug) continue;
    if (rec.isMakeup) {
      const cost =
        typeof rec.makeupCost === "number" && Number.isFinite(rec.makeupCost) && rec.makeupCost >= 0
          ? Math.trunc(rec.makeupCost)
          : MAKEUP_BONE_COST;
      bones -= cost;
    } else {
      bones += 3;
      if (rec.signedA > 0 && rec.signedB > 0) bones += 2;
    }
  }
  for (const c of Object.values(state.checklist || {})) {
    if (c && c.done) bones += 2;
  }
  for (const cp of state.coupons || []) {
    if (cp && cp.used && !cp.deleted && getCouponStatus(cp) === "active") bones += 2;
  }
  bones += Number(state.adminConfig?.boneOffset || 0);
  return Math.max(0, bones);
}

function addMemoryEntry({
  kind,
  title,
  detail = "",
  dogImg = "snuggle",
  photoUrl = "",
  audioUrl = "",
  audioSec = 0,
  pinned = false,
}) {
  const now = Date.now();
  const entry = {
    id: `mem_${now}_${Math.random().toString(36).slice(2, 6)}`,
    kind,
    by: myRole,
    dogImg,
    title,
    detail,
    photoUrl,
    audioUrl,
    audioSec,
    pinned,
    deleted: false,
    createdAt: now,
    updatedAt: now,
  };
  if (!Array.isArray(state.memories)) state.memories = [];
  state.memories.unshift(entry);
  return entry;
}

/* ========== 纪念日与倒数日计算 ========== */
function calcLoveDays(startDateStr) {
  const start = parseLocalDate(startDateStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((today - start) / 86400000) + 1;
  const days = Math.max(1, diffDays);

  const milestones = [52, 99, 100, 200, 300, 365, 500, 520, 666, 730, 999, 1000, 1095, 1314, 1460, 1825];
  let nextM = milestones.find((m) => m > days);
  if (!nextM) nextM = Math.ceil((days + 1) / 365) * 365;
  const remain = nextM - days;
  const label = nextM % 365 === 0 ? `相恋 ${nextM / 365} 周年` : `在一起 ${nextM} 天`;
  const targetDate = new Date(today.getTime() + remain * 86400000);
  return { days, nextLabel: label, remainDays: remain, targetDateStr: getLocalDateStr(targetDate) };
}

function calcDaysUntil(dateStr, yearly = true) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const raw = parseLocalDate(dateStr);
  if (!yearly) return Math.round((raw - today) / 86400000);
  let candidate = new Date(today.getFullYear(), raw.getMonth(), raw.getDate());
  if (candidate < today) candidate = new Date(today.getFullYear() + 1, raw.getMonth(), raw.getDate());
  return Math.round((candidate - today) / 86400000);
}

/* ========== 带密码锁头部的稳健网络层 & 照片/语音上传 ========== */
async function fetchWithTimeout(url, options = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const pin = getRoomPin();
  const headers = { ...(options.headers || {}) };
  if (pin) headers["x-room-pin"] = pin;
  try {
    return await fetch(url, { ...options, headers, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function compressImageFile(file, maxSide = 820, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("不支持的图片格式"));
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w >= h) {
            h = Math.round((h * maxSide) / w);
            w = maxSide;
          } else {
            w = Math.round((w * maxSide) / h);
            h = maxSide;
          }
        }
        const cvs = document.createElement("canvas");
        cvs.width = w;
        cvs.height = h;
        const ctx = cvs.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let dataUrl = cvs.toDataURL("image/webp", quality);
        let mimeType = "image/webp";
        if (!dataUrl.startsWith("data:image/webp")) {
          dataUrl = cvs.toDataURL("image/jpeg", quality);
          mimeType = "image/jpeg";
        }
        resolve({ mimeType, dataBase64: dataUrl });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function uploadMediaToCloud(mimeType, dataBase64) {
  const res = await fetchWithTimeout(
    `/api/media?room=${encodeURIComponent(currentRoomId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mimeType, dataBase64 }),
    },
    15000
  );
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.locked) {
    promptUnlockModal();
    throw new Error("请先输入小窝口令解锁后再上传");
  }
  if (!res.ok || !data.ok) {
    throw new Error(data.error || "媒体上传失败");
  }
  return data.url;
}

function getActiveMemoriesCount() {
  return (state.memories || []).filter((m) => m && !m.deleted).length;
}

function promptUnlockModal() {
  roomLocked = true;
  $("unlockRoomDesc").textContent = `小窝「${currentRoomId}」已开启甜蜜密码锁，请输入口令进入`;
  openModal("unlockModal");
}

function showMissingRoomModal() {
  roomMissing = true;
  pendingDirty = false;
  pushQueued = false;
  queuedExtraPayload = null;
  updateSyncBadge(false);
  openModal("missingRoomModal");
}

function updateSyncBadge(online, serverTime) {
  cloudConnected = online;
  if (serverTime) {
    lastSavedTimeStr = new Date(serverTime).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
  const dot = $("syncDot");
  const txt = $("syncStatusText");
  const memCount = getActiveMemoriesCount();
  const lockIcon = state.hasPin ? "🔒" : "";
  if (dot) dot.classList.toggle("local", !online);
  if (txt) {
    txt.textContent = roomMissing
      ? "🐾 小窝不存在"
      : roomLocked
        ? "🔒 待输入口令"
        : online
          ? `${lockIcon}云记忆 (${memCount})`
          : "本地防丢缓存";
  }

  if ($("backendMemorySummary")) {
    $("backendMemorySummary").textContent = online
      ? `☁️ 小窝「${currentRoomId}」${state.hasPin ? "（已加密）" : ""}已记忆 ${memCount} 条足迹`
      : `📦 离线防丢保护中（共 ${memCount} 条，联网自动补推）`;
  }
  if ($("lastSavedTimeText")) {
    $("lastSavedTimeText").textContent = online ? `已存后端 ${lastSavedTimeStr || "刚刚"}` : "等待连接";
  }
  if ($("exportBackupLink")) {
    const pinParam = getRoomPin() ? `&pin=${encodeURIComponent(getRoomPin())}` : "";
    $("exportBackupLink").href = `/api/room?room=${encodeURIComponent(currentRoomId)}&download=1${pinParam}`;
  }
  if ($("pinLockStatusBadge")) {
    $("pinLockStatusBadge").textContent = state.hasPin ? "🔒 已开启密码锁" : "⚪ 未上锁";
  }
  if ($("notifyPanelTitle") && $("notifyStatusTag")) {
    const myCfg = state.notifyStatus?.[myRole];
    $("notifyPanelTitle").textContent = `🔔 ${getPartnerName(myRole)} 的离线微信/手机提醒`;
    $("notifyStatusTag").textContent = myCfg?.configured
      ? `已开启 ${myCfg.provider === "pushplus" ? "微信" : "Bark"} (${myCfg.masked})`
      : "未配置";
  }
}

function applyServerState(remote, serverTime, hasPinFlag) {
  if (!remote || typeof remote !== "object") return;
  roomLocked = false;
  roomMissing = false;
  closeModal("missingRoomModal");
  state = hydrateState(remote);
  localAdminEpoch = Number(state.adminEpoch || 0);
  if (typeof hasPinFlag === "boolean") state.hasPin = hasPinFlag;
  const validPools = getVisibleGachaCategories();
  if (!validPools.some((p) => p.id === activeGachaPool) && validPools.length > 0) {
    activeGachaPool = validPools[0].id;
  }
  saveLocalState();
  syncFrontendModeClasses();
  updateSyncBadge(true, serverTime || remote.serverSavedAt || Date.now());
  checkIncomingSignalAndInbox();
  renderAll();
}

async function pullCloudRoom({ silent = false } = {}) {
  if (roomLocked || roomMissing) return;
  if (pendingDirty) {
    await pushCloudRoom();
    return;
  }
  try {
    const res = await fetchWithTimeout(`/api/room?room=${encodeURIComponent(currentRoomId)}`, {
      cache: "no-store",
    });
    if (res.status === 401) {
      updateSyncBadge(false);
      promptUnlockModal();
      return;
    }
    if (!res.ok) throw new Error("offline");
    const data = await res.json();
    if (data && data.state) {
      const remoteEpoch = Number(data.state.adminEpoch || 0);
      if ((pendingDirty || pushInFlight) && remoteEpoch <= localAdminEpoch) {
        return;
      }
      if (remoteEpoch > localAdminEpoch) {
        pendingDirty = false;
      }
      applyServerState(data.state, data.serverTime, data.hasPin);
    } else if (isLockedFrontend) {
      showMissingRoomModal();
    } else {
      await pushCloudRoom();
    }
  } catch {
    if (!silent) updateSyncBadge(false);
  }
}

async function syncBeforeAuthoritativeAction(timeoutMs = 3000) {
  if (roomLocked || roomMissing) return false;
  if (pendingDirty) {
    await pushCloudRoom();
    return !roomLocked && !roomMissing;
  }
  if (pushInFlight) return true;
  try {
    const r = await fetchWithTimeout(
      `/api/room?room=${encodeURIComponent(currentRoomId)}`,
      { cache: "no-store" },
      timeoutMs
    );
    if (r.status === 401) {
      updateSyncBadge(false);
      promptUnlockModal();
      return false;
    }
    if (r.ok) {
      const d = await r.json().catch(() => null);
      if (d?.state) {
        const remoteEpoch = Number(d.state.adminEpoch || 0);
        if ((pendingDirty || pushInFlight) && remoteEpoch <= localAdminEpoch) {
          return true;
        }
        applyServerState(d.state, d.serverTime, d.hasPin);
      } else if (isLockedFrontend) {
        showMissingRoomModal();
        return false;
      }
    }
  } catch {}
  return !roomLocked && !roomMissing;
}

let pushInFlight = false;
let pushQueued = false;
let queuedExtraPayload = null;

async function pushCloudRoom(extraPayload = null) {
  if (roomMissing) return null;
  saveLocalState();
  pendingDirty = true;
  if (extraPayload) queuedExtraPayload = { ...(queuedExtraPayload || {}), ...extraPayload };
  if (pushInFlight) {
    pushQueued = true;
    return null;
  }
  pushInFlight = true;
  const currentExtra = queuedExtraPayload;
  queuedExtraPayload = null;
  try {
    const res = await fetchWithTimeout(`/api/room?room=${encodeURIComponent(currentRoomId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId: currentRoomId,
        state,
        actorRole: myRole,
        clientAdminEpoch: localAdminEpoch,
        lockedFrontend: isLockedFrontend,
        ...(currentExtra || {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.locked) {
      promptUnlockModal();
      return data;
    }
    if (res.status === 404 && data.notFound) {
      showMissingRoomModal();
      return data;
    }
    if (res.status === 409 && data.conflict && data.state) {
      pendingDirty = false;
      pushQueued = false;
      queuedExtraPayload = null;
      applyServerState(data.state, data.serverTime, data.hasPin);
      showToast("管理员刚刚更新了参数，已为你自动同步最新内容 ✨");
      return data;
    }
    if (!res.ok) throw new Error(data.error || "push failed");
    pendingDirty = false;
    if (data && data.state) {
      applyServerState(data.state, data.serverTime, data.hasPin);
    } else {
      updateSyncBadge(true, Date.now());
    }
    return data;
  } catch {
    updateSyncBadge(false);
    return null;
  } finally {
    pushInFlight = false;
    if (pushQueued && !roomMissing) {
      pushQueued = false;
      pushCloudRoom();
    }
  }
}

/* ========== 未读互动信箱队列 + 顶部横幅 + 外部微信/Bark推送 ========== */
function getUnreadInboxForMe() {
  const readKey = myRole === "B" ? "readByB" : "readByA";
  return (state.inbox || []).filter((m) => m && !m.deleted && m.to === myRole && !m[readKey]);
}

function renderInboxBadge() {
  const unread = getUnreadInboxForMe();
  const badge = $("inboxUnreadBadge");
  if (!badge) return;
  if (unread.length > 0) {
    badge.textContent = unread.length > 99 ? "99+" : String(unread.length);
    badge.classList.add("show");
  } else {
    badge.classList.remove("show");
  }
}

function renderInboxModalList() {
  const wrap = $("inboxList");
  if (!wrap) return;
  wrap.innerHTML = "";
  const readKey = myRole === "B" ? "readByB" : "readByA";
  const items = (state.inbox || [])
    .filter((m) => m && !m.deleted)
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (items.length === 0) {
    wrap.innerHTML = `<div class="last-gacha-bar">📬 信箱空空如也～快给 TA 发一个飞扑抱抱吧！</div>`;
    return;
  }

  for (const msg of items) {
    const isUnreadForMe = msg.to === myRole && !msg[readKey];
    const row = document.createElement("div");
    row.className = `inbox-item${isUnreadForMe ? " unread" : ""}`;
    const sender = msg.from === "B" ? `💛 ${state.profile.dogB}` : `🤍 ${state.profile.dogA}`;
    row.innerHTML = `
      <img src="${escapeHtml(resolveDogSrc(msg.img || "snuggle"))}" alt="互动小狗" loading="lazy" />
      <div style="flex:1;min-width:0">
        <div style="font-size:11px;color:#755e63;font-weight:800;display:flex;justify-content:space-between">
          <span>${escapeHtml(sender)} ${isUnreadForMe ? "· 🔴未读" : ""}</span>
          <span>${escapeHtml(formatTime(msg.createdAt))}</span>
        </div>
        <div style="font-size:13px;font-weight:900;word-break:break-word">${escapeHtml(msg.text)}</div>
      </div>
    `;
    wrap.appendChild(row);
  }
}

function checkIncomingSignalAndInbox() {
  renderInboxBadge();
  const sig = state.lastSignal;
  if (!sig || !sig.id || sig.id === lastSeenSignalId) return;
  if (sig.from === myRole) {
    lastSeenSignalId = sig.id;
    localStorage.setItem(getSeenSignalStorageKey(), sig.id);
    return;
  }
  lastSeenSignalId = sig.id;
  localStorage.setItem(getSeenSignalStorageKey(), sig.id);
  const unreadCount = getUnreadInboxForMe().length;
  $("signalBannerImg").src = resolveDogSrc(sig.img || "snuggle");
  $("signalBannerText").textContent =
    unreadCount > 1 ? `${sig.text}（信箱共有 ${unreadCount} 条未读心意 📬）` : sig.text;
  $("signalBanner").classList.add("show");
  playPop();
}

function sendSignal(kind, text, imgSlug, pushTitle = "🐶 线条小狗恋爱提醒") {
  const now = Date.now();
  const otherRole = myRole === "A" ? "B" : "A";
  const msgId = `msg_${now}_${Math.random().toString(36).slice(2, 6)}`;

  if (!Array.isArray(state.inbox)) state.inbox = [];
  state.inbox.unshift({
    id: msgId,
    from: myRole,
    to: otherRole,
    kind,
    text,
    img: imgSlug,
    readByA: myRole === "A",
    readByB: myRole === "B",
    deleted: false,
    createdAt: now,
    updatedAt: now,
  });

  state.lastSignal = {
    id: msgId,
    from: myRole,
    type: kind,
    text,
    img: imgSlug,
    ts: now,
  };
  lastSeenSignalId = msgId;
  localStorage.setItem(getSeenSignalStorageKey(), msgId);
  renderInboxBadge();

  pushCloudRoom({
    pushNotify: {
      targetRole: otherRole,
      title: pushTitle,
      content: text,
    },
  });
}

/* ========== 顶部双狗护照与 12 款不重复心情渲染 ========== */
function getUnlockedSlugMap() {
  const map = new Map();
  for (const [dateKey, rec] of Object.entries(state.checkin?.days || {})) {
    if (rec && rec.dogSlug) {
      if (!map.has(rec.dogSlug) || dateKey < map.get(rec.dogSlug).date) {
        map.set(rec.dogSlug, rec);
      }
    }
  }
  return map;
}

function renderPassportAndMoods() {
  syncFrontendModeClasses();
  const myName = getPartnerName(myRole);
  $("roleEmoji").textContent = myRole === "A" ? "🤍" : "💛";
  $("roleNameText").textContent = myName;
  $("roleToggleBtn").classList.toggle("role-B", myRole === "B");
  $("roleToggleBtn").title = isLockedFrontend ? "专属身份牌（不可切换）" : "点击切换你的小狗身份";
  $("coupleProfileBtn").title = isPureMode() ? "双狗恋爱档案" : "点击修改昵称与恋爱起始日";
  $("roomModalBtn").title = isLockedFrontend ? "点击立即同步云端记忆" : "私密小窝锁、二维码与微信提醒";

  $("dogAName").textContent = state.profile.dogA;
  $("dogBName").textContent = state.profile.dogB;
  const { days } = calcLoveDays(state.profile.startDate);
  $("loveDaysNum").textContent = String(days);

  const unlockedCount = getUnlockedSlugMap().size;
  $("dexTopCountPill").textContent = `图鉴 ${unlockedCount}/${CHECKIN_PUPPY_DEX.length}`;
  $("boneCoinPill").textContent = `🦴 ${calcBoneBalance()}`;

  const mA = state.moods?.A || UI_MOOD_DOGS[0];
  const mB = state.moods?.B || UI_MOOD_DOGS[2];

  $("moodOwnerA").textContent = `🤍 ${state.profile.dogA}`;
  $("moodImgA").src = mA.src || resolveDogSrc(mA.img || "wag-tail");
  $("moodLabelA").textContent = mA.label || "开心摇尾";
  $("moodNoteA").textContent = mA.note || "";

  $("moodOwnerB").textContent = `💛 ${state.profile.dogB}`;
  $("moodImgB").src = mB.src || resolveDogSrc(mB.img || "hug-hold");
  $("moodLabelB").textContent = mB.label || "求紧紧抱";
  $("moodNoteB").textContent = mB.note || "";

  const partnerIsA = isLockedFrontend && myRole !== "A";
  const partnerIsB = isLockedFrontend && myRole !== "B";
  $("moodBoxA").classList.toggle("partner-readonly", partnerIsA);
  $("moodBoxB").classList.toggle("partner-readonly", partnerIsB);
  if ($("moodActionA")) $("moodActionA").textContent = partnerIsA ? "TA的状态" : "换状态";
  if ($("moodActionB")) $("moodActionB").textContent = partnerIsB ? "TA的状态" : "换状态";

  $("soundToggleBtn").textContent = soundEnabled ? "🔊" : "🔇";
  renderInboxBadge();
  updateSyncBadge(cloudConnected);
}

/* ========== Tab 1: 📅 每日不重复小狗签到 & 90 图鉴 & 倒数日 ========== */
async function performCheckinForDate(targetDateStr, isMakeup = false, clickEvent = null) {
  if (isCheckinBusy || roomMissing) return;
  isCheckinBusy = true;
  try {
    const okToProceed = await syncBeforeAuthoritativeAction(3500);
    if (!okToProceed) return;

    if (!state.checkin) state.checkin = { days: {} };
    if (!state.checkin.days) state.checkin.days = {};

    const now = Date.now();
    const existing = state.checkin.days[targetDateStr];
    const mySignField = myRole === "B" ? "signedB" : "signedA";

    if (existing && existing.dogSlug) {
      if (existing[mySignField] > 0) {
        showToast("今天你已经盖过签到爪印啦 🐾");
        renderCheckinAndDex();
        return;
      }
      existing[mySignField] = now;
      existing.updatedAt = now;
      playWin();
      spawnParticles(clickEvent?.clientX, clickEvent?.clientY, ["🎉", "🐾", "💕", "🦴"], 20);
      addMemoryEntry({
        kind: "checkin",
        dogImg: existing.dogSlug,
        title: `🎉 双狗合体签到成功（${targetDateStr}）`,
        detail: `与 TA 共同点亮 #${String(existing.dogNo).padStart(3, "0")}「${existing.dogTitle}」`,
      });
      sendSignal(
        "checkin",
        `${getPartnerName(myRole)} 也完成了今日签到！双狗合体成功，额外 +2🦴 🎉`,
        existing.dogSlug,
        "🎉 双狗合体签到达成！"
      );
      renderAll();
      showToast("🎉 双狗今日合体签到达成！爱心骨头 +2 🦴");
      return;
    }

    const currentMakeupCost = getCurrentMakeupCost();
    if (isMakeup) {
      const balance = calcBoneBalance();
      if (balance < currentMakeupCost) {
        showToast(`补签需要 ${currentMakeupCost} 根爱心骨头哦（先签今天或勾选清单就能攒骨头 🦴）`);
        return;
      }
    }

    // 防剧透：仅在实际拆盲盒时按日期向后端查询是否存在管理员定制惊喜
    let override = null;
    if (!roomLocked && !roomMissing) {
      try {
        const ovRes = await fetchWithTimeout(
          `/api/room?room=${encodeURIComponent(currentRoomId)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              roomId: currentRoomId,
              action: "resolve_checkin_override",
              date: targetDateStr,
            }),
          },
          4500
        );
        if (ovRes.ok) {
          const ovData = await ovRes.json().catch(() => null);
          if (ovData?.ok && ovData.override?.dogSlug) {
            override = ovData.override;
          }
        }
      } catch {}
    }

    let picked = null;
    if (override?.dogSlug) {
      picked = CHECKIN_PUPPY_DEX.find((d) => d.slug === override.dogSlug) || null;
    }
    if (!picked) {
      const unlockedMap = getUnlockedSlugMap();
      let availablePool = CHECKIN_PUPPY_DEX.filter((d) => !unlockedMap.has(d.slug));
      if (availablePool.length === 0) availablePool = [...CHECKIN_PUPPY_DEX];
      picked = availablePool[Math.floor(Math.random() * availablePool.length)];
    }

    const finalQuote =
      override?.customQuote && String(override.customQuote).trim()
        ? String(override.customQuote).trim()
        : picked.quote;

    state.checkin.days[targetDateStr] = {
      date: targetDateStr,
      dogSlug: picked.slug,
      dogNo: picked.no,
      dogTitle: picked.title,
      dogSeries: picked.series,
      quote: finalQuote,
      isMakeup: Boolean(isMakeup),
      ...(isMakeup ? { makeupCost: currentMakeupCost } : {}),
      signedA: myRole === "A" ? now : 0,
      signedB: myRole === "B" ? now : 0,
      unlockedAt: now,
      updatedAt: now,
    };

    playWin();
    spawnParticles(clickEvent?.clientX, clickEvent?.clientY, ["🎁", "🐾", "✨", "💗", "🦴"], 22);

    addMemoryEntry({
      kind: "checkin",
      dogImg: picked.slug,
      title: `${isMakeup ? "🦴 补签解锁" : "📅 每日签到解锁"} ${picked.code}「${picked.title}」`,
      detail: `${targetDateStr} · ${finalQuote}`,
    });

    sendSignal(
      "checkin",
      `${getPartnerName(myRole)} ${isMakeup ? `补签了 ${targetDateStr}` : "完成了今日签到"}，拆出了限定小狗「${picked.title}」，快来合体盖章 🐾！`,
      picked.slug,
      "📅 今日限定线条小狗已拆封！"
    );

    renderAll();
    showToast(
      isMakeup
        ? `补签成功！拆出 ${picked.code}「${picked.title}」🐾`
        : `签到成功 +3🦴！解锁今日限定小狗 ${picked.code}「${picked.title}」🎉`
    );
  } finally {
    isCheckinBusy = false;
  }
}

function renderCheckinAndDex() {
  const now = new Date();
  const todayStr = getLocalDateStr(now);
  $("calDateText").textContent = todayStr.replace(/-/g, ".");
  $("calWeekdayText").textContent = `${WEEKDAY_NAMES[now.getDay()]} · 每日一签解锁不重复小狗`;

  const daysMap = state.checkin?.days || {};
  const totalCheckedDays = Object.values(daysMap).filter((r) => r && r.dogSlug).length;
  $("streakBadge").textContent = `🔥 累计 ${totalCheckedDays} 天`;

  const unlockedMap = getUnlockedSlugMap();
  const unlockedCount = unlockedMap.size;
  const remainCount = Math.max(0, CHECKIN_PUPPY_DEX.length - unlockedCount);
  $("remainingDexHint").textContent = `图鉴池还有 ${remainCount} 只全新线条小狗待拆 · 绝不重复`;

  const todayRec = daysMap[todayStr];
  if (!todayRec || !todayRec.dogSlug) {
    $("checkinLockedBox").style.display = "block";
    $("checkinRevealedBox").style.display = "none";
  } else {
    $("checkinLockedBox").style.display = "none";
    $("checkinRevealedBox").style.display = "block";

    const codeStr = `#${String(todayRec.dogNo || 1).padStart(3, "0")}`;
    $("todaySerialRibbon").textContent = `${codeStr} · ${todayRec.dogSeries || "心动特辑"}`;
    $("todayPuppyImg").src = resolveDogSrc(todayRec.dogSlug);
    $("todayPuppyTitle").textContent = `「${todayRec.dogTitle || "今日限定小狗"}」`;
    $("todayPuppyQuote").textContent = todayRec.quote || "";

    const sA = $("stampBoxA");
    const sB = $("stampBoxB");
    sA.className = `partner-stamp-box${todayRec.signedA > 0 ? " signed" : ""}`;
    sA.textContent =
      todayRec.signedA > 0
        ? `🐾 🤍 ${state.profile.dogA} 已签 ${formatHourMin(todayRec.signedA)}`
        : `⏳ 🤍 ${state.profile.dogA} 待签到`;

    sB.className = `partner-stamp-box${todayRec.signedB > 0 ? " signed" : ""}`;
    sB.textContent =
      todayRec.signedB > 0
        ? `🐾 💛 ${state.profile.dogB} 已签 ${formatHourMin(todayRec.signedB)}`
        : `⏳ 💛 ${state.profile.dogB} 待签到`;

    const mySigned = myRole === "B" ? todayRec.signedB > 0 : todayRec.signedA > 0;
    $("partnerJoinSignWrap").style.display = mySigned ? "none" : "block";
  }

  const currentMakeupCost = getCurrentMakeupCost();
  if ($("makeupHintBar")) {
    $("makeupHintBar").textContent = `🦴 签到/打卡可攒爱心骨头 · 点上方虚线漏签日可花 ${currentMakeupCost}🦴 补拆一只不重复小狗`;
  }

  const weekStrip = $("weekStrip");
  weekStrip.innerHTML = "";
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const dKey = getLocalDateStr(d);
    const shortLabel = offset === 0 ? "今天" : `${d.getMonth() + 1}/${d.getDate()}`;
    const rec = daysMap[dKey];
    const cell = document.createElement("div");

    if (rec && rec.dogSlug) {
      cell.className = "week-day-cell checked";
      cell.title = `${dKey}：${rec.dogTitle}（点击查看）`;
      cell.innerHTML = `
        <div>${escapeHtml(shortLabel)}</div>
        <img src="${escapeHtml(resolveDogSrc(rec.dogSlug))}" alt="${escapeHtml(rec.dogTitle)}" loading="lazy" />
      `;
      cell.addEventListener("click", () => openDexDetailModal(rec));
    } else if (offset === 0) {
      cell.className = "week-day-cell can-makeup";
      cell.innerHTML = `<div>今天</div><div class="week-day-empty">🎁</div>`;
      cell.addEventListener("click", (e) => performCheckinForDate(todayStr, false, e));
    } else {
      cell.className = "week-day-cell can-makeup";
      cell.title = `点击花费 ${currentMakeupCost}🦴 补签 ${dKey}`;
      cell.innerHTML = `
        <div>${escapeHtml(shortLabel)}</div>
        <div class="week-day-empty" style="opacity:.85;flex-direction:column">
          <span style="font-size:12px">🐾</span>
          <span class="makeup-tag">补签</span>
        </div>
      `;
      cell.addEventListener("click", (e) => performCheckinForDate(dKey, true, e));
    }
    weekStrip.appendChild(cell);
  }

  renderAnniversariesSection();

  $("dexProgressBadge").textContent = `${unlockedCount} / ${CHECKIN_PUPPY_DEX.length} 已收集`;
  const dexPct = Math.round((unlockedCount / CHECKIN_PUPPY_DEX.length) * 100);
  $("dexProgressFill").style.width = `${dexPct}%`;

  const dexGrid = $("puppyDexGrid");
  dexGrid.innerHTML = "";

  const filteredDex = CHECKIN_PUPPY_DEX.filter((dog) => {
    if (activeDexSeries === "all") return true;
    if (activeDexSeries === "unlocked") return unlockedMap.has(dog.slug);
    return dog.series === activeDexSeries;
  });

  if (filteredDex.length === 0) {
    dexGrid.innerHTML = `<div class="last-gacha-bar" style="grid-column:1/-1">🐾 还没有点亮的小狗哦，快点击上方「今日签到」拆开第一只吧！</div>`;
    return;
  }

  for (const dog of filteredDex) {
    const unlockRec = unlockedMap.get(dog.slug);
    const card = document.createElement("div");
    if (unlockRec) {
      card.className = "dex-card unlocked";
      card.innerHTML = `
        <div class="dex-no">${escapeHtml(dog.code)} · ${escapeHtml(dog.series.slice(0, 2))}</div>
        <img class="dex-thumb" src="${escapeHtml(dog.src)}" alt="${escapeHtml(dog.title)}" loading="lazy" decoding="async" />
        <div class="dex-name">${escapeHtml(dog.title)}</div>
        <div class="dex-date-tag">✨ ${escapeHtml(unlockRec.date.slice(5))} 解锁</div>
      `;
      card.addEventListener("click", () =>
        openDexDetailModal({
          date: unlockRec.date,
          dogSlug: dog.slug,
          dogNo: dog.no,
          dogTitle: dog.title,
          dogSeries: dog.series,
          quote: unlockRec.quote || dog.quote,
          signedA: unlockRec.signedA,
          signedB: unlockRec.signedB,
        })
      );
    } else {
      card.className = "dex-card locked";
      card.innerHTML = `
        <div class="dex-no">${escapeHtml(dog.code)}</div>
        <div class="dex-mystery-icon">🐾</div>
        <div class="dex-name" style="color:#9c8c7e">待签到解锁</div>
        <div class="dex-date-tag" style="color:#b0a092">${escapeHtml(dog.series)}</div>
      `;
    }
    dexGrid.appendChild(card);
  }
}

function renderAnniversariesSection() {
  const wrap = $("annivList");
  if (!wrap) return;
  wrap.innerHTML = "";

  const milestone = calcLoveDays(state.profile.startDate);
  const items = [
    {
      id: "_auto_milestone",
      isAuto: true,
      title: `${milestone.nextLabel} ❤️`,
      date: milestone.targetDateStr,
      yearly: false,
      dogSlug: "hold-rose",
      remain: milestone.remainDays,
      sub: `起始日 ${state.profile.startDate} · 自动推算`,
    },
    ...(state.anniversaries || [])
      .filter((a) => a && !a.deleted)
      .map((a, idx) => {
        const remain = calcDaysUntil(a.date, a.yearly !== false);
        return {
          ...a,
          dogSlug: a.dogSlug || ANNIV_DOGS[idx % ANNIV_DOGS.length],
          remain,
          sub: `${a.date}${a.yearly !== false ? " · 每年重复" : " · 单次目标"}`,
        };
      })
      .filter((a) => a.remain >= -1),
  ].sort((x, y) => x.remain - y.remain);

  for (const item of items) {
    const isToday = item.remain === 0;
    const row = document.createElement("div");
    row.className = `anniv-row${isToday ? " today" : ""}`;
    const pillText = isToday ? "🎉 就是今天" : item.remain < 0 ? "已过" : `还有 ${item.remain} 天`;
    row.innerHTML = `
      <img class="anniv-dog" src="${escapeHtml(resolveDogSrc(item.dogSlug))}" alt="纪念日小狗" loading="lazy" />
      <div class="anniv-info">
        <div class="anniv-title">${escapeHtml(item.title)}</div>
        <div class="anniv-sub">${escapeHtml(item.sub)}</div>
      </div>
      <span class="anniv-days-pill${isToday ? " today" : ""}">${escapeHtml(pillText)}</span>
      ${item.isAuto ? "" : `<button class="anniv-del-btn" type="button" data-del-anniv="${item.id}" title="删除">✕</button>`}
    `;
    wrap.appendChild(row);
  }
}

function openDexDetailModal(rec) {
  viewingDexRecord = rec;
  playPop();
  $("dexModalSerial").textContent = `#${String(rec.dogNo || 1).padStart(3, "0")} · ${rec.dogSeries || "心动特辑"}`;
  $("dexModalImg").src = resolveDogSrc(rec.dogSlug);
  $("dexModalTitle").textContent = `「${rec.dogTitle}」`;
  $("dexModalQuote").textContent = rec.quote || "";
  $("dexModalDateInfo").textContent = `📅 解锁于 ${rec.date}`;
  openModal("dexDetailModal");
}

/* ========== Tab 2: 全自定义扭蛋决策机 ========== */
function getVisibleGachaCategories() {
  return (state.gachaCategories || []).filter((c) => c && !c.deleted);
}

function getCurrentCategory() {
  const list = getVisibleGachaCategories();
  return list.find((c) => c.id === activeGachaPool) || list[0];
}

function touchCategory(cat) {
  cat.updatedAt = Date.now();
}

function renderGachaSection() {
  const cats = getVisibleGachaCategories();
  if (!cats.some((c) => c.id === activeGachaPool) && cats.length > 0) {
    activeGachaPool = cats[0].id;
  }
  const curCat = getCurrentCategory();

  const tabsWrap = $("gachaPoolTabs");
  tabsWrap.innerHTML = "";
  for (const cat of cats) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `pill-tab${curCat && curCat.id === cat.id ? " active" : ""}`;
    btn.textContent = `${cat.icon || "🎰"} ${cat.name}`;
    btn.addEventListener("click", () => {
      activeGachaPool = cat.id;
      playPop();
      $("gachaResultBox").classList.remove("show");
      $("droppedCapsule").classList.remove("show");
      renderGachaSection();
    });
    tabsWrap.appendChild(btn);
  }

  const chipsWrap = $("inlinePoolChips");
  chipsWrap.innerHTML = "";

  if (curCat) {
    const items = Array.isArray(curCat.items) ? curCat.items : [];
    const enabledCount = items.filter((it) => it.enabled !== false).length;
    $("activePoolCountTag").textContent = `（${enabledCount}/${items.length} 个可摇）`;
    $("inlineGachaInput").placeholder = `往「${curCat.name}」塞入你想摇出的内容…`;

    $("deleteCustomPoolBtn").style.display = curCat.isPreset ? "none" : "inline";
    $("resetPoolBtn").style.display = curCat.isPreset ? "inline" : "none";

    if (items.length === 0) {
      chipsWrap.innerHTML = `<div style="font-size:12.5px;color:#8e7378;padding:6px 2px;font-weight:700">✨ 当前扭蛋池已清空！在上方输入框填入你们自己定的选项吧～</div>`;
    } else {
      items.forEach((it) => {
        const w = [1, 2, 3].includes(Number(it.weight)) ? Number(it.weight) : 1;
        const enabled = it.enabled !== false;
        const chip = document.createElement("div");
        chip.className = `gacha-item-chip${w >= 2 ? " high-weight" : ""}${!enabled ? " disabled" : ""}`;
        chip.innerHTML = `
          <span class="chip-toggle" title="点击暂停或启用该签">
            <span>${enabled ? "🎯" : "⏸️"}</span>
            <span class="chip-label">${escapeHtml(it.text)}</span>
          </span>
          <button class="chip-weight-btn" type="button" title="点击切换抽中概率倍数">${w === 3 ? "🌟3x" : `${w}x`}</button>
          <button class="chip-del-btn" type="button" title="删除此签">✕</button>
        `;

        chip.querySelector(".chip-toggle").addEventListener("click", () => {
          it.enabled = !enabled;
          touchCategory(curCat);
          playPop();
          renderGachaSection();
          pushCloudRoom();
        });

        chip.querySelector(".chip-weight-btn").addEventListener("click", () => {
          it.weight = w === 1 ? 2 : w === 2 ? 3 : 1;
          touchCategory(curCat);
          playPop();
          renderGachaSection();
          pushCloudRoom();
          showToast(`已将「${it.text}」概率权重设为 ${it.weight}x`);
        });

        chip.querySelector(".chip-del-btn").addEventListener("click", () => {
          curCat.items = curCat.items.filter((x) => x.id !== it.id);
          touchCategory(curCat);
          playPop();
          renderGachaSection();
          pushCloudRoom();
        });

        chipsWrap.appendChild(chip);
      });
    }
  }

  if (state.lastGacha && state.lastGacha.pick) {
    const who = state.lastGacha.by === "B" ? state.profile.dogB : state.profile.dogA;
    $("lastGachaBar").textContent = `🐾 上次摇出：${who} 在「${state.lastGacha.poolName}」摇出了【${state.lastGacha.pick}】（后端已记）`;
  }
}

let lastRolledMemoryId = null;
let celebrateCursor = 0;

async function triggerGachaPull() {
  if (isGachaSpinning || roomMissing) return;
  isGachaSpinning = true;
  const knob = $("gachaKnobBtn");
  const machine = $("gachaMachine");

  try {
    // 摇动与消费一次性必中签前先刷新 localAdminEpoch，避免管理员改配置后消费了必中签却在后续保存时 409
    const okToProceed = await syncBeforeAuthoritativeAction(3000);
    if (!okToProceed) return;

    const curCat = getCurrentCategory();
    if (!curCat) return;
    const activeItems = (curCat.items || []).filter((it) => it.enabled !== false && it.text.trim());
    if (activeItems.length === 0) {
      showToast("当前扭蛋机里没有启用的签，先在下方塞几个你想摇出来的东西吧！");
      $("inlineGachaInput").focus();
      return;
    }

    const weightedTickets = [];
    for (const it of activeItems) {
      const w = [1, 2, 3].includes(Number(it.weight)) ? Number(it.weight) : 1;
      for (let k = 0; k < w; k++) weightedTickets.push(it);
    }

    $("gachaResultBox").classList.remove("show");
    $("droppedCapsule").classList.remove("show");

    knob.classList.add("spin");
    machine.classList.add("shaking");

    for (let i = 0; i < 6; i++) {
      setTimeout(() => playGachaTick(i), i * 95);
    }

    // 防剧透：摇动期间再向后端一次性消费必中惊喜签
    const overridePromise =
      !roomLocked && !roomMissing
        ? fetchWithTimeout(
            `/api/room?room=${encodeURIComponent(currentRoomId)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                roomId: currentRoomId,
                action: "consume_gacha_override",
                poolId: curCat.id,
              }),
            },
            4000
          )
            .then((r) => (r.ok ? r.json().catch(() => null) : null))
            .then((d) => (d?.ok && d.override?.text ? String(d.override.text).trim() : ""))
            .catch(() => "")
        : Promise.resolve("");

    const [overrideText] = await Promise.all([
      overridePromise,
      new Promise((resolve) => setTimeout(resolve, 680)),
    ]);

    knob.classList.remove("spin");
    machine.classList.remove("shaking");

    let chosen = weightedTickets[Math.floor(Math.random() * weightedTickets.length)];
    let pick = chosen.text;
    let isForced = false;
    if (overrideText) {
      const matched = activeItems.find((it) => it.text.trim() === overrideText);
      if (matched) chosen = matched;
      pick = overrideText;
      isForced = true;
    }

    const dogSlug = GACHA_CELEBRATE_SLUGS[celebrateCursor % GACHA_CELEBRATE_SLUGS.length];
    celebrateCursor++;

    $("droppedCapsule").classList.add("show");
    $("gachaResultDog").src = resolveDogSrc(dogSlug);
    $("gachaResultSub").textContent = `${curCat.icon} ${curCat.name} · 小狗摇出结果：`;
    $("gachaPickTitle").textContent = !isForced && chosen.weight >= 3 ? `🌟 ${pick}` : pick;
    $("gachaResultBox").classList.add("show");

    playWin();
    const rect = machine.getBoundingClientRect();
    spawnParticles(rect.left + rect.width / 2, rect.top + 100, ["🎉", "🐾", "✨", "💗", "🦴"], 18);

    state.lastGacha = {
      id: `g_${Date.now()}`,
      pool: curCat.id,
      poolName: curCat.name,
      pick,
      by: myRole,
      ts: Date.now(),
    };

    const mem = addMemoryEntry({
      kind: "gacha",
      dogImg: dogSlug,
      title: `🎰 摇出「${curCat.name}」：${pick}`,
      detail: !isForced && chosen.weight > 1 ? `心愿加权 ${chosen.weight}x 命中！` : "自定义扭蛋机随机摇出",
    });
    lastRolledMemoryId = mem.id;

    renderGachaSection();
    renderMemorySection();
    pushCloudRoom();
  } finally {
    knob.classList.remove("spin");
    machine.classList.remove("shaking");
    isGachaSpinning = false;
  }
}

/* ========== Tab 3: 独立小狗插画刮刮兑换券 ========== */
function initScratchCanvas(canvas, onRevealed) {
  const parent = canvas.parentElement;
  const rect = parent.getBoundingClientRect();
  const w = Math.max(240, Math.floor(rect.width || 320));
  const h = Math.max(88, Math.floor(rect.height || 96));
  canvas.width = w;
  canvas.height = h;

  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#cfd6de");
  grad.addColorStop(0.5, "#e6ecf2");
  grad.addColorStop(1, "#bfc8d2");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "rgba(255,255,255,0.38)";
  for (let x = -h; x < w + h; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 10, 0);
    ctx.lineTo(x + 10 - h, h);
    ctx.lineTo(x - h, h);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = "#485460";
  ctx.font = "900 13.5px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("🐾 滑动手指刮开小狗惊喜涂层 ✨", w / 2, h / 2 - 4);

  let drawing = false;
  let moves = 0;
  let done = false;

  function scratchAt(clientX, clientY) {
    if (done) return;
    const r = canvas.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * w;
    const y = ((clientY - r.top) / r.height) * h;
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.fill();
    moves++;
    if (moves % 6 === 0) checkCleared();
  }

  function checkCleared() {
    if (done) return;
    try {
      const data = ctx.getImageData(0, 0, w, h).data;
      let clearPixels = 0;
      const totalSampled = Math.floor(data.length / 16);
      for (let i = 3; i < data.length; i += 16) {
        if (data[i] < 128) clearPixels++;
      }
      if (clearPixels / totalSampled >= 0.36) {
        done = true;
        onRevealed();
      }
    } catch {}
  }

  canvas.addEventListener("pointerdown", (e) => {
    drawing = true;
    canvas.setPointerCapture?.(e.pointerId);
    scratchAt(e.clientX, e.clientY);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    scratchAt(e.clientX, e.clientY);
  });
  const stop = () => {
    if (drawing) {
      drawing = false;
      checkCleared();
    }
  };
  canvas.addEventListener("pointerup", stop);
  canvas.addEventListener("pointercancel", stop);
}

function getCouponStatus(c) {
  if (!c || typeof c !== "object") return "active";
  if (c.status === "pending" || c.status === "active" || c.status === "rejected") {
    return c.status;
  }
  return "active";
}

function getCouponCreator(c) {
  if (!c || typeof c !== "object") return "A";
  if (c.createdBy === "A" || c.createdBy === "B") return c.createdBy;
  return c.from === "B" ? "B" : "A";
}

function approveCoupon(couponId, cx, cy) {
  const c = (state.coupons || []).find((item) => item.id === couponId);
  if (!c || c.deleted || getCouponStatus(c) !== "pending") return;
  const creator = getCouponCreator(c);
  if (creator === myRole) {
    showToast("不能自己同意自己发的券哦，等 TA 来点同意吧 🐾");
    return;
  }
  const now = Date.now();
  c.status = "active";
  c.approvedBy = myRole;
  c.approvedAt = now;
  c.rejectedBy = null;
  c.rejectedAt = null;
  c.updatedAt = now;

  playWin();
  spawnParticles(cx, cy, ["✅", "🎟️", "💗", "🐾"], 18);
  addMemoryEntry({
    kind: "coupon",
    dogImg: c.dogSlug || "pat-head",
    title: `✅ 同意生效了兑换券：【${c.title}】`,
    detail: `由 ${getPartnerName(creator)} 发起，双方已达成约定 💕`,
  });
  renderAll();
  sendSignal(
    "coupon_approved",
    `✅ ${getPartnerName(myRole)} 同意生效了你的兑换券「${c.title}」，现在可以刮开/核销啦 🎉！`,
    c.dogSlug || "pat-head",
    "✅ 恋爱兑换券已同意生效！"
  );
  showToast("✅ 已同意生效！这张兑换券正式进入券包啦 💕");
}

function rejectCoupon(couponId, cx, cy) {
  const c = (state.coupons || []).find((item) => item.id === couponId);
  if (!c || c.deleted || getCouponStatus(c) !== "pending") return;
  const creator = getCouponCreator(c);
  if (creator === myRole) {
    showToast("自己发起的券不能点婉拒哦 🐾");
    return;
  }
  const now = Date.now();
  c.status = "rejected";
  c.approvedBy = null;
  c.approvedAt = null;
  c.rejectedBy = myRole;
  c.rejectedAt = now;
  c.updatedAt = now;

  playPop();
  spawnParticles(cx, cy, ["🙅", "🐾"], 8);
  renderAll();
  sendSignal(
    "coupon_rejected",
    `🙅 ${getPartnerName(myRole)} 婉拒了兑换券「${c.title}」，下次再商量一张吧 🐾`,
    c.dogSlug || "tilt-head",
    "🙅 恋爱兑换券被婉拒啦"
  );
  showToast("已婉拒这张兑换券 🙅");
}

function revealCoupon(couponId, cx, cy) {
  const c = state.coupons.find((item) => item.id === couponId);
  if (!c || c.scratched) return;
  if (getCouponStatus(c) !== "active") {
    showToast("这张券还没生效，暂不能刮开或核销哦 ⏳");
    return;
  }
  c.scratched = true;
  c.updatedAt = Date.now();
  playWin();
  spawnParticles(cx, cy, ["✨", "🎟️", "💗", "🐾"], 16);
  addMemoryEntry({
    kind: "coupon",
    dogImg: c.dogSlug || "gift-you",
    title: `✨ 刮开了神秘兑换券：【${c.title}】`,
    detail: c.desc,
  });
  showToast(`刮开惊喜：${c.title}`);
  renderAll();
  pushCloudRoom();
}

function redeemCoupon(couponId, cx, cy) {
  const c = state.coupons.find((item) => item.id === couponId);
  if (!c || c.used) return;
  if (getCouponStatus(c) !== "active") {
    showToast("这张券还没生效，暂不能刮开或核销哦 ⏳");
    return;
  }
  const nowStr = formatTime(Date.now());
  c.used = true;
  c.scratched = true;
  c.usedAt = nowStr;
  c.usedBy = myRole;
  c.updatedAt = Date.now();

  playStamp();
  spawnParticles(cx, cy, ["🐾", "💗", "🎉", "🦴"], 18);
  const myName = getPartnerName(myRole);
  addMemoryEntry({
    kind: "coupon",
    dogImg: c.dogSlug || "pat-head",
    title: `🐾 盖章核销了【${c.title}】`,
    detail: `发券人：${getPartnerName(c.from)} · 核销时间：${nowStr} (+2🦴)`,
  });
  renderAll();
  sendSignal(
    "coupon",
    `${myName} 刚刚盖章核销了【${c.title}】，请速速宠溺兑现 🐾！`,
    c.dogSlug || "pat-head",
    "🎟️ 恋爱兑换券核销提醒"
  );
  showToast("已盖上小狗肉垫印章 (+2🦴) 并送达 TA 信箱！");
}

function renderCouponsSection() {
  const listEl = $("couponList");
  listEl.innerHTML = "";

  const nonDeleted = (state.coupons || []).filter((c) => c && !c.deleted);
  const pendingCount = nonDeleted.filter((c) => getCouponStatus(c) === "pending").length;
  const pendingTabBtn = document.querySelector('#couponFilterTabs [data-cfilter="pending"]');
  if (pendingTabBtn) {
    pendingTabBtn.textContent = pendingCount > 0 ? `⏳ 待同意 (${pendingCount})` : "⏳ 待同意";
  }

  const rankOf = (c) => {
    const st = getCouponStatus(c);
    if (st === "pending") {
      const creator = c.createdBy || c.from || "A";
      return creator !== myRole ? 0 : 1;
    }
    if (st === "active") return c.used ? 3 : 2;
    return 4;
  };

  const visible = nonDeleted
    .filter((c) => {
      const st = getCouponStatus(c);
      if (activeCouponFilter === "pending") return st === "pending";
      if (activeCouponFilter === "unused") return st === "active" && !c.used;
      if (activeCouponFilter === "used") return st === "active" && Boolean(c.used);
      return true;
    })
    .slice()
    .sort((a, b) => rankOf(a) - rankOf(b) || (b.createdAt || 0) - (a.createdAt || 0));

  if (visible.length === 0) {
    listEl.innerHTML = `<div class="last-gacha-bar">🐾 这个分类下还没有兑换券哦，点右上角写一张新券吧！</div>`;
    return;
  }

  for (const c of visible) {
    const status = getCouponStatus(c);
    const creator = getCouponCreator(c);
    const creatorName = getPartnerName(creator);
    const partnerName = getPartnerName(creator === "A" ? "B" : "A");

    const card = document.createElement("article");
    card.className = `coupon-card${c.from === "B" ? " from-b" : ""}${status === "active" && c.used ? " used" : ""}${status === "pending" ? " is-pending" : ""}${status === "rejected" ? " is-rejected" : ""}`;
    const fromLabel = c.from === "B" ? `💛 ${state.profile.dogB} 发出的心意券` : `🤍 ${state.profile.dogA} 发出的心意券`;
    const lockedScratch = status === "active" && c.isScratch && !c.scratched && !c.used;

    const topRightLabel =
      status === "pending"
        ? "⏳ 待对方同意"
        : status === "rejected"
          ? "🙅 已婉拒"
          : c.used
            ? "已兑现"
            : lockedScratch
              ? "神秘刮刮卡"
              : "永久有效";

    let footerHtml = "";
    if (status === "pending") {
      if (creator === myRole) {
        footerHtml = `
          <div class="coupon-pending-bar waiting">
            <span>⏳ 等待 ${escapeHtml(partnerName)} 同意生效中...</span>
          </div>
        `;
      } else {
        footerHtml = `
          <div class="coupon-pending-bar action-needed">
            <div class="coupon-pending-tip">💌 ${escapeHtml(creatorName)} 发起的新券，等你同意生效</div>
            <div class="coupon-pending-btns">
              <button class="sticker-btn mint" type="button" data-approve-coupon="${escapeHtml(c.id)}">✅ 同意生效</button>
              <button class="sticker-btn" type="button" data-reject-coupon="${escapeHtml(c.id)}">🙅 婉拒</button>
            </div>
          </div>
        `;
      }
    } else if (status === "rejected") {
      footerHtml = `<div class="coupon-rejected-tag">🙅 对方婉拒啦</div>`;
    } else {
      footerHtml = `
        <div class="coupon-actions">
          ${
            c.used
              ? `<button class="sticker-btn gold" type="button" data-receipt="${escapeHtml(c.id)}">🧾 生成核销小票图</button>`
              : `<button class="sticker-btn primary" type="button" data-redeem="${escapeHtml(c.id)}">🐾 盖爪印核销</button>`
          }
        </div>
      `;
    }

    card.innerHTML = `
      <div class="coupon-top">
        <span class="coupon-from-tag">${escapeHtml(fromLabel)}</span>
        <span style="color:#755e63">${topRightLabel}</span>
      </div>
      <div class="coupon-body-wrap">
        <div class="coupon-main">
          <img class="coupon-dog-thumb" src="${escapeHtml(resolveDogSrc(c.dogSlug || "pat-head"))}" alt="兑换券小狗" loading="lazy" />
          <div class="coupon-info">
            <h3>${escapeHtml(c.title)}</h3>
            <p>${escapeHtml(c.desc)}</p>
          </div>
        </div>
        ${footerHtml}
        ${
          lockedScratch
            ? `<div class="scratch-layer">
                 <canvas class="scratch-canvas"></canvas>
                 <button class="scratch-quick-btn" type="button" data-quick-scratch="${escapeHtml(c.id)}">✨ 直接刮开</button>
               </div>`
            : ""
        }
      </div>
      ${status === "active" && c.used ? `<div class="paw-stamp">🐾 已盖爪印 · ${escapeHtml(formatCouponUsedAt(c.usedAt))}</div>` : ""}
    `;

    listEl.appendChild(card);

    if (lockedScratch && activeTab === "coupons") {
      const cvs = card.querySelector(".scratch-canvas");
      if (cvs) {
        requestAnimationFrame(() => {
          const r = card.getBoundingClientRect();
          initScratchCanvas(cvs, () => revealCoupon(c.id, r.left + r.width / 2, r.top + 50));
        });
      }
    }
  }
}

/* ========== Tab 4: 恋爱 50 件小事清单（支持贴打卡真实合照拍立得） ========== */
function getAllTasks() {
  const custom = (state.customTasks || [])
    .filter((t) => !t.deleted)
    .map((t) => ({ id: t.id, cat: "custom", text: t.text }));
  return [...custom, ...DEFAULT_CHECKLIST];
}

function renderChecklistSection() {
  const catWrap = $("checklistCatTabs");
  catWrap.innerHTML = "";
  for (const cat of CHECKLIST_CATEGORIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `pill-tab${activeChecklistCat === cat.id ? " active" : ""}`;
    btn.textContent = cat.label;
    btn.addEventListener("click", () => {
      activeChecklistCat = cat.id;
      playPop();
      renderChecklistSection();
    });
    catWrap.appendChild(btn);
  }

  const allTasks = getAllTasks();
  const doneTasks = allTasks.filter((t) => state.checklist?.[t.id]?.done);
  const rank = getLoveRank(doneTasks.length, allTasks.length);

  $("loveRankTitle").textContent = `${rank.icon} ${rank.title}`;
  $("checklistCountBadge").textContent = `${doneTasks.length} / ${allTasks.length}`;
  const pct = allTasks.length > 0 ? Math.round((doneTasks.length / allTasks.length) * 100) : 0;
  $("checklistProgressFill").style.width = `${pct}%`;
  $("loveRankHint").textContent = `${rank.nextHint}（每项 +2🦴，右侧点📷可贴真实打卡合照）`;

  const filtered =
    activeChecklistCat === "all"
      ? allTasks
      : allTasks.filter((t) => t.cat === activeChecklistCat);

  const listWrap = $("checklistContainer");
  listWrap.innerHTML = "";

  if (filtered.length === 0) {
    listWrap.innerHTML = `<div class="last-gacha-bar">✨ 还没有专属自定义愿望，点右上角「＋ 加愿望」写下第一个吧！</div>`;
    return;
  }

  for (const t of filtered) {
    const rec = state.checklist?.[t.id];
    const isDone = Boolean(rec?.done);
    const row = document.createElement("div");
    row.className = `task-row${isDone ? " done" : ""}`;
    row.innerHTML = `
      <div class="paw-check" data-toggle-task="${t.id}">${isDone ? "🐾" : ""}</div>
      <div class="task-text-wrap" data-toggle-task="${t.id}">
        <div class="task-text">${escapeHtml(t.text)}</div>
        ${isDone && rec.doneAt ? `<div class="task-date">✨ 打卡于 ${escapeHtml(rec.doneAt)}</div>` : ""}
        ${
          rec?.photoUrl
            ? `<img class="task-polaroid-mini" src="${escapeHtml(rec.photoUrl)}" alt="打卡合照" data-zoom-img="${escapeHtml(rec.photoUrl)}" data-zoom-title="${escapeHtml(t.text)}" loading="lazy" />`
            : ""
        }
      </div>
      <button class="task-photo-btn" type="button" data-task-photo="${t.id}" title="上传这张愿望的打卡合照">📷</button>
    `;

    row.addEventListener("click", (e) => {
      const zoomEl = e.target.closest("[data-zoom-img]");
      if (zoomEl) {
        e.stopPropagation();
        openCardPreviewModal(`📸 ${zoomEl.dataset.zoomTitle}`, zoomEl.dataset.zoomImg, "打卡纪念合照.webp");
        return;
      }
      const photoBtn = e.target.closest("[data-task-photo]");
      if (photoBtn) {
        e.stopPropagation();
        pendingTaskPhotoId = t.id;
        $("checklistPhotoInput").value = "";
        $("checklistPhotoInput").click();
        return;
      }
      const nextDone = !isDone;
      const todayStr = getLocalDateStr();
      state.checklist[t.id] = {
        ...(state.checklist[t.id] || {}),
        done: nextDone,
        doneAt: nextDone ? todayStr : "",
        by: myRole,
        updatedAt: Date.now(),
      };
      if (nextDone) {
        playWin();
        spawnParticles(e.clientX, e.clientY, ["🐾", "💗", "✨", "🦴"], 14);
        addMemoryEntry({
          kind: "checklist",
          dogImg: "walk-together",
          title: `✅ 携手打卡：${t.text}`,
          detail: `完成日期：${todayStr} (+2🦴)`,
        });
        showToast("好耶！打卡完成一件恋爱小事 (+2🦴) 🎉");
      } else {
        playPop();
      }
      renderAll();
      pushCloudRoom();
    });
    listWrap.appendChild(row);
  }
}

/* ========== Tab 5: 后端云记忆本（合照拍立得 + 15秒语音悄悄话 + 16款贴纸） ========== */
function renderComposePreview() {
  const box = $("composeMediaPreview");
  if (!box) return;
  if (!stagedMemoryPhotoUrl && !stagedMemoryAudioUrl) {
    box.classList.remove("show");
    box.innerHTML = "";
    return;
  }
  box.classList.add("show");
  const parts = [];
  if (stagedMemoryPhotoUrl) {
    parts.push(`<img src="${escapeHtml(stagedMemoryPhotoUrl)}" alt="待发布合照" /><span>📸 合照已就绪</span>`);
  }
  if (stagedMemoryAudioUrl) {
    parts.push(`<span>🎤 语音 ${stagedMemoryAudioSec || 1}" 已录好</span>`);
  }
  parts.push(`<button id="clearStagedMediaBtn" class="sticker-btn" type="button" style="margin-left:auto;padding:3px 9px;font-size:11px">清除附件</button>`);
  box.innerHTML = parts.join(" ");
  $("clearStagedMediaBtn")?.addEventListener("click", () => {
    stagedMemoryPhotoUrl = "";
    stagedMemoryAudioUrl = "";
    stagedMemoryAudioSec = 0;
    renderComposePreview();
  });
}

function renderMemoryDogPicker() {
  const wrap = $("memoryDogPicker");
  if (!wrap) return;
  wrap.innerHTML = "";
  for (const slug of MEMORY_STICKER_SLUGS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mem-dog-pick${selectedMemoryDog === slug ? " selected" : ""}`;
    btn.innerHTML = `<img src="${escapeHtml(resolveDogSrc(slug))}" alt="${escapeHtml(slug)}" loading="lazy" />`;
    btn.addEventListener("click", () => {
      selectedMemoryDog = slug;
      playPop();
      renderMemoryDogPicker();
    });
    wrap.appendChild(btn);
  }
}

function renderMemorySection() {
  renderMemoryDogPicker();
  renderComposePreview();
  updateSyncBadge(cloudConnected);

  const timeline = $("memoryTimeline");
  if (!timeline) return;
  timeline.innerHTML = "";

  const list = (state.memories || [])
    .filter((m) => m && !m.deleted)
    .filter((m) => {
      if (activeMemoryFilter === "all") return true;
      if (activeMemoryFilter === "media") return Boolean(m.photoUrl || m.audioUrl);
      return m.kind === activeMemoryFilter;
    })
    .slice()
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.createdAt || 0) - (a.createdAt || 0));

  if (list.length === 0) {
    timeline.innerHTML = `<div class="last-gacha-bar">📖 这个分类下还没有记忆，贴张合照、录段语音或去签到拆小狗吧～</div>`;
    return;
  }

  for (const m of list) {
    const whoLabel = m.by === "B" ? `💛 ${state.profile.dogB}` : `🤍 ${state.profile.dogA}`;
    const card = document.createElement("article");
    card.className = `memory-card${m.by === "B" ? " by-b" : ""}${m.pinned ? " pinned" : ""}`;
    card.innerHTML = `
      <img class="memory-avatar" src="${escapeHtml(resolveDogSrc(m.dogImg || "snuggle"))}" alt="记忆小狗" loading="lazy" />
      <div class="memory-content">
        <div class="memory-meta">
          <span>${escapeHtml(whoLabel)} · ${escapeHtml(formatTime(m.createdAt))}${m.pinned ? " · 📌置顶" : ""}</span>
          <div class="memory-ops">
            <button class="mem-mini-btn" type="button" data-pin-mem="${m.id}" title="置顶/取消置顶">📌</button>
            <button class="mem-mini-btn" type="button" data-del-mem="${m.id}" title="删除">🗑️</button>
          </div>
        </div>
        <div class="memory-title">${escapeHtml(m.title)}</div>
        ${m.detail ? `<div class="memory-detail">${escapeHtml(m.detail)}</div>` : ""}
        ${
          m.photoUrl
            ? `<div class="memory-polaroid" data-zoom-mem-photo="${escapeHtml(m.photoUrl)}" data-zoom-mem-title="${escapeHtml(m.title)}">
                 <img src="${escapeHtml(m.photoUrl)}" alt="回忆拍立得" loading="lazy" />
                 <div class="memory-polaroid-cap">🐾 点击放大拍立得合照</div>
               </div>`
            : ""
        }
        ${
          m.audioUrl
            ? `<div>
                 <button class="voice-bubble-player" type="button" data-play-audio="${escapeHtml(m.audioUrl)}">
                   <span>▶️</span>
                   <span>小狗语音悄悄话 ${m.audioSec ? `${m.audioSec}"` : ""}</span>
                 </button>
               </div>`
            : ""
        }
      </div>
    `;
    timeline.appendChild(card);
  }
}

function renderAll() {
  renderPassportAndMoods();
  renderCheckinAndDex();
  renderGachaSection();
  renderCouponsSection();
  renderChecklistSection();
  renderMemorySection();
}

function openModal(id) {
  $(id)?.classList.add("open");
}

function closeModal(id) {
  $(id)?.classList.remove("open");
}

function parseLinesToGachaItems(text, prefix = "item") {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const now = Date.now();
  return lines.map((line, i) => {
    let weight = 1;
    let clean = line;
    const match = line.match(/\s*[*xX×]\s*([123])$/);
    if (match) {
      weight = Number(match[1]);
      clean = line.slice(0, match.index).trim();
    }
    return {
      id: `${prefix}_${now}_${i}`,
      text: clean || line,
      enabled: true,
      weight,
    };
  });
}

async function openCardPreviewModal(title, pngUrl, filename) {
  $("previewModalTitle").textContent = title;
  $("generatedCardImg").src = pngUrl;
  $("downloadCardLink").href = pngUrl;
  $("downloadCardLink").download = filename;
  openModal("imagePreviewModal");
}

/* ========== 事件绑定 ========== */
function bindEvents() {
  document.addEventListener(
    "error",
    (e) => {
      const el = e.target;
      if (el && el.tagName === "IMG" && !el.dataset.retried && !String(el.src).includes("/api/media")) {
        el.dataset.retried = "1";
        el.src = "assets/dogs/snuggle.gif";
      }
    },
    true
  );

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop.open").forEach((m) => {
        if (m.id !== "unlockModal" && m.id !== "missingRoomModal") m.classList.remove("open");
      });
    }
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop && backdrop.id !== "unlockModal" && backdrop.id !== "missingRoomModal") {
        backdrop.classList.remove("open");
      }
    });
  });

  $("missingRoomRetryBtn")?.addEventListener("click", () => {
    window.location.reload();
  });

  // PWA 安装事件捕获 & Service Worker 注册
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if ($("installPwaBtn")) $("installPwaBtn").style.display = "inline-flex";
  });

  $("installPwaBtn")?.addEventListener("click", async () => {
    if (!deferredPwaPrompt) return;
    deferredPwaPrompt.prompt();
    await deferredPwaPrompt.userChoice.catch(() => {});
    deferredPwaPrompt = null;
    $("installPwaBtn").style.display = "none";
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  // 底部五栏导航切换
  document.querySelectorAll(".nav-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      activeTab = tabBtn.dataset.tab;
      playPop();
      document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b === tabBtn));
      document.querySelectorAll(".tab-view").forEach((v) => v.classList.toggle("active", v.id === `view-${activeTab}`));
      if (activeTab === "coupons") renderCouponsSection();
      if (activeTab === "memory") renderMemorySection();
      if (activeTab === "checkin") renderCheckinAndDex();
    });
  });

  // 切换身份（锁定前端禁止切换）
  $("roleToggleBtn").addEventListener("click", () => {
    if (isLockedFrontend) {
      playPop();
      showToast("这是你的专属入口，不能切换成对方哦 🐾");
      return;
    }
    myRole = myRole === "A" ? "B" : "A";
    localStorage.setItem("linedog_my_role", myRole);
    playPop();
    renderPassportAndMoods();
    renderCheckinAndDex();
    renderCouponsSection();
    showToast(`已切换身份：我是 ${getPartnerName(myRole)} ${myRole === "A" ? "🤍" : "💛"}`);
  });

  $("soundToggleBtn").addEventListener("click", () => {
    setSoundEnabled(!soundEnabled);
    renderPassportAndMoods();
    if (soundEnabled) playPop();
    showToast(soundEnabled ? "🔊 小狗音效已开启" : "🔇 已静音");
  });

  // 📬 未读互动信箱弹窗
  $("inboxModalBtn").addEventListener("click", () => {
    playPop();
    renderInboxModalList();
    openModal("inboxModal");
  });

  function markAllInboxRead() {
    const readKey = myRole === "B" ? "readByB" : "readByA";
    const now = Date.now();
    let changed = false;
    for (const msg of state.inbox || []) {
      if (msg && msg.to === myRole && !msg[readKey]) {
        msg[readKey] = true;
        msg.updatedAt = now;
        changed = true;
      }
    }
    $("signalBanner").classList.remove("show");
    renderInboxBadge();
    renderInboxModalList();
    if (changed) pushCloudRoom();
  }

  $("markAllReadBtn").addEventListener("click", () => {
    playPop();
    markAllInboxRead();
    showToast("✓ 信箱已全部标为已读");
  });

  $("replyAllHugBtn").addEventListener("click", () => {
    markAllInboxRead();
    closeModal("inboxModal");
    playWin();
    const me = getPartnerName(myRole);
    sendSignal("reply", `${me} 拆完了信箱里所有的心意，飞扑回赠一个超级大抱抱 💕！`, "snuggle", "💕 收到你的心意回抱啦！");
    showToast("已全部标为已读并回赠超级抱抱 💕");
  });

  // 首次进入专属建窝欢迎卡
  let welcomePickedRole = myRole;
  function updateWelcomeRoleUI() {
    $("welcomeRoleA").classList.toggle("primary", welcomePickedRole === "A");
    $("welcomeRoleB").classList.toggle("primary", welcomePickedRole === "B");
  }
  $("welcomeRoleA").addEventListener("click", () => {
    welcomePickedRole = "A";
    playPop();
    updateWelcomeRoleUI();
  });
  $("welcomeRoleB").addEventListener("click", () => {
    welcomePickedRole = "B";
    playPop();
    updateWelcomeRoleUI();
  });
  $("welcomeRandBtn").addEventListener("click", () => {
    $("welcomeRoomInput").value = `puppy-${Math.floor(1000 + Math.random() * 9000)}`;
    playPop();
  });

  $("welcomeClaimForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = sanitizeRoom($("welcomeRoomInput").value);
    if (!code) {
      showToast("暗号需为 3~36 位英文、数字或短横线（如 xiaobai-520）");
      return;
    }
    myRole = welcomePickedRole;
    localStorage.setItem("linedog_my_role", myRole);
    localStorage.setItem("linedog_claimed", "1");
    currentRoomId = code;
    localStorage.setItem("linedog_room_id", currentRoomId);

    const pinVal = $("welcomePinInput").value.trim();
    if (pinVal) setRoomPin(pinVal, currentRoomId);

    window.history.replaceState({}, "", `${window.location.pathname}?room=${encodeURIComponent(currentRoomId)}`);
    closeModal("welcomeModal");
    state = loadLocalState();
    renderAll();

    // 先检查远端是否已存在该小窝；若不存在且填写了口令，则创建并上锁
    const checkRes = await fetchWithTimeout(`/api/room?room=${encodeURIComponent(currentRoomId)}`, { cache: "no-store" }).catch(() => null);
    if (checkRes && checkRes.status === 401) {
      promptUnlockModal();
      return;
    }
    const checkData = checkRes ? await checkRes.json().catch(() => null) : null;
    if (checkData && checkData.state) {
      applyServerState(checkData.state, checkData.serverTime, checkData.hasPin);
      if (pinVal && !checkData.hasPin) {
        await pushCloudRoom({ pinAction: { action: "set", newPin: pinVal } });
      }
    } else {
      await pushCloudRoom(pinVal ? { pinAction: { action: "set", newPin: pinVal } } : null);
    }
    playWin();
    showToast(`🐾 专属小窝「${currentRoomId}」已就绪！点右上角可发扫码卡给 TA`);
  });

  $("welcomeSkipDemoBtn").addEventListener("click", () => {
    localStorage.setItem("linedog_claimed", "1");
    closeModal("welcomeModal");
    pullCloudRoom();
  });

  // 口令解锁弹窗
  $("unlockPinForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const entered = $("inputUnlockPin").value.trim();
    if (!entered) return;
    setRoomPin(entered, currentRoomId);
    roomLocked = false;
    const res = await fetchWithTimeout(`/api/room?room=${encodeURIComponent(currentRoomId)}`, { cache: "no-store" }).catch(() => null);
    if (!res || res.status === 401) {
      setRoomPin("", currentRoomId);
      roomLocked = true;
      showToast("口令不对哦，再确认一下你们的甜蜜暗号 🔒");
      return;
    }
    const data = await res.json();
    $("inputUnlockPin").value = "";
    closeModal("unlockModal");
    if (data && data.state) {
      playWin();
      applyServerState(data.state, data.serverTime, data.hasPin);
      showToast("🔓 解锁成功！欢迎回到专属小窝 💕");
    } else if (isLockedFrontend) {
      showMissingRoomModal();
    }
  });

  $("unlockSwitchRoomBtn").addEventListener("click", () => {
    if (isLockedFrontend) return;
    closeModal("unlockModal");
    $("welcomeRoomInput").value = `puppy-${Math.floor(1000 + Math.random() * 9000)}`;
    openModal("welcomeModal");
  });

  // 每日签到动作
  const handleTodayCheckin = (e) => performCheckinForDate(getLocalDateStr(), false, e);
  $("doCheckinBtn").addEventListener("click", handleTodayCheckin);
  $("mysteryPouchBtn").addEventListener("click", handleTodayCheckin);
  $("joinCheckinBtn").addEventListener("click", handleTodayCheckin);

  $("todayPuppyImg").addEventListener("click", (e) => {
    const img = $("todayPuppyImg");
    img.classList.remove("bounce");
    void img.offsetWidth;
    img.classList.add("bounce");
    playPop();
    spawnParticles(e.clientX, e.clientY, ["💗", "🐾", "✨", "🌸"], 14);
  });

  $("saveDailyCardBtn").addEventListener("click", async () => {
    const todayRec = state.checkin?.days?.[getLocalDateStr()];
    if (!todayRec) return;
    showToast("正在绘制今日小狗签到日历卡…");
    const pngUrl = await renderDailyCheckinCardPNG(
      todayRec,
      state.profile,
      getUnlockedSlugMap().size,
      CHECKIN_PUPPY_DEX.length
    );
    await openCardPreviewModal("📅 今日限定小狗签到日历卡", pngUrl, `小狗签到卡-${todayRec.date}-${todayRec.dogTitle}.png`);
  });

  $("dexModalExportBtn").addEventListener("click", async () => {
    if (!viewingDexRecord) return;
    closeModal("dexDetailModal");
    showToast("正在绘制小狗纪念日历卡…");
    const pngUrl = await renderDailyCheckinCardPNG(
      viewingDexRecord,
      state.profile,
      getUnlockedSlugMap().size,
      CHECKIN_PUPPY_DEX.length
    );
    await openCardPreviewModal("📸 小狗图鉴纪念日历卡", pngUrl, `小狗图鉴-${viewingDexRecord.dogTitle}.png`);
  });

  document.querySelectorAll("#dexSeriesTabs .pill-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeDexSeries = btn.dataset.dseries;
      playPop();
      document.querySelectorAll("#dexSeriesTabs .pill-tab").forEach((b) => b.classList.toggle("active", b === btn));
      renderCheckinAndDex();
    });
  });

  // 快捷双人互动按钮
  document.querySelectorAll("[data-signal]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const kind = btn.dataset.signal;
      const me = getPartnerName(myRole);
      const other = getPartnerName(myRole === "A" ? "B" : "A");
      playPop();
      if (kind === "hug") {
        spawnParticles(e.clientX, e.clientY, ["💕", "🤗", "🐾"], 16);
        sendSignal("hug", `${me} 飞扑过来给了你一个大大的抱抱 💕`, "snuggle", "💕 收到一个飞扑抱抱");
        showToast(`已送进 ${other} 的信箱与提醒 💕`);
      } else if (kind === "feed") {
        spawnParticles(e.clientX, e.clientY, ["🍖", "🍰", "✨"], 16);
        sendSignal("feed", `${me} 给你投喂了一份香喷喷的爱心加餐 🍖`, "eat-cake", "🍖 收到一份爱心投喂");
        showToast(`已给 ${other} 投喂爱心加餐 🍖`);
      } else {
        spawnParticles(e.clientX, e.clientY, ["🥺", "💧", "🐾"], 12);
        sendSignal("coax", `${me} 委屈巴巴地扯了扯你的衣角，求摸头哄哄 🥺`, "tug-you", "🥺 家有小狗求哄摸头！");
        showToast(`已向 ${other} 发送求哄提醒 🥺`);
      }
    });
  });

  $("signalCloseBtn").addEventListener("click", () => {
    $("signalBanner").classList.remove("show");
    const me = getPartnerName(myRole);
    sendSignal("reply", `${me} 收到了你的心意并回亲了一口 💋`, "blow-heart", "💋 收到回亲贴贴！");
    showToast("已回赠一个飞吻贴贴 💋");
  });

  // 重要纪念日
  $("newAnnivBtn").addEventListener("click", () => {
    $("inputAnnivTitle").value = "";
    $("inputAnnivDate").value = getLocalDateStr();
    $("inputAnnivYearly").checked = true;
    openModal("annivModal");
  });

  $("annivForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = $("inputAnnivTitle").value.trim();
    const date = $("inputAnnivDate").value;
    if (!title || !date) return;
    const now = Date.now();
    if (!Array.isArray(state.anniversaries)) state.anniversaries = [];
    state.anniversaries.push({
      id: `ann_${now}_${Math.random().toString(36).slice(2, 5)}`,
      title,
      date,
      yearly: $("inputAnnivYearly").checked,
      dogSlug: ANNIV_DOGS[state.anniversaries.length % ANNIV_DOGS.length],
      deleted: false,
      createdAt: now,
      updatedAt: now,
    });
    playWin();
    closeModal("annivModal");
    renderAnniversariesSection();
    pushCloudRoom();
    showToast("重要纪念日已存入后端 ⏳");
  });

  $("annivList").addEventListener("click", (e) => {
    const delBtn = e.target.closest("[data-del-anniv]");
    if (!delBtn || isPureMode()) return;
    const item = (state.anniversaries || []).find((a) => a.id === delBtn.dataset.delAnniv);
    if (item) {
      item.deleted = true;
      item.updatedAt = Date.now();
      playPop();
      renderAnniversariesSection();
      pushCloudRoom();
      showToast("已移除该倒数日");
    }
  });

  // 双狗档案
  $("coupleProfileBtn").addEventListener("click", () => {
    if (isPureMode()) {
      showToast("双狗档案由管理员统一维护 🐾");
      return;
    }
    $("inputDogA").value = state.profile.dogA;
    $("inputDogB").value = state.profile.dogB;
    $("inputStartDate").value = state.profile.startDate || "2026-01-01";
    openModal("profileModal");
  });

  $("profileForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (isPureMode()) return;
    state.profile = {
      dogA: $("inputDogA").value.trim() || "小白",
      dogB: $("inputDogB").value.trim() || "小金毛",
      startDate: $("inputStartDate").value || "2026-01-01",
      updatedAt: Date.now(),
    };
    playWin();
    closeModal("profileModal");
    renderAll();
    pushCloudRoom();
    showToast("恋爱档案已存入后端记忆库 🐾");
  });

  // 12 款心情切换
  function openMoodEditor(role) {
    if (isLockedFrontend && role !== myRole) {
      playPop();
      showToast("只能修改自己的状态哦，快去点「飞扑抱抱」戳戳 TA 吧 💕");
      return;
    }
    editingMoodRole = role;
    const cur = state.moods?.[role] || UI_MOOD_DOGS[0];
    selectedMoodId = cur.id || UI_MOOD_DOGS[0].id;
    $("moodModalTitle").textContent = `🐾 换上 ${getPartnerName(role)} 的今日状态`;
    $("inputMoodNote").value = cur.note || "";
    renderMoodPickerGrid();
    openModal("moodModal");
  }

  function renderMoodPickerGrid() {
    const grid = $("moodPickerGrid");
    grid.innerHTML = "";
    for (const m of UI_MOOD_DOGS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `mood-option-btn${selectedMoodId === m.id ? " selected" : ""}`;
      btn.innerHTML = `<img src="${escapeHtml(m.src)}" alt="${escapeHtml(m.label)}" loading="lazy" /><span>${escapeHtml(m.label)}</span>`;
      btn.addEventListener("click", () => {
        selectedMoodId = m.id;
        $("inputMoodNote").value = m.defaultNote;
        playPop();
        renderMoodPickerGrid();
      });
      grid.appendChild(btn);
    }
  }

  $("moodBoxA").addEventListener("click", () => openMoodEditor("A"));
  $("moodBoxB").addEventListener("click", () => openMoodEditor("B"));

  $("saveMoodBtn").addEventListener("click", () => {
    const chosen = UI_MOOD_DOGS.find((m) => m.id === selectedMoodId) || UI_MOOD_DOGS[0];
    const noteText = $("inputMoodNote").value.trim() || chosen.defaultNote;
    state.moods[editingMoodRole] = {
      id: chosen.id,
      label: chosen.label,
      src: chosen.src,
      note: noteText,
      updatedAt: Date.now(),
    };
    addMemoryEntry({
      kind: "note",
      dogImg: chosen.src,
      title: `🐾 ${getPartnerName(editingMoodRole)} 状态更新：「${chosen.label}」`,
      detail: noteText,
    });
    playPop();
    closeModal("moodModal");
    renderAll();
    pushCloudRoom();
    showToast("今日状态已贴好并记入后端 ✨");
  });

  // ========== 扭蛋机 ==========
  $("gachaKnobBtn").addEventListener("click", triggerGachaPull);
  $("gachaPullBtn").addEventListener("click", triggerGachaPull);
  $("gachaAgainBtn").addEventListener("click", triggerGachaPull);
  $("gachaAnnounceBtn").addEventListener("click", () => {
    if (!state.lastGacha) return;
    const me = getPartnerName(myRole);
    const existingMem = lastRolledMemoryId
      ? (state.memories || []).find((m) => m.id === lastRolledMemoryId)
      : null;
    if (existingMem) {
      existingMem.pinned = true;
      existingMem.title = `📌 拍板定下「${state.lastGacha.poolName}」：${state.lastGacha.pick}`;
      existingMem.updatedAt = Date.now() + 10;
    } else {
      addMemoryEntry({
        kind: "gacha",
        dogImg: "celebrate",
        title: `📌 拍板定下「${state.lastGacha.poolName}」：${state.lastGacha.pick}`,
        detail: "小狗扭蛋机拍板锁定",
        pinned: true,
      });
    }
    renderMemorySection();
    sendSignal("gacha", `${me} 拍板定下扭蛋结果啦：【${state.lastGacha.pick}】🎉`, "celebrate", "🎰 扭蛋拍板决定通知");
    showToast("已置顶存入记忆本并送达 TA 信箱 📌");
  });

  $("inlineAddGachaForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const curCat = getCurrentCategory();
    if (!curCat) return;
    const txt = $("inlineGachaInput").value.trim();
    if (!txt) return;
    const weight = Number($("inlineGachaWeight").value) || 1;
    curCat.items.unshift({
      id: `gi_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      text: txt,
      enabled: true,
      weight,
    });
    touchCategory(curCat);
    $("inlineGachaInput").value = "";
    playPop();
    renderGachaSection();
    pushCloudRoom();
    showToast(`已把「${txt}」塞进扭蛋机 🎯`);
  });

  $("clearPoolBtn").addEventListener("click", () => {
    const curCat = getCurrentCategory();
    if (!curCat) return;
    curCat.items = [];
    touchCategory(curCat);
    playPop();
    renderGachaSection();
    pushCloudRoom();
    $("inlineGachaInput").focus();
    showToast(`已清空「${curCat.name}」，现在可以自己填啦！`);
  });

  $("resetPoolBtn").addEventListener("click", () => {
    const curCat = getCurrentCategory();
    if (!curCat || !DEFAULT_GACHA_POOLS[curCat.id]) return;
    curCat.items = DEFAULT_GACHA_POOLS[curCat.id].items.map((txt, idx) => ({
      id: `${curCat.id}_rst_${Date.now()}_${idx}`,
      text: txt,
      enabled: true,
      weight: 1,
    }));
    touchCategory(curCat);
    playPop();
    renderGachaSection();
    pushCloudRoom();
    showToast("已恢复初始默认签条");
  });

  $("deleteCustomPoolBtn").addEventListener("click", () => {
    const curCat = getCurrentCategory();
    if (!curCat || curCat.isPreset) return;
    curCat.deleted = true;
    touchCategory(curCat);
    const remain = getVisibleGachaCategories();
    activeGachaPool = remain[0]?.id || "food";
    playPop();
    renderGachaSection();
    pushCloudRoom();
    showToast(`已删除自定义主题「${curCat.name}」`);
  });

  $("batchEditPoolBtn").addEventListener("click", () => {
    const curCat = getCurrentCategory();
    if (!curCat) return;
    $("batchPoolModalTitle").textContent = `📋 批量改写「${curCat.name}」`;
    $("inputPoolRename").value = curCat.name;
    $("textareaBatchPool").value = (curCat.items || [])
      .map((it) => (it.weight > 1 ? `${it.text} *${it.weight}` : it.text))
      .join("\n");
    openModal("batchPoolModal");
  });

  $("saveBatchPoolBtn").addEventListener("click", () => {
    const curCat = getCurrentCategory();
    if (!curCat) return;
    const newName = $("inputPoolRename").value.trim();
    if (newName) curCat.name = newName;
    curCat.items = parseLinesToGachaItems($("textareaBatchPool").value, curCat.id);
    touchCategory(curCat);
    playWin();
    closeModal("batchPoolModal");
    renderGachaSection();
    pushCloudRoom();
    showToast(`已保存 ${curCat.items.length} 个自定义扭蛋选项 💾`);
  });

  function renderPoolIconChoices() {
    const wrap = $("poolIconChoices");
    wrap.innerHTML = "";
    for (const ic of POOL_ICONS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `emoji-choice${selectedNewPoolIcon === ic ? " selected" : ""}`;
      b.textContent = ic;
      b.addEventListener("click", () => {
        selectedNewPoolIcon = ic;
        playPop();
        renderPoolIconChoices();
      });
      wrap.appendChild(b);
    }
  }

  $("newPoolModalBtn").addEventListener("click", () => {
    $("inputNewPoolName").value = "";
    $("inputNewPoolLines").value = "";
    renderPoolIconChoices();
    openModal("newPoolModal");
  });

  $("newPoolForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("inputNewPoolName").value.trim();
    if (!name) return;
    const now = Date.now();
    const poolId = `pool_${now}_${Math.random().toString(36).slice(2, 5)}`;
    const items = parseLinesToGachaItems($("inputNewPoolLines").value, poolId);
    state.gachaCategories.push({
      id: poolId,
      icon: selectedNewPoolIcon,
      name,
      isPreset: false,
      deleted: false,
      createdAt: now,
      updatedAt: now,
      items,
    });
    activeGachaPool = poolId;
    addMemoryEntry({
      kind: "gacha",
      dogImg: "lucky",
      title: `🎰 新建了专属扭蛋池「${selectedNewPoolIcon} ${name}」`,
      detail: `放入了 ${items.length} 个自定义签条`,
    });
    playWin();
    closeModal("newPoolModal");
    renderGachaSection();
    renderMemorySection();
    pushCloudRoom();
    showToast(`专属主题「${name}」已创建 🎉`);
  });

  // ========== 兑换券 ==========
  document.querySelectorAll("#couponFilterTabs .pill-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeCouponFilter = btn.dataset.cfilter || btn.dataset.filter || "all";
      playPop();
      document.querySelectorAll("#couponFilterTabs .pill-tab").forEach((b) => b.classList.toggle("active", b === btn));
      renderCouponsSection();
    });
  });

  $("couponList").addEventListener("click", async (e) => {
    const approveBtn = e.target.closest("[data-approve-coupon]");
    if (approveBtn) {
      approveCoupon(approveBtn.dataset.approveCoupon, e.clientX, e.clientY);
      return;
    }
    const rejectBtn = e.target.closest("[data-reject-coupon]");
    if (rejectBtn) {
      rejectCoupon(rejectBtn.dataset.rejectCoupon, e.clientX, e.clientY);
      return;
    }
    const quickBtn = e.target.closest("[data-quick-scratch]");
    if (quickBtn) {
      revealCoupon(quickBtn.dataset.quickScratch, e.clientX, e.clientY);
      return;
    }
    const redeemBtn = e.target.closest("[data-redeem]");
    if (redeemBtn) {
      redeemCoupon(redeemBtn.dataset.redeem, e.clientX, e.clientY);
      return;
    }
    const receiptBtn = e.target.closest("[data-receipt]");
    if (receiptBtn) {
      const coupon = state.coupons.find((c) => c.id === receiptBtn.dataset.receipt);
      if (!coupon) return;
      showToast("正在绘制小狗核销凭证小票…");
      const pngUrl = await renderCouponReceiptPNG(
        { ...coupon, usedAt: formatCouponUsedAt(coupon.usedAt) },
        state.profile
      );
      await openCardPreviewModal("🧾 小狗核销凭证小票", pngUrl, `小狗核销小票-${coupon.title}.png`);
    }
  });

  function renderCouponDogChoices() {
    const wrap = $("couponDogChoices");
    wrap.innerHTML = "";
    for (const ch of COUPON_DOG_CHOICES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `dog-choice-btn${selectedCouponDog === ch.slug ? " selected" : ""}`;
      b.title = ch.label;
      b.innerHTML = `<img src="${escapeHtml(resolveDogSrc(ch.slug))}" alt="${escapeHtml(ch.label)}" loading="lazy" />`;
      b.addEventListener("click", () => {
        selectedCouponDog = ch.slug;
        playPop();
        renderCouponDogChoices();
      });
      wrap.appendChild(b);
    }
  }

  $("newCouponBtn").addEventListener("click", () => {
    $("inputCouponTitle").value = "";
    $("inputCouponDesc").value = "";
    $("inputCouponScratch").checked = true;
    renderCouponDogChoices();
    openModal("couponModal");
  });

  $("couponForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = $("inputCouponTitle").value.trim();
    const desc = $("inputCouponDesc").value.trim();
    const isScratch = $("inputCouponScratch").checked;
    if (!title) return;
    const now = Date.now();
    const newCoupon = {
      id: `cp_${now}_${Math.random().toString(36).slice(2, 6)}`,
      dogSlug: selectedCouponDog,
      icon: "🎟️",
      title,
      desc: desc || "凭此券随时找本小狗宠溺兑现 💕",
      from: myRole,
      createdBy: myRole,
      status: "pending",
      approvedBy: null,
      approvedAt: null,
      rejectedBy: null,
      rejectedAt: null,
      isScratch,
      scratched: !isScratch,
      used: false,
      usedAt: null,
      usedBy: null,
      deleted: false,
      createdAt: now,
      updatedAt: now,
    };
    state.coupons.push(newCoupon);
    addMemoryEntry({
      kind: "coupon",
      dogImg: selectedCouponDog,
      title: `💌 发起了新兑换券：【${title}】（待对方同意）`,
      detail: newCoupon.desc,
    });
    activeCouponFilter = "all";
    document.querySelectorAll("#couponFilterTabs .pill-tab").forEach((b) =>
      b.classList.toggle("active", (b.dataset.cfilter || b.dataset.filter) === "all")
    );
    playWin();
    closeModal("couponModal");
    renderAll();
    sendSignal(
      "new_coupon",
      `💌 ${getPartnerName(myRole)} 新写了一张「${title}」，快去兑换券页点同意生效吧！`,
      selectedCouponDog,
      "🎟️ 有新兑换券等你同意生效"
    );
    showToast("新兑换券已发出，等对方同意后即可生效使用 💌");
  });

  // ========== 清单愿望与真实打卡合照上传 ==========
  $("newTaskBtn").addEventListener("click", () => {
    $("inputTaskText").value = "";
    openModal("taskModal");
  });

  $("taskForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("inputTaskText").value.trim();
    if (!text) return;
    const now = Date.now();
    state.customTasks.push({
      id: `ct_${now}_${Math.random().toString(36).slice(2, 5)}`,
      cat: "custom",
      text,
      createdAt: now,
      updatedAt: now,
    });
    activeChecklistCat = "all";
    playWin();
    closeModal("taskModal");
    renderChecklistSection();
    pushCloudRoom();
    showToast("新愿望已写进恋爱手账 ✨");
  });

  $("checklistPhotoInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !pendingTaskPhotoId) return;
    const taskObj = getAllTasks().find((t) => t.id === pendingTaskPhotoId);
    if (!taskObj) return;
    try {
      showToast("正在压缩并上传打卡纪念合照…");
      const { mimeType, dataBase64 } = await compressImageFile(file);
      const photoUrl = await uploadMediaToCloud(mimeType, dataBase64);
      const todayStr = getLocalDateStr();
      state.checklist[pendingTaskPhotoId] = {
        ...(state.checklist[pendingTaskPhotoId] || {}),
        done: true,
        doneAt: state.checklist[pendingTaskPhotoId]?.doneAt || todayStr,
        photoUrl,
        by: myRole,
        updatedAt: Date.now(),
      };
      addMemoryEntry({
        kind: "media",
        dogImg: "walk-together",
        title: `📸 打卡纪念照：${taskObj.text}`,
        detail: `上传于 ${todayStr}`,
        photoUrl,
      });
      playWin();
      renderAll();
      sendSignal(
        "media",
        `${getPartnerName(myRole)} 上传了「${taskObj.text}」的打卡合照 📸，快来看看！`,
        "walk-together",
        "📸 恋爱清单新增一张打卡合照"
      );
      showToast("打卡合照已上传并同步到记忆本 📸！");
    } catch (err) {
      showToast(err.message || "照片上传失败");
    } finally {
      pendingTaskPhotoId = null;
    }
  });

  $("exportPosterBtn").addEventListener("click", async () => {
    showToast("正在生成双狗恋爱成就海报…");
    const allTasks = getAllTasks();
    const doneTasks = allTasks.filter((t) => state.checklist?.[t.id]?.done);
    const rank = getLoveRank(doneTasks.length, allTasks.length);
    const { days } = calcLoveDays(state.profile.startDate);
    const pngUrl = await renderChecklistPosterPNG({
      profile: state.profile,
      days,
      doneCount: doneTasks.length,
      totalCount: allTasks.length,
      rank,
      recentTasks: doneTasks.map((t) => t.text),
    });
    await openCardPreviewModal("🪪 双狗恋爱手账成就卡", pngUrl, `${state.profile.dogA}与${state.profile.dogB}-恋爱成就卡.png`);
  });

  // ========== 记忆本：真实合照拍立得 + 15秒语音悄悄话录制 ==========
  $("pickMemoryPhotoBtn").addEventListener("click", () => {
    $("memoryPhotoInput").value = "";
    $("memoryPhotoInput").click();
  });

  $("memoryPhotoInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      $("mediaUploadStatus").textContent = "正在压缩上传合照…";
      const { mimeType, dataBase64 } = await compressImageFile(file);
      stagedMemoryPhotoUrl = await uploadMediaToCloud(mimeType, dataBase64);
      $("mediaUploadStatus").textContent = "";
      playPop();
      renderComposePreview();
      showToast("合照已上传就绪，点「📌 存入」发布拍立得！");
    } catch (err) {
      $("mediaUploadStatus").textContent = "";
      showToast(err.message || "照片上传失败");
    }
  });

  $("recordVoiceBtn").addEventListener("click", async () => {
    const btn = $("recordVoiceBtn");
    // 如果正在录音，点击即停止并上传
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      showToast("当前浏览器不支持录音，请使用手机浏览器或 HTTPS 访问");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
      const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
      const chunks = [];
      recSeconds = 0;
      mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 24000 } : undefined);

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      mediaRecorder.onstop = async () => {
        clearInterval(recTimer);
        btn.classList.remove("recording-active");
        btn.textContent = "🎤 录15秒语音";
        stream.getTracks().forEach((t) => t.stop());

        const finalMime = mediaRecorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunks, { type: finalMime });
        if (blob.size < 100) return;

        $("mediaUploadStatus").textContent = "正在上传语音条…";
        const base64 = await new Promise((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.readAsDataURL(blob);
        });
        try {
          stagedMemoryAudioUrl = await uploadMediaToCloud(finalMime.split(";")[0], base64);
          stagedMemoryAudioSec = Math.max(1, recSeconds);
          $("mediaUploadStatus").textContent = "";
          playPop();
          renderComposePreview();
          showToast(`语音（${stagedMemoryAudioSec}"）已就绪，点「📌 存入」发布！`);
        } catch (err) {
          $("mediaUploadStatus").textContent = "";
          showToast(err.message || "语音上传失败");
        }
      };

      mediaRecorder.start();
      btn.classList.add("recording-active");
      btn.textContent = `⏹️ 录音中 0"/15"（点此完成）`;
      recTimer = setInterval(() => {
        recSeconds++;
        btn.textContent = `⏹️ 录音中 ${recSeconds}"/15"（点此完成）`;
        if (recSeconds >= 15 && mediaRecorder.state === "recording") {
          mediaRecorder.stop();
        }
      }, 1000);
    } catch {
      showToast("未获取到麦克风权限，请在浏览器地址栏允许麦克风访问 🎤");
    }
  });

  $("memoryNoteForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const rawTxt = $("inputMemoryNote").value.trim();
    if (!rawTxt && !stagedMemoryPhotoUrl && !stagedMemoryAudioUrl) {
      showToast("写句悄悄话，或者贴张合照 / 录段语音再存入吧～");
      return;
    }
    const hasMedia = Boolean(stagedMemoryPhotoUrl || stagedMemoryAudioUrl);
    const defaultTitle = stagedMemoryPhotoUrl
      ? "📸 贴上了一张我们的拍立得合照"
      : "🎤 留下了一段小狗语音悄悄话";

    addMemoryEntry({
      kind: hasMedia ? "media" : "note",
      dogImg: selectedMemoryDog,
      title: rawTxt || defaultTitle,
      detail: hasMedia ? "多媒体恋爱记忆" : "双人悄悄话便签",
      photoUrl: stagedMemoryPhotoUrl,
      audioUrl: stagedMemoryAudioUrl,
      audioSec: stagedMemoryAudioSec,
    });

    const notifyMsg = stagedMemoryPhotoUrl
      ? `${getPartnerName(myRole)} 在记忆本贴了一张新拍立得合照 📸：${rawTxt || "快来看看！"}`
      : stagedMemoryAudioUrl
      ? `${getPartnerName(myRole)} 给你录了一段 ${stagedMemoryAudioSec}" 语音悄悄话 🎤，快来听听！`
      : `${getPartnerName(myRole)} 写了一条新悄悄话 💌：${rawTxt}`;

    $("inputMemoryNote").value = "";
    stagedMemoryPhotoUrl = "";
    stagedMemoryAudioUrl = "";
    stagedMemoryAudioSec = 0;
    playWin();
    renderMemorySection();
    sendSignal(hasMedia ? "media" : "note", notifyMsg, selectedMemoryDog, "📖 记忆本有新动态啦");
    showToast("已永久存入云端记忆本 📖！");
  });

  document.querySelectorAll("#memoryFilterTabs .pill-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeMemoryFilter = btn.dataset.mfilter;
      playPop();
      document.querySelectorAll("#memoryFilterTabs .pill-tab").forEach((b) => b.classList.toggle("active", b === btn));
      renderMemorySection();
    });
  });

  $("memoryTimeline").addEventListener("click", (e) => {
    const zoomPhoto = e.target.closest("[data-zoom-mem-photo]");
    if (zoomPhoto) {
      openCardPreviewModal(
        `📸 ${zoomPhoto.dataset.zoomMemTitle || "回忆拍立得"}`,
        zoomPhoto.dataset.zoomMemPhoto,
        "小狗回忆拍立得.webp"
      );
      return;
    }
    const playBtn = e.target.closest("[data-play-audio]");
    if (playBtn) {
      const audioUrl = playBtn.dataset.playAudio;
      if (activeAudioEl) {
        activeAudioEl.pause();
        document.querySelectorAll(".voice-bubble-player.playing").forEach((b) => b.classList.remove("playing"));
      }
      const audio = new Audio(audioUrl);
      activeAudioEl = audio;
      playBtn.classList.add("playing");
      audio.onended = () => playBtn.classList.remove("playing");
      audio.onerror = () => {
        playBtn.classList.remove("playing");
        showToast("语音播放失败");
      };
      audio.play().catch(() => showToast("点击重新播放语音"));
      return;
    }
    const pinBtn = e.target.closest("[data-pin-mem]");
    if (pinBtn) {
      const mem = (state.memories || []).find((m) => m.id === pinBtn.dataset.pinMem);
      if (mem) {
        mem.pinned = !mem.pinned;
        mem.updatedAt = Date.now();
        playPop();
        renderMemorySection();
        pushCloudRoom();
        showToast(mem.pinned ? "📌 已置顶这条记忆" : "已取消置顶");
      }
      return;
    }
    const delBtn = e.target.closest("[data-del-mem]");
    if (delBtn) {
      if (isPureMode()) return;
      const mem = (state.memories || []).find((m) => m.id === delBtn.dataset.delMem);
      if (mem) {
        mem.deleted = true;
        mem.updatedAt = Date.now();
        playPop();
        renderMemorySection();
        pushCloudRoom();
        showToast("已从记忆本移除");
      }
    }
  });

  $("manualSyncBtn").addEventListener("click", async () => {
    playPop();
    await pullCloudRoom();
    showToast(cloudConnected ? "☁️ 已与后端最新记忆同步！" : "当前为离线缓存模式");
  });

  // 一键导入旧备份 (.json) 无损迁移图鉴、扭蛋、清单与记忆本
  $("importBackupBtn")?.addEventListener("click", () => {
    if (isPureMode()) return;
    $("importBackupInput").value = "";
    $("importBackupInput").click();
  });

  $("importBackupInput")?.addEventListener("change", async (e) => {
    if (isPureMode()) return;
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      if (!parsed || typeof parsed !== "object") throw new Error("备份文件格式不正确");
      state = hydrateState({ ...parsed, roomId: currentRoomId });
      renderAll();
      await pushCloudRoom();
      playWin();
      showToast("🎉 旧记忆备份已无损导入并同步至 Cloudflare 云端！");
    } catch (err) {
      showToast(err.message || "导入失败，请选择导出的 .json 备份文件");
    }
  });

  // ========== 私密小窝设置、二维码、密码锁与微信/Bark提醒 ==========
  function refreshShareUrlAndQr() {
    const code = isLockedFrontend ? currentRoomId : sanitizeRoom($("inputRoomCode").value) || currentRoomId;
    const shareUrl = isLockedFrontend
      ? `${window.location.origin}/${myRole === "A" ? "b" : "a"}/${encodeURIComponent(code)}`
      : `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
    $("roomShareUrlBox").textContent = shareUrl;
    drawQrToCanvas($("roomQrCanvas"), shareUrl, 156);
    return shareUrl;
  }

  $("roomModalBtn").addEventListener("click", async () => {
    if (isLockedFrontend) {
      playPop();
      await pullCloudRoom();
      showToast(cloudConnected ? "☁️ 已与后端最新记忆同步！" : "当前为离线缓存模式");
      return;
    }
    $("inputRoomCode").value = currentRoomId;
    $("inputRoomPinSet").value = "";
    const myCfg = state.notifyStatus?.[myRole];
    $("selectNotifyProvider").value = myCfg?.provider || "none";
    $("inputNotifyToken").value = "";
    $("inputNotifyToken").placeholder = myCfg?.configured
      ? `已配置 (${myCfg.masked})，留空不变或输入新 Token`
      : "填入 PushPlus Token 或 Bark Key";
    updateSyncBadge(cloudConnected);
    refreshShareUrlAndQr();
    openModal("roomModal");
  });

  $("inputRoomCode").addEventListener("input", refreshShareUrlAndQr);

  $("randomRoomBtn").addEventListener("click", () => {
    $("inputRoomCode").value = `puppy-${Math.floor(1000 + Math.random() * 9000)}`;
    refreshShareUrlAndQr();
    playPop();
  });

  $("connectRoomBtn").addEventListener("click", async () => {
    if (isLockedFrontend) {
      showToast("专属入口不可切换小窝哦 🐾");
      return;
    }
    const code = sanitizeRoom($("inputRoomCode").value);
    if (!code) {
      showToast("暗号请使用 3~36 位英文、数字或短横线");
      return;
    }
    currentRoomId = code;
    localStorage.setItem("linedog_room_id", currentRoomId);
    localStorage.setItem("linedog_claimed", "1");
    window.history.replaceState({}, "", `${window.location.pathname}?room=${encodeURIComponent(currentRoomId)}`);
    pendingDirty = false;
    roomLocked = false;
    state = loadLocalState();
    renderAll();
    refreshShareUrlAndQr();
    await pullCloudRoom();
    playWin();
    showToast(`已切换至专属小窝：${currentRoomId}`);
  });

  $("copyRoomLinkBtn").addEventListener("click", async () => {
    const shareUrl = refreshShareUrlAndQr();
    try {
      await navigator.clipboard.writeText(shareUrl);
      playWin();
      showToast("已复制专属网址，快发给 TA 吧 💕");
    } catch {
      showToast("请长按二维码下方网址复制～");
    }
  });

  $("exportInvitePosterBtn").addEventListener("click", async () => {
    const shareUrl = refreshShareUrlAndQr();
    const offQr = document.createElement("canvas");
    drawQrToCanvas(offQr, shareUrl, 260);
    closeModal("roomModal");
    showToast("正在绘制双人扫码邀请海报…");
    const pngUrl = await renderInvitePosterPNG({
      roomId: currentRoomId,
      shareUrl,
      profile: state.profile,
      hasPin: state.hasPin,
      qrCanvas: offQr,
    });
    await openCardPreviewModal("🪪 双狗专属小窝扫码邀请卡", pngUrl, `小狗小窝邀请卡-${currentRoomId}.png`);
  });

  // 设置/清除小窝密码锁
  $("saveRoomPinBtn").addEventListener("click", async () => {
    const np = $("inputRoomPinSet").value.trim();
    if (np.length < 2 || np.length > 16) {
      showToast("甜蜜口令请输入 2~16 位字符（如 0520）");
      return;
    }
    const resp = await pushCloudRoom({ pinAction: { action: "set", newPin: np } });
    if (resp && resp.ok) {
      setRoomPin(np, currentRoomId);
      $("inputRoomPinSet").value = "";
      playWin();
      updateSyncBadge(true);
      showToast("🔒 甜蜜密码锁已开启！把口令悄悄告诉 TA 吧");
    }
  });

  $("clearRoomPinBtn").addEventListener("click", async () => {
    if (!state.hasPin) {
      showToast("当前小窝还没有设密码锁哦");
      return;
    }
    const resp = await pushCloudRoom({ pinAction: { action: "clear" } });
    if (resp && resp.ok) {
      setRoomPin("", currentRoomId);
      playPop();
      updateSyncBadge(true);
      showToast("⚪ 已解除小窝密码锁");
    }
  });

  // 保存与测试离线微信/Bark推送
  $("saveNotifyBtn").addEventListener("click", async () => {
    const provider = $("selectNotifyProvider").value;
    const token = $("inputNotifyToken").value.trim();
    if (provider !== "none" && !token) {
      showToast("请填入对应的 PushPlus Token 或 Bark Key");
      return;
    }
    const resp = await pushCloudRoom({
      notifyUpdate: { role: myRole, provider, token },
    });
    if (resp && resp.ok) {
      $("inputNotifyToken").value = "";
      playWin();
      updateSyncBadge(true);
      showToast(provider === "none" ? "已关闭离线提醒" : `🔔 已保存 ${getPartnerName(myRole)} 的离线提醒配置！`);
    }
  });

  $("testNotifyPartnerBtn").addEventListener("click", async () => {
    const otherRole = myRole === "A" ? "B" : "A";
    const otherName = getPartnerName(otherRole);
    const resp = await pushCloudRoom({
      pushNotify: {
        targetRole: otherRole,
        title: "🐶 线条小狗恋爱日记测试提醒",
        content: `${getPartnerName(myRole)} 正在测试小狗离线呼叫：收到这条消息说明你们的专属提醒已打通啦 💕！`,
      },
    });
    if (resp?.pushResult?.sent) {
      playWin();
      showToast(`🔔 已成功发送测试提醒到 ${otherName} 的微信/手机！`);
    } else {
      showToast(`${otherName} 还未配置提醒 Token（让 TA 切换身份后填入保存即可）`);
    }
  });

  // 首次打开裸网址自动弹出「认领专属小窝」欢迎卡（锁定双端绝不弹出）
  if (!isLockedFrontend && !urlRoomParam && !localStorage.getItem("linedog_claimed")) {
    $("welcomeRoomInput").value = `puppy-${Math.floor(1000 + Math.random() * 9000)}`;
    updateWelcomeRoleUI();
    openModal("welcomeModal");
  }

  setInterval(() => {
    if (document.visibilityState === "visible" && !roomLocked && !roomMissing) pullCloudRoom({ silent: true });
  }, 5000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !roomLocked && !roomMissing) pullCloudRoom({ silent: true });
  });
  window.addEventListener("online", () => {
    if (!roomLocked && !roomMissing) pullCloudRoom({ silent: true });
  });
}

renderAll();
bindEvents();
if (isLockedFrontend || urlRoomParam || localStorage.getItem("linedog_claimed")) {
  pullCloudRoom();
}
