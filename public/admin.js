import { CHECKIN_PUPPY_DEX } from "./dogs-catalog.js";
import {
  resolveDogSrc,
  COUPON_DOG_CHOICES,
  DEFAULT_CHECKLIST,
  CHECKLIST_CATEGORIES,
  DEFAULT_GACHA_POOLS,
} from "./data.js";
import { drawQrToCanvas } from "./qr.js";

const $ = (id) => document.getElementById(id);

const PUPPY_BY_SLUG = new Map(CHECKIN_PUPPY_DEX.map((d) => [d.slug, d]));
const ROOM_ID_RE = /^[a-zA-Z0-9_-]{3,40}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ========== 运行时状态 ========== */
let roomsList = [];
let activeRoomId = "";
let roomState = null;
let activeTab = "links";
let activeGachaCatId = "";
let activeCouponFilter = "all";
let activeChecklistCat = "all";
let selectedOverrideSlug = CHECKIN_PUPPY_DEX[0]?.slug || "snuggle";
let currentQrUrl = "";
let toastTimer = null;
const savingSections = new Set();
let isCreatingRoom = false;
let isDeletingRoom = false;

/* ========== 基础工具函数 ========== */
function getLocalDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeMediaUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (
    s.startsWith("/api/media") ||
    s.startsWith("assets/") ||
    s.startsWith("/assets/") ||
    s.startsWith("https://") ||
    s.startsWith("http://") ||
    s.startsWith("data:image/") ||
    s.startsWith("data:audio/")
  ) {
    return s;
  }
  return "";
}

function formatDateTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "未知时间";
  const d = new Date(n);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${getLocalDateStr(d)} ${hh}:${mm}`;
}

function showToast(msg, isError = false) {
  const el = $("adminToast");
  if (!el) return;
  el.textContent = String(msg || "");
  el.classList.toggle("is-error", Boolean(isError));
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("show");
  }, isError ? 3600 : 2400);
}

function parseInitialRoomIdFromUrl() {
  const m = window.location.pathname.match(/^\/admin\/([^/]+)\/?$/i);
  if (!m) return "";
  try {
    const decoded = decodeURIComponent(m[1]).trim();
    return ROOM_ID_RE.test(decoded) ? decoded.toLowerCase() : "";
  } catch {
    return "";
  }
}

function syncAdminUrl(roomId) {
  const target = roomId ? `/admin/${encodeURIComponent(roomId)}` : "/admin";
  if (window.location.pathname !== target) {
    window.history.replaceState(null, "", target);
  }
}

async function copyText(text, label = "链接") {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(`✅ 已复制${label}`);
  } catch {
    showToast("复制失败，请手动选中复制", true);
  }
}

/* ========== 网络请求（仅依赖 HttpOnly Cookie） ========== */
async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  let res;
  try {
    res = await fetch(path, {
      ...options,
      headers,
      credentials: "same-origin",
    });
  } catch {
    return {
      res: { ok: false, status: 0 },
      data: { ok: false, error: "网络连接失败，请稍后重试" },
    };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = { ok: false, error: `请求失败 (${res.status})` };
  }
  if (res.status === 401 && !path.startsWith("/api/admin/login") && !path.startsWith("/api/admin/password")) {
    showAuthGate({ initialized: true, authenticated: false });
    showToast("会话已过期，请重新登录管理员后台", true);
  }
  return { res, data };
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isValidRoomBackupShape(obj) {
  if (!isPlainObject(obj)) return false;
  return (
    isPlainObject(obj.profile) ||
    isPlainObject(obj.checkin) ||
    Array.isArray(obj.coupons) ||
    Array.isArray(obj.memories) ||
    Array.isArray(obj.gachaCategories)
  );
}

/* ========== 状态归一化（与前端 app.js 完全一致） ========== */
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
          text: String(it.text ?? it),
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

function getCouponStatus(c) {
  if (!c || typeof c !== "object") return "active";
  if (c.status === "pending" || c.status === "active" || c.status === "rejected") {
    return c.status;
  }
  return "active";
}

function normalizeAdminRoomState(raw) {
  if (!raw || typeof raw !== "object") return null;
  const cfg = raw.adminConfig && typeof raw.adminConfig === "object" ? raw.adminConfig : {};
  return {
    ...raw,
    profile: {
      dogA: raw.profile?.dogA || "小白",
      dogB: raw.profile?.dogB || "小金毛",
      startDate: DATE_KEY_RE.test(String(raw.profile?.startDate || "")) ? raw.profile.startDate : "2026-01-01",
      updatedAt: Number(raw.profile?.updatedAt || 0),
    },
    adminConfig: {
      allowFrontendEdit: Boolean(cfg.allowFrontendEdit),
      boneOffset: Number.isFinite(Number(cfg.boneOffset)) ? Math.trunc(Number(cfg.boneOffset)) : 0,
      makeupBoneCost: Number.isFinite(Number(cfg.makeupBoneCost))
        ? Math.min(20, Math.max(0, Math.trunc(Number(cfg.makeupBoneCost))))
        : 3,
      dailyOverrides: cfg.dailyOverrides && typeof cfg.dailyOverrides === "object" ? { ...cfg.dailyOverrides } : {},
      nextGachaOverride:
        cfg.nextGachaOverride && typeof cfg.nextGachaOverride === "object" ? { ...cfg.nextGachaOverride } : {},
    },
    notifyStatus: raw.notifyStatus || {
      A: { provider: "none", configured: false, masked: "" },
      B: { provider: "none", configured: false, masked: "" },
    },
    anniversaries: Array.isArray(raw.anniversaries) ? raw.anniversaries.filter((a) => a && !a.deleted) : [],
    checkin: {
      days: raw.checkin?.days && typeof raw.checkin.days === "object" ? { ...raw.checkin.days } : {},
    },
    gachaCategories: normalizeCategories(raw.gachaCategories, raw.gachaPools),
    gachaPools: {},
    coupons: Array.isArray(raw.coupons)
      ? raw.coupons
          .filter((c) => c && !c.deleted)
          .map((c) => ({
            ...c,
            status: getCouponStatus(c),
            createdBy: c.createdBy || c.from || "A",
            dogSlug: c.dogSlug || COUPON_DOG_CHOICES[0].slug,
          }))
      : [],
    checklist: raw.checklist && typeof raw.checklist === "object" ? { ...raw.checklist } : {},
    customTasks: Array.isArray(raw.customTasks) ? raw.customTasks.filter((t) => t && !t.deleted) : [],
    memories: Array.isArray(raw.memories) ? raw.memories.filter((m) => m && !m.deleted) : [],
    inbox: Array.isArray(raw.inbox) ? raw.inbox.filter((m) => m && !m.deleted) : [],
  };
}

function calcBaseBones(st) {
  let bones = 0;
  const daysMap = st?.checkin?.days || {};
  for (const rec of Object.values(daysMap)) {
    if (!rec || !rec.dogSlug) continue;
    if (rec.isMakeup) {
      const cost =
        typeof rec.makeupCost === "number" && Number.isFinite(rec.makeupCost) && rec.makeupCost >= 0
          ? Math.trunc(rec.makeupCost)
          : 3;
      bones -= cost;
    } else {
      bones += 3;
      if (rec.signedA > 0 && rec.signedB > 0) bones += 2;
    }
  }
  for (const c of Object.values(st?.checklist || {})) {
    if (c && c.done) bones += 2;
  }
  for (const cp of st?.coupons || []) {
    if (cp && cp.used && !cp.deleted && getCouponStatus(cp) === "active") {
      bones += 2;
    }
  }
  return bones;
}

function calcLoveDays(startDateStr) {
  const parts = String(startDateStr || "2026-01-01").split("-").map(Number);
  const start = new Date(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(1, Math.floor((today - start) / 86400000) + 1);
}

/* ========== 门禁视图切换 ========== */
function showAuthGate({ initialized, authenticated }) {
  $("authLoading").classList.add("hidden");
  if (authenticated) {
    $("authGate").classList.add("hidden");
    $("adminApp").classList.remove("hidden");
    return;
  }
  $("adminApp").classList.add("hidden");
  $("authGate").classList.remove("hidden");
  $("setupCard").classList.toggle("hidden", initialized);
  $("loginCard").classList.toggle("hidden", !initialized);
  $("setupError").classList.add("hidden");
  $("loginError").classList.add("hidden");
  if (!initialized) {
    $("setupPassword").focus();
  } else {
    $("loginPassword").focus();
  }
}

/* ========== 数据加载与保存 ========== */
async function loadRoomsAndInit(preferredRoomId = "") {
  const { res, data } = await apiFetch("/api/admin/rooms");
  if (!res.ok || !data?.ok) {
    if (res.status !== 401) showToast(data?.error || "加载小窝列表失败", true);
    return false;
  }
  roomsList = Array.isArray(data.rooms) ? data.rooms : [];
  renderRoomDropdown();

  if (roomsList.length === 0) {
    activeRoomId = "";
    roomState = null;
    syncAdminUrl("");
    $("roomSummaryBar").classList.add("hidden");
    $("workspaceLayout").classList.add("hidden");
    $("emptyRoomsState").classList.remove("hidden");
    $("deleteRoomBtn").disabled = true;
    return true;
  }

  $("emptyRoomsState").classList.add("hidden");
  $("deleteRoomBtn").disabled = false;

  const target =
    (preferredRoomId && roomsList.some((r) => r.roomId === preferredRoomId) && preferredRoomId) ||
    (activeRoomId && roomsList.some((r) => r.roomId === activeRoomId) && activeRoomId) ||
    roomsList[0].roomId;

  if (preferredRoomId && !roomsList.some((r) => r.roomId === preferredRoomId)) {
    showToast(`未找到小窝「${preferredRoomId}」，已自动切换至「${target}」`);
  }

  return await loadRoomDetail(target);
}

async function loadRoomDetail(roomId) {
  if (!roomId) return false;
  const { res, data } = await apiFetch(`/api/admin/room?room=${encodeURIComponent(roomId)}`);
  if (!res.ok || !data?.ok) {
    if (res.status !== 401) showToast(data?.error || "加载小窝详情失败", true);
    return false;
  }
  activeRoomId = data.roomId;
  roomState = normalizeAdminRoomState(data.state);
  syncAdminUrl(activeRoomId);
  $("roomSelect").value = activeRoomId;
  $("workspaceLayout").classList.remove("hidden");
  $("roomSummaryBar").classList.remove("hidden");
  $("emptyRoomsState").classList.add("hidden");
  $("deleteRoomBtn").disabled = false;

  const visibleCats = (roomState.gachaCategories || []).filter((c) => !c.deleted);
  if (!visibleCats.some((c) => c.id === activeGachaCatId)) {
    activeGachaCatId = visibleCats[0]?.id || "";
  }

  renderAllPanels();
  return true;
}

function applySavedSectionState(section, dataPayload, nextNormalized) {
  if (!nextNormalized) return;
  if (section === "replace" || !roomState) {
    roomState = nextNormalized;
    renderAllPanels();
    return;
  }

  // Always sync authoritative server metadata without touching sibling drafts
  roomState.adminEpoch = nextNormalized.adminEpoch;
  roomState.hasPin = nextNormalized.hasPin;
  roomState.notifyStatus = nextNormalized.notifyStatus;
  roomState.serverSavedAt = nextNormalized.serverSavedAt;
  roomState.updatedAt = nextNormalized.updatedAt;

  switch (section) {
    case "profile":
      roomState.profile = nextNormalized.profile;
      roomState.anniversaries = nextNormalized.anniversaries;
      renderProfileIdentityCard();
      renderLinksPanel();
      break;

    case "adminConfig": {
      const payloadKeys = isPlainObject(dataPayload) ? Object.keys(dataPayload) : [];
      const touchedRules =
        payloadKeys.includes("boneOffset") ||
        payloadKeys.includes("makeupBoneCost") ||
        payloadKeys.includes("allowFrontendEdit");
      const touchedDailyOverrides = payloadKeys.includes("dailyOverrides");
      const touchedGachaOverride = payloadKeys.includes("nextGachaOverride");

      if (touchedRules) {
        roomState.adminConfig.boneOffset = nextNormalized.adminConfig.boneOffset;
        roomState.adminConfig.makeupBoneCost = nextNormalized.adminConfig.makeupBoneCost;
        roomState.adminConfig.allowFrontendEdit = nextNormalized.adminConfig.allowFrontendEdit;
        renderBonesAndRulesCard();
      }
      if (touchedDailyOverrides) {
        roomState.adminConfig.dailyOverrides = nextNormalized.adminConfig.dailyOverrides;
        renderDailyOverridesList();
      }
      if (touchedGachaOverride) {
        roomState.adminConfig.nextGachaOverride = nextNormalized.adminConfig.nextGachaOverride;
        renderGachaCatPills();
        renderGachaOverrideSelect(getActiveGachaCategory());
      }
      if (!touchedRules && !touchedDailyOverrides && !touchedGachaOverride) {
        roomState.adminConfig = nextNormalized.adminConfig;
        renderBonesAndRulesCard();
        renderDailyOverridesList();
        renderGachaCatPills();
        renderGachaOverrideSelect(getActiveGachaCategory());
      }
      break;
    }

    case "security":
      renderSecurityCard();
      break;

    case "checkin":
      roomState.checkin = nextNormalized.checkin;
      renderCheckinList();
      renderBonesAndRulesCard();
      break;

    case "gacha":
      roomState.gachaCategories = nextNormalized.gachaCategories;
      roomState.gachaPools = nextNormalized.gachaPools;
      renderGachaPanel();
      break;

    case "coupons":
      roomState.coupons = nextNormalized.coupons;
      renderCouponsPanel();
      renderBonesAndRulesCard();
      break;

    case "checklist":
      roomState.checklist = nextNormalized.checklist;
      roomState.customTasks = nextNormalized.customTasks;
      renderChecklistPanel();
      renderBonesAndRulesCard();
      break;

    case "memories":
      roomState.memories = nextNormalized.memories;
      renderMemoriesList();
      break;

    case "inbox":
      roomState.inbox = nextNormalized.inbox;
      renderInboxList();
      break;

    default:
      roomState = nextNormalized;
      renderAllPanels();
      return;
  }

  renderSummaryBar();
}

async function saveSection(section, dataPayload, successMsg = "已保存并同步到两个前端 🐾") {
  if (!activeRoomId) return false;
  const lockKey = `${activeRoomId}:${section}`;
  if (savingSections.has(lockKey)) return false;
  savingSections.add(lockKey);
  try {
    const { res, data } = await apiFetch(`/api/admin/room?room=${encodeURIComponent(activeRoomId)}`, {
      method: "POST",
      body: JSON.stringify({ section, data: dataPayload }),
    });
    if (!res.ok || !data?.ok) {
      if (res.status !== 401) showToast(data?.error || "保存失败，请重试", true);
      return false;
    }
    const nextNormalized = normalizeAdminRoomState(data.state);
    applySavedSectionState(section, dataPayload, nextNormalized);
    const cleanedNote = data.cleanedMediaCount > 0 ? `（已清理 ${data.cleanedMediaCount} 个孤立媒体）` : "";
    showToast(`${successMsg}${cleanedNote}`);
    refreshRoomsListSilently();
    return true;
  } finally {
    savingSections.delete(lockKey);
  }
}

async function refreshRoomsListSilently() {
  const { res, data } = await apiFetch("/api/admin/rooms");
  if (res.ok && data?.ok && Array.isArray(data.rooms)) {
    roomsList = data.rooms;
    renderRoomDropdown();
    if (activeRoomId) $("roomSelect").value = activeRoomId;
  }
}

/* ========== 渲染：顶部下拉框与摘要条 ========== */
function renderRoomDropdown() {
  const sel = $("roomSelect");
  if (roomsList.length === 0) {
    sel.innerHTML = `<option value="">（暂无小窝）</option>`;
    return;
  }
  sel.innerHTML = roomsList
    .map((r) => {
      const pinMark = r.hasPin ? "🔒 " : "";
      const pendingMark = r.pendingCouponCount > 0 ? ` · ${r.pendingCouponCount}券待审` : "";
      const label = `${pinMark}${r.roomId}（${r.dogA} & ${r.dogB} · ${r.unlockedCount}签${pendingMark}）`;
      return `<option value="${escapeHtml(r.roomId)}">${escapeHtml(label)}</option>`;
    })
    .join("");
  if (activeRoomId) sel.value = activeRoomId;
}

function renderSummaryBar() {
  if (!roomState) return;
  const { dogA, dogB, startDate } = roomState.profile;
  const loveDays = calcLoveDays(startDate);
  const unlockedCount = Object.keys(roomState.checkin?.days || {}).length;
  const memoryCount = (roomState.memories || []).length;
  const pendingCount = (roomState.coupons || []).filter((c) => getCouponStatus(c) === "pending").length;
  const baseBones = calcBaseBones(roomState);
  const totalBones = Math.max(0, baseBones + (roomState.adminConfig?.boneOffset || 0));

  const badge = $("pendingCouponTabBadge");
  if (pendingCount > 0) {
    badge.textContent = String(pendingCount);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }

  $("roomSummaryBar").innerHTML = `
    <span class="summary-chip chip-pink">🐾 ${escapeHtml(dogA)} &amp; ${escapeHtml(dogB)}</span>
    <span class="summary-chip chip-butter">💕 相恋第 ${loveDays} 天</span>
    <span class="summary-chip chip-mint">🦴 ${totalBones} 根骨头</span>
    <span class="summary-chip">📅 已签到 ${unlockedCount} 天</span>
    <span class="summary-chip">📖 ${memoryCount} 条记忆</span>
    <span class="summary-chip ${pendingCount > 0 ? "chip-pink" : ""}">🎟️ ${pendingCount} 张待审券</span>
    <span class="summary-chip chip-soda">${roomState.hasPin ? "🔒 已设口令锁" : "🔓 无口令锁"}</span>
    <span class="summary-chip">${roomState.adminConfig.allowFrontendEdit ? "✏️ 允许前台高级编辑" : "🛡️ 前台防误删保护中"}</span>
  `;
}

function renderAllPanels() {
  if (!roomState) return;
  renderSummaryBar();
  renderLinksPanel();
  renderProfilePanel();
  renderCheckinPanel();
  renderGachaPanel();
  renderCouponsPanel();
  renderChecklistPanel();
  renderMemoriesPanel();
}

/* ========== Panel 1: 🔗 3 个网址 ========== */
function renderLinksPanel() {
  const origin = window.location.origin;
  const enc = encodeURIComponent(activeRoomId);
  const urlA = `${origin}/a/${enc}`;
  const urlB = `${origin}/b/${enc}`;
  const urlAdmin = `${origin}/admin/${enc}`;

  $("linkNameA").textContent = roomState.profile.dogA || "小白";
  $("linkNameB").textContent = roomState.profile.dogB || "小金毛";
  $("urlFrontendA").value = urlA;
  $("urlFrontendB").value = urlB;
  $("urlAdminRoom").value = urlAdmin;
  $("openUrlABtn").href = urlA;
  $("openUrlBBtn").href = urlB;
}

function openQrModal(title, url) {
  currentQrUrl = url;
  $("qrModalTitle").textContent = title;
  $("qrModalUrl").textContent = url;
  drawQrToCanvas($("qrCanvas"), url, 240, "#2f2326", "#ffffff");
  $("qrModal").classList.remove("hidden");
}

/* ========== Panel 2: ⚙️ 基础&骨头&安全 ========== */
function updateOffsetPreview() {
  if (!roomState) return;
  const baseBones = calcBaseBones(roomState);
  const raw = $("inputTargetBones").value.trim();
  const target = Number(raw);
  if (raw === "" || !Number.isFinite(target)) {
    $("computedOffsetPreview").textContent = "请输入有效整数";
    return;
  }
  const offset = Math.trunc(target) - baseBones;
  $("computedOffsetPreview").textContent = `偏移: ${offset >= 0 ? "+" : ""}${offset}`;
}

function renderAnniversariesList() {
  const list = roomState.anniversaries || [];
  const box = $("annivList");
  if (list.length === 0) {
    box.innerHTML = `<div class="empty-inline">还没有自定义纪念日，点击右上角「+ 添加纪念日」创建一个吧 📅</div>`;
    return;
  }
  box.innerHTML = list
    .map(
      (a, idx) => `
      <div class="anniv-row" data-anniv-idx="${idx}">
        <input type="text" class="text-input anniv-title-input" value="${escapeHtml(a.title || "")}" maxlength="30" placeholder="纪念日名称" />
        <input type="date" class="text-input anniv-date-input" value="${escapeHtml(a.date || "")}" />
        <label class="check-inline">
          <input type="checkbox" class="anniv-yearly-input" ${a.yearly ? "checked" : ""} />
          <span>每年循环</span>
        </label>
        <button type="button" class="btn btn-sm btn-danger-soft" data-del-anniv="${idx}">删除</button>
      </div>
    `
    )
    .join("");
}

function renderProfileIdentityCard() {
  $("inputDogA").value = roomState.profile.dogA || "小白";
  $("inputDogB").value = roomState.profile.dogB || "小金毛";
  $("inputStartDate").value = roomState.profile.startDate || "2026-01-01";
  renderAnniversariesList();
}

function renderBonesAndRulesCard() {
  const baseBones = calcBaseBones(roomState);
  const offset = roomState.adminConfig.boneOffset || 0;
  $("baseBonesDisplay").textContent = `${baseBones} 🦴`;
  $("currentOffsetDisplay").textContent = `${offset >= 0 ? "+" : ""}${offset}`;
  $("inputTargetBones").value = String(Math.max(0, baseBones + offset));
  updateOffsetPreview();

  $("inputMakeupCost").value = String(roomState.adminConfig.makeupBoneCost ?? 3);
  $("inputAllowFrontendEdit").checked = Boolean(roomState.adminConfig.allowFrontendEdit);
}

function renderSecurityCard() {
  $("pinStatusText").textContent = roomState.hasPin ? "🔒 已开启甜蜜口令保护" : "🔓 未上锁（可直接访问）";
  $("inputRoomPin").value = "";

  const nsA = roomState.notifyStatus?.A || { provider: "none", configured: false, masked: "" };
  const nsB = roomState.notifyStatus?.B || { provider: "none", configured: false, masked: "" };

  $("notifyAStatus").textContent = nsA.configured ? `已配置 (${nsA.provider}: ${nsA.masked})` : "未配置";
  $("notifyAStatus").classList.toggle("is-ok", Boolean(nsA.configured));
  $("notifyAProvider").value = nsA.configured ? nsA.provider : "none";
  $("notifyAToken").value = "";

  $("notifyBStatus").textContent = nsB.configured ? `已配置 (${nsB.provider}: ${nsB.masked})` : "未配置";
  $("notifyBStatus").classList.toggle("is-ok", Boolean(nsB.configured));
  $("notifyBProvider").value = nsB.configured ? nsB.provider : "none";
  $("notifyBToken").value = "";
}

function renderProfilePanel() {
  renderProfileIdentityCard();
  renderBonesAndRulesCard();
  renderSecurityCard();
}

/* ========== Panel 3: 📅 签到&小狗预设 ========== */
function buildPuppySelectOptions(selectedSlug) {
  return CHECKIN_PUPPY_DEX.map(
    (d) =>
      `<option value="${escapeHtml(d.slug)}" ${d.slug === selectedSlug ? "selected" : ""}>${escapeHtml(
        `${d.code} ${d.title} (${d.series})`
      )}</option>`
  ).join("");
}

function renderCheckinList() {
  const days = roomState.checkin?.days || {};
  const entries = Object.entries(days)
    .filter(([k, v]) => DATE_KEY_RE.test(k) && v && v.dogSlug)
    .sort((a, b) => b[0].localeCompare(a[0]));

  const box = $("checkinList");
  if (entries.length === 0) {
    box.innerHTML = `<div class="empty-inline">还没有任何签到记录，可以用上方表单手动补签任意一天 🐾</div>`;
    return;
  }

  const dogAName = escapeHtml(roomState.profile.dogA || "A");
  const dogBName = escapeHtml(roomState.profile.dogB || "B");

  box.innerHTML = entries
    .map(([dateKey, rec]) => {
      const dog = PUPPY_BY_SLUG.get(rec.dogSlug);
      const imgSrc = resolveDogSrc(dog?.src || rec.dogSlug);
      return `
        <div class="checkin-row" data-checkin-date="${escapeHtml(dateKey)}">
          <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(rec.dogTitle || rec.dogSlug)}" class="checkin-thumb" loading="lazy" />
          <div class="checkin-date-col">
            <span class="checkin-date-str">${escapeHtml(dateKey)}</span>
            <span class="hint-text">${rec.isMakeup ? "🩹 补签" : "✨ 正常签到"}</span>
          </div>
          <div class="checkin-main-col">
            <select class="select-input checkin-dog-select">${buildPuppySelectOptions(rec.dogSlug)}</select>
            <input type="text" class="text-input checkin-quote-input" value="${escapeHtml(rec.quote || "")}" maxlength="200" placeholder="当天情话文案" />
          </div>
          <div class="checkin-flags-col">
            <label class="check-inline">
              <input type="checkbox" class="checkin-signa-input" ${rec.signedA > 0 ? "checked" : ""} />
              <span>${dogAName} 签</span>
            </label>
            <label class="check-inline">
              <input type="checkbox" class="checkin-signb-input" ${rec.signedB > 0 ? "checked" : ""} />
              <span>${dogBName} 签</span>
            </label>
            <label class="check-inline">
              <input type="checkbox" class="checkin-makeup-input" ${rec.isMakeup ? "checked" : ""} />
              <span>补签</span>
            </label>
          </div>
          <button type="button" class="btn btn-sm btn-danger-soft" data-del-checkin="${escapeHtml(dateKey)}">删除</button>
        </div>
      `;
    })
    .join("");
}

function renderSelectedOverridePreview() {
  const dog = PUPPY_BY_SLUG.get(selectedOverrideSlug) || CHECKIN_PUPPY_DEX[0];
  if (!dog) return;
  $("overrideSelectedPreview").innerHTML = `
    <img src="${escapeHtml(resolveDogSrc(dog.src))}" alt="${escapeHtml(dog.title)}" />
    <span>${escapeHtml(dog.code)} ${escapeHtml(dog.title)}（${escapeHtml(dog.series)}）</span>
  `;
}

function renderPuppyPickerGrid() {
  const q = ($("puppySearchInput").value || "").trim().toLowerCase();
  const series = $("puppySeriesFilter").value || "all";

  const filtered = CHECKIN_PUPPY_DEX.filter((d) => {
    if (series !== "all" && d.series !== series) return false;
    if (!q) return true;
    return (
      d.title.toLowerCase().includes(q) ||
      d.code.toLowerCase().includes(q) ||
      d.slug.toLowerCase().includes(q) ||
      d.quote.toLowerCase().includes(q)
    );
  });

  const grid = $("puppyPickerGrid");
  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-inline" style="grid-column:1/-1;">没有匹配的小狗，换个关键词试试 🔍</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map(
      (d) => `
      <button type="button" class="puppy-pick-item ${d.slug === selectedOverrideSlug ? "selected" : ""}" data-pick-puppy="${escapeHtml(d.slug)}" title="${escapeHtml(d.quote)}">
        <img src="${escapeHtml(resolveDogSrc(d.src))}" alt="${escapeHtml(d.title)}" loading="lazy" />
        <span class="puppy-pick-code">${escapeHtml(d.code)}</span>
        <span class="puppy-pick-name">${escapeHtml(d.title)}</span>
      </button>
    `
    )
    .join("");
}

function renderDailyOverridesList() {
  const overrides = roomState.adminConfig?.dailyOverrides || {};
  const entries = Object.entries(overrides)
    .filter(([k, v]) => DATE_KEY_RE.test(k) && v && v.dogSlug)
    .sort((a, b) => a[0].localeCompare(b[0]));

  const box = $("dailyOverridesList");
  if (entries.length === 0) {
    box.innerHTML = `<div class="empty-inline">暂无预设，在上方挑好日期和小狗加入即可 🎁</div>`;
    return;
  }

  box.innerHTML = entries
    .map(([dateKey, ov]) => {
      const dog = PUPPY_BY_SLUG.get(ov.dogSlug);
      const imgSrc = resolveDogSrc(dog?.src || ov.dogSlug);
      const title = dog ? `${dog.code} ${dog.title}` : ov.dogSlug;
      return `
        <div class="override-item-row">
          <div class="override-item-left">
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(title)}" class="checkin-thumb" />
            <div>
              <div><strong>📅 ${escapeHtml(dateKey)}</strong> · <span class="status-chip is-ok">${escapeHtml(title)}</span></div>
              <div class="hint-text mt-8">${ov.customQuote ? `💌 定制情话：${escapeHtml(ov.customQuote)}` : "使用该小狗默认情话"}</div>
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-danger-soft" data-del-override="${escapeHtml(dateKey)}">移除预设</button>
        </div>
      `;
    })
    .join("");
}

function renderCheckinPanel() {
  if (!$("manualCheckinDate").value) {
    $("manualCheckinDate").value = getLocalDateStr();
  }
  if (!$("overrideDateInput").value) {
    $("overrideDateInput").value = getLocalDateStr();
  }
  renderCheckinList();
  renderSelectedOverridePreview();
  renderPuppyPickerGrid();
  renderDailyOverridesList();
}

/* ========== Panel 4: 🎰 扭蛋&必中 ========== */
function getVisibleGachaCategories() {
  return (roomState?.gachaCategories || []).filter((c) => c && !c.deleted);
}

function getActiveGachaCategory() {
  const list = getVisibleGachaCategories();
  return list.find((c) => c.id === activeGachaCatId) || list[0] || null;
}

function renderGachaOverrideSelect(activeCat) {
  if (!activeCat || !roomState) return;
  const overrides = roomState.adminConfig?.nextGachaOverride || {};
  const curOvText = overrides[activeCat.id]?.text || "";
  const itemTexts = (activeCat.items || []).map((it) => String(it.text || "").trim()).filter(Boolean);
  const uniqueTexts = Array.from(new Set(itemTexts));
  if (curOvText && !uniqueTexts.includes(curOvText)) {
    uniqueTexts.unshift(curOvText);
  }
  $("gachaOverrideSelect").innerHTML = [
    `<option value="">🎲 不指定（正常按权重随机）</option>`,
    ...uniqueTexts.map(
      (txt) =>
        `<option value="${escapeHtml(txt)}" ${txt === curOvText ? "selected" : ""}>🎯 必中：${escapeHtml(txt)}</option>`
    ),
  ].join("");
}

function renderGachaCatPills() {
  const visible = getVisibleGachaCategories();
  const overrides = roomState.adminConfig?.nextGachaOverride || {};
  $("gachaCatList").innerHTML = visible
    .map((c) => {
      const hasOv = Boolean(overrides[c.id]?.text);
      return `
        <button type="button" class="pill-btn ${c.id === activeGachaCatId ? "active" : ""}" data-gacha-cat="${escapeHtml(c.id)}">
          ${escapeHtml(c.icon || "🎰")} ${escapeHtml(c.name || c.id)} (${(c.items || []).length})${hasOv ? " 🎯" : ""}
        </button>
      `;
    })
    .join("");
}

function renderGachaPanel() {
  const visible = getVisibleGachaCategories();

  if (!visible.some((c) => c.id === activeGachaCatId)) {
    activeGachaCatId = visible[0]?.id || "";
  }

  renderGachaCatPills();

  const activeCat = getActiveGachaCategory();
  if (!activeCat) {
    $("gachaEditorCard").classList.add("hidden");
    return;
  }
  $("gachaEditorCard").classList.remove("hidden");

  $("gachaCatIconInput").value = activeCat.icon || "🎰";
  $("gachaCatTitleInput").value = activeCat.name || "";

  renderGachaOverrideSelect(activeCat);

  // Items list
  const items = activeCat.items || [];
  if (items.length === 0) {
    $("gachaItemsList").innerHTML = `<div class="empty-inline">该分类还没有签条，在下方添加几条吧 🎰</div>`;
  } else {
    $("gachaItemsList").innerHTML = items
      .map(
        (it, idx) => `
        <div class="gacha-item-row ${it.enabled === false ? "is-disabled" : ""}" data-gacha-item-idx="${idx}">
          <label class="check-inline" title="是否参与抽取">
            <input type="checkbox" class="gacha-enabled-input" ${it.enabled !== false ? "checked" : ""} />
            <span>启用</span>
          </label>
          <input type="text" class="text-input gacha-text-input" value="${escapeHtml(it.text || "")}" maxlength="100" />
          <select class="select-input gacha-weight-input" aria-label="权重">
            <option value="1" ${Number(it.weight || 1) === 1 ? "selected" : ""}>1x 权重</option>
            <option value="2" ${Number(it.weight || 1) === 2 ? "selected" : ""}>2x 权重</option>
            <option value="3" ${Number(it.weight || 1) === 3 ? "selected" : ""}>3x 权重</option>
          </select>
          <button type="button" class="btn btn-sm btn-danger-soft" data-del-gacha-item="${idx}">删除</button>
        </div>
      `
      )
      .join("");
  }
}

/* ========== Panel 5: 🎟️ 兑换券 ========== */
function renderCouponsPanel() {
  const dogA = roomState.profile.dogA || "小白";
  const dogB = roomState.profile.dogB || "小金毛";

  // Keep role names fresh in selects
  const fromOptHtml = `<option value="A">🤍 ${escapeHtml(dogA)} (A) 兑现</option><option value="B">💛 ${escapeHtml(dogB)} (B) 兑现</option>`;
  const prevNewFrom = $("newCouponFrom").value || "A";
  $("newCouponFrom").innerHTML = fromOptHtml;
  $("newCouponFrom").value = prevNewFrom;
  $("editCouponFrom").innerHTML = fromOptHtml;

  const list = roomState.coupons || [];
  const counts = {
    all: list.length,
    pending: list.filter((c) => getCouponStatus(c) === "pending").length,
    active: list.filter((c) => getCouponStatus(c) === "active" && !c.used).length,
    used: list.filter((c) => getCouponStatus(c) === "active" && c.used).length,
    rejected: list.filter((c) => getCouponStatus(c) === "rejected").length,
  };

  const filters = [
    { id: "all", label: `全部 (${counts.all})` },
    { id: "pending", label: `⏳ 待对方同意 (${counts.pending})` },
    { id: "active", label: `✅ 已生效可用 (${counts.active})` },
    { id: "used", label: `🎉 已核销 (${counts.used})` },
    { id: "rejected", label: `🙅 已婉拒 (${counts.rejected})` },
  ];

  $("couponFilterBar").innerHTML = filters
    .map(
      (f) =>
        `<button type="button" class="pill-btn ${f.id === activeCouponFilter ? "active" : ""}" data-coupon-filter="${f.id}">${escapeHtml(
          f.label
        )}</button>`
    )
    .join("");

  const filtered = list.filter((c) => {
    const st = getCouponStatus(c);
    if (activeCouponFilter === "pending") return st === "pending";
    if (activeCouponFilter === "active") return st === "active" && !c.used;
    if (activeCouponFilter === "used") return st === "active" && Boolean(c.used);
    if (activeCouponFilter === "rejected") return st === "rejected";
    return true;
  });

  const box = $("couponList");
  if (filtered.length === 0) {
    box.innerHTML = `<div class="empty-inline" style="grid-column:1/-1;">当前筛选下暂无兑换券 🎟️</div>`;
    return;
  }

  box.innerHTML = filtered
    .map((c) => {
      const st = getCouponStatus(c);
      let pillClass = "pill-active";
      let pillLabel = "✅ 已生效";
      let cardClass = "status-active";
      if (st === "pending") {
        pillClass = "pill-pending";
        pillLabel = "⏳ 待对方同意";
        cardClass = "status-pending";
      } else if (st === "rejected") {
        pillClass = "pill-rejected";
        pillLabel = "🙅 已婉拒";
        cardClass = "status-rejected";
      } else if (c.used) {
        pillClass = "pill-used";
        pillLabel = "🎉 已核销";
        cardClass = "status-used";
      }

      const fromLabel = c.from === "B" ? `💛 ${dogB}兑现` : `🤍 ${dogA}兑现`;
      const creatorLabel = c.createdBy === "ADMIN" ? "🛠️ 管理员签发" : c.createdBy === "B" ? `由 ${dogB} 发起` : `由 ${dogA} 发起`;

      return `
        <article class="coupon-admin-card ${cardClass}">
          <div class="coupon-card-top">
            <img src="${escapeHtml(resolveDogSrc(c.dogSlug || "pat-head"))}" alt="小狗贴纸" class="coupon-dog-img" loading="lazy" />
            <div class="flex-1">
              <div class="coupon-title">${escapeHtml(c.title || "未命名兑换券")}</div>
              <div class="coupon-desc">${escapeHtml(c.desc || "无详细说明")}</div>
            </div>
          </div>
          <div class="coupon-meta-row">
            <span class="coupon-pill ${pillClass}">${pillLabel}</span>
            <span class="coupon-pill">${escapeHtml(fromLabel)}</span>
            <span class="coupon-pill">${escapeHtml(creatorLabel)}</span>
            ${c.isScratch ? `<span class="coupon-pill">🎁 刮刮乐${c.scratched ? "(已刮)" : "(未刮)"}</span>` : ""}
          </div>
          <div class="btn-row">
            ${
              st === "pending" || st === "rejected"
                ? `<button type="button" class="btn btn-sm btn-mint" data-coupon-activate="${escapeHtml(c.id)}">✅ 强制生效</button>`
                : ""
            }
            ${
              c.used
                ? `<button type="button" class="btn btn-sm btn-butter" data-coupon-reset="${escapeHtml(c.id)}">♻️ 重置未使用</button>`
                : ""
            }
            <button type="button" class="btn btn-sm" data-coupon-edit="${escapeHtml(c.id)}">✏️ 编辑</button>
            <button type="button" class="btn btn-sm btn-danger-soft" data-coupon-del="${escapeHtml(c.id)}">🗑️ 删除</button>
          </div>
        </article>
      `;
    })
    .join("");
}

/* ========== Panel 6: ✅ 恋爱清单 ========== */
function renderChecklistPanel() {
  const customTasks = (roomState.customTasks || []).filter((t) => t && !t.deleted);
  const allTasks = [
    ...DEFAULT_CHECKLIST.map((t) => ({ ...t, isCustom: false })),
    ...customTasks.map((t) => ({ ...t, cat: "custom", isCustom: true })),
  ];
  const checkMap = roomState.checklist || {};
  const doneCount = allTasks.filter((t) => Boolean(checkMap[t.id]?.done)).length;

  $("checklistStats").textContent = `已完成 ${doneCount} / ${allTasks.length}（含 ${customTasks.length} 条专属愿望）`;

  $("checklistCatBar").innerHTML = CHECKLIST_CATEGORIES.map(
    (cat) =>
      `<button type="button" class="pill-btn ${cat.id === activeChecklistCat ? "active" : ""}" data-check-cat="${escapeHtml(
        cat.id
      )}">${escapeHtml(cat.label)}</button>`
  ).join("");

  const filtered = allTasks.filter((t) => activeChecklistCat === "all" || t.cat === activeChecklistCat);
  const box = $("checklistContainer");
  if (filtered.length === 0) {
    box.innerHTML = `<div class="empty-inline">该分类下暂无恋爱愿望，快来添加一条吧 ✨</div>`;
    return;
  }

  const catLabelMap = new Map(CHECKLIST_CATEGORIES.map((c) => [c.id, c.label]));
  box.innerHTML = filtered
    .map((t) => {
      const rec = checkMap[t.id] || {};
      const isDone = Boolean(rec.done);
      const photoUrl = safeMediaUrl(rec.photoUrl);
      return `
        <div class="checklist-row ${isDone ? "is-done" : ""}" data-task-id="${escapeHtml(t.id)}">
          <div class="checklist-left">
            <input type="checkbox" class="checklist-done-input" ${isDone ? "checked" : ""} aria-label="标记完成" />
            <span class="status-chip">${escapeHtml(catLabelMap.get(t.cat) || t.cat)}</span>
            ${
              t.isCustom
                ? `<input type="text" class="text-input custom-task-text-input" value="${escapeHtml(t.text || "")}" maxlength="80" />`
                : `<span class="checklist-text">${escapeHtml(t.text)}</span>`
            }
          </div>
          <div class="checklist-right">
            ${rec.doneAt ? `<span class="hint-text">📅 ${escapeHtml(rec.doneAt)}</span>` : ""}
            ${
              photoUrl
                ? `<img src="${escapeHtml(photoUrl)}" alt="打卡拍立得" class="polaroid-thumb" data-lightbox-src="${escapeHtml(
                    photoUrl
                  )}" data-lightbox-caption="${escapeHtml(t.text)}" loading="lazy" />`
                : ""
            }
            ${
              t.isCustom
                ? `<button type="button" class="btn btn-sm btn-danger-soft" data-del-custom-task="${escapeHtml(t.id)}">删除</button>`
                : ""
            }
          </div>
        </div>
      `;
    })
    .join("");
}

/* ========== Panel 7: 📖 记忆&信箱&备份 ========== */
function renderMemoriesList() {
  const dogA = roomState.profile.dogA || "小白";
  const dogB = roomState.profile.dogB || "小金毛";
  const memories = (roomState.memories || []).filter((m) => m && !m.deleted);
  $("memoryCountBadge").textContent = String(memories.length);

  const memBox = $("memoryList");
  if (memories.length === 0) {
    memBox.innerHTML = `<div class="empty-inline">记忆本里还没有任何记录 📖</div>`;
  } else {
    memBox.innerHTML = memories
      .map((m) => {
        const who = m.by === "B" ? `💛 ${dogB}` : `🤍 ${dogA}`;
        const photoUrl = safeMediaUrl(m.photoUrl);
        const audioUrl = safeMediaUrl(m.audioUrl);
        const hasMedia = Boolean(photoUrl || audioUrl);
        return `
          <article class="memory-admin-card" data-memory-id="${escapeHtml(m.id)}">
            <div class="memory-head">
              <div class="memory-head-left">
                <img src="${escapeHtml(resolveDogSrc(m.dogImg || "snuggle"))}" alt="贴纸" class="memory-dog" loading="lazy" />
                <div>
                  <div class="memory-title">${m.pinned ? "📌 " : ""}${escapeHtml(m.title || "无标题回忆")}</div>
                  <div class="hint-text">${escapeHtml(who)} · ${escapeHtml(formatDateTime(m.createdAt))}</div>
                </div>
              </div>
              <div class="btn-row">
                <button type="button" class="btn btn-sm" data-pin-memory="${escapeHtml(m.id)}">${m.pinned ? "取消置顶" : "📌 置顶"}</button>
                <button type="button" class="btn btn-sm btn-danger-soft" data-del-memory="${escapeHtml(m.id)}" data-has-media="${hasMedia ? "1" : "0"}">🗑️ 删除</button>
              </div>
            </div>
            ${m.detail ? `<div class="memory-detail">${escapeHtml(m.detail)}</div>` : ""}
            ${
              hasMedia
                ? `<div class="memory-media-row">
                    ${
                      photoUrl
                        ? `<img src="${escapeHtml(photoUrl)}" alt="记忆照片" class="memory-photo-thumb" data-lightbox-src="${escapeHtml(
                            photoUrl
                          )}" data-lightbox-caption="${escapeHtml(m.title || "记忆拍立得")}" loading="lazy" />`
                        : ""
                    }
                    ${
                      audioUrl
                        ? `<audio controls preload="none" class="memory-audio" src="${escapeHtml(audioUrl)}"></audio>`
                        : ""
                    }
                  </div>`
                : ""
            }
          </article>
        `;
      })
      .join("");
  }
}

