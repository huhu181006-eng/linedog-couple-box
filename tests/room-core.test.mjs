import test from "node:test";
import assert from "node:assert/strict";

import {
  sanitizeRoomId,
  hashRoomPin,
  timingSafeHexEqual,
  maskToken,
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
  mergeCheckinDays,
  mergeCouponsWithPolicy,
  applyAdminSectionPatch,
  extractMediaIdsFromRoom,
  findOrphanedMediaIds,
  dispatchExternalPush,
} from "../cloudflare/room-core.mjs";

test("room basics, PIN hashing and cookie helpers", async () => {
  assert.equal(sanitizeRoomId("  Sweet_Dog-01 "), "sweet_dog-01");
  assert.equal(sanitizeRoomId("ab"), null);
  assert.equal(sanitizeRoomId("bad room!"), null);

  const hash = await hashRoomPin("sweet-dog", "1314");
  assert.equal(hash.length, 64);
  assert.equal(timingSafeHexEqual(hash, hash), true);
  assert.equal(timingSafeHexEqual(hash, hash.slice(0, -1) + (hash.endsWith("0") ? "1" : "0")), false);
  assert.equal(timingSafeHexEqual("", ""), false);

  assert.equal(maskToken(""), "");
  assert.equal(maskToken("123456"), "***");
  assert.equal(maskToken("abcdefghijk"), "abc••••ijk");

  const roomWithPin = { pinHash: hash };
  assert.equal(await checkPinAuth(roomWithPin, "sweet-dog", "1314"), true);
  assert.equal(await checkPinAuth(roomWithPin, "sweet-dog", "0000"), false);
  assert.equal(await checkPinAuth(roomWithPin, "sweet-dog", ""), false);
  assert.equal(await checkPinAuth({ pinHash: "" }, "sweet-dog", ""), true);

  const cookies = parseCookies("foo=bar; linedog_admin=tok.sig; encoded=hello%20world");
  assert.equal(cookies.foo, "bar");
  assert.equal(cookies.linedog_admin, "tok.sig");
  assert.equal(cookies.encoded, "hello world");

  const httpCookie = buildAdminCookie("abc.def", false, 86400);
  assert.match(httpCookie, /linedog_admin=abc\.def/);
  assert.match(httpCookie, /HttpOnly/);
  assert.match(httpCookie, /SameSite=Strict/);
  assert.doesNotMatch(httpCookie, /;\s*Secure\b/);

  const httpsCookie = buildAdminCookie("abc.def", true, 3600);
  assert.match(httpsCookie, /;\s*Secure\b/);
  assert.match(httpsCookie, /Max-Age=3600/);
});

test("admin password hashing and HMAC session token verification", async () => {
  const authRow = await createAdminAuthRecord("secret123");
  assert.equal(authRow.id, "default");
  assert.equal(authRow.password_salt.length, 32);
  assert.equal(authRow.password_hash.length, 64);
  assert.equal(authRow.signing_secret.length, 64);

  assert.equal(await verifyAdminPassword(authRow, "secret123"), true);
  assert.equal(await verifyAdminPassword(authRow, "wrongpass"), false);
  assert.equal(await verifyAdminPassword(authRow, ""), false);

  const token = await signAdminToken(authRow.signing_secret, 3600);
  assert.equal(token.split(".").length, 2);
  assert.equal(await verifyAdminToken(token, authRow.signing_secret), true);
  assert.equal(await verifyAdminToken(token, "wrong-secret"), false);

  // Tamper 1 byte/character in payload
  const [payloadB64, sigB64] = token.split(".");
  const tamperedPayload =
    (payloadB64[0] === "A" ? "B" : "A") + payloadB64.slice(1);
  assert.equal(await verifyAdminToken(`${tamperedPayload}.${sigB64}`, authRow.signing_secret), false);

  // Tamper 1 byte/character in signature
  const tamperedSig =
    (sigB64[0] === "A" ? "B" : "A") + sigB64.slice(1);
  assert.equal(await verifyAdminToken(`${payloadB64}.${tamperedSig}`, authRow.signing_secret), false);

  // Expired token
  const expiredToken = await signAdminToken(authRow.signing_secret, -5);
  assert.equal(await verifyAdminToken(expiredToken, authRow.signing_secret), false);

  // Password length bounds: 6..32 chars
  await assert.rejects(() => createAdminAuthRecord(""), /6~32/);
  await assert.rejects(() => createAdminAuthRecord("12345"), /6~32/);
  await assert.rejects(() => createAdminAuthRecord("a".repeat(33)), /6~32/);
  const minAuth = await createAdminAuthRecord("123456");
  assert.equal(await verifyAdminPassword(minAuth, "123456"), true);
  const maxAuth = await createAdminAuthRecord("a".repeat(32));
  assert.equal(await verifyAdminPassword(maxAuth, "a".repeat(32)), true);
});

