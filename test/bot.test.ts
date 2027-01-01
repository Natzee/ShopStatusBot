import { describe, expect, it } from "vitest";
import { handleRequest } from "../src/index";
import { CALLBACK_SET_AVAILABLE, CALLBACK_SET_NOT_AVAILABLE } from "../src/telegram";
import type { Env, TelegramUpdate } from "../src/types";

interface RecordedCall {
  method: string;
  body: Record<string, unknown>;
}

function createMockKv(): { kv: KVNamespace; store: Map<string, string> } {
  const store = new Map<string, string>();
  const kv = {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
  } as unknown as KVNamespace;
  return { kv, store };
}

function createEnv(kv: KVNamespace, overrides?: Partial<Env>): Env {
  return {
    SALON_KV: kv,
    SHOP_NAME: "Shop_status_test",
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    TELEGRAM_WEBHOOK_SECRET: "super-secret-webhook-value",
    ADMIN_CHAT_IDS: "111222333, 999888777",
    ...overrides,
  };
}

function createMockFetch(): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = url.split("/").pop() ?? "";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ method, body });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

async function postWebhook(
  env: Env,
  update: TelegramUpdate,
  options?: { secret?: string; nowMs?: number; fetchImpl?: typeof fetch },
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const secret = options?.secret === undefined ? env.TELEGRAM_WEBHOOK_SECRET : options.secret;
  if (secret !== "") {
    headers["X-Telegram-Bot-Api-Secret-Token"] = secret;
  }
  const req = new Request("https://example.workers.dev/api/webhook/telegram", {
    method: "POST",
    headers,
    body: JSON.stringify(update),
  });
  return handleRequest(req, env, {
    nowMs: options?.nowMs ?? 1_700_000_000_000,
    fetchImpl: options?.fetchImpl,
  });
}

