import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import worker from "../cloudflare/worker.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const REAL_PUBLIC_DIR = path.join(REPO_ROOT, "public");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(baseUrl, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/room?room=probe-room`);
      if (res.status > 0) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`dev-server did not become ready at ${baseUrl}`);
}

function extractCookiePair(setCookieHeader, name = "linedog_admin") {
  if (!setCookieHeader) return "";
  const m = String(setCookieHeader).match(new RegExp(`${name}=([^;]+)`));
  return m ? `${name}=${m[1]}` : "";
}

let tempDir = "";
let tempDataDir = "";
let tempPublicDir = "";
let serverProc = null;
let baseUrl = "";
let adminCookie = "";
let adminBearer = "";

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "linedog-api-test-"));
  tempDataDir = path.join(tempDir, "data");
  fs.mkdirSync(tempDataDir, { recursive: true });

  // Use real public/ if admin.html already exists; otherwise create isolated test public dir
  // with real index.html + minimal admin.html shell so Task 2 can verify /admin/:room routing
  // before Task 4 creates public/admin.html.
  const env = {
    ...process.env,
    LINEDOG_DATA_DIR: tempDataDir,
  };
  if (!fs.existsSync(path.join(REAL_PUBLIC_DIR, "admin.html"))) {
    tempPublicDir = path.join(tempDir, "public");
    fs.mkdirSync(tempPublicDir, { recursive: true });
    fs.copyFileSync(path.join(REAL_PUBLIC_DIR, "index.html"), path.join(tempPublicDir, "index.html"));
    fs.writeFileSync(
      path.join(tempPublicDir, "admin.html"),
      "<!doctype html><html><head><title>线条小狗恋爱后台</title></head><body>Admin Console</body></html>",
      "utf8"
    );
    env.LINEDOG_PUBLIC_DIR = tempPublicDir;
  }

  const port = await getFreePort();
  env.PORT = String(port);
  baseUrl = `http://127.0.0.1:${port}`;

  serverProc = spawn(process.execPath, [path.join(REPO_ROOT, "dev-server.mjs")], {
    cwd: REPO_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderrBuf = "";
  serverProc.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString();
  });

  try {
    await waitForServer(baseUrl);
  } catch (err) {
    throw new Error(`${err.message}\nstderr: ${stderrBuf}`);
  }
});

after(async () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
    await new Promise((r) => serverProc.once("exit", r));
  }
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("1. unauthenticated admin requests return 401 and initial status is uninitialized", async () => {
  const roomsRes = await fetch(`${baseUrl}/api/admin/rooms`);
  assert.equal(roomsRes.status, 401);

  const roomRes = await fetch(`${baseUrl}/api/admin/room?room=love-test`);
  assert.equal(roomRes.status, 401);

  const forgedCookieRes = await fetch(`${baseUrl}/api/admin/rooms`, {
    headers: { Cookie: "linedog_admin=forged.token" },
  });
  assert.equal(forgedCookieRes.status, 401);

  const forgedBearerRes = await fetch(`${baseUrl}/api/admin/rooms`, {
    headers: { Authorization: "Bearer forged.token" },
  });
  assert.equal(forgedBearerRes.status, 401);

  const statusRes = await fetch(`${baseUrl}/api/admin/status`);
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.ok, true);
  assert.equal(statusJson.initialized, false);
  assert.equal(statusJson.authenticated, false);
});