test("sanitizeClientView strips secrets and spoiler overrides while preserving public adminConfig and adminEpoch", () => {
  const stored = {
    roomId: "love-nest",
    version: 3,
    adminEpoch: 1797160000123,
    pinHash: "a".repeat(64),
    notifySecrets: {
      A: { provider: "pushplus", token: "secret_token_A_123456" },
      B: { provider: "bark", token: "bark_key_B_987654" },
    },
    adminConfig: {
      allowFrontendEdit: false,
      boneOffset: 7,
      makeupBoneCost: 2,
      dailyOverrides: {
        "2026-12-14": { dogSlug: "hold-rose", customQuote: "只给你的惊喜" },
      },
      nextGachaOverride: {
        food: { text: "沸腾红油火锅 🍲", once: true },
      },
    },
    profile: { dogA: "小白", dogB: "小金毛", startDate: "2026-01-01", updatedAt: 100 },
  };

  const clientView = sanitizeClientView(stored);
  assert.equal(clientView.pinHash, undefined);
  assert.equal(clientView.notifySecrets, undefined);
  assert.equal(clientView.hasPin, true);
  assert.equal(clientView.notifyStatus.A.configured, true);
  assert.equal(clientView.notifyStatus.A.masked, "sec••••456");
  assert.equal(clientView.adminEpoch, 1797160000123);
  assert.deepEqual(clientView.adminConfig, {
    allowFrontendEdit: false,
    boneOffset: 7,
    makeupBoneCost: 2,
  });
  assert.equal("dailyOverrides" in clientView.adminConfig, false);
  assert.equal("nextGachaOverride" in clientView.adminConfig, false);

  // Admin view retains overrides but still hides pinHash and raw notifySecrets
  const adminView = sanitizeAdminView(stored);
  assert.equal(adminView.pinHash, undefined);
  assert.equal(adminView.notifySecrets, undefined);
  assert.equal(adminView.adminConfig.dailyOverrides["2026-12-14"].dogSlug, "hold-rose");
  assert.equal(adminView.adminConfig.nextGachaOverride.food.text, "沸腾红油火锅 🍲");

  // Original stored object is not mutated
  assert.equal(stored.pinHash.length, 64);
  assert.equal(stored.adminConfig.dailyOverrides["2026-12-14"].dogSlug, "hold-rose");
});

