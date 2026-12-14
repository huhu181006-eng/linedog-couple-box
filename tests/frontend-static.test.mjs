import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");

const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
const appJs = fs.readFileSync(path.join(PUBLIC_DIR, "app.js"), "utf8");
const swJs = fs.readFileSync(path.join(PUBLIC_DIR, "sw.js"), "utf8");
const stylesCss = fs.readFileSync(path.join(PUBLIC_DIR, "styles.css"), "utf8");

test("1. public/index.html includes <base href=\"/\">, #missingRoomModal, pending coupon tab, and root-relative icons/manifest", () => {
  assert.match(indexHtml, /<base\s+href="\/"\s*\/?>/i, "index.html must include <base href=\"/\">");
  assert.match(indexHtml, /id="missingRoomModal"/, "index.html must include #missingRoomModal");
  assert.match(indexHtml, /data-cfilter="pending"/, "index.html must include data-cfilter=\"pending\" tab");
  assert.match(indexHtml, /href="\/manifest\.webmanifest"/, "manifest link should be root-relative");
  assert.match(indexHtml, /href="\/icon-192\.png"/, "icon link should be root-relative");
  assert.match(indexHtml, /id="newAnnivBtn"/, "add anniversary button must remain present");
  assert.match(indexHtml, /id="newCouponBtn"/, "write new coupon button must remain present");
  assert.match(indexHtml, /class="inline-pool-box"/, "gacha workbench must remain present");
});

