// v2.0 音效合成 + 粒子特效 + 每日签到小狗日历卡 / 核销小票 / 恋爱成就海报生成器
import { resolveDogSrc } from "./data.js";

let audioCtx = null;
export let soundEnabled = localStorage.getItem("linedog_sound") !== "0";

export function setSoundEnabled(val) {
  soundEnabled = Boolean(val);
  localStorage.setItem("linedog_sound", soundEnabled ? "1" : "0");
}

function ensureAudio() {
  if (!soundEnabled) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}

function tone(freq, dur = 0.09, type = "sine", gainVal = 0.12, delay = 0) {
  const ctx = ensureAudio();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(gainVal, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + dur + 0.02);
}

export function playPop() {
  tone(540, 0.07, "sine", 0.13, 0);
  tone(810, 0.09, "triangle", 0.11, 0.045);
}

export function playGachaTick(step = 0) {
  tone(380 + (step % 5) * 75, 0.05, "triangle", 0.09, 0);
}

export function playWin() {
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
    tone(f, 0.14, "triangle", 0.13, i * 0.07);
  });
}

export function playStamp() {
  tone(190, 0.11, "sine", 0.2, 0);
  tone(660, 0.12, "triangle", 0.11, 0.08);
}

export function spawnParticles(x, y, pool = ["💗", "🐾", "✨", "🦴", "🌸"], count = 15) {
  const cx = typeof x === "number" && x > 0 ? x : window.innerWidth / 2;
  const cy = typeof y === "number" && y > 0 ? y : window.innerHeight / 2;
  for (let i = 0; i < count; i++) {
    const el = document.createElement("div");
    el.className = "float-particle";
    el.textContent = pool[i % pool.length];
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
    const dist = 55 + Math.random() * 100;
    el.style.left = `${cx - 11}px`;
    el.style.top = `${cy - 11}px`;
    el.style.setProperty("--dx", `${(Math.cos(angle) * dist).toFixed(1)}px`);
    el.style.setProperty("--dy", `${(Math.sin(angle) * dist - 48).toFixed(1)}px`);
    el.style.setProperty("--rot", `${(Math.random() * 80 - 40).toFixed(0)}deg`);
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImg(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const chars = Array.from(String(text || ""));
  let line = "";
  let curY = y;
  for (const ch of chars) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      ctx.fillText(line, x, curY);
      line = ch;
      curY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, curY);
  return curY + lineHeight;
}

export async function renderDailyCheckinCardPNG(dayRec, profile, unlockedTotal, dexTotal) {
  const W = 700;
  const H = 920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  // 方格手账底纸
  ctx.fillStyle = "#fffcf5";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#f1e4d3";
  ctx.lineWidth = 1.5;
  for (let x = 0; x < W; x += 28) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 0; y < H; y += 28) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }

  // 主日历拍立得外框
  roundRect(ctx, 52, 58, W - 96, H - 108, 36);
  ctx.fillStyle = "#2f2326";
  ctx.fill();

  roundRect(ctx, 44, 48, W - 96, H - 108, 36);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  // 日历顶栏
  ctx.save();
  roundRect(ctx, 44, 48, W - 96, 122, 36);
  ctx.clip();
  ctx.fillStyle = "#ff7597";
  ctx.fillRect(44, 48, W - 96, 122);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(44, 168);
  ctx.lineTo(W - 52, 168);
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.font = "900 32px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`📅 每日小狗签到签 · ${dayRec.date}`, W / 2, 106);
  ctx.font = "800 20px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`🤍 ${profile.dogA}  ❤️  ${profile.dogB} 💛`, W / 2, 144);

  // 图鉴编号胶囊
  const codeStr = `#${String(dayRec.dogNo || 1).padStart(3, "0")} · ${dayRec.dogSeries || "心动特辑"}`;
  roundRect(ctx, W / 2 - 135, 194, 270, 44, 22);
  ctx.fillStyle = "#fff1c9";
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.fillStyle = "#2f2326";
  ctx.font = "900 20px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(codeStr, W / 2, 223);

  // 今日小狗插画框
  roundRect(ctx, 130, 258, W - 260, 290, 28);
  ctx.fillStyle = "#fff8fa";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.stroke();

  const dogImg = await loadImg(resolveDogSrc(dayRec.dogSlug));
  if (dogImg) {
    ctx.drawImage(dogImg, W / 2 - 115, 276, 230, 230);
  }

  ctx.fillStyle = "#2f2326";
  ctx.font = "900 34px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`「${dayRec.dogTitle || "今日限定小狗"}」`, W / 2, 604);

  ctx.fillStyle = "#6e565b";
  ctx.font = "700 22px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "left";
  wrapText(ctx, dayRec.quote || "", 104, 656, W - 208, 36);

  // 双人签到印章状态
  const bothSigned = dayRec.signedA > 0 && dayRec.signedB > 0;
  roundRect(ctx, 92, 742, W - 184, 62, 18);
  ctx.fillStyle = bothSigned ? "#e2faee" : "#fff3d6";
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = "#2f2326";
  ctx.font = "900 21px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  const signStatus = bothSigned
    ? `🎉 ${profile.dogA} & ${profile.dogB} 今日合体签到达成！`
    : `🐾 已点亮小狗图鉴 ${unlockedTotal} / ${dexTotal}`;
  ctx.fillText(signStatus, W / 2, 781);

  ctx.fillStyle = "#967a80";
  ctx.font = "700 17px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`已收集 ${unlockedTotal}/${dexTotal} 只不重复线条小狗 · 每天都要贴贴`, W / 2, 838);

  return canvas.toDataURL("image/png");
}