test("coupon partner-approval state machine and write ACL under enforceAcl: true", () => {
  const existing = {
    ...createEmptyRoomState("love-nest", { dogA: "小白", dogB: "小金毛", startDate: "2026-02-14" }),
    adminEpoch: 5000,
    adminConfig: normalizeAdminConfig({ allowFrontendEdit: false, boneOffset: 3, makeupBoneCost: 2 }),
    anniversaries: [
      { id: "anniv_1", title: "一周年", date: "2027-02-14", yearly: true, deleted: false, createdAt: 100, updatedAt: 100 },
    ],
    memories: [
      { id: "mem_1", title: "第一次约会", detail: "超开心", deleted: false, createdAt: 100, updatedAt: 100 },
    ],
    coupons: [
      {
        id: "cp-legacy",
        title: "历史默认券",
        from: "A",
        isScratch: false,
        scratched: true,
        used: false,
        createdAt: 100,
        updatedAt: 100,
      },
      {
        id: "cp-already-used",
        title: "已核销券",
        from: "B",
        status: "active",
        isScratch: false,
        scratched: true,
        used: true,
        usedAt: 200,
        usedBy: "A",
        deleted: false,
        createdAt: 110,
        updatedAt: 200,
      },
    ],
    gachaCategories: [
      { id: "food", name: "今天吃什么", items: [{ id: "f1", text: "火锅", enabled: true, weight: 1 }], createdAt: 100, updatedAt: 100 },
    ],
    moods: {
      A: { id: "happy", label: "开心", updatedAt: 100 },
      B: { id: "love", label: "贴贴", updatedAt: 100 },
    },
  };

  // Step 1: Frontend A creates a new coupon trying to spoof status="active", used=true,
  // and tries unauthorized profile edit, anniversary deletion, memory deletion, and adminConfig overwrite.
  // Also adds a new anniversary and edits gachaCategories (both allowed).
  const afterA = mergeRoomState(
    existing,
    {
      adminEpoch: 999999999,
      adminConfig: { allowFrontendEdit: true, boneOffset: 999 },
      profile: { dogA: "黑客狗", dogB: "小金毛", startDate: "2020-01-01", updatedAt: 9999 },
      anniversaries: [
        { id: "anniv_1", title: "一周年", date: "2027-02-14", deleted: true, createdAt: 100, updatedAt: 9999 },
        { id: "anniv_new", title: "百日纪念", date: "2026-05-25", yearly: false, deleted: false, createdAt: 500, updatedAt: 500 },
      ],
      memories: [
        { id: "mem_1", title: "篡改", detail: "删掉", deleted: true, createdAt: 100, updatedAt: 9999 },
        { id: "mem_new", title: "新回忆", detail: "一起散步", deleted: false, createdAt: 600, updatedAt: 600 },
      ],
      gachaCategories: [
        {
          id: "food",
          name: "今天吃什么",
          items: [
            { id: "f1", text: "火锅", enabled: true, weight: 2 },
            { id: "f2", text: "烤肉", enabled: true, weight: 1 },
          ],
          createdAt: 100,
          updatedAt: 700,
        },
      ],
      moods: {
        A: { id: "excited", label: "超开心", updatedAt: 800 },
        B: { id: "sad", label: "替对方改心情", updatedAt: 800 },
      },
      coupons: [
        {
          id: "cp-new-1",
          title: "周末带我去海边",
          from: "A",
          status: "active",
          approvedBy: "B",
          used: true,
          usedBy: "A",
          isScratch: true,
          scratched: true,
          createdAt: 800,
          updatedAt: 800,
        },
        {
          id: "cp-already-used",
          title: "已核销券",
          status: "active",
          used: false,
          deleted: true,
          createdAt: 110,
          updatedAt: 9999,
        },
      ],
    },
    "love-nest",
    { actorRole: "A", enforceAcl: true }
  );

  // adminConfig and adminEpoch stripped/preserved
  assert.equal(afterA.adminEpoch, 5000);
  assert.equal(afterA.adminConfig.allowFrontendEdit, false);
  assert.equal(afterA.adminConfig.boneOffset, 3);

  // profile change ignored
  assert.equal(afterA.profile.dogA, "小白");
  assert.equal(afterA.profile.startDate, "2026-02-14");

  // existing anniversary & memory NOT deleted; new anniversary & memory added
  const anniv1 = afterA.anniversaries.find((a) => a.id === "anniv_1");
  const annivNew = afterA.anniversaries.find((a) => a.id === "anniv_new");
  assert.equal(anniv1.deleted, false);
  assert.equal(annivNew.title, "百日纪念");

  const mem1 = afterA.memories.find((m) => m.id === "mem_1");
  const memNew = afterA.memories.find((m) => m.id === "mem_new");
  assert.equal(mem1.deleted, false);
  assert.equal(mem1.title, "第一次约会");
  assert.equal(memNew.title, "新回忆");

  // gachaCategories update allowed
  assert.equal(afterA.gachaCategories[0].items.length, 2);

  // Own mood allowed, partner mood blocked
  assert.equal(afterA.moods.A.id, "excited");
  assert.equal(afterA.moods.B.id, "love");

  // New coupon forced to pending, createdBy="A", used=false, scratched=false
  const newCp = afterA.coupons.find((c) => c.id === "cp-new-1");
  assert.equal(newCp.status, "pending");
  assert.equal(newCp.createdBy, "A");
  assert.equal(newCp.used, false);
  assert.equal(newCp.approvedBy, null);
  assert.equal(newCp.scratched, false);

  // Used coupon cannot be reset or deleted
  const usedCp = afterA.coupons.find((c) => c.id === "cp-already-used");
  assert.equal(usedCp.used, true);
  assert.equal(usedCp.deleted, false);

  // Step 2: Frontend A attempts self-approval -> ignored, stays pending
  const afterSelfApprove = mergeRoomState(
    afterA,
    {
      coupons: [
        { ...newCp, status: "active", approvedBy: "A", used: true, updatedAt: 900 },
      ],
    },
    "love-nest",
    { actorRole: "A", enforceAcl: true }
  );
  const stillPending = afterSelfApprove.coupons.find((c) => c.id === "cp-new-1");
  assert.equal(stillPending.status, "pending");
  assert.equal(stillPending.approvedBy, null);
  assert.equal(stillPending.used, false);

  // Step 3: Frontend B approves -> becomes active
  const afterBApprove = mergeRoomState(
    afterSelfApprove,
    {
      coupons: [
        { ...stillPending, status: "active", approvedBy: "B", approvedAt: 1000, updatedAt: 1000 },
      ],
    },
    "love-nest",
    { actorRole: "B", enforceAcl: true }
  );
  const activeCp = afterBApprove.coupons.find((c) => c.id === "cp-new-1");
  assert.equal(activeCp.status, "active");
  assert.equal(activeCp.approvedBy, "B");
  assert.equal(activeCp.used, false);

  // Step 4: Now active coupon (and legacy coupon without status) can be redeemed
  const afterRedeem = mergeRoomState(
    afterBApprove,
    {
      coupons: [
        { ...activeCp, scratched: true, used: true, usedBy: "A", usedAt: 1100, updatedAt: 1100 },
        { id: "cp-legacy", used: true, usedBy: "B", usedAt: 1100, updatedAt: 1100 },
      ],
    },
    "love-nest",
    { actorRole: "A", enforceAcl: true }
  );
  const redeemedCp = afterRedeem.coupons.find((c) => c.id === "cp-new-1");
  const redeemedLegacy = afterRedeem.coupons.find((c) => c.id === "cp-legacy");
  assert.equal(redeemedCp.used, true);
  assert.equal(redeemedCp.scratched, true);
  assert.equal(redeemedLegacy.used, true);

  // Rejected coupon cannot be redeemed
  const pendingForReject = mergeCouponsWithPolicy(
    [],
    [{ id: "cp-rej", title: "婉拒测试", createdAt: 100, updatedAt: 100 }],
    { actorRole: "A", enforceAcl: true }
  );
  const rejectedList = mergeCouponsWithPolicy(
    pendingForReject,
    [{ ...pendingForReject[0], status: "rejected", rejectedBy: "B", updatedAt: 200 }],
    { actorRole: "B", enforceAcl: true }
  );
  assert.equal(rejectedList[0].status, "rejected");
  const afterTryRedeemRejected = mergeCouponsWithPolicy(
    rejectedList,
    [{ ...rejectedList[0], status: "active", used: true, updatedAt: 300 }],
    { actorRole: "A", enforceAcl: true }
  );
  assert.equal(afterTryRedeemRejected[0].status, "rejected");
  assert.equal(afterTryRedeemRejected[0].used, false);
});