test("2. public/sw.js uses v4 cache name, root-relative SHELL_ASSETS, and skips /api/ and /admin paths", () => {
  assert.match(swJs, /linedog-love-v4\.0-cf/, "sw.js should bump CACHE_NAME to linedog-love-v4.0-cf");
  assert.doesNotMatch(swJs, /"\.\//, "SHELL_ASSETS in sw.js should use root-relative / paths instead of ./");
  assert.match(swJs, /url\.origin\s*!==\s*self\.location\.origin/, "sw.js must skip cross-origin requests");
  assert.match(swJs, /(?:url\.pathname|lowerPath)\.startsWith\("\/api\/"\)/, "sw.js must skip /api/ paths");
  assert.match(swJs, /(?:url\.pathname|lowerPath)\s*===\s*"\/admin"/, "sw.js must skip /admin path");
  assert.match(swJs, /(?:url\.pathname|lowerPath)\.startsWith\("\/admin\/"\)/, "sw.js must skip /admin/ paths");
  assert.match(swJs, /(?:url\.pathname|lowerPath)\.startsWith\("\/admin\."\)/, "sw.js must skip /admin.* asset paths");
});

test("3. public/app.js static DOM IDs all exist in index.html and required v4 contracts are implemented", () => {
  const htmlIds = new Set();
  for (const m of indexHtml.matchAll(/\bid="([^"]+)"/g)) {
    htmlIds.add(m[1]);
  }

  const dynamicIds = new Set(["clearStagedMediaBtn"]);
  const missingIds = [];
  for (const m of appJs.matchAll(/\$\(\s*["']([^"']+)["']\s*\)/g)) {
    const id = m[1];
    if (!dynamicIds.has(id) && !htmlIds.has(id)) {
      missingIds.push(id);
    }
  }
  assert.deepEqual(
    missingIds,
    [],
    `Found $("...") IDs in app.js missing from index.html: ${missingIds.join(", ")}`
  );

  // Required v4.0 locked route, anti-spoiler, sync conflict, and coupon approval contracts
  assert.match(appJs, /function\s+parseLockedRoute\b/, "app.js must define parseLockedRoute()");
  assert.match(appJs, /navigator\.serviceWorker\.register\(\s*["']\/sw\.js["']\s*\)/, "app.js must register /sw.js");
  assert.match(appJs, /resolve_checkin_override/, "app.js must call resolve_checkin_override");
  assert.match(appJs, /consume_gacha_override/, "app.js must call consume_gacha_override");
  assert.match(appJs, /clientAdminEpoch/, "app.js must send clientAdminEpoch");
  assert.match(appJs, /lockedFrontend/, "app.js must send lockedFrontend flag");
  assert.match(appJs, /actorRole/, "app.js must send actorRole");
  assert.match(appJs, /function\s+approveCoupon\b/, "app.js must implement approveCoupon()");
  assert.match(appJs, /function\s+rejectCoupon\b/, "app.js must implement rejectCoupon()");
  assert.match(appJs, /missingRoomModal/, "app.js must handle missingRoomModal");
  assert.match(appJs, /makeupCost/, "app.js must read/write makeupCost on makeup checkin records");
  assert.match(appJs, /boneOffset/, "app.js must apply adminConfig.boneOffset in calcBoneBalance()");
  assert.match(appJs, /res\.status\s*===\s*409/, "app.js must handle 409 Conflict responses");
  assert.match(
    appJs,
    /\$\("roomModalBtn"\)\.addEventListener\("click",\s*async\s*\(\)\s*=>\s*\{\s*if\s*\(isLockedFrontend\)/,
    "#roomModalBtn must gate on isLockedFrontend (never open roomModal on locked frontends)"
  );
  assert.match(appJs, /function\s+syncBeforeAuthoritativeAction\b/, "app.js must pre-sync before checkin/gacha override actions");
  assert.match(appJs, /\(pendingDirty\s*\|\|\s*pushInFlight\)\s*&&\s*remoteEpoch\s*<=\s*localAdminEpoch/, "pullCloudRoom must not clobber concurrent local mutations");
  assert.match(appJs, /getCouponStatus\(cp\)\s*===\s*"active"/, "calcBoneBalance must require active coupon status");
});

test("4. public/styles.css has balanced braces and includes locked-frontend, pure-mode, and pending coupon styles", () => {
  // Strip CSS comments before counting braces
  const stripped = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  for (const ch of stripped) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    assert.ok(depth >= 0, "styles.css has an unexpected closing brace }");
  }
  assert.equal(depth, 0, `styles.css has unbalanced braces (net depth=${depth})`);

  assert.match(stylesCss, /\.locked-frontend\b/, "styles.css must define .locked-frontend rules");
  assert.match(stylesCss, /\.pure-mode\b/, "styles.css must define .pure-mode rules");
  assert.match(stylesCss, /\.coupon-pending-bar\b/, "styles.css must style .coupon-pending-bar");
  assert.match(stylesCss, /\.coupon-card\.is-rejected\b/, "styles.css must style .coupon-card.is-rejected");

  // Ensure allowed features are NOT hidden by .locked-frontend / .pure-mode rules
  assert.doesNotMatch(stylesCss, /\.(?:locked-frontend|pure-mode)[^{]*#newAnnivBtn/, "must NOT hide #newAnnivBtn");
  assert.doesNotMatch(stylesCss, /\.(?:locked-frontend|pure-mode)[^{]*#newCouponBtn/, "must NOT hide #newCouponBtn");
  assert.doesNotMatch(stylesCss, /\.(?:locked-frontend|pure-mode)[^{]*\.inline-pool-box/, "must NOT hide .inline-pool-box");
});

test("5. public/admin.html exists and includes <base href=\"/\">, auth forms, 7 management tabs, and QR modal", () => {
  const adminHtmlPath = path.join(PUBLIC_DIR, "admin.html");
  assert.ok(fs.existsSync(adminHtmlPath), "public/admin.html must exist");
  const adminHtml = fs.readFileSync(adminHtmlPath, "utf8");

  assert.match(adminHtml, /<base\s+href="\/"\s*\/?>/i, "admin.html must include <base href=\"/\">");
  assert.match(adminHtml, /id="setupForm"/, "admin.html must include initial password #setupForm");
  assert.match(adminHtml, /id="loginForm"/, "admin.html must include #loginForm");
  assert.match(adminHtml, /id="qrModal"/, "admin.html must include #qrModal");
  assert.match(adminHtml, /id="qrCanvas"/, "admin.html must include #qrCanvas");

  const requiredPanels = [
    "panel-links",
    "panel-profile",
    "panel-checkin",
    "panel-gacha",
    "panel-coupons",
    "panel-checklist",
    "panel-memories",
  ];
  for (const panelId of requiredPanels) {
    assert.match(adminHtml, new RegExp(`id="${panelId}"`), `admin.html must include #${panelId}`);
  }
});

test("6. public/admin.js passes syntax check, all static $(\"...\") IDs exist in admin.html, and never stores admin token in web storage", () => {
  const adminHtmlPath = path.join(PUBLIC_DIR, "admin.html");
  const adminJsPath = path.join(PUBLIC_DIR, "admin.js");
  assert.ok(fs.existsSync(adminHtmlPath), "public/admin.html must exist");
  assert.ok(fs.existsSync(adminJsPath), "public/admin.js must exist");

  // Syntax check via node --check
  execFileSync(process.execPath, ["--check", adminJsPath], { stdio: "pipe" });

  const adminHtml = fs.readFileSync(adminHtmlPath, "utf8");
  const adminJs = fs.readFileSync(adminJsPath, "utf8");

  const htmlIds = new Set();
  for (const m of adminHtml.matchAll(/\bid="([^"]+)"/g)) {
    htmlIds.add(m[1]);
  }

  const missingIds = [];
  for (const m of adminJs.matchAll(/\$\(\s*["']([^"']+)["']\s*\)/g)) {
    const id = m[1];
    if (!htmlIds.has(id)) {
      missingIds.push(id);
    }
  }
  assert.deepEqual(
    missingIds,
    [],
    `Found $("...") IDs in admin.js missing from admin.html: ${missingIds.join(", ")}`
  );

  // Security & contract assertions
  assert.match(adminJs, /credentials:\s*["']same-origin["']/, "admin.js must send credentials: 'same-origin'");
  assert.doesNotMatch(
    adminJs,
    /(?:localStorage|sessionStorage)\.setItem\([^)]*token/i,
    "admin.js must NEVER store admin token in localStorage or sessionStorage"
  );
  assert.doesNotMatch(
    adminJs,
    /toISOString\(\)\.slice\(\s*0\s*,\s*10\s*\)/,
    "admin.js must use local date helper instead of toISOString().slice(0, 10)"
  );
  assert.match(adminJs, /function\s+escapeHtml\b/, "admin.js must define escapeHtml()");
  assert.match(adminJs, /drawQrToCanvas/, "admin.js must use drawQrToCanvas from qr.js");
});

test("7. public/admin.css exists and has balanced braces", () => {
  const adminCssPath = path.join(PUBLIC_DIR, "admin.css");
  assert.ok(fs.existsSync(adminCssPath), "public/admin.css must exist");
  const adminCss = fs.readFileSync(adminCssPath, "utf8");

  const stripped = adminCss.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  for (const ch of stripped) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    assert.ok(depth >= 0, "admin.css has an unexpected closing brace }");
  }
  assert.equal(depth, 0, `admin.css has unbalanced braces (net depth=${depth})`);
});