test("2. admin setup, duplicate setup 403, login, logout and password rotation", async () => {
  // Invalid short password -> 400
  const badSetup = await fetch(`${baseUrl}/api/admin/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "123" }),
  });
  assert.equal(badSetup.status, 400);

  // Valid setup -> 200 + Set-Cookie
  const setupRes = await fetch(`${baseUrl}/api/admin/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin123456" }),
  });
  assert.equal(setupRes.status, 200);
  const setCookie = setupRes.headers.get("set-cookie") || "";
  assert.match(setCookie, /linedog_admin=[^;]+/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const setupJson = await setupRes.json();
  assert.equal(setupJson.ok, true);
  assert.equal(setupJson.initialized, true);
  assert.equal(setupJson.authenticated, true);

  adminCookie = extractCookiePair(setCookie);
  adminBearer = setupJson.token || "";
  assert.ok(adminCookie.startsWith("linedog_admin="));

  // Authenticated status check
  const stRes = await fetch(`${baseUrl}/api/admin/status`, {
    headers: { Cookie: adminCookie },
  });
  const stJson = await stRes.json();
  assert.equal(stJson.initialized, true);
  assert.equal(stJson.authenticated, true);

  // Duplicate setup -> 403
  const dupRes = await fetch(`${baseUrl}/api/admin/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "anotherpassword" }),
  });
  assert.equal(dupRes.status, 403);

  // Wrong login -> 401
  const badLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "wrongpassword" }),
  });
  assert.equal(badLogin.status, 401);

  // Logout clears cookie
  const logoutRes = await fetch(`${baseUrl}/api/admin/logout`, { method: "POST" });
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get("set-cookie") || "", /Max-Age=0/i);

  // Login works
  const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin123456" }),
  });
  assert.equal(loginRes.status, 200);
  const loginJson = await loginRes.json();
  adminCookie = extractCookiePair(loginRes.headers.get("set-cookie"));
  adminBearer = loginJson.token || "";
  assert.ok(adminBearer.length > 10);

  // Change password rotates signing secret and invalidates old token
  const oldCookie = adminCookie;
  const badPwdChange = await fetch(`${baseUrl}/api/admin/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ oldPassword: "wrong", newPassword: "newadmin654321" }),
  });
  assert.equal(badPwdChange.status, 401);

  const pwdChange = await fetch(`${baseUrl}/api/admin/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ oldPassword: "admin123456", newPassword: "newadmin654321" }),
  });
  assert.equal(pwdChange.status, 200);
  const pwdJson = await pwdChange.json();
  adminCookie = extractCookiePair(pwdChange.headers.get("set-cookie"));
  adminBearer = pwdJson.token || "";

  // Old cookie should now be rejected
  const staleRes = await fetch(`${baseUrl}/api/admin/rooms`, {
    headers: { Cookie: oldCookie },
  });
  assert.equal(staleRes.status, 401);

  // New bearer token should succeed
  const okRes = await fetch(`${baseUrl}/api/admin/rooms`, {
    headers: { Authorization: `Bearer ${adminBearer}` },
  });
  assert.equal(okRes.status, 200);
});

test("3. admin creates love-test room and /a/:room, /b/:room, /admin/:room routes return 200 HTML", async () => {
  const createRes = await fetch(`${baseUrl}/api/admin/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      section: "create",
      data: { dogA: "小白宝", dogB: "金毛宝", startDate: "2026-02-14" },
    }),
  });
  assert.equal(createRes.status, 200);
  const createJson = await createRes.json();
  assert.equal(createJson.ok, true);
  assert.equal(createJson.roomId, "love-test");
  assert.equal(createJson.state.profile.dogA, "小白宝");
  assert.equal(createJson.state.coupons.length, 6);
  assert.ok(createJson.state.adminEpoch > 0);

  // Duplicate create returns 409
  const dupCreate = await fetch(`${baseUrl}/api/admin/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ section: "create" }),
  });
  assert.equal(dupCreate.status, 409);

  // Rooms list includes love-test
  const listRes = await fetch(`${baseUrl}/api/admin/rooms`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.ok, true);
  assert.ok(listJson.rooms.some((r) => r.roomId === "love-test" && r.dogA === "小白宝"));

  // HTML routes
  const resA = await fetch(`${baseUrl}/a/love-test`);
  assert.equal(resA.status, 200);
  const htmlA = await resA.text();
  assert.match(htmlA, /线条小狗恋爱日记/);

  const resB = await fetch(`${baseUrl}/b/love-test`);
  assert.equal(resB.status, 200);
  const htmlB = await resB.text();
  assert.match(htmlB, /线条小狗恋爱日记/);

  // Invalid roomId on /a/ redirects to /
  const resBad = await fetch(`${baseUrl}/a/bad!room`, { redirect: "manual" });
  assert.equal(resBad.status, 302);
  assert.equal(resBad.headers.get("location"), "/");

  // Admin routes return admin.html
  const resAdminRoot = await fetch(`${baseUrl}/admin`);
  assert.equal(resAdminRoot.status, 200);
  const htmlAdminRoot = await resAdminRoot.text();
  assert.match(htmlAdminRoot, /后台|Admin/i);

  const resAdminRoom = await fetch(`${baseUrl}/admin/love-test`);
  assert.equal(resAdminRoom.status, 200);
  const htmlAdminRoom = await resAdminRoom.text();
  assert.match(htmlAdminRoom, /后台|Admin/i);
});

test("4. locked frontend refuses to auto-create nonexistent room (404 notFound)", async () => {
  const getGhost = await fetch(`${baseUrl}/api/room?room=ghost-room`);
  assert.equal(getGhost.status, 200);
  const getGhostJson = await getGhost.json();
  assert.equal(getGhostJson.state, null);

  const postGhost = await fetch(`${baseUrl}/api/room?room=ghost-room`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lockedFrontend: true,
      actorRole: "A",
      state: { profile: { dogA: "幽灵", dogB: "小狗", startDate: "2026-01-01", updatedAt: Date.now() } },
    }),
  });
  assert.equal(postGhost.status, 404);
  const postGhostJson = await postGhost.json();
  assert.equal(postGhostJson.ok, false);
  assert.equal(postGhostJson.notFound, true);

  // Confirm room was NOT created
  const verifyGhost = await fetch(`${baseUrl}/api/room?room=ghost-room`);
  const verifyGhostJson = await verifyGhost.json();
  assert.equal(verifyGhostJson.state, null);
});

test("5. coupon partner-approval lifecycle and ACL protection on POST /api/room", async () => {
  const initRes = await fetch(`${baseUrl}/api/room?room=love-test`);
  const initJson = await initRes.json();
  const epoch = initJson.state.adminEpoch;

  const now = Date.now();
  // Role A tries to create coupon with spoofed status="active" & used=true, plus unauthorized pinAction
  const res1 = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "A",
      clientAdminEpoch: epoch,
      pinAction: { action: "set", newPin: "1234" },
      notifyUpdate: { role: "A", provider: "bark", token: "spoof-token" },
      state: {
        ...initJson.state,
        coupons: [
          ...initJson.state.coupons,
          {
            id: "cp-e2e-1",
            title: "一起去海边看日落",
            from: "A",
            status: "active",
            approvedBy: "A",
            used: true,
            isScratch: false,
            scratched: true,
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    }),
  });
  assert.equal(res1.status, 200);
  const json1 = await res1.json();
  assert.equal(json1.hasPin, false);
  assert.equal(json1.state.notifyStatus.A.configured, false);
  const cp1 = json1.state.coupons.find((c) => c.id === "cp-e2e-1");
  assert.equal(cp1.status, "pending");
  assert.equal(cp1.createdBy, "A");
  assert.equal(cp1.used, false);
  assert.equal(cp1.approvedBy, null);

  // Role A tries to self-approve and redeem -> blocked
  const res2 = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "A",
      clientAdminEpoch: epoch,
      state: {
        ...json1.state,
        coupons: json1.state.coupons.map((c) =>
          c.id === "cp-e2e-1" ? { ...c, status: "active", approvedBy: "A", used: true, updatedAt: now + 10 } : c
        ),
      },
    }),
  });
  assert.equal(res2.status, 200);
  const json2 = await res2.json();
  const cp2 = json2.state.coupons.find((c) => c.id === "cp-e2e-1");
  assert.equal(cp2.status, "pending");
  assert.equal(cp2.used, false);

  // Role B approves -> becomes active
  const res3 = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "B",
      clientAdminEpoch: epoch,
      state: {
        ...json2.state,
        coupons: json2.state.coupons.map((c) =>
          c.id === "cp-e2e-1" ? { ...c, status: "active", approvedBy: "B", updatedAt: now + 20 } : c
        ),
      },
    }),
  });
  assert.equal(res3.status, 200);
  const json3 = await res3.json();
  const cp3 = json3.state.coupons.find((c) => c.id === "cp-e2e-1");
  assert.equal(cp3.status, "active");
  assert.equal(cp3.approvedBy, "B");
  assert.equal(cp3.used, false);

  // Now Role A redeems -> used: true
  const res4 = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "A",
      clientAdminEpoch: epoch,
      state: {
        ...json3.state,
        coupons: json3.state.coupons.map((c) =>
          c.id === "cp-e2e-1" ? { ...c, used: true, updatedAt: now + 30 } : c
        ),
      },
    }),
  });
  assert.equal(res4.status, 200);
  const json4 = await res4.json();
  const cp4 = json4.state.coupons.find((c) => c.id === "cp-e2e-1");
  assert.equal(cp4.status, "active");
  assert.equal(cp4.used, true);
  assert.equal(cp4.usedBy, "A");
});

test("6. anti-spoiler dailyOverrides and nextGachaOverride stay hidden and resolve/consume cleanly", async () => {
  const adminSet = await fetch(`${baseUrl}/api/admin/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      section: "adminConfig",
      data: {
        dailyOverrides: {
          "2026-12-20": { dogSlug: "hold-rose", customQuote: "只给你的惊喜玫瑰" },
        },
        nextGachaOverride: {
          food: { text: "沸腾红油火锅 🍲", once: true },
        },
      },
    }),
  });
  assert.equal(adminSet.status, 200);
  const adminSetJson = await adminSet.json();
  assert.equal(adminSetJson.state.adminConfig.dailyOverrides["2026-12-20"].dogSlug, "hold-rose");
  assert.equal(adminSetJson.state.adminConfig.nextGachaOverride.food.text, "沸腾红油火锅 🍲");

  // GET /api/room MUST NOT leak dailyOverrides or nextGachaOverride
  const clientGet = await fetch(`${baseUrl}/api/room?room=love-test`);
  const clientJson = await clientGet.json();
  assert.equal("dailyOverrides" in clientJson.state.adminConfig, false);
  assert.equal("nextGachaOverride" in clientJson.state.adminConfig, false);

  // resolve_checkin_override returns the configured surprise dog without deleting prematurely
  const ovRes1 = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "resolve_checkin_override", date: "2026-12-20" }),
  });
  assert.equal(ovRes1.status, 200);
  const ovJson1 = await ovRes1.json();
  assert.deepEqual(ovJson1.override, { dogSlug: "hold-rose", customQuote: "只给你的惊喜玫瑰" });

  // Persisting checkin for 2026-12-20 auto-cleans dailyOverrides["2026-12-20"]
  const checkinPersist = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "A",
      clientAdminEpoch: clientJson.state.adminEpoch,
      state: {
        ...clientJson.state,
        checkin: {
          days: {
            "2026-12-20": {
              date: "2026-12-20",
              dogSlug: "hold-rose",
              customQuote: "只给你的惊喜玫瑰",
              isMakeup: false,
              unlockedAt: Date.now(),
              signedA: Date.now(),
              updatedAt: Date.now(),
            },
          },
        },
      },
    }),
  });
  assert.equal(checkinPersist.status, 200);

  const adminCheckAfter = await fetch(`${baseUrl}/api/admin/room?room=love-test`, {
    headers: { Cookie: adminCookie },
  });
  const adminCheckAfterJson = await adminCheckAfter.json();
  assert.equal(adminCheckAfterJson.state.adminConfig.dailyOverrides["2026-12-20"], undefined);

  // consume_gacha_override returns once then null
  const gacha1 = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "consume_gacha_override", poolId: "food" }),
  });
  assert.equal(gacha1.status, 200);
  const gachaJson1 = await gacha1.json();
  assert.deepEqual(gachaJson1.override, { text: "沸腾红油火锅 🍲" });

  const gacha2 = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "consume_gacha_override", poolId: "food" }),
  });
  assert.equal(gacha2.status, 200);
  const gachaJson2 = await gacha2.json();
  assert.equal(gachaJson2.override, null);

  // Prototype property names (toString / constructor) must return override: null without DB writes
  for (const protoKey of ["toString", "constructor"]) {
    const protoRes = await fetch(`${baseUrl}/api/room?room=love-test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "consume_gacha_override", poolId: protoKey }),
    });
    assert.equal(protoRes.status, 200);
    const protoJson = await protoRes.json();
    assert.equal(protoJson.ok, true);
    assert.equal(protoJson.override, null);
  }
});

test("7. admin section patch preserves concurrent partner memories and stale client gets 409", async () => {
  const curRes = await fetch(`${baseUrl}/api/room?room=love-test`);
  const curJson = await curRes.json();
  const staleEpoch = curJson.state.adminEpoch;

  // Partner adds a memory
  const memPush = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "B",
      clientAdminEpoch: staleEpoch,
      state: {
        ...curJson.state,
        memories: [
          {
            id: "mem-concurrent-1",
            title: "刚拍的晚霞",
            detail: "超美！",
            author: "B",
            deleted: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      },
    }),
  });
  assert.equal(memPush.status, 200);

  // Admin edits adminConfig.boneOffset = 10
  const adminPatch = await fetch(`${baseUrl}/api/admin/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      section: "adminConfig",
      data: { boneOffset: 10 },
    }),
  });
  assert.equal(adminPatch.status, 200);
  const adminPatchJson = await adminPatch.json();
  assert.equal(adminPatchJson.state.adminConfig.boneOffset, 10);
  assert.ok(adminPatchJson.state.adminEpoch > staleEpoch);
  assert.ok(adminPatchJson.state.memories.some((m) => m.id === "mem-concurrent-1"));

  // Stale client pushes with old clientAdminEpoch -> 409 conflict with latest state
  const stalePush = await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "A",
      clientAdminEpoch: staleEpoch,
      state: curJson.state,
    }),
  });
  assert.equal(stalePush.status, 409);
  const staleJson = await stalePush.json();
  assert.equal(staleJson.ok, false);
  assert.equal(staleJson.conflict, true);
  assert.equal(staleJson.state.adminConfig.boneOffset, 10);
  assert.equal(staleJson.state.adminEpoch, adminPatchJson.state.adminEpoch);
  assert.equal("dailyOverrides" in staleJson.state.adminConfig, false);
});