test("partner mood lock applies unconditionally even when enforceAcl is false, and legacy rooms default to enforceAcl: true", () => {
  const openRoom = {
    ...createEmptyRoomState("open-nest", { dogA: "小白", dogB: "小金毛", startDate: "2026-01-01" }),
    adminConfig: normalizeAdminConfig({ allowFrontendEdit: true }),
    moods: {
      A: { id: "happy", label: "开心", updatedAt: 100 },
      B: { id: "love", label: "贴贴", updatedAt: 100 },
    },
  };

  // Even with enforceAcl: false, actorRole "A" cannot overwrite moods.B
  const afterAOpen = mergeRoomState(
    openRoom,
    {
      profile: { dogA: "新小白", dogB: "小金毛", startDate: "2026-01-01", updatedAt: openRoom.profile.updatedAt + 100 },
      moods: {
        A: { id: "excited", label: "超开心", updatedAt: 500 },
        B: { id: "sad", label: "被A改了", updatedAt: 500 },
      },
    },
    "open-nest",
    { actorRole: "A", enforceAcl: false }
  );
  assert.equal(afterAOpen.profile.dogA, "新小白");
  assert.equal(afterAOpen.moods.A.id, "excited");
  assert.equal(afterAOpen.moods.B.id, "love");

  // Symmetrically, actorRole "B" cannot overwrite moods.A even when enforceAcl: false
  const afterBOpen = mergeRoomState(
    openRoom,
    {
      moods: {
        A: { id: "sad", label: "被B改了", updatedAt: 600 },
        B: { id: "excited", label: "B很开心", updatedAt: 600 },
      },
    },
    "open-nest",
    { actorRole: "B", enforceAcl: false }
  );
  assert.equal(afterBOpen.moods.A.id, "happy");
  assert.equal(afterBOpen.moods.B.id, "excited");

  // Legacy v3 room missing adminConfig defaults to enforceAcl: true when opts.enforceAcl is omitted
  const legacyRoom = {
    roomId: "legacy-v3",
    version: 3,
    profile: { dogA: "旧小白", dogB: "旧金毛", startDate: "2025-01-01", updatedAt: 100 },
    memories: [{ id: "m_old", title: "旧记忆", deleted: false, createdAt: 100, updatedAt: 100 }],
    anniversaries: [{ id: "a_old", title: "旧纪念日", date: "2026-01-01", deleted: false, createdAt: 100, updatedAt: 100 }],
  };
  const afterLegacy = mergeRoomState(
    legacyRoom,
    {
      profile: { dogA: "越权改名", dogB: "旧金毛", startDate: "2020-01-01", updatedAt: 999 },
      memories: [{ id: "m_old", title: "旧记忆", deleted: true, createdAt: 100, updatedAt: 999 }],
      anniversaries: [{ id: "a_old", title: "旧纪念日", date: "2026-01-01", deleted: true, createdAt: 100, updatedAt: 999 }],
    },
    "legacy-v3",
    { actorRole: "A" }
  );
  assert.equal(afterLegacy.profile.dogA, "旧小白");
  assert.equal(afterLegacy.memories[0].deleted, false);
  assert.equal(afterLegacy.anniversaries[0].deleted, false);

  // Creating a brand-new room (existing === null) still allows writing initial profile
  const brandNew = mergeRoomState(
    null,
    {
      profile: { dogA: "初见白", dogB: "初见金", startDate: "2026-06-01", updatedAt: 100 },
    },
    "brand-new"
  );
  assert.equal(brandNew.profile.dogA, "初见白");
});

