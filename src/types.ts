export interface Env {
  SALON_KV: KVNamespace;
  SHOP_NAME: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ADMIN_CHAT_IDS: string;
}

/**
 * Only a single boolean + optional updatedAt timestamp is ever stored.
 * No location coordinates or personal user data are stored anywhere.
 */
export interface AvailabilityRecord {
  available: boolean;
  updatedAt?: number;
}

export interface StatusResponse {
  shopName: string;
  available: boolean;
  updatedAt: string | null;
}

export interface TelegramUser {
  id: number;
  first_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface InlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}