describe("Shop_status_test Telegram Bot Worker", () => {
  it("returns ok on /api/health and defaults to available: false on /api/status", async () => {
    const { kv } = createMockKv();
    const env = createEnv(kv);

    const healthRes = await handleRequest(new Request("https://example.workers.dev/api/health"), env);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });

    const statusRes = await handleRequest(new Request("https://example.workers.dev/api/status"), env);
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      shopName: "Shop_status_test",
      available: false,
      updatedAt: null,
    });
  });

  it("rejects missing or invalid Telegram webhook secret with 401", async () => {
    const { kv } = createMockKv();
    const env = createEnv(kv);
    const { fetchImpl, calls } = createMockFetch();

    const missingRes = await postWebhook(env, { update_id: 1 }, { secret: "", fetchImpl });
    expect(missingRes.status).toBe(401);

    const wrongRes = await postWebhook(env, { update_id: 2 }, { secret: "wrong", fetchImpl });
    expect(wrongRes.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("fails closed when TELEGRAM_WEBHOOK_SECRET is empty", async () => {
    const { kv } = createMockKv();
    const env = createEnv(kv, { TELEGRAM_WEBHOOK_SECRET: "" });
    const res = await postWebhook(env, { update_id: 1 }, { secret: "" });
    expect(res.status).toBe(401);
  });

  it("customer /is_open replies with NOT AVAILABLE and no admin buttons", async () => {
    const { kv } = createMockKv();
    const env = createEnv(kv);
    const { fetchImpl, calls } = createMockFetch();

    const res = await postWebhook(
      env,
      {
        update_id: 10,
        message: {
          message_id: 1,
          from: { id: 222222222 },
          chat: { id: 222222222, type: "private" },
          text: "/is_open",
        },
      },
      { fetchImpl },
    );

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("sendMessage");
    expect(calls[0].body.text).toBe("🔴 Shop_status_test is NOT AVAILABLE");
    expect(calls[0].body.reply_markup).toBeUndefined();
  });

  it("admin /is_open includes inline Available and Not Available buttons", async () => {
    const { kv } = createMockKv();
    const env = createEnv(kv);
    const { fetchImpl, calls } = createMockFetch();

    const res = await postWebhook(
      env,
      {
        update_id: 11,
        message: {
          message_id: 2,
          from: { id: 111222333 },
          chat: { id: 111222333, type: "private" },
          text: "/is_open@ShopStatusTestbot",
        },
      },
      { fetchImpl },
    );

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.text).toBe("🔴 Shop_status_test is NOT AVAILABLE");
    expect(calls[0].body.reply_markup).toEqual({
      inline_keyboard: [
        [
          { text: "✅ Available", callback_data: CALLBACK_SET_AVAILABLE },
          { text: "⛔ Not Available", callback_data: CALLBACK_SET_NOT_AVAILABLE },
        ],
      ],
    });
  });

  it("admin /open and /close update only the boolean record in KV", async () => {
    const { kv, store } = createMockKv();
    const env = createEnv(kv);
    const { fetchImpl, calls } = createMockFetch();
    const t0 = 1_700_000_000_000;

    await postWebhook(
      env,
      {
        update_id: 20,
        message: {
          message_id: 3,
          from: { id: 111222333 },
          chat: { id: 111222333 },
          text: "/open",
        },
      },
      { nowMs: t0, fetchImpl },
    );

    expect(JSON.parse(store.get("availability") ?? "{}")).toEqual({
      available: true,
      updatedAt: t0,
    });
    expect(calls[0].body.text).toBe("🟢 Shop_status_test is now AVAILABLE");

    // Second admin in comma-separated list can check 5 minutes later
    await postWebhook(
      env,
      {
        update_id: 21,
        message: {
          message_id: 4,
          from: { id: 222222222 },
          chat: { id: 222222222 },
          text: "/is_open",
        },
      },
      { nowMs: t0 + 5 * 60_000, fetchImpl },
    );
    expect(calls[1].body.text).toBe("🟢 Shop_status_test is AVAILABLE\nUpdated 5 min ago");

    // Secondary admin closes the shop using group mention format
    await postWebhook(
      env,
      {
        update_id: 22,
        message: {
          message_id: 5,
          from: { id: 999888777 },
          chat: { id: -100123456, type: "group" },
          text: "/close@ShopStatusTestbot",
        },
      },
      { nowMs: t0 + 10 * 60_000, fetchImpl },
    );
    expect(JSON.parse(store.get("availability") ?? "{}")).toEqual({
      available: false,
      updatedAt: t0 + 10 * 60_000,
    });
    expect(calls[2].body.text).toBe("🔴 Shop_status_test is now NOT AVAILABLE");
  });

  it("blocks non-admin /open and /close without modifying KV", async () => {
    const { kv, store } = createMockKv();
    const env = createEnv(kv);
    const { fetchImpl, calls } = createMockFetch();

    await postWebhook(
      env,
      {
        update_id: 30,
        message: {
          message_id: 6,
          from: { id: 555555555 },
          chat: { id: 555555555 },
          text: "/open",
        },
      },
      { fetchImpl },
    );

    expect(store.get("availability")).toBeUndefined();
    expect(calls[0].body.text).toBe("⛔ Only the shop admin can update the status.");
  });

  it("handles admin and non-admin inline callback button presses safely", async () => {
    const { kv, store } = createMockKv();
    const env = createEnv(kv);
    const { fetchImpl, calls } = createMockFetch();
    const nowMs = 1_700_000_000_000;

    // Non-admin spoofed callback is rejected
    await postWebhook(
      env,
      {
        update_id: 40,
        callback_query: {
          id: "cb-non-admin",
          from: { id: 333333333 },
          data: CALLBACK_SET_AVAILABLE,
          message: { message_id: 99, chat: { id: 333333333 } },
        },
      },
      { nowMs, fetchImpl },
    );

    expect(store.get("availability")).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("answerCallbackQuery");
    expect(calls[0].body.show_alert).toBe(true);

    // Admin callback updates KV and edits message in place
    await postWebhook(
      env,
      {
        update_id: 41,
        callback_query: {
          id: "cb-admin",
          from: { id: 111222333 },
          data: CALLBACK_SET_AVAILABLE,
          message: { message_id: 100, chat: { id: 111222333 } },
        },
      },
      { nowMs, fetchImpl },
    );

    expect(JSON.parse(store.get("availability") ?? "{}")).toEqual({
      available: true,
      updatedAt: nowMs,
    });
    expect(calls).toHaveLength(3);
    expect(calls[1].method).toBe("answerCallbackQuery");
    expect(calls[1].body.show_alert).toBe(false);
    expect(calls[2].method).toBe("editMessageText");
    expect(calls[2].body.text).toBe("🟢 Shop_status_test is AVAILABLE\nUpdated just now");
  });

  it("ignores unrelated commands and plain text", async () => {
    const { kv } = createMockKv();
    const env = createEnv(kv);
    const { fetchImpl, calls } = createMockFetch();

    for (const text of ["/start", "/help", "/status", "hello"]) {
      const res = await postWebhook(
        env,
        {
          update_id: 50,
          message: {
            message_id: 7,
            from: { id: 111222333 },
            chat: { id: 111222333 },
            text,
          },
        },
        { fetchImpl },
      );
      expect(res.status).toBe(200);
    }
    expect(calls).toHaveLength(0);
  });

  it("returns 400 for malformed JSON webhook body", async () => {
    const { kv } = createMockKv();
    const env = createEnv(kv);
    const req = new Request("https://example.workers.dev/api/webhook/telegram", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: "{bad-json",
    });
    const res = await handleRequest(req, env);
    expect(res.status).toBe(400);
  });
});
