import { getAvailability, setAvailability } from "./storage";
import type {
  AvailabilityRecord,
  Env,
  InlineKeyboardMarkup,
  TelegramCallbackQuery,
  TelegramMessage,
  TelegramUpdate,
} from "./types";

export const CALLBACK_SET_AVAILABLE = "set_available";
export const CALLBACK_SET_NOT_AVAILABLE = "set_not_available";

const ADMIN_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "✅ Available", callback_data: CALLBACK_SET_AVAILABLE },
      { text: "⛔ Not Available", callback_data: CALLBACK_SET_NOT_AVAILABLE },
    ],
  ],
};

export function parseAdminIds(raw: string | undefined): Set<string> {
  const ids = new Set<string>();
  if (!raw) return ids;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (/^\d+$/.test(trimmed)) {
      ids.add(trimmed);
    }
  }
  return ids;
}

export function extractCommand(text: string | undefined): string | null {
  if (!text) return null;
  const firstToken = text.trim().split(/\s+/)[0];
  if (!firstToken || !firstToken.startsWith("/")) return null;
  // Strip optional @BotUsername suffix (used in group chats)
  const withoutMention = firstToken.split("@")[0];
  return withoutMention.toLowerCase();
}

export function formatRelativeAge(updatedAtMs: number | undefined, nowMs: number): string | null {
  if (typeof updatedAtMs !== "number" || !Number.isFinite(updatedAtMs)) {
    return null;
  }
  const diffSeconds = Math.max(0, Math.floor((nowMs - updatedAtMs) / 1000));
  if (diffSeconds < 60) return "Updated just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `Updated ${diffMinutes} min ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `Updated ${diffHours} hr ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `Updated ${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
}

export function formatStatusMessage(
  shopName: string,
  record: AvailabilityRecord,
  nowMs: number,
): string {
  const headline = record.available
    ? `🟢 ${shopName} is AVAILABLE`
    : `🔴 ${shopName} is NOT AVAILABLE`;
  const age = formatRelativeAge(record.updatedAt, nowMs);
  return age ? `${headline}\n${age}` : headline;
}

async function callTelegramApi(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    // Log status code only — never log the request URL containing the bot token
    console.error(`Telegram API ${method} failed with HTTP ${response.status}`);
  }
}

async function handleMessage(
  message: TelegramMessage,
  env: Env,
  adminIds: Set<string>,
  nowMs: number,
  fetchImpl: typeof fetch,
): Promise<void> {
  const command = extractCommand(message.text);
  if (!command) return;

  const shopName = env.SHOP_NAME?.trim() || "Shop";
  const chatId = message.chat.id;
  const senderId = message.from?.id;
  const isAdmin = senderId !== undefined && adminIds.has(String(senderId));

  if (command === "/is_open") {
    const record = await getAvailability(env.SALON_KV);
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: formatStatusMessage(shopName, record, nowMs),
    };
    if (isAdmin) {
      payload.reply_markup = ADMIN_KEYBOARD;
    }
    await callTelegramApi(env.TELEGRAM_BOT_TOKEN, "sendMessage", payload, fetchImpl);
    return;
  }

  if (command === "/open" || command === "/close") {
    if (!isAdmin) {
      await callTelegramApi(
        env.TELEGRAM_BOT_TOKEN,
        "sendMessage",
        {
          chat_id: chatId,
          text: "⛔ Only the shop admin can update the status.",
        },
        fetchImpl,
      );
      return;
    }

    const nextAvailable = command === "/open";
    await setAvailability(env.SALON_KV, nextAvailable, nowMs);
    const text = nextAvailable
      ? `🟢 ${shopName} is now AVAILABLE`
      : `🔴 ${shopName} is now NOT AVAILABLE`;
    await callTelegramApi(
      env.TELEGRAM_BOT_TOKEN,
      "sendMessage",
      { chat_id: chatId, text },
      fetchImpl,
    );
  }
}

async function handleCallbackQuery(
  query: TelegramCallbackQuery,
  env: Env,
  adminIds: Set<string>,
  nowMs: number,
  fetchImpl: typeof fetch,
): Promise<void> {
  const data = query.data;
  if (data !== CALLBACK_SET_AVAILABLE && data !== CALLBACK_SET_NOT_AVAILABLE) {
    return;
  }

  const isAdmin = adminIds.has(String(query.from.id));
  if (!isAdmin) {
    await callTelegramApi(
      env.TELEGRAM_BOT_TOKEN,
      "answerCallbackQuery",
      {
        callback_query_id: query.id,
        text: "Only the shop admin can update the status.",
        show_alert: true,
      },
      fetchImpl,
    );
    return;
  }

  const nextAvailable = data === CALLBACK_SET_AVAILABLE;
  const record = await setAvailability(env.SALON_KV, nextAvailable, nowMs);
  const shopName = env.SHOP_NAME?.trim() || "Shop";

  await callTelegramApi(
    env.TELEGRAM_BOT_TOKEN,
    "answerCallbackQuery",
    {
      callback_query_id: query.id,
      text: nextAvailable ? "Marked as AVAILABLE" : "Marked as NOT AVAILABLE",
      show_alert: false,
    },
    fetchImpl,
  );

  if (query.message) {
    await callTelegramApi(
      env.TELEGRAM_BOT_TOKEN,
      "editMessageText",
      {
        chat_id: query.message.chat.id,
        message_id: query.message.message_id,
        text: formatStatusMessage(shopName, record, nowMs),
        reply_markup: ADMIN_KEYBOARD,
      },
      fetchImpl,
    );
  }
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  env: Env,
  options?: { nowMs?: number; fetchImpl?: typeof fetch },
): Promise<void> {
  const nowMs = options?.nowMs ?? Date.now();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const adminIds = parseAdminIds(env.ADMIN_CHAT_IDS);

  if (update.message) {
    await handleMessage(update.message, env, adminIds, nowMs, fetchImpl);
    return;
  }

  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query, env, adminIds, nowMs, fetchImpl);
  }
}
