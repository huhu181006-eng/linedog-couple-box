import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import { sanitizeRoomId, hashRoomPin } from "./merge.mjs";

const ROOM_STORE = "linedog-couple-rooms";
const MEDIA_STORE = "linedog-couple-media";
const ALLOWED_MIME = /^(image\/(webp|jpeg|png|gif)|audio\/(webm|mp4|ogg|mpeg|wav))/i;

function jsonResp(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export default async (req) => {
  try {
    const url = new URL(req.url);
    const roomId = sanitizeRoomId(url.searchParams.get("room"));
    if (!roomId) {
      return jsonResp({ ok: false, error: "无效的小窝暗号" }, 400);
    }

    if (req.method === "GET") {
      const mediaId = String(url.searchParams.get("id") || "").trim();
      if (!/^(img|aud)_[a-f0-9]{32}$/.test(mediaId)) {
        return new Response("Invalid media id", { status: 400 });
      }
      const mediaStore = getStore({ name: MEDIA_STORE, consistency: "strong" });
      const entry = await mediaStore.getWithMetadata(`${roomId}/${mediaId}`, {
        type: "arrayBuffer",
        consistency: "strong",
      });
      if (entry === null || !entry.data) {
        return new Response("Media not found", { status: 404 });
      }
      return new Response(entry.data, {
        status: 200,
        headers: {
          "Content-Type": entry.metadata?.mimeType || "application/octet-stream",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }

    if (req.method === "POST") {
      const headerPin = req.headers.get("x-room-pin") || "";
      const roomStore = getStore({ name: ROOM_STORE, consistency: "strong" });
      const roomDoc = await roomStore.get(roomId, { type: "json", consistency: "strong" });
      if (roomDoc?.pinHash) {
        if (!headerPin || hashRoomPin(roomId, headerPin) !== roomDoc.pinHash) {
          return jsonResp({ ok: false, locked: true, error: "🔒 需要正确的小窝口令才能上传照片或语音" }, 401);
        }
      }

      const rawText = await req.text();
      if (rawText.length > 1_450_000) {
        return jsonResp({ ok: false, error: "照片或语音文件过大（请控制在 950KB 以内）" }, 413);
      }
      const payload = JSON.parse(rawText);
      const mimeType = String(payload.mimeType || "").trim();
      if (!ALLOWED_MIME.test(mimeType)) {
        return jsonResp({ ok: false, error: "不支持的媒体格式" }, 400);
      }
      const cleanBase64 = String(payload.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
      const buf = Buffer.from(cleanBase64, "base64");
      if (buf.length < 32 || buf.length > 980_000) {
        return jsonResp({ ok: false, error: "媒体大小超出允许范围" }, 413);
      }

      const prefix = mimeType.startsWith("audio/") ? "aud_" : "img_";
      const mediaId = prefix + crypto.randomUUID().replace(/-/g, "");
      const mediaStore = getStore({ name: MEDIA_STORE, consistency: "strong" });
      const arrayBuf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

      await mediaStore.set(`${roomId}/${mediaId}`, arrayBuf, {
        metadata: {
          mimeType,
          size: buf.length,
          createdAt: Date.now(),
        },
      });

      const mediaUrl = `/api/media?room=${encodeURIComponent(roomId)}&id=${mediaId}`;
      return jsonResp({ ok: true, mediaId, mimeType, size: buf.length, url: mediaUrl });
    }

    return jsonResp({ ok: false, error: "Method not allowed" }, 405);
  } catch (err) {
    console.error("Media upload error:", err);
    return jsonResp({ ok: false, error: err instanceof Error ? err.message : "上传失败" }, 500);
  }
};

export const config = {
  path: "/api/media",
  method: ["GET", "POST"],
};
