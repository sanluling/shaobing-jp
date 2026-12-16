// Cloudflare Worker: static web assets + multi-device KV sync + pure Japanese TTS proxy
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB per sync payload
const MAX_TTS_CHARS = 800;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Sync-Key",
  "Access-Control-Max-Age": "86400"
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS
    }
  });
}

async function hashSyncKey(rawKey) {
  const normalized = String(rawKey || "").trim();
  if (normalized.length < 4 || normalized.length > 128) return null;
  const data = new TextEncoder().encode(`shaobing-jp:v1:${normalized}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `sync:${hex}`;
}

function splitJapaneseChunks(text, maxLen = 160) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const parts = clean.split(/(?<=[。！？!?、\n])/);
  const chunks = [];
  let buf = "";
  for (const part of parts) {
    if (!part) continue;
    if ((buf + part).length <= maxLen) {
      buf += part;
    } else {
      if (buf) chunks.push(buf.trim());
      if (part.length <= maxLen) {
        buf = part;
      } else {
        for (let i = 0; i < part.length; i += maxLen) {
          chunks.push(part.slice(i, i + maxLen));
        }
        buf = "";
      }
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

async function fetchJapaneseTtsChunk(chunk) {
  const upstream = `https://translate.google.com/translate_tts?ie=UTF-8&tl=ja&client=tw-ob&q=${encodeURIComponent(chunk)}`;
  const res = await fetch(upstream, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Referer": "https://translate.google.com/"
    }
  });
  if (!res.ok) {
    throw new Error(`Upstream TTS HTTP ${res.status}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

function concatBytes(arrays) {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

async function handleCloudTts(request) {
  let rawText = "";
  if (request.method === "GET") {
    rawText = new URL(request.url).searchParams.get("text") || "";
  } else if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    rawText = body?.text || "";
  } else {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const text = String(rawText).replace(/\{([^|{}]+)\|[^|{}]+\}/g, "$1").trim().slice(0, MAX_TTS_CHARS);
  if (!text) {
    return jsonResponse({ error: "Missing text" }, 400);
  }

  const cacheKeyUrl = new URL(request.url);
  cacheKeyUrl.pathname = "/api/tts";
  cacheKeyUrl.search = `?ja=${encodeURIComponent(text)}`;
  const cacheReq = new Request(cacheKeyUrl.toString(), { method: "GET" });
  const cache = typeof caches !== "undefined" ? caches.default : null;

  if (cache) {
    const cached = await cache.match(cacheReq);
    if (cached) {
      const hit = new Response(cached.body, cached);
      Object.entries(CORS_HEADERS).forEach(([k, v]) => hit.headers.set(k, v));
      return hit;
    }
  }

  try {
    const chunks = splitJapaneseChunks(text, 160);
    const buffers = [];
    for (const ch of chunks) {
      buffers.push(await fetchJapaneseTtsChunk(ch));
    }
    const audioBytes = buffers.length === 1 ? buffers[0] : concatBytes(buffers);
    const response = new Response(audioBytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "public, max-age=604800",
        "X-TTS-Engine": "cloud-ja",
        ...CORS_HEADERS
      }
    });
    if (cache) {
      await cache.put(cacheReq, response.clone()).catch(() => {});
    }
    return response;
  } catch (err) {
    return jsonResponse({ error: err?.message || "Cloud TTS unavailable" }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname.startsWith("/api/")) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        mode: "cloud",
        tts: true,
        furigana: false,
        sync: Boolean(env.SYNC_KV),
        cacheCount: 0
      });
    }

    if (url.pathname === "/api/tts") {
      return handleCloudTts(request);
    }

    if (url.pathname === "/api/sync") {
      if (!env.SYNC_KV) {
        return jsonResponse({ error: "SYNC_KV binding not configured" }, 503);
      }

      const kvKey = await hashSyncKey(request.headers.get("X-Sync-Key"));
      if (!kvKey) {
        return jsonResponse({ error: "同步口令长度需在 4~128 个字符之间" }, 400);
      }

      if (request.method === "GET") {
        const record = await env.SYNC_KV.get(kvKey, "json");
        if (!record) {
          return jsonResponse({ exists: false, updatedAt: 0, state: null });
        }
        return jsonResponse({
          exists: true,
          updatedAt: Number(record.updatedAt || 0),
          state: record.state || null
        });
      }

      if (request.method === "PUT" || request.method === "POST") {
        const rawText = await request.text();
        if (rawText.length > MAX_BODY_BYTES) {
          return jsonResponse({ error: "同步数据超过 2MB 上限" }, 413);
        }

        let body;
        try {
          body = JSON.parse(rawText || "{}");
        } catch {
          return jsonResponse({ error: "Invalid JSON payload" }, 400);
        }

        const incoming = body && typeof body.state === "object" && body.state !== null ? body.state : null;
        if (!incoming) {
          return jsonResponse({ error: "Missing state object" }, 400);
        }

        const updatedAt = Math.max(Date.now(), Number(incoming._updatedAt || 0));
        const nextRecord = {
          updatedAt,
          state: { ...incoming, _updatedAt: updatedAt }
        };

        await env.SYNC_KV.put(kvKey, JSON.stringify(nextRecord));
        return jsonResponse({ ok: true, updatedAt });
      }

      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    // Cloud mode has no server-local /api/state; return empty JSON 200 to keep browser console clean
    if (url.pathname === "/api/state") {
      return jsonResponse({});
    }

    // Cloud mode does not host local Python furigana endpoint; return clean JSON 501
    if (url.pathname === "/api/furigana") {
      return jsonResponse({ error: "Not available in cloud mode" }, 501);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Static assets binding missing", { status: 500 });
  }
};