test("mergeCheckinDays preserves makeupCost on new makeups and leaves historical undefined", () => {
  const existingDays = {
    "2026-12-01": {
      date: "2026-12-01",
      dogSlug: "snuggle",
      isMakeup: true,
      unlockedAt: 1000,
      signedA: 1000,
      signedB: 0,
      updatedAt: 1000,
    },
  };
  const incomingDays = {
    "2026-12-01": {
      date: "2026-12-01",
      dogSlug: "snuggle",
      isMakeup: true,
      unlockedAt: 1000,
      signedA: 1000,
      signedB: 2000,
      noteB: "补签也盖章",
      updatedAt: 2000,
    },
    "2026-12-02": {
      date: "2026-12-02",
      dogSlug: "lucky",
      isMakeup: true,
      unlockedAt: 3000,
      signedA: 3000,
      updatedAt: 3000,
    },
    "2026-12-03": {
      date: "2026-12-03",
      dogSlug: "hold-rose",
      isMakeup: true,
      makeupCost: 1,
      unlockedAt: 4000,
      signedA: 4000,
      updatedAt: 4000,
    },
  };

  const merged = mergeCheckinDays(existingDays, incomingDays, 2);
  assert.equal(merged["2026-12-01"].makeupCost, undefined);
  assert.equal(merged["2026-12-01"].signedB, 2000);
  assert.equal(merged["2026-12-02"].makeupCost, 2);
  assert.equal(merged["2026-12-03"].makeupCost, 1);
});

test("applyAdminSectionPatch preserves untouched sections, increments adminEpoch, validates adminConfig, and grants full coupon authority", async () => {
  const existing = {
    ...createEmptyRoomState("love-nest"),
    adminEpoch: Date.now() + 10_000,
    checkin: {
      days: {
        "2026-12-13": { date: "2026-12-13", dogSlug: "snuggle", unlockedAt: 100, signedA: 100, updatedAt: 100 },
      },
    },
    memories: [
      { id: "mem_concurrent", title: "伴侣刚发的回忆", deleted: false, createdAt: 200, updatedAt: 200 },
    ],
    coupons: [
      { id: "cp-used", title: "奶茶券", status: "active", used: true, usedAt: 300, usedBy: "A", createdAt: 100, updatedAt: 300 },
    ],
  };

  const afterCfg = await applyAdminSectionPatch(
    existing,
    "adminConfig",
    {
      boneOffset: 5,
      makeupBoneCost: 2,
      dailyOverrides: {
        "2026-12-20": { dogSlug: "hold-rose", customQuote: "浪漫玫瑰" },
        "not-a-date": { dogSlug: "lucky" },
      },
      nextGachaOverride: {
        food: { text: "火锅", once: true },
        empty: { text: "   " },
      },
    },
    "love-nest"
  );

  assert.equal(afterCfg.adminConfig.boneOffset, 5);
  assert.equal(afterCfg.adminConfig.makeupBoneCost, 2);
  assert.deepEqual(Object.keys(afterCfg.adminConfig.dailyOverrides), ["2026-12-20"]);
  assert.deepEqual(Object.keys(afterCfg.adminConfig.nextGachaOverride), ["food"]);
  assert.equal(afterCfg.memories.length, 1);
  assert.equal(afterCfg.memories[0].id, "mem_concurrent");
  assert.equal(afterCfg.checkin.days["2026-12-13"].dogSlug, "snuggle");
  assert.ok(afterCfg.adminEpoch > existing.adminEpoch);

  // Reject invalid adminConfig values
  await assert.rejects(
    () => applyAdminSectionPatch(afterCfg, "adminConfig", { boneOffset: 1.5 }, "love-nest"),
    /boneOffset/i
  );
  await assert.rejects(
    () => applyAdminSectionPatch(afterCfg, "adminConfig", { makeupBoneCost: 25 }, "love-nest"),
    /makeupBoneCost/i
  );

  // Admin coupons patch: issue active coupon directly & reset used coupon to unused
  const afterCoupons = await applyAdminSectionPatch(
    afterCfg,
    "coupons",
    {
      coupons: [
        { id: "cp-used", title: "奶茶券", status: "active", used: false, createdAt: 100, updatedAt: 400 },
        { id: "cp-admin-new", title: "管理员直发券", status: "active", from: "A", used: false, createdAt: 500, updatedAt: 500 },
      ],
    },
    "love-nest"
  );
  assert.ok(afterCoupons.adminEpoch > afterCfg.adminEpoch);
  const resetCp = afterCoupons.coupons.find((c) => c.id === "cp-used");
  const directCp = afterCoupons.coupons.find((c) => c.id === "cp-admin-new");
  assert.equal(resetCp.used, false);
  assert.equal(resetCp.usedAt, null);
  assert.equal(directCp.status, "active");

  // Security section sets PIN & notifySecrets, replace preserves them
  const afterSec = await applyAdminSectionPatch(
    afterCoupons,
    "security",
    {
      pinAction: { action: "set", newPin: "5200" },
      notifyUpdate: { role: "A", provider: "pushplus", token: "my_secret_token_99" },
    },
    "love-nest"
  );
  assert.equal(await checkPinAuth(afterSec, "love-nest", "5200"), true);
  assert.equal(afterSec.notifySecrets.A.provider, "pushplus");

  const afterReplace = await applyAdminSectionPatch(
    afterSec,
    "replace",
    {
      profile: { dogA: "新小白", dogB: "新金毛", startDate: "2026-03-01", updatedAt: 900 },
      memories: [],
    },
    "love-nest"
  );
  assert.equal(afterReplace.profile.dogA, "新小白");
  assert.equal(afterReplace.pinHash, afterSec.pinHash);
  assert.equal(afterReplace.notifySecrets.A.token, "my_secret_token_99");

  // Cover remaining admin sections: profile, checkin, gacha, checklist, memories, inbox, security clear, invalid section
  const afterProfile = await applyAdminSectionPatch(
    afterReplace,
    "profile",
    {
      dogA: "奶糖",
      dogB: "布丁",
      startDate: "2025-05-20",
      anniversaries: [{ id: "anniv_custom", title: "求婚纪念", date: "2026-05-20", yearly: true }],
    },
    "love-nest"
  );
  assert.equal(afterProfile.profile.dogA, "奶糖");
  assert.equal(afterProfile.profile.dogB, "布丁");
  assert.equal(afterProfile.anniversaries.length, 1);

  const afterCheckin = await applyAdminSectionPatch(
    afterProfile,
    "checkin",
    {
      days: {
        "2026-12-15": { dogSlug: "lucky", isMakeup: false, signedA: 100 },
        "bad-key": { dogSlug: "ignored" },
      },
    },
    "love-nest"
  );
  assert.deepEqual(Object.keys(afterCheckin.checkin.days), ["2026-12-15"]);

  const afterGacha = await applyAdminSectionPatch(
    afterCheckin,
    "gacha",
    {
      gachaCategories: [{ id: "custom", name: "自定义池", items: [{ id: "i1", text: "看海", weight: 3 }] }],
      lastGacha: { poolId: "custom", text: "看海", ts: 1234 },
    },
    "love-nest"
  );
  assert.equal(afterGacha.gachaCategories.length, 1);
  assert.equal(afterGacha.lastGacha.text, "看海");

  const afterChecklist = await applyAdminSectionPatch(
    afterGacha,
    "checklist",
    {
      checklist: { t01: { done: true, updatedAt: 500 } },
      customTasks: [{ id: "ct1", cat: "custom", text: "一起看极光" }],
    },
    "love-nest"
  );
  assert.equal(afterChecklist.checklist.t01.done, true);
  assert.equal(afterChecklist.customTasks.length, 1);

  const afterMemories = await applyAdminSectionPatch(
    afterChecklist,
    "memories",
    { memories: [{ id: "m_admin", title: "后台编辑", detail: "ok", createdAt: 10, updatedAt: 10 }] },
    "love-nest"
  );
  assert.equal(afterMemories.memories.length, 1);

  const afterInbox = await applyAdminSectionPatch(
    afterMemories,
    "inbox",
    { inbox: [{ id: "in1", text: "贴贴", createdAt: 10 }], lastSignal: null },
    "love-nest"
  );
  assert.equal(afterInbox.inbox.length, 1);
  assert.equal(afterInbox.lastSignal, null);

  const afterClearSec = await applyAdminSectionPatch(
    afterInbox,
    "security",
    {
      pinAction: { action: "clear" },
      notifyUpdate: { role: "A", provider: "none", token: "" },
    },
    "love-nest"
  );
  assert.equal(afterClearSec.pinHash, "");
  assert.equal(afterClearSec.notifySecrets.A, null);

  await assert.rejects(
    () => applyAdminSectionPatch(afterClearSec, "unknownSection", {}, "love-nest"),
    /Unsupported admin section/
  );
});

