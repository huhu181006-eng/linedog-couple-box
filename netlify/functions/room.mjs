import { getStore } from "@netlify/blobs";
import { mergeRoomState, sanitizeRoomId, hashRoomPin, sanitizeClientView } from "./merge.mjs";
import { dispatchExternalPush } from "./push.mjs";

const STORE_NAME = "linedog-couple-rooms";

function jsonResp(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...extraHeaders,
    },
  });
}

function checkPinAuth(existing, roomId, suppliedPin) {
  if (!existing || !existing.pinHash) return true;
  if (!suppliedPin) return false;
  return hashRoomPin(roomId, suppliedPin) === existing.pinHash;
}

export default async (req) => {
  try {
    const url = new URL(req.url);
    const queryRoom = url.searchParams.get("room");
    const headerPin = req.headers.get("x-room-pin") || url.searchParams.get("pin") || "";

    if (req.method === "GET") {
      const roomId = sanitizeRoomId(queryRoom);
      if (!roomId) {
        return jsonResp({ ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" }, 400);
      }
      const store = getStore({ name: STORE_NAME, consistency: "strong" });
      const existing = await store.get(roomId, { type: "json", consistency: "strong" });

      if (!checkPinAuth(existing, roomId, headerPin)) {
        return jsonResp(
          { ok: false, locked: true, roomId, error: "🔒 这个小窝已上锁，请输入甜蜜口令解锁" },
          401
        );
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

    if (req.method === "POST") {
      const rawText = await req.text();
      if (rawText.length > 600_000) {
        return jsonResp({ ok: false, error: "数据体积超出限制" }, 413);
      }
      const payload = rawText ? JSON.parse(rawText) : {};
      const roomId = sanitizeRoomId(queryRoom || payload.roomId);
      if (!roomId) {
        return jsonResp({ ok: false, error: "小窝暗号需为 3~40 位字母、数字或短横线" }, 400);
      }

      const suppliedPin = headerPin || payload.pin || "";
      const store = getStore({ name: STORE_NAME, consistency: "strong" });
      const existing = await store.get(roomId, { type: "json", consistency: "strong" });

      if (!checkPinAuth(existing, roomId, suppliedPin)) {
        return jsonResp(
          { ok: false, locked: true, roomId, error: "🔒 口令不正确，无法修改加密小窝" },
          401
        );
      }

      const merged = mergeRoomState(existing, payload.state || payload, roomId);

      // 处理密码锁设置 / 修改 / 清除
      if (payload.pinAction && typeof payload.pinAction === "object") {
        const act = payload.pinAction.action;
        if (act === "set") {
          const np = String(payload.pinAction.newPin || "").trim();
          if (np.length < 2 || np.length > 16) {
            return jsonResp({ ok: false, error: "甜蜜口令长度需在 2~16 位之间" }, 400);
          }
          merged.pinHash = hashRoomPin(roomId, np);
        } else if (act === "clear") {
          merged.pinHash = "";
        }
      }

      // 处理微信 PushPlus / iOS Bark 提醒配置更新
      if (payload.notifyUpdate && typeof payload.notifyUpdate === "object") {
        const { role, provider, token } = payload.notifyUpdate;
        if (role === "A" || role === "B") {
          if (!merged.notifySecrets) merged.notifySecrets = { A: null, B: null };
          if (provider === "none" || !String(token || "").trim()) {
            merged.notifySecrets[role] = null;
          } else if (provider === "pushplus" || provider === "bark") {
            merged.notifySecrets[role] = {
              provider,
              token: String(token).trim(),
              updatedAt: Date.now(),
            };
          }
        }
      }

      await store.setJSON(roomId, merged);

      // 若附带外部离线推送请求，异步转发至对方微信/Bark
      let pushResult = null;
      if (payload.pushNotify && typeof payload.pushNotify === "object") {
        const targetRole = payload.pushNotify.targetRole === "B" ? "B" : "A";
        const cfg = merged.notifySecrets?.[targetRole];
        const linkUrl = `${url.origin}/?room=${encodeURIComponent(roomId)}`;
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
  } catch (err) {
    console.error("Room sync error:", err);
    return jsonResp(
      { ok: false, error: err instanceof Error ? err.message : "服务器开小差啦" },
      500
    );
  }
};

export const config = {
  path: "/api/room",
  method: ["GET", "POST"],
};