function renderInboxList() {
  const dogA = roomState.profile.dogA || "小白";
  const dogB = roomState.profile.dogB || "小金毛";
  const inbox = (roomState.inbox || []).filter((it) => it && !it.deleted);
  $("inboxCountBadge").textContent = String(inbox.length);
  const inboxBox = $("inboxList");
  if (inbox.length === 0) {
    inboxBox.innerHTML = `<div class="empty-inline">互动信箱空空如也 📮</div>`;
  } else {
    inboxBox.innerHTML = inbox
      .map((it) => {
        const fromWho = it.from === "B" ? `💛 ${dogB}` : `🤍 ${dogA}`;
        const toWho = it.to === "B" ? `💛 ${dogB}` : `🤍 ${dogA}`;
        const readStr = it.to === "B" ? (it.readByB ? "已读" : "未读") : it.readByA ? "已读" : "未读";
        return `
          <div class="inbox-row">
            <div>
              <div><strong>${escapeHtml(fromWho)} → ${escapeHtml(toWho)}</strong> · <span class="status-chip">${escapeHtml(readStr)}</span></div>
              <div class="mt-8">${escapeHtml(it.text || "")}</div>
              <div class="hint-text">${escapeHtml(formatDateTime(it.createdAt))}</div>
            </div>
            <button type="button" class="btn btn-sm btn-danger-soft" data-del-inbox="${escapeHtml(it.id)}">删除</button>
          </div>
        `;
      })
      .join("");
  }
}