test("extractMediaIdsFromRoom and findOrphanedMediaIds detect unreferenced media accurately", () => {
  const imgOnlyMem = "img_11111111111111111111111111111111";
  const imgShared = "img_22222222222222222222222222222222";
  const audOnlyMem = "aud_33333333333333333333333333333333";

  const prevDoc = {
    memories: [
      {
        id: "m1",
        photoUrl: `/api/media?room=love&id=${imgOnlyMem}`,
        audioUrl: `/api/media?room=love&id=${audOnlyMem}`,
        deleted: false,
      },
      {
        id: "m2",
        photoUrl: `/api/media?room=love&id=${imgShared}`,
        deleted: false,
      },
    ],
    checklist: {
      t01: { done: true, photoUrl: `/api/media?room=love&id=${imgShared}` },
    },
  };

  assert.deepEqual(extractMediaIdsFromRoom(prevDoc).sort(), [audOnlyMem, imgOnlyMem, imgShared].sort());

  // Remove m1 (unshared) and m2 (still referenced by checklist.t01)
  const nextDoc = {
    memories: [],
    checklist: {
      t01: { done: true, photoUrl: `/api/media?room=love&id=${imgShared}` },
    },
  };

  const orphaned = findOrphanedMediaIds(prevDoc, nextDoc);
  assert.deepEqual(orphaned.sort(), [audOnlyMem, imgOnlyMem].sort());
  assert.equal(orphaned.includes(imgShared), false);

  // Soft-deleting m1 also marks its media as orphaned
  const softDeletedDoc = {
    memories: [
      { ...prevDoc.memories[0], deleted: true },
      prevDoc.memories[1],
    ],
    checklist: prevDoc.checklist,
  };
  assert.deepEqual(findOrphanedMediaIds(prevDoc, softDeletedDoc).sort(), [audOnlyMem, imgOnlyMem].sort());
});