export async function renderCouponReceiptPNG(coupon, profile) {
  const W = 680;
  const H = 820;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#fffaf2";
  ctx.fillRect(0, 0, W, H);

  roundRect(ctx, 50, 56, W - 92, H - 104, 34);
  ctx.fillStyle = "#2f2326";
  ctx.fill();

  roundRect(ctx, 42, 48, W - 92, H - 104, 34);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.fillStyle = "#2f2326";
  ctx.textAlign = "center";
  ctx.font = "900 28px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("🐾 线条小狗恋爱核销小票 🐾", W / 2, 118);

  ctx.font = "700 20px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#7a6267";
  ctx.fillText(`🤍 ${profile.dogA}  ❤️  ${profile.dogB} 💛`, W / 2, 156);

  const dogImg = await loadImg(resolveDogSrc(coupon.dogSlug || "pat-head"));
  if (dogImg) {
    ctx.drawImage(dogImg, W / 2 - 85, 174, 170, 170);
  }

  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(86, 364);
  ctx.lineTo(W - 94, 364);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#d9c2b6";
  ctx.stroke();
  ctx.setLineDash([]);

  roundRect(ctx, 84, 392, W - 176, 224, 24);
  ctx.fillStyle = "#fff5f8";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.font = "900 32px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#2f2326";
  ctx.fillText(`${coupon.icon || "🎟️"} ${coupon.title}`, W / 2, 452);

  ctx.font = "700 22px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#6b5459";
  ctx.textAlign = "left";
  wrapText(ctx, coupon.desc, 118, 502, W - 244, 34);

  const fromName = coupon.from === "B" ? profile.dogB : profile.dogA;
  const usedByName = coupon.usedBy === "B" ? profile.dogB : coupon.usedBy === "A" ? profile.dogA : "本小狗";

  ctx.font = "800 20px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#2f2326";
  ctx.fillText(`发券小狗：${fromName}`, 92, 664);
  ctx.fillText(`核销小狗：${usedByName}`, 92, 698);
  ctx.fillText(`核销时间：${coupon.usedAt || new Date().toLocaleString("zh-CN")}`, 92, 732);

  ctx.save();
  ctx.translate(W - 186, 676);
  ctx.rotate(-0.2);
  roundRect(ctx, -86, -38, 172, 76, 16);
  ctx.fillStyle = "rgba(255, 240, 244, 0.92)";
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#e5476d";
  ctx.stroke();
  ctx.fillStyle = "#e5476d";
  ctx.textAlign = "center";
  ctx.font = "900 24px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("🐾 已盖爪印", 0, -2);
  ctx.font = "800 16px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("请速速宠溺兑现", 0, 24);
  ctx.restore();

  return canvas.toDataURL("image/png");
}