function renderMemoriesPanel() {
  renderMemoriesList();
  renderInboxList();
}

/* ========== 初始化静态下拉选项与事件绑定 ========== */
function initStaticOptions() {
  // Checkin manual dog selector
  $("manualCheckinDog").innerHTML = buildPuppySelectOptions(CHECKIN_PUPPY_DEX[0]?.slug || "snuggle");

  // Puppy series filter
  const seriesSet = Array.from(new Set(CHECKIN_PUPPY_DEX.map((d) => d.series)));
  $("puppySeriesFilter").innerHTML = [
    `<option value="all">全部分组（${CHECKIN_PUPPY_DEX.length} 只）</option>`,
    ...seriesSet.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`),
  ].join("");

  // Coupon dog sticker choices
  const couponDogHtml = COUPON_DOG_CHOICES.map(
    (c) => `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.label)} (${escapeHtml(c.slug)})</option>`
  ).join("");
  $("newCouponDog").innerHTML = couponDogHtml;
  $("editCouponDog").innerHTML = couponDogHtml;
}

function bindEvents() {
  /* ---- 1. 安全门禁：首次初始化与登录 ---- */
  $("setupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("setupSubmitBtn").disabled) return;
    const pwd = $("setupPassword").value;
    const confirmPwd = $("setupPasswordConfirm").value;
    const errEl = $("setupError");
    errEl.classList.add("hidden");

    if (pwd.length < 6 || pwd.length > 32) {
      errEl.textContent = "密码长度需在 6~32 位之间";
      errEl.classList.remove("hidden");
      return;
    }
    if (pwd !== confirmPwd) {
      errEl.textContent = "两次输入的密码不一致，请重新核对";
      errEl.classList.remove("hidden");
      return;
    }

    $("setupSubmitBtn").disabled = true;
    try {
      const { res, data } = await apiFetch("/api/admin/setup", {
        method: "POST",
        body: JSON.stringify({ password: pwd }),
      });

      if (!res.ok || !data?.ok) {
        errEl.textContent = data?.error || "激活失败，请稍后重试";
        errEl.classList.remove("hidden");
        return;
      }
      $("setupPassword").value = "";
      $("setupPasswordConfirm").value = "";
      showAuthGate({ initialized: true, authenticated: true });
      showToast("🎉 管理员后台激活成功！");
      await loadRoomsAndInit(parseInitialRoomIdFromUrl());
    } finally {
      $("setupSubmitBtn").disabled = false;
    }
  });

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("loginSubmitBtn").disabled) return;
    const pwd = $("loginPassword").value;
    const errEl = $("loginError");
    errEl.classList.add("hidden");

    $("loginSubmitBtn").disabled = true;
    try {
      const { res, data } = await apiFetch("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password: pwd }),
      });

      if (!res.ok || !data?.ok) {
        errEl.textContent = data?.error || "密码不正确";
        errEl.classList.remove("hidden");
        return;
      }
      $("loginPassword").value = "";
      showAuthGate({ initialized: true, authenticated: true });
      showToast("🐾 欢迎回到线条小狗管理后台");
      await loadRoomsAndInit(parseInitialRoomIdFromUrl());
    } finally {
      $("loginSubmitBtn").disabled = false;
    }
  });

  /* ---- 2. 顶部工具栏：切换、新建、删除、刷新、退出 ---- */
  $("roomSelect").addEventListener("change", async (e) => {
    const nextId = e.target.value;
    if (nextId && nextId !== activeRoomId) {
      await loadRoomDetail(nextId);
    }
  });

  $("refreshBtn").addEventListener("click", async () => {
    const ok = await loadRoomsAndInit(activeRoomId);
    if (ok) showToast("🔄 已刷新最新云端数据");
  });

  $("logoutBtn").addEventListener("click", async () => {
    await apiFetch("/api/admin/logout", { method: "POST", body: JSON.stringify({}) });
    roomState = null;
    showAuthGate({ initialized: true, authenticated: false });
    showToast("已安全退出管理后台");
  });

  const openCreateModal = () => {
    $("newRoomIdInput").value = "";
    $("newRoomDogA").value = "小白";
    $("newRoomDogB").value = "小金毛";
    $("newRoomStartDate").value = getLocalDateStr();
    $("newRoomPin").value = "";
    $("createRoomModal").classList.remove("hidden");
    $("newRoomIdInput").focus();
  };
  $("newRoomBtn").addEventListener("click", openCreateModal);
  $("emptyCreateRoomBtn").addEventListener("click", openCreateModal);
  $("cancelCreateRoomBtn").addEventListener("click", () => $("createRoomModal").classList.add("hidden"));

  $("createRoomForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isCreatingRoom) return;
    const roomId = $("newRoomIdInput").value.trim().toLowerCase();
    if (!ROOM_ID_RE.test(roomId)) {
      showToast("小窝暗号需为 3~40 位字母、数字、下划线或短横线", true);
      return;
    }
    const dogA = $("newRoomDogA").value.trim() || "小白";
    const dogB = $("newRoomDogB").value.trim() || "小金毛";
    const startDate = $("newRoomStartDate").value || getLocalDateStr();
    const pin = $("newRoomPin").value.trim();

    if (pin && (pin.length < 2 || pin.length > 16)) {
      showToast("初始口令长度需在 2~16 位之间（或留空）", true);
      return;
    }

    const submitBtn = $("createRoomForm").querySelector('button[type="submit"]');
    isCreatingRoom = true;
    if (submitBtn) submitBtn.disabled = true;
    try {
      const body = {
        section: "create",
        roomId,
        data: { dogA, dogB, startDate },
        ...(pin ? { pinAction: { action: "set", newPin: pin } } : {}),
      };
      const { res, data } = await apiFetch(`/api/admin/room?room=${encodeURIComponent(roomId)}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (!res.ok || !data?.ok) {
        showToast(data?.error || "创建小窝失败", true);
        return;
      }
      $("createRoomModal").classList.add("hidden");
      showToast(`✨ 小窝 ${roomId} 创建成功！`);
      await loadRoomsAndInit(roomId);
    } finally {
      isCreatingRoom = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  $("deleteRoomBtn").addEventListener("click", () => {
    if (!activeRoomId) return;
    $("deleteRoomTargetName").textContent = activeRoomId;
    $("deleteRoomConfirmInput").value = "";
    $("confirmDeleteRoomBtn").disabled = true;
    $("deleteRoomModal").classList.remove("hidden");
    $("deleteRoomConfirmInput").focus();
  });
  $("cancelDeleteRoomBtn").addEventListener("click", () => $("deleteRoomModal").classList.add("hidden"));
  $("deleteRoomConfirmInput").addEventListener("input", () => {
    $("confirmDeleteRoomBtn").disabled =
      isDeletingRoom || $("deleteRoomConfirmInput").value.trim().toLowerCase() !== activeRoomId;
  });
  $("confirmDeleteRoomBtn").addEventListener("click", async () => {
    if (!activeRoomId || isDeletingRoom) return;
    const targetId = activeRoomId;
    isDeletingRoom = true;
    $("confirmDeleteRoomBtn").disabled = true;
    try {
      const { res, data } = await apiFetch(`/api/admin/room?room=${encodeURIComponent(targetId)}`, {
        method: "DELETE",
      });
      if (!res.ok || !data?.ok) {
        showToast(data?.error || "删除小窝失败", true);
        return;
      }
      $("deleteRoomModal").classList.add("hidden");
      showToast(`🗑️ 已彻底删除小窝 ${targetId}（清理 ${data.deletedMediaCount || 0} 个媒体）`);
      activeRoomId = "";
      await loadRoomsAndInit("");
    } finally {
      isDeletingRoom = false;
      $("confirmDeleteRoomBtn").disabled =
        !activeRoomId || $("deleteRoomConfirmInput").value.trim().toLowerCase() !== activeRoomId;
    }
  });

  /* ---- 3. 7 大标签页切换 ---- */
  document.querySelectorAll(".admin-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      if (!tab) return;
      activeTab = tab;
      document.querySelectorAll(".admin-tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
      document.querySelectorAll(".admin-panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${tab}`));
    });
  });

  /* ---- 4. Panel 1: 3 个网址与二维码 ---- */
  $("copyUrlABtn").addEventListener("click", () => copyText($("urlFrontendA").value, "小白前端链接"));
  $("copyUrlBBtn").addEventListener("click", () => copyText($("urlFrontendB").value, "小金毛前端链接"));
  $("copyUrlAdminBtn").addEventListener("click", () => copyText($("urlAdminRoom").value, "管理后台链接"));

  $("qrUrlABtn").addEventListener("click", () =>
    openQrModal(`🤍 ${roomState?.profile?.dogA || "小白"} 专属入口`, $("urlFrontendA").value)
  );
  $("qrUrlBBtn").addEventListener("click", () =>
    openQrModal(`💛 ${roomState?.profile?.dogB || "小金毛"} 专属入口`, $("urlFrontendB").value)
  );
  $("qrUrlAdminBtn").addEventListener("click", () =>
    openQrModal(`🛠️ 管理后台 (${activeRoomId})`, $("urlAdminRoom").value)
  );

  $("closeQrModalBtn").addEventListener("click", () => $("qrModal").classList.add("hidden"));
  $("qrCopyBtn").addEventListener("click", () => copyText(currentQrUrl, "链接"));
  $("qrDownloadBtn").addEventListener("click", () => {
    const link = document.createElement("a");
    link.download = `linedog-qr-${activeRoomId || "room"}.png`;
    link.href = $("qrCanvas").toDataURL("image/png");
    link.click();
  });

  /* ---- 5. Panel 2: 基础档案、骨头与安全 ---- */
  $("addAnnivBtn").addEventListener("click", () => {
    if (!roomState) return;
    const now = Date.now();
    roomState.anniversaries.push({
      id: `ann_${now}_${Math.random().toString(36).slice(2, 5)}`,
      title: "新纪念日 💕",
      date: getLocalDateStr(),
      yearly: true,
      dogSlug: "happy-birthday",
      deleted: false,
      createdAt: now,
      updatedAt: now,
    });
    renderAnniversariesList();
  });

  $("annivList").addEventListener("input", (e) => {
    const row = e.target.closest("[data-anniv-idx]");
    if (!row || !roomState) return;
    const idx = Number(row.dataset.annivIdx);
    const item = roomState.anniversaries[idx];
    if (!item) return;
    if (e.target.classList.contains("anniv-title-input")) item.title = e.target.value;
    if (e.target.classList.contains("anniv-date-input")) item.date = e.target.value;
    item.updatedAt = Date.now();
  });

  $("annivList").addEventListener("change", (e) => {
    const row = e.target.closest("[data-anniv-idx]");
    if (!row || !roomState) return;
    const idx = Number(row.dataset.annivIdx);
    const item = roomState.anniversaries[idx];
    if (!item) return;
    if (e.target.classList.contains("anniv-yearly-input")) {
      item.yearly = e.target.checked;
      item.updatedAt = Date.now();
    }
  });

  $("annivList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-del-anniv]");
    if (!btn || !roomState) return;
    const idx = Number(btn.dataset.delAnniv);
    roomState.anniversaries.splice(idx, 1);
    renderAnniversariesList();
  });

  $("saveProfileBtn").addEventListener("click", async () => {
    if (!roomState) return;
    const dogA = $("inputDogA").value.trim() || "小白";
    const dogB = $("inputDogB").value.trim() || "小金毛";
    const startDate = $("inputStartDate").value.trim();
    if (!DATE_KEY_RE.test(startDate)) {
      showToast("请选择有效的相恋起始日期", true);
      return;
    }
    const cleanAnnivs = (roomState.anniversaries || [])
      .map((a) => ({
        ...a,
        title: String(a.title || "").trim(),
        date: String(a.date || "").trim(),
      }))
      .filter((a) => a.title && DATE_KEY_RE.test(a.date));

    await saveSection("profile", { profile: { dogA, dogB, startDate }, anniversaries: cleanAnnivs }, "✅ 基础档案与纪念日已同步");
  });

  $("inputTargetBones").addEventListener("input", updateOffsetPreview);

  $("saveRulesBtn").addEventListener("click", async () => {
    if (!roomState) return;
    const baseBones = calcBaseBones(roomState);
    const rawTarget = $("inputTargetBones").value.trim();
    if (rawTarget === "") {
      showToast("请输入目标骨头余额（非负整数）", true);
      return;
    }
    const targetVal = Number(rawTarget);
    if (!Number.isSafeInteger(targetVal) || targetVal < 0) {
      showToast("目标骨头余额必须是非负整数", true);
      return;
    }
    const rawMakeup = $("inputMakeupCost").value.trim();
    if (rawMakeup === "") {
      showToast("请输入每次补签消耗骨头数（0~20 整数）", true);
      return;
    }
    const makeupCost = Number(rawMakeup);
    if (!Number.isSafeInteger(makeupCost) || makeupCost < 0 || makeupCost > 20) {
      showToast("每次补签消耗骨头必须在 0~20 之间", true);
      return;
    }
    const boneOffset = targetVal - baseBones;
    const allowFrontendEdit = $("inputAllowFrontendEdit").checked;
    await saveSection(
      "adminConfig",
      { boneOffset, makeupBoneCost: makeupCost, allowFrontendEdit },
      "✅ 骨头余额与前台规则已同步"
    );
  });

  $("setPinBtn").addEventListener("click", async () => {
    const newPin = $("inputRoomPin").value.trim();
    if (newPin.length < 2 || newPin.length > 16) {
      showToast("甜蜜口令长度需在 2~16 位之间", true);
      return;
    }
    await saveSection("security", { pinAction: { action: "set", newPin } }, "🔒 小窝口令锁已更新");
  });

  $("clearPinBtn").addEventListener("click", async () => {
    if (!window.confirm("确定要清除当前小窝的甜蜜口令锁吗？清除后知道链接即可直接访问。")) return;
    await saveSection("security", { pinAction: { action: "clear" } }, "🔓 已清除小窝口令锁");
  });

  $("saveSecurityBtn").addEventListener("click", async () => {
    if (!roomState) return;
    const notify = {};
    for (const role of ["A", "B"]) {
      const provider = $(`notify${role}Provider`).value;
      const token = $(`notify${role}Token`).value.trim();
      const prevStatus = roomState.notifyStatus?.[role];
      const wasConfigured = Boolean(prevStatus?.configured);
      const prevProvider = wasConfigured ? prevStatus.provider : "none";
      if (provider === "none") {
        if (wasConfigured) notify[role] = { provider: "none", token: "" };
      } else if (token) {
        notify[role] = { provider, token };
      } else if (!wasConfigured || provider !== prevProvider) {
        showToast(`角色 ${role} 选择了 ${provider}，请填写对应的 Token / Bark URL`, true);
        return;
      }
    }
    if (Object.keys(notify).length === 0) {
      showToast("未检测到新的推送变更（如需更换密钥请填写新 Token）");
      return;
    }
    await saveSection("security", { notify }, "✅ 离线推送配置已保存");
  });

  /* ---- 6. Panel 3: 签到管理 & 悄悄预设小狗 ---- */
  $("addManualCheckinBtn").addEventListener("click", () => {
    if (!roomState) return;
    const dateKey = $("manualCheckinDate").value.trim();
    if (!DATE_KEY_RE.test(dateKey)) {
      showToast("请选择有效的签到日期", true);
      return;
    }
    const slug = $("manualCheckinDog").value;
    const dog = PUPPY_BY_SLUG.get(slug) || CHECKIN_PUPPY_DEX[0];
    const now = Date.now();
    const isMakeup = $("manualCheckinMakeup").checked;
    const existing = roomState.checkin.days[dateKey];

    roomState.checkin.days[dateKey] = {
      ...(existing || {}),
      date: dateKey,
      dogSlug: dog.slug,
      dogNo: dog.no,
      dogTitle: dog.title,
      dogSeries: dog.series,
      quote: existing?.quote || dog.quote,
      isMakeup,
      ...(isMakeup ? { makeupCost: roomState.adminConfig.makeupBoneCost ?? 3 } : {}),
      signedA: $("manualCheckinSignA").checked ? existing?.signedA || now : 0,
      signedB: $("manualCheckinSignB").checked ? existing?.signedB || now : 0,
      unlockedAt: existing?.unlockedAt || now,
      updatedAt: now,
    };
    if (!isMakeup) delete roomState.checkin.days[dateKey].makeupCost;
    renderCheckinList();
    showToast(`已添加/更新 ${dateKey}，记得点击「💾 保存签到记录」`);
  });

  $("checkinList").addEventListener("change", (e) => {
    const row = e.target.closest("[data-checkin-date]");
    if (!row || !roomState) return;
    const dateKey = row.dataset.checkinDate;
    const rec = roomState.checkin.days[dateKey];
    if (!rec) return;

    if (e.target.classList.contains("checkin-dog-select")) {
      const oldDog = PUPPY_BY_SLUG.get(rec.dogSlug);
      const newDog = PUPPY_BY_SLUG.get(e.target.value);
      if (newDog) {
        const shouldReplaceQuote = !rec.quote || (oldDog && rec.quote === oldDog.quote);
        rec.dogSlug = newDog.slug;
        rec.dogNo = newDog.no;
        rec.dogTitle = newDog.title;
        rec.dogSeries = newDog.series;
        if (shouldReplaceQuote) rec.quote = newDog.quote;
        rec.updatedAt = Date.now();
        renderCheckinList();
      }
      return;
    }
    if (e.target.classList.contains("checkin-signa-input")) {
      rec.signedA = e.target.checked ? rec.signedA || Date.now() : 0;
      rec.updatedAt = Date.now();
    } else if (e.target.classList.contains("checkin-signb-input")) {
      rec.signedB = e.target.checked ? rec.signedB || Date.now() : 0;
      rec.updatedAt = Date.now();
    } else if (e.target.classList.contains("checkin-makeup-input")) {
      rec.isMakeup = e.target.checked;
      if (rec.isMakeup) {
        rec.makeupCost = roomState.adminConfig.makeupBoneCost ?? 3;
      } else {
        delete rec.makeupCost;
      }
      rec.updatedAt = Date.now();
      renderCheckinList();
    }
  });

  $("checkinList").addEventListener("input", (e) => {
    const row = e.target.closest("[data-checkin-date]");
    if (!row || !roomState) return;
    const rec = roomState.checkin.days[row.dataset.checkinDate];
    if (rec && e.target.classList.contains("checkin-quote-input")) {
      rec.quote = e.target.value;
      rec.updatedAt = Date.now();
    }
  });

  $("checkinList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-del-checkin]");
    if (!btn || !roomState) return;
    delete roomState.checkin.days[btn.dataset.delCheckin];
    renderCheckinList();
  });

  $("saveCheckinBtn").addEventListener("click", async () => {
    if (!roomState) return;
    await saveSection("checkin", { days: roomState.checkin.days }, "✅ 签到记录已同步");
  });

  // 90-puppy picker & dailyOverrides
  $("puppySearchInput").addEventListener("input", renderPuppyPickerGrid);
  $("puppySeriesFilter").addEventListener("change", renderPuppyPickerGrid);
  $("puppyPickerGrid").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pick-puppy]");
    if (!btn) return;
    selectedOverrideSlug = btn.dataset.pickPuppy;
    renderSelectedOverridePreview();
    renderPuppyPickerGrid();
  });

  $("addOverrideBtn").addEventListener("click", () => {
    if (!roomState) return;
    const dateKey = $("overrideDateInput").value.trim();
    if (!DATE_KEY_RE.test(dateKey)) {
      showToast("请选择有效的预设日期", true);
      return;
    }
    if (!selectedOverrideSlug) {
      showToast("请先在下方图鉴中点选一只小狗", true);
      return;
    }
    const customQuote = $("overrideQuoteInput").value.trim();
    roomState.adminConfig.dailyOverrides[dateKey] = {
      dogSlug: selectedOverrideSlug,
      customQuote,
    };
    $("overrideQuoteInput").value = "";
    renderDailyOverridesList();
    showToast(`🎁 已将 ${dateKey} 加入预设列表，记得点击「💾 保存小狗预设」`);
  });

  $("dailyOverridesList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-del-override]");
    if (!btn || !roomState) return;
    delete roomState.adminConfig.dailyOverrides[btn.dataset.delOverride];
    renderDailyOverridesList();
  });

  $("saveOverridesBtn").addEventListener("click", async () => {
    if (!roomState) return;
    await saveSection(
      "adminConfig",
      { dailyOverrides: roomState.adminConfig.dailyOverrides },
      "🎁 指定日期小狗预设已保存（防剧透生效）"
    );
  });

  /* ---- 7. Panel 4: 扭蛋池与下一次必中 ---- */
  $("gachaCatList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-gacha-cat]");
    if (!btn) return;
    activeGachaCatId = btn.dataset.gachaCat;
    renderGachaPanel();
  });

  $("addGachaCatBtn").addEventListener("click", () => {
    if (!roomState) return;
    const name = $("newGachaCatName").value.trim();
    if (!name) {
      showToast("请输入新分类名称", true);
      return;
    }
    const icon = $("newGachaCatIcon").value.trim() || "🎲";
    const now = Date.now();
    const id = `pool_${now}_${Math.random().toString(36).slice(2, 5)}`;
    roomState.gachaCategories.push({
      id,
      icon,
      name,
      isPreset: false,
      deleted: false,
      createdAt: now,
      updatedAt: now,
      items: [],
    });
    activeGachaCatId = id;
    $("newGachaCatName").value = "";
    renderGachaPanel();
  });

  $("gachaCatIconInput").addEventListener("input", () => {
    const cat = getActiveGachaCategory();
    if (!cat) return;
    cat.icon = $("gachaCatIconInput").value.trim() || "🎰";
    cat.updatedAt = Date.now();
    renderGachaCatPills();
  });

  $("gachaCatTitleInput").addEventListener("input", () => {
    const cat = getActiveGachaCategory();
    if (!cat) return;
    cat.name = $("gachaCatTitleInput").value;
    cat.updatedAt = Date.now();
    renderGachaCatPills();
  });

  $("deleteGachaCatBtn").addEventListener("click", () => {
    const cat = getActiveGachaCategory();
    if (!cat || !roomState) return;
    if (getVisibleGachaCategories().length <= 1) {
      showToast("至少需要保留一个扭蛋分类哦", true);
      return;
    }
    if (!window.confirm(`确定删除扭蛋分类「${cat.name}」吗？（点击「💾 保存扭蛋池」后生效）`)) return;
    if (cat.isPreset) {
      cat.deleted = true;
      cat.updatedAt = Date.now();
    } else {
      roomState.gachaCategories = roomState.gachaCategories.filter((c) => c.id !== cat.id);
    }
    delete roomState.adminConfig.nextGachaOverride[cat.id];
    activeGachaCatId = "";
    renderGachaPanel();
  });

  $("addGachaItemBtn").addEventListener("click", () => {
    const cat = getActiveGachaCategory();
    if (!cat) return;
    const text = $("newGachaItemInput").value.trim();
    if (!text) return;
    const now = Date.now();
    cat.items.push({
      id: `${cat.id}_${now}_${Math.random().toString(36).slice(2, 5)}`,
      text,
      enabled: true,
      weight: 1,
    });
    cat.updatedAt = now;
    $("newGachaItemInput").value = "";
    renderGachaPanel();
  });

  $("gachaItemsList").addEventListener("input", (e) => {
    const row = e.target.closest("[data-gacha-item-idx]");
    const cat = getActiveGachaCategory();
    if (!row || !cat) return;
    const item = cat.items[Number(row.dataset.gachaItemIdx)];
    if (item && e.target.classList.contains("gacha-text-input")) {
      item.text = e.target.value;
      cat.updatedAt = Date.now();
    }
  });

  $("gachaItemsList").addEventListener("change", (e) => {
    const row = e.target.closest("[data-gacha-item-idx]");
    const cat = getActiveGachaCategory();
    if (!row || !cat) return;
    const item = cat.items[Number(row.dataset.gachaItemIdx)];
    if (!item) return;
    if (e.target.classList.contains("gacha-text-input")) {
      renderGachaOverrideSelect(cat);
    } else if (e.target.classList.contains("gacha-enabled-input")) {
      item.enabled = e.target.checked;
      cat.updatedAt = Date.now();
      renderGachaPanel();
    } else if (e.target.classList.contains("gacha-weight-input")) {
      const w = Number(e.target.value);
      item.weight = [1, 2, 3].includes(w) ? w : 1;
      cat.updatedAt = Date.now();
    }
  });

  $("gachaItemsList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-del-gacha-item]");
    const cat = getActiveGachaCategory();
    if (!btn || !cat) return;
    cat.items.splice(Number(btn.dataset.delGachaItem), 1);
    cat.updatedAt = Date.now();
    renderGachaPanel();
  });

  $("saveGachaBtn").addEventListener("click", async () => {
    if (!roomState) return;
    const cleaned = roomState.gachaCategories.map((c) => ({
      ...c,
      name: String(c.name || "").trim() || "未命名分类",
      items: (c.items || [])
        .map((it) => ({
          ...it,
          text: String(it.text || "").trim(),
          enabled: it.enabled !== false,
          weight: [1, 2, 3].includes(Number(it.weight)) ? Number(it.weight) : 1,
        }))
        .filter((it) => it.text),
    }));
    await saveSection("gacha", { gachaCategories: cleaned, gachaPools: {} }, "✅ 扭蛋池配置已同步");
  });

  $("saveGachaOverrideBtn").addEventListener("click", async () => {
    const cat = getActiveGachaCategory();
    if (!cat || !roomState) return;
    const chosenText = $("gachaOverrideSelect").value.trim();
    const nextMap = { ...(roomState.adminConfig.nextGachaOverride || {}) };
    if (chosenText) {
      nextMap[cat.id] = { text: chosenText, once: true };
    } else {
      delete nextMap[cat.id];
    }
    await saveSection(
      "adminConfig",
      { nextGachaOverride: nextMap },
      chosenText ? `🎯 已设定「${cat.name}」下一次必中项` : `🎲 已恢复「${cat.name}」正常随机`
    );
  });

  /* ---- 8. Panel 5: 兑换券 ---- */
  $("issueCouponBtn").addEventListener("click", () => {
    if (!roomState) return;
    const title = $("newCouponTitle").value.trim();
    if (!title) {
      showToast("请填写兑换券标题", true);
      return;
    }
    const desc = $("newCouponDesc").value.trim() || "管理员特批签发，凭此券随时找小狗兑现 💕";
    const from = $("newCouponFrom").value === "B" ? "B" : "A";
    const dogSlug = $("newCouponDog").value || COUPON_DOG_CHOICES[0].slug;
    const isScratch = $("newCouponScratch").checked;
    const now = Date.now();

    roomState.coupons.unshift({
      id: `cp_${now}_${Math.random().toString(36).slice(2, 5)}`,
      dogSlug,
      icon: "🎟️",
      title,
      desc,
      from,
      createdBy: "ADMIN",
      status: "active",
      approvedBy: "ADMIN",
      approvedAt: now,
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
    });

    $("newCouponTitle").value = "";
    $("newCouponDesc").value = "";
    $("newCouponScratch").checked = false;
    activeCouponFilter = "all";
    renderCouponsPanel();
    renderSummaryBar();
    showToast("✨ 新券已签发（立即生效），请点击「💾 保存兑换券」同步");
  });

  $("couponFilterBar").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-coupon-filter]");
    if (!btn) return;
    activeCouponFilter = btn.dataset.couponFilter;
    renderCouponsPanel();
  });

  $("couponList").addEventListener("click", (e) => {
    if (!roomState) return;
    const activateBtn = e.target.closest("[data-coupon-activate]");
    if (activateBtn) {
      const cp = roomState.coupons.find((c) => c.id === activateBtn.dataset.couponActivate);
      if (cp) {
        const now = Date.now();
        cp.status = "active";
        cp.approvedBy = "ADMIN";
        cp.approvedAt = now;
        cp.rejectedBy = null;
        cp.rejectedAt = null;
        cp.updatedAt = now;
        renderCouponsPanel();
        renderSummaryBar();
        showToast("✅ 已强制生效，记得点击「💾 保存兑换券」");
      }
      return;
    }

    const resetBtn = e.target.closest("[data-coupon-reset]");
    if (resetBtn) {
      const cp = roomState.coupons.find((c) => c.id === resetBtn.dataset.couponReset);
      if (cp) {
        cp.used = false;
        cp.usedAt = null;
        cp.usedBy = null;
        cp.scratched = !cp.isScratch;
        cp.updatedAt = Date.now();
        renderCouponsPanel();
        showToast("♻️ 已重置为未使用，记得点击「💾 保存兑换券」");
      }
      return;
    }

    const editBtn = e.target.closest("[data-coupon-edit]");
    if (editBtn) {
      const cp = roomState.coupons.find((c) => c.id === editBtn.dataset.couponEdit);
      if (cp) {
        $("editCouponId").value = cp.id;
        $("editCouponTitle").value = cp.title || "";
        $("editCouponDesc").value = cp.desc || "";
        $("editCouponFrom").value = cp.from === "B" ? "B" : "A";
        $("editCouponStatus").value = getCouponStatus(cp);
        $("editCouponDog").value = cp.dogSlug || COUPON_DOG_CHOICES[0].slug;
        $("editCouponScratch").checked = Boolean(cp.isScratch);
        $("editCouponModal").classList.remove("hidden");
      }
      return;
    }

    const delBtn = e.target.closest("[data-coupon-del]");
    if (delBtn) {
      const id = delBtn.dataset.couponDel;
      roomState.coupons = roomState.coupons.filter((c) => c.id !== id);
      renderCouponsPanel();
      renderSummaryBar();
    }
  });

  $("cancelEditCouponBtn").addEventListener("click", () => $("editCouponModal").classList.add("hidden"));
  $("editCouponForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!roomState) return;
    const id = $("editCouponId").value;
    const cp = roomState.coupons.find((c) => c.id === id);
    if (!cp) return;
    const now = Date.now();
    cp.title = $("editCouponTitle").value.trim() || cp.title;
    cp.desc = $("editCouponDesc").value.trim();
    cp.from = $("editCouponFrom").value === "B" ? "B" : "A";
    cp.dogSlug = $("editCouponDog").value || cp.dogSlug;
    const wasScratch = Boolean(cp.isScratch);
    cp.isScratch = $("editCouponScratch").checked;
    if (!cp.isScratch) {
      cp.scratched = true;
    } else if (!wasScratch && !cp.used) {
      cp.scratched = false;
    }
    const nextStatus = $("editCouponStatus").value;
    cp.status = nextStatus;
    if (nextStatus === "active") {
      cp.approvedBy = cp.approvedBy || "ADMIN";
      cp.approvedAt = cp.approvedAt || now;
      cp.rejectedBy = null;
      cp.rejectedAt = null;
    } else if (nextStatus === "pending") {
      cp.approvedBy = null;
      cp.approvedAt = null;
      cp.rejectedBy = null;
      cp.rejectedAt = null;
      cp.used = false;
      cp.usedAt = null;
      cp.usedBy = null;
    } else if (nextStatus === "rejected") {
      cp.rejectedBy = cp.rejectedBy || "ADMIN";
      cp.rejectedAt = cp.rejectedAt || now;
      cp.approvedBy = null;
      cp.approvedAt = null;
      cp.used = false;
      cp.usedAt = null;
      cp.usedBy = null;
    }
    cp.updatedAt = now;
    $("editCouponModal").classList.add("hidden");
    renderCouponsPanel();
    renderSummaryBar();
    showToast("✏️ 已更新草稿，记得点击「💾 保存兑换券」");
  });

  $("saveCouponsBtn").addEventListener("click", async () => {
    if (!roomState) return;
    await saveSection("coupons", { coupons: roomState.coupons }, "✅ 兑换券列表已同步");
  });

  /* ---- 9. Panel 6: 恋爱清单 ---- */
  $("checklistCatBar").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-check-cat]");
    if (!btn) return;
    activeChecklistCat = btn.dataset.checkCat;
    renderChecklistPanel();
  });

  $("addWishBtn").addEventListener("click", () => {
    if (!roomState) return;
    const text = $("newWishInput").value.trim();
    if (!text) return;
    const now = Date.now();
    roomState.customTasks.push({
      id: `ct_${now}_${Math.random().toString(36).slice(2, 5)}`,
      cat: "custom",
      text,
      deleted: false,
      createdAt: now,
      updatedAt: now,
    });
    $("newWishInput").value = "";
    renderChecklistPanel();
  });

  $("checklistContainer").addEventListener("change", (e) => {
    const row = e.target.closest("[data-task-id]");
    if (!row || !roomState) return;
    const id = row.dataset.taskId;
    if (e.target.classList.contains("checklist-done-input")) {
      const nextDone = e.target.checked;
      roomState.checklist[id] = {
        ...(roomState.checklist[id] || {}),
        done: nextDone,
        doneAt: nextDone ? getLocalDateStr() : "",
        by: roomState.checklist[id]?.by || "ADMIN",
        updatedAt: Date.now(),
      };
      renderChecklistPanel();
    }
  });

  $("checklistContainer").addEventListener("input", (e) => {
    const row = e.target.closest("[data-task-id]");
    if (!row || !roomState) return;
    if (e.target.classList.contains("custom-task-text-input")) {
      const task = roomState.customTasks.find((t) => t.id === row.dataset.taskId);
      if (task) {
        task.text = e.target.value;
        task.updatedAt = Date.now();
      }
    }
  });

  $("checklistContainer").addEventListener("click", (e) => {
    const img = e.target.closest("[data-lightbox-src]");
    if (img) {
      openLightbox(img.dataset.lightboxSrc, img.dataset.lightboxCaption || "");
      return;
    }
    const delBtn = e.target.closest("[data-del-custom-task]");
    if (delBtn && roomState) {
      const id = delBtn.dataset.delCustomTask;
      roomState.customTasks = roomState.customTasks.filter((t) => t.id !== id);
      delete roomState.checklist[id];
      renderChecklistPanel();
    }
  });

  $("saveChecklistBtn").addEventListener("click", async () => {
    if (!roomState) return;
    const cleanCustom = (roomState.customTasks || [])
      .map((t) => ({ ...t, text: String(t.text || "").trim() }))
      .filter((t) => t.text);
    await saveSection(
      "checklist",
      { checklist: roomState.checklist, customTasks: cleanCustom },
      "✅ 恋爱清单已同步"
    );
  });

  /* ---- 10. Panel 7: 记忆、信箱、备份与改密 ---- */
  $("memoryList").addEventListener("click", (e) => {
    const img = e.target.closest("[data-lightbox-src]");
    if (img) {
      openLightbox(img.dataset.lightboxSrc, img.dataset.lightboxCaption || "");
      return;
    }
    if (!roomState) return;

    const pinBtn = e.target.closest("[data-pin-memory]");
    if (pinBtn) {
      const m = roomState.memories.find((it) => it.id === pinBtn.dataset.pinMemory);
      if (m) {
        m.pinned = !m.pinned;
        m.updatedAt = Date.now();
        renderMemoriesList();
      }
      return;
    }

    const delBtn = e.target.closest("[data-del-memory]");
    if (delBtn) {
      const hasMedia = delBtn.dataset.hasMedia === "1";
      const confirmMsg = hasMedia
        ? "确定删除这条记忆吗？保存后，该条记忆关联的云端照片/语音（若无其他引用）将被永久清理！"
        : "确定删除这条记忆吗？";
      if (!window.confirm(confirmMsg)) return;
      roomState.memories = roomState.memories.filter((it) => it.id !== delBtn.dataset.delMemory);
      renderMemoriesList();
      renderSummaryBar();
    }
  });

  $("saveMemoriesBtn").addEventListener("click", async () => {
    if (!roomState) return;
    await saveSection("memories", { memories: roomState.memories }, "✅ 记忆本修改已保存");
  });

  $("inboxList").addEventListener("click", (e) => {
    const delBtn = e.target.closest("[data-del-inbox]");
    if (!delBtn || !roomState) return;
    roomState.inbox = roomState.inbox.filter((it) => it.id !== delBtn.dataset.delInbox);
    renderInboxList();
  });

  $("clearInboxBtn").addEventListener("click", () => {
    if (!roomState || roomState.inbox.length === 0) return;
    if (!window.confirm("确定清空当前小窝的全部互动信箱消息吗？（点击「💾 保存信箱修改」后生效）")) return;
    roomState.inbox = [];
    renderInboxList();
  });

  $("saveInboxBtn").addEventListener("click", async () => {
    if (!roomState) return;
    await saveSection("inbox", { inbox: roomState.inbox }, "✅ 互动信箱已同步");
  });

  $("exportJsonBtn").addEventListener("click", () => {
    if (!roomState) return;
    const blob = new Blob([JSON.stringify(roomState, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `linedog-backup-${activeRoomId}-${getLocalDateStr()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("📥 已开始下载完整 JSON 备份");
  });

  $("importJsonBtn").addEventListener("click", async () => {
    if (!activeRoomId) return;
    const file = $("importJsonFile").files?.[0];
    if (!file) {
      showToast("请先选择一个 .json 备份文件", true);
      return;
    }
    let parsed;
    try {
      const text = await file.text();
      parsed = JSON.parse(text);
    } catch {
      showToast("文件不是有效的 JSON 格式", true);
      return;
    }
    if (!isValidRoomBackupShape(parsed)) {
      showToast("该 JSON 不是有效的小窝备份文件（缺少 profile / checkin / coupons / memories / gachaCategories 等字段）", true);
      return;
    }
    if (!window.confirm(`确定用「${file.name}」完整覆盖小窝「${activeRoomId}」的当前数据吗？该操作不可撤销！`)) {
      return;
    }
    const ok = await saveSection("replace", { state: parsed }, "📦 已完成 JSON 完整恢复");
    if (ok) {
      $("importJsonFile").value = "";
    }
  });

  $("changePwdForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("changePwdBtn").disabled) return;
    const oldPassword = $("oldAdminPwd").value;
    const newPassword = $("newAdminPwd").value;
    const confirmPwd = $("confirmNewAdminPwd").value;

    if (newPassword.length < 6 || newPassword.length > 32) {
      showToast("新密码长度需在 6~32 位之间", true);
      return;
    }
    if (newPassword !== confirmPwd) {
      showToast("两次输入的新密码不一致", true);
      return;
    }

    $("changePwdBtn").disabled = true;
    try {
      const { res, data } = await apiFetch("/api/admin/password", {
        method: "POST",
        body: JSON.stringify({ oldPassword, newPassword }),
      });

      if (!res.ok || !data?.ok) {
        showToast(data?.error || "修改密码失败", true);
        return;
      }
      $("oldAdminPwd").value = "";
      $("newAdminPwd").value = "";
      $("confirmNewAdminPwd").value = "";
      showToast("🔐 管理员密码已更新，会话已自动刷新");
    } finally {
      $("changePwdBtn").disabled = false;
    }
  });

  /* ---- 11. Lightbox & 弹窗背景关闭 ---- */
  $("closeLightboxBtn").addEventListener("click", () => $("photoLightbox").classList.add("hidden"));
  for (const modalId of ["qrModal", "createRoomModal", "deleteRoomModal", "editCouponModal", "photoLightbox"]) {
    $(modalId).addEventListener("click", (e) => {
      if (e.target === $(modalId)) $(modalId).classList.add("hidden");
    });
  }
}

function openLightbox(src, caption = "") {
  const safe = safeMediaUrl(src);
  if (!safe) return;
  $("lightboxImg").src = safe;
  $("lightboxCaption").textContent = caption;
  $("photoLightbox").classList.remove("hidden");
}

/* ========== 启动入口 ========== */
async function bootstrap() {
  initStaticOptions();
  bindEvents();

  const { res, data } = await apiFetch("/api/admin/status");
  if (!res.ok || !data?.ok) {
    showAuthGate({ initialized: true, authenticated: false });
    const msg =
      res.status === 0
        ? "网络连接失败，无法连接管理接口，请检查网络后刷新重试"
        : data?.error || "无法连接管理接口，请检查网络或服务状态";
    $("loginError").textContent = msg;
    $("loginError").classList.remove("hidden");
    showToast(msg, true);
    return;
  }

  showAuthGate({
    initialized: Boolean(data.initialized),
    authenticated: Boolean(data.authenticated),
  });

  if (data.authenticated) {
    await loadRoomsAndInit(parseInitialRoomIdFromUrl());
  }
}

bootstrap();