test("8. media upload, orphaned media cleanup on memory removal, and full purge on room delete", async () => {
  const sampleBytes = Buffer.alloc(64, 0xab);
  const sampleBase64 = sampleBytes.toString("base64");

  // Upload photo #1
  const up1 = await fetch(`${baseUrl}/api/media?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mimeType: "image/png", dataBase64: sampleBase64 }),
  });
  assert.equal(up1.status, 200);
  const up1Json = await up1.json();
  assert.equal(up1Json.ok, true);

  const get1 = await fetch(`${baseUrl}${up1Json.url}`);
  assert.equal(get1.status, 200);
  assert.equal(Buffer.from(await get1.arrayBuffer()).length, 64);

  // Attach photo #1 to a memory, then admin deletes memories -> photo #1 cleaned up
  const curRes = await fetch(`${baseUrl}/api/room?room=love-test`);
  const curJson = await curRes.json();
  await fetch(`${baseUrl}/api/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actorRole: "A",
      clientAdminEpoch: curJson.state.adminEpoch,
      state: {
        ...curJson.state,
        memories: [
          ...curJson.state.memories,
          {
            id: "mem-with-photo",
            title: "合照",
            photoUrl: up1Json.url,
            deleted: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      },
    }),
  });

  const delMemRes = await fetch(`${baseUrl}/api/admin/room?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ section: "memories", data: [] }),
  });
  assert.equal(delMemRes.status, 200);

  const get1After = await fetch(`${baseUrl}${up1Json.url}`);
  assert.equal(get1After.status, 404);

  // Upload photo #2, then DELETE entire room -> photo #2 purged too
  const up2 = await fetch(`${baseUrl}/api/media?room=love-test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mimeType: "image/png", dataBase64: sampleBase64 }),
  });
  assert.equal(up2.status, 200);
  const up2Json = await up2.json();
  assert.equal((await fetch(`${baseUrl}${up2Json.url}`)).status, 200);

  const delRoom = await fetch(`${baseUrl}/api/admin/room?room=love-test`, {
    method: "DELETE",
    headers: { Cookie: adminCookie },
  });
  assert.equal(delRoom.status, 200);
  const delRoomJson = await delRoom.json();
  assert.equal(delRoomJson.ok, true);
  assert.equal(delRoomJson.deleted, true);

  const get2After = await fetch(`${baseUrl}${up2Json.url}`);
  assert.equal(get2After.status, 404);

  const roomAfter = await fetch(`${baseUrl}/api/room?room=love-test`);
  const roomAfterJson = await roomAfter.json();
  assert.equal(roomAfterJson.state, null);

  // Oversized body (> 32_000 bytes) to /api/admin/login flushes clean 413 response
  const bigLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "x".repeat(40_000) }),
  });
  assert.equal(bigLoginRes.status, 413);
  const bigLoginJson = await bigLoginRes.json();
  assert.equal(bigLoginJson.ok, false);

  // section: "security" with data: null and top-level pinAction works cleanly
  await fetch(`${baseUrl}/api/admin/room?room=sec-null-room`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ section: "create" }),
  });
  const secSetRes = await fetch(`${baseUrl}/api/admin/room?room=sec-null-room`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      section: "security",
      data: null,
      pinAction: { action: "set", newPin: "7788" },
    }),
  });
  assert.equal(secSetRes.status, 200);
  const secSetJson = await secSetRes.json();
  assert.equal(secSetJson.hasPin, true);
  await fetch(`${baseUrl}/api/admin/room?room=sec-null-room`, {
    method: "DELETE",
    headers: { Cookie: adminCookie },
  });
});