export async function renderChecklistPosterPNG({ profile, days, doneCount, totalCount, rank, recentTasks }) {
  const W = 720;
  const H = 960;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffeef3";
  ctx.fillRect(0, 0, W, H);

  roundRect(ctx, 50, 56, W - 92, H - 104, 36);
  ctx.fillStyle = "#2f2326";
  ctx.fill();

  roundRect(ctx, 42, 48, W - 92, H - 104, 36);
  ctx.fillStyle = "#fffdf9";
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = "#2f2326";
  ctx.font = "900 34px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`🤍 ${profile.dogA} ❤️ ${profile.dogB} 💛`, W / 2, 122);

  roundRect(ctx, W / 2 - 155, 144, 310, 46, 23);
  ctx.fillStyle = "#fff2d1";
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.fillStyle = "#eb5381";
  ctx.font = "900 22px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`🐾 已经在一起 ${days} 天啦`, W / 2, 175);

  const dogImg = await loadImg("assets/dogs/walk-together.gif");
  if (dogImg) {
    ctx.drawImage(dogImg, W / 2 - 95, 202, 190, 190);
  }

  roundRect(ctx, 84, 404, W - 176, 134, 24);
  ctx.fillStyle = "#fff0f5";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.fillStyle = "#2f2326";
  ctx.font = "900 26px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`${rank.icon} 恋爱段位：${rank.title}`, W / 2, 450);

  const barX = 118;
  const barY = 474;
  const barW = W - 244;
  roundRect(ctx, barX, barY, barW, 26, 13);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.stroke();

  const ratio = Math.min(1, totalCount > 0 ? doneCount / totalCount : 0);
  if (ratio > 0) {
    roundRect(ctx, barX + 3, barY + 3, Math.max(20, (barW - 6) * ratio), 20, 10);
    ctx.fillStyle = "#ff7597";
    ctx.fill();
  }

  ctx.font = "800 18px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#7a6267";
  ctx.fillText(`已携手打卡 ${doneCount} / ${totalCount} 件浪漫小事`, W / 2, 524);

  ctx.textAlign = "left";
  ctx.fillStyle = "#2f2326";
  ctx.font = "900 22px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("✨ 我们的甜蜜高光印记：", 90, 588);

  const picks = recentTasks.length > 0
    ? recentTasks.slice(0, 5)
    : ["把未来的每一件浪漫小事都慢慢打上勾 🐾"];

  let ty = 632;
  for (const itemText of picks) {
    roundRect(ctx, 88, ty - 28, W - 184, 46, 14);
    ctx.fillStyle = "#e3faee";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#2f2326";
    ctx.stroke();

    ctx.fillStyle = "#2f2326";
    ctx.font = "800 19px 'PingFang SC', 'Microsoft YaHei', sans-serif";
    const clipped = itemText.length > 23 ? `${itemText.slice(0, 23)}…` : itemText;
    ctx.fillText(`🐾  ${clipped}`, 106, ty + 2);
    ty += 56;
  }

  ctx.textAlign = "center";
  ctx.fillStyle = "#8e7378";
  ctx.font = "700 17px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("线条小狗恋爱日记 v2.0 · 岁岁年年都要贴贴 🐶💕", W / 2, H - 86);

  return canvas.toDataURL("image/png");
}

// v3.0 双人专属小窝扫码邀请海报生成器
export async function renderInvitePosterPNG({ roomId, shareUrl, profile, hasPin, qrCanvas }) {
  const W = 680;
  const H = 860;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#fffcf5";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#f0e4d4";
  ctx.lineWidth = 1.5;
  for (let x = 0; x < W; x += 28) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 0; y < H; y += 28) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }

  roundRect(ctx, 50, 56, W - 92, H - 104, 36);
  ctx.fillStyle = "#2f2326";
  ctx.fill();

  roundRect(ctx, 42, 48, W - 92, H - 104, 36);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = "#ff6b93";
  ctx.font = "900 32px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("🐾 邀请你住进我们的小狗恋爱小窝", W / 2, 118);

  ctx.fillStyle = "#2f2326";
  ctx.font = "900 24px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`🤍 ${profile.dogA}  ❤️  ${profile.dogB} 💛`, W / 2, 164);

  const dogImg = await loadImg("assets/dogs/snuggle.gif");
  if (dogImg) {
    ctx.drawImage(dogImg, W / 2 - 80, 180, 160, 160);
  }

  // 二维码外框
  roundRect(ctx, W / 2 - 140, 352, 280, 280, 26);
  ctx.fillStyle = "#fff5f8";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#2f2326";
  ctx.stroke();

  if (qrCanvas) {
    ctx.drawImage(qrCanvas, W / 2 - 116, 376, 232, 232);
  }

  ctx.fillStyle = "#2f2326";
  ctx.font = "900 22px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`🔑 专属小窝暗号：${roomId}`, W / 2, 678);

  ctx.fillStyle = "#755e63";
  ctx.font = "800 18px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(
    hasPin ? "🔒 已开启甜蜜密码锁 · 微信扫码输入口令即刻同步" : "📱 微信/相机扫码打开 · 双机实时共享签到图鉴与回忆",
    W / 2,
    716
  );

  ctx.font = "700 14px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#9b8287";
  const shortUrl = shareUrl.length > 52 ? shareUrl.slice(0, 52) + "…" : shareUrl;
  ctx.fillText(shortUrl, W / 2, 756);

  return canvas.toDataURL("image/png");
}
