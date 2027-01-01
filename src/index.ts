import { getAvailability } from "./storage";
import { handleTelegramUpdate } from "./telegram";
import type { Env, StatusResponse, TelegramUpdate } from "./types";

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bytesA = enc.encode(a);
  const bytesB = enc.encode(b);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function handleRequest(
  request: Request,
  env: Env,
  options?: { nowMs?: number; fetchImpl?: typeof fetch },
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (request.method === "GET" && pathname === "/api/health") {
    return jsonResponse({ ok: true });
  }

  if (request.method === "GET" && pathname === "/api/status") {
    const record = await getAvailability(env.SALON_KV);
    const response: StatusResponse = {
      shopName: env.SHOP_NAME?.trim() || "Shop",
      available: record.available,
      updatedAt:
        typeof record.updatedAt === "number"
          ? new Date(record.updatedAt).toISOString()
          : null,
    };
    return jsonResponse(response);
  }

  if (request.method === "POST" && pathname === "/api/webhook/telegram") {
    const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET;
    const providedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");

    if (!expectedSecret || !providedSecret || !constantTimeEqual(expectedSecret, providedSecret)) {
      return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
    }

    if (!env.TELEGRAM_BOT_TOKEN) {
      return jsonResponse({ ok: false, error: "Bot token not configured" }, 500);
    }

    let update: TelegramUpdate;
    try {
      update = (await request.json()) as TelegramUpdate;
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
    }

    if (!update || typeof update !== "object") {
      return jsonResponse({ ok: false, error: "Invalid update payload" }, 400);
    }

    await handleTelegramUpdate(update, env, options);
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: "Not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
} satisfies ExportedHandler<Env>;