test("9. cloudflare/worker.mjs direct parity: canonical ASSETS paths, atomic setup, Object.hasOwn, 413 cap & paginated KV purge", async () => {
  const roomsTable = new Map();
  let adminAuthTableCreated = false;
  const adminAuthTable = new Map();
  let simulateSetupRace = false;

  const mockDB = {
    prepare(sql) {
      let bindings = [];
      const stmt = {
        bind(...args) {
          bindings = args;
          return stmt;
        },
        async first() {
          if (/FROM admin_auth/i.test(sql)) {
            if (!adminAuthTableCreated) throw new Error("D1_ERROR: no such table: admin_auth");
            if (simulateSetupRace) return null;
            if (bindings.length > 0) return adminAuthTable.get(bindings[0]) || null;
            return adminAuthTable.values().next().value || null;
          }
          if (/SELECT data FROM rooms WHERE room_id/i.test(sql)) {
            const row = roomsTable.get(bindings[0]);
            return row ? { data: row.data } : null;
          }
          return null;
        },
        async all() {
          if (/FROM rooms ORDER BY updated_at DESC/i.test(sql)) {
            const results = Array.from(roomsTable.values()).sort((a, b) => b.updated_at - a.updated_at);
            return { results };
          }
          return { results: [] };
        },
        async run() {
          if (/CREATE TABLE IF NOT EXISTS admin_auth/i.test(sql)) {
            adminAuthTableCreated = true;
            return { success: true, meta: { changes: 0 } };
          }
          if (/INSERT OR IGNORE INTO admin_auth/i.test(sql)) {
            if (!adminAuthTableCreated) throw new Error("D1_ERROR: no such table: admin_auth");
            const [id, password_salt, password_hash, signing_secret, updated_at] = bindings;
            if (adminAuthTable.has(id)) {
              return { success: true, meta: { changes: 0 } };
            }
            adminAuthTable.set(id, { id, password_salt, password_hash, signing_secret, updated_at });
            return { success: true, meta: { changes: 1 } };
          }
          if (/INSERT INTO admin_auth/i.test(sql)) {
            if (!adminAuthTableCreated) throw new Error("D1_ERROR: no such table: admin_auth");
            const [id, password_salt, password_hash, signing_secret, updated_at] = bindings;
            adminAuthTable.set(id, { id, password_salt, password_hash, signing_secret, updated_at });
            return { success: true, meta: { changes: 1 } };
          }
          if (/INSERT INTO rooms/i.test(sql)) {
            const [room_id, data, updated_at] = bindings;
            roomsTable.set(room_id, { room_id, data, updated_at });
            return { success: true, meta: { changes: 1 } };
          }
          if (/DELETE FROM rooms WHERE room_id/i.test(sql)) {
            roomsTable.delete(bindings[0]);
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };

  // Paginated KV mock (page size = 1 to verify cursor pagination)
  const kvStore = new Map();
  const mockKV = {
    async put(key, value, opts = {}) {
      kvStore.set(key, { value, metadata: opts.metadata || {} });
    },
    async getWithMetadata(key) {
      const hit = kvStore.get(key);
      if (!hit) return { value: null, metadata: null };
      return { value: hit.value, metadata: hit.metadata };
    },
    async delete(key) {
      kvStore.delete(key);
    },
    async list({ prefix = "", cursor } = {}) {
      const matching = Array.from(kvStore.keys())
        .filter((k) => k.startsWith(prefix))
        .sort();
      const start = cursor ? Number(cursor) : 0;
      const slice = matching.slice(start, start + 1);
      const next = start + slice.length;
      const done = next >= matching.length;
      return {
        keys: slice.map((name) => ({ name })),
        list_complete: done,
        cursor: done ? undefined : String(next),
      };
    },
  };

  // Model real Cloudflare Static Assets default auto-trailing-slash behavior:
  // "/" -> 200 index.html, "/admin" -> 200 admin.html,
  // "/index.html" -> 307 Location: /, "/admin.html" -> 307 Location: /admin
  const mockAssets = {
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/") {
        return new Response("<html><title>线条小狗恋爱日记</title></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (u.pathname === "/admin") {
        return new Response("<html><title>线条小狗恋爱后台</title></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (u.pathname === "/index.html") {
        return new Response(null, { status: 307, headers: { Location: "/" } });
      }
      if (u.pathname === "/admin.html") {
        return new Response(null, { status: 307, headers: { Location: "/admin" } });
      }
      return new Response("Not found", { status: 404 });
    },
  };

  const env = { DB: mockDB, MEDIA_KV: mockKV, ASSETS: mockAssets };
  const callWorker = (pathAndQuery, init = {}) =>
    worker.fetch(new Request(`https://love.example.com${pathAndQuery}`, init), env, {});

  // Uninitialized status handles missing admin_auth table cleanly
  const s0 = await (await callWorker("/api/admin/status")).json();
  assert.deepEqual(s0, { ok: true, initialized: false, authenticated: false });

  // Oversized /api/admin/setup (> 32_000 bytes) returns 413
  const bigSetup = await callWorker("/api/admin/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "a".repeat(35_000) }),
  });
  assert.equal(bigSetup.status, 413);

  // Setup on HTTPS sets Secure + HttpOnly + SameSite=Strict cookie
  const setupRes = await callWorker("/api/admin/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "workerpass123" }),
  });
  assert.equal(setupRes.status, 200);
  const sc = setupRes.headers.get("set-cookie") || "";
  assert.match(sc, /;\s*Secure\b/i);
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Strict/i);
  const workerCookie = extractCookiePair(sc);

  // Duplicate setup -> 403 (normal fast check)
  const dupSetup = await callWorker("/api/admin/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "workerpass999" }),
  });
  assert.equal(dupSetup.status, 403);

  // Atomic INSERT OR IGNORE race protection: even if readAdminAuth saw null, INSERT OR IGNORE returns changes=0 -> 403
  simulateSetupRace = true;
  const raceSetup = await callWorker("/api/admin/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "attackerpass999" }),
  });
  simulateSetupRace = false;
  assert.equal(raceSetup.status, 403);

  // Oversized /api/admin/login and /api/admin/password return 413
  const bigLogin = await callWorker("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "b".repeat(35_000) }),
  });
  assert.equal(bigLogin.status, 413);

  const bigPwd = await callWorker("/api/admin/password", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: workerCookie },
    body: JSON.stringify({ oldPassword: "workerpass123", newPassword: "c".repeat(35_000) }),
  });
  assert.equal(bigPwd.status, 413);

  // Create room with PIN via security section
  const cr = await callWorker("/api/admin/room?room=cf-room", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: workerCookie },
    body: JSON.stringify({
      section: "create",
      data: { dogA: "云小白", dogB: "云金毛" },
      pinAction: { action: "set", newPin: "5200" },
    }),
  });
  assert.equal(cr.status, 200);
  const crJson = await cr.json();
  assert.equal(crJson.hasPin, true);

  // section: "security" with data: null and top-level pinAction clears/updates PIN properly
  const secNullClear = await callWorker("/api/admin/room?room=cf-room", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: workerCookie },
    body: JSON.stringify({
      section: "security",
      data: null,
      pinAction: { action: "set", newPin: "5200" },
    }),
  });
  assert.equal(secNullClear.status, 200);
  assert.equal((await secNullClear.json()).hasPin, true);

  // Override actions obey room PIN lock
  const noPinOv = await callWorker("/api/room?room=cf-room", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "resolve_checkin_override", date: "2026-12-25" }),
  });
  assert.equal(noPinOv.status, 401);

  // Object.hasOwn guard on consume_gacha_override in Worker: poolId "toString" returns null without mutating DB
  const beforeRow = roomsTable.get("cf-room")?.data;
  const protoOv = await callWorker("/api/room?room=cf-room", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-room-pin": "5200" },
    body: JSON.stringify({ action: "consume_gacha_override", poolId: "toString" }),
  });
  assert.equal(protoOv.status, 200);
  assert.equal((await protoOv.json()).override, null);
  assert.equal(roomsTable.get("cf-room")?.data, beforeRow);

  // HTML routes via env.ASSETS must hit canonical "/" and "/admin" (200, never 307 redirect loop!)
  const aRes = await callWorker("/a/cf-room");
  assert.equal(aRes.status, 200);
  assert.match(await aRes.text(), /线条小狗恋爱日记/);

  const bRes = await callWorker("/b/cf-room");
  assert.equal(bRes.status, 200);
  assert.match(await bRes.text(), /线条小狗恋爱日记/);

  const badARes = await callWorker("/a/bad!room");
  assert.equal(badARes.status, 302);
  assert.equal(badARes.headers.get("location"), "/");

  const adminRootRes = await callWorker("/admin");
  assert.equal(adminRootRes.status, 200);
  assert.match(adminRootRes.headers.get("cache-control") || "", /no-store/i);
  assert.match(await adminRootRes.text(), /线条小狗恋爱后台/);

  const adminRes = await callWorker("/admin/cf-room");
  assert.equal(adminRes.status, 200);
  assert.match(adminRes.headers.get("cache-control") || "", /no-store/i);
  assert.match(await adminRes.text(), /线条小狗恋爱后台/);

  // Dynamic PWA manifest returns locked start_url for /a/:room and /b/:room
  const mfB = await callWorker("/api/manifest?role=b&room=cf-room");
  assert.equal(mfB.status, 200);
  const mfBJson = await mfB.json();
  assert.equal(mfBJson.start_url, "/b/cf-room");
  assert.equal(mfBJson.scope, "/");

  // Upload 3 media files to verify multi-page KV.list pagination purge on room delete
  const sampleBase64 = Buffer.alloc(48, 0xcd).toString("base64");
  const uploadedIds = [];
  for (let i = 0; i < 3; i++) {
    const up = await callWorker("/api/media?room=cf-room", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-room-pin": "5200" },
      body: JSON.stringify({ mimeType: "image/png", dataBase64: sampleBase64 }),
    });
    assert.equal(up.status, 200);
    uploadedIds.push((await up.json()).mediaId);
  }
  assert.equal(kvStore.size, 3);

  const del = await callWorker("/api/admin/room?room=cf-room", {
    method: "DELETE",
    headers: { Cookie: workerCookie },
  });
  assert.equal(del.status, 200);
  const delJson = await del.json();
  assert.equal(delJson.deletedMediaCount, 3);
  assert.equal(kvStore.size, 0);

  // Locked frontend cannot revive deleted room
  const revive = await callWorker("/api/room?room=cf-room", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lockedFrontend: true, actorRole: "A", state: {} }),
  });
  assert.equal(revive.status, 404);
});
