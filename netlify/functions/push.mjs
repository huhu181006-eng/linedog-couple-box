// Server-side external push dispatcher (PushPlus WeChat & Bark iOS) — zero browser CORS issues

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