test("dispatchExternalPush handles unconfigured and unknown providers", async () => {
  assert.deepEqual(
    await dispatchExternalPush(null, { title: "hi", content: "msg", linkUrl: "https://example.com" }),
    { sent: false, reason: "not_configured" }
  );
  assert.deepEqual(
    await dispatchExternalPush({ provider: "unknown", token: "abc" }, { title: "hi", content: "msg", linkUrl: "https://example.com" }),
    { sent: false, reason: "unknown_provider" }
  );
});

test("inbox ACL protection, clock-skew coupon transitions, starter coupons, checkin unlockedAt, and input hardenings", async () => {
  // 4. createEmptyRoomState seeds 6 active starter coupons that stay active on first frontend sync
  const freshRoom = createEmptyRoomState("starter-room");
  assert.equal(freshRoom.coupons.length, 6);
  for (const cp of freshRoom.coupons) {
    assert.equal(cp.status, "active");
    assert.equal(cp.createdBy, cp.from);
  }
  const afterInitialSync = mergeRoomState(
    freshRoom,
    { coupons: freshRoom.coupons.map((c) => ({ ...c })) },
    "starter-room",
    { actorRole: "A", enforceAcl: true }
  );
  assert.equal(afterInitialSync.coupons.length, 6);
  assert.ok(afterInitialSync.coupons.every((c) => c.status === "active"));

  const emptyCouponsRoom = createEmptyRoomState("empty-cp-room", {}, { emptyCoupons: true });
  assert.equal(emptyCouponsRoom.coupons.length, 0);

  // 1. Inbox ACL protection: blocks deletion & content overwrite, allows monotonic readByA/readByB
  const roomWithInbox = {
    ...freshRoom,
    inbox: [
      { id: "msg_1", text: "想你啦", readByA: true, readByB: false, deleted: false, createdAt: 100, updatedAt: 100 },
    ],
  };
  const afterInboxAcl = mergeRoomState(
    roomWithInbox,
    {
      inbox: [
        { id: "msg_1", text: "被篡改了", readByA: false, readByB: true, deleted: true, createdAt: 100, updatedAt: 9999 },
        { id: "msg_deleted_new", text: "幽灵删除", deleted: true, createdAt: 200, updatedAt: 200 },
        { id: "msg_2", text: "新消息", readByA: true, readByB: false, deleted: false, createdAt: 300, updatedAt: 300 },
      ],
    },
    "starter-room",
    { actorRole: "B", enforceAcl: true }
  );
  const msg1 = afterInboxAcl.inbox.find((m) => m.id === "msg_1");
  assert.equal(msg1.text, "想你啦");
  assert.equal(msg1.deleted, false);
  assert.equal(msg1.readByA, true);
  assert.equal(msg1.readByB, true);
  assert.equal(afterInboxAcl.inbox.find((m) => m.id === "msg_deleted_new"), undefined);
  assert.equal(afterInboxAcl.inbox.find((m) => m.id === "msg_2").text, "新消息");

  // 3. Phone clock skew: partner B's clock behind A's clock still succeeds on monotonic coupon transitions
  const futureTs = Date.now() + 600_000;
  const skewedPending = mergeCouponsWithPolicy(
    [],
    [{ id: "cp-skew", title: "时差券", isScratch: true, createdAt: futureTs, updatedAt: futureTs }],
    { actorRole: "A", enforceAcl: true }
  );
  // B approves with an older timestamp (clock skew behind A)
  const skewedApproved = mergeCouponsWithPolicy(
    skewedPending,
    [{ ...skewedPending[0], status: "active", approvedBy: "B", updatedAt: 1000 }],
    { actorRole: "B", enforceAcl: true }
  );
  assert.equal(skewedApproved[0].status, "active");
  assert.equal(skewedApproved[0].approvedBy, "B");
  assert.ok(skewedApproved[0].updatedAt >= futureTs);

  // Scratch & redeem with older timestamp still succeed
  const skewedScratched = mergeCouponsWithPolicy(
    skewedApproved,
    [{ ...skewedApproved[0], scratched: true, updatedAt: 1001 }],
    { actorRole: "B", enforceAcl: true }
  );
  assert.equal(skewedScratched[0].scratched, true);

  const skewedRedeemed = mergeCouponsWithPolicy(
    skewedScratched,
    [{ ...skewedScratched[0], used: true, updatedAt: 1002 }],
    { actorRole: "B", enforceAcl: true }
  );
  assert.equal(skewedRedeemed[0].used, true);

  // Reject with older timestamp also succeeds
  const skewedRejectPending = mergeCouponsWithPolicy(
    [],
    [{ id: "cp-skew-rej", title: "时差婉拒券", createdAt: futureTs, updatedAt: futureTs }],
    { actorRole: "A", enforceAcl: true }
  );
  const skewedRejected = mergeCouponsWithPolicy(
    skewedRejectPending,
    [{ ...skewedRejectPending[0], status: "rejected", rejectedBy: "B", updatedAt: 500 }],
    { actorRole: "B", enforceAcl: true }
  );
  assert.equal(skewedRejected[0].status, "rejected");

  // 2. Admin checkin patch defaults unlockedAt & mergeCheckinDays guards non-plain-object values
  const afterAdminCheckin = await applyAdminSectionPatch(
    freshRoom,
    "checkin",
    { days: { "2026-12-18": { dogSlug: "lucky", signedA: 0 } } },
    "starter-room"
  );
  assert.ok(afterAdminCheckin.checkin.days["2026-12-18"].unlockedAt > 0);

  const guardedDays = mergeCheckinDays(
    { "2026-12-18": "corrupted", "2026-12-19": { date: "2026-12-19", dogSlug: "snuggle", unlockedAt: 10 } },
    { "2026-12-18": { date: "2026-12-18", dogSlug: "lucky", unlockedAt: 20 }, "2026-12-19": null },
    3
  );
  assert.equal(guardedDays["2026-12-18"].dogSlug, "lucky");
  assert.equal(guardedDays["2026-12-19"].dogSlug, "snuggle");

  // 5. Prototype pollution keys skipped in checklist & nextGachaOverride
  const polluted = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"t01":{"done":true,"updatedAt":10}}');
  const safeMerged = mergeRoomState(
    freshRoom,
    { checklist: polluted },
    "starter-room",
    { actorRole: "A", enforceAcl: true }
  );
  assert.equal(Object.prototype.hasOwnProperty.call(safeMerged.checklist, "__proto__"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safeMerged.checklist, "constructor"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safeMerged.checklist, "prototype"), false);
  assert.equal(safeMerged.checklist.t01.done, true);

  const pollutedOverride = JSON.parse('{"__proto__":{"text":"x"},"constructor":{"text":"y"},"food":{"text":"火锅","once":true}}');
  const normCfg = normalizeAdminConfig({ nextGachaOverride: pollutedOverride, makeupBoneCost: "   " });
  assert.deepEqual(Object.keys(normCfg.nextGachaOverride), ["food"]);
  assert.equal(normCfg.makeupBoneCost, 3);

  // 6. Admin coupons patch clears stale rejectedBy/approvedBy fields on status transitions
  const afterStatusClean = await applyAdminSectionPatch(
    freshRoom,
    "coupons",
    {
      coupons: [
        { id: "c1", status: "active", approvedBy: "B", approvedAt: 100, rejectedBy: "B", rejectedAt: 50 },
        { id: "c2", status: "pending", approvedBy: "B", approvedAt: 100, rejectedBy: "A", rejectedAt: 50 },
        { id: "c3", status: "rejected", approvedBy: "B", approvedAt: 100, rejectedBy: "B", rejectedAt: 200 },
      ],
    },
    "starter-room"
  );
  assert.equal(afterStatusClean.coupons[0].rejectedBy, null);
  assert.equal(afterStatusClean.coupons[0].rejectedAt, null);
  assert.equal(afterStatusClean.coupons[0].approvedBy, "B");
  assert.equal(afterStatusClean.coupons[1].approvedBy, null);
  assert.equal(afterStatusClean.coupons[1].rejectedBy, null);
  assert.equal(afterStatusClean.coupons[2].approvedBy, null);
  assert.equal(afterStatusClean.coupons[2].rejectedBy, "B");

  // 7. Whitespace-only strings rejected by validateStrictInt
  await assert.rejects(
    () => applyAdminSectionPatch(freshRoom, "adminConfig", { boneOffset: "   " }, "starter-room"),
    /boneOffset/i
  );
  await assert.rejects(
    () => applyAdminSectionPatch(freshRoom, "adminConfig", { makeupBoneCost: "  " }, "starter-room"),
    /makeupBoneCost/i
  );

  // 8. Legacy '/' brand-new room creation preserves default starter coupons as active (not pending)
  const legacyNew = mergeRoomState(
    null,
    {
      coupons: [
        { id: "cp-massage", title: "肩颈按摩 20 分钟券", from: "A", used: false },
        { id: "cp-milktea", title: "全糖去冰奶茶召唤券", from: "B", used: false },
        { id: "cp-custom-new", title: "自定义新券", from: "A", status: "active", used: true },
      ],
    },
    "legacy-new-room",
    { actorRole: "A", enforceAcl: false }
  );
  const stA = legacyNew.coupons.find((c) => c.id === "cp-massage");
  const stB = legacyNew.coupons.find((c) => c.id === "cp-milktea");
  const customNew = legacyNew.coupons.find((c) => c.id === "cp-custom-new");
  assert.equal(stA.status, "active");
  assert.equal(stA.createdBy, "A");
  assert.equal(stB.status, "active");
  assert.equal(stB.createdBy, "B");
  assert.equal(customNew.status, "pending");
  assert.equal(customNew.used, false);
});
