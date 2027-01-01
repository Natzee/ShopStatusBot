import type { AvailabilityRecord } from "./types";

const AVAILABILITY_KEY = "availability";

export async function getAvailability(kv: KVNamespace): Promise<AvailabilityRecord> {
  const raw = await kv.get(AVAILABILITY_KEY);
  if (!raw) {
    return { available: false };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<AvailabilityRecord>;
    if (typeof parsed.available !== "boolean") {
      return { available: false };
    }
    const record: AvailabilityRecord = { available: parsed.available };
    if (typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)) {
      record.updatedAt = parsed.updatedAt;
    }
    return record;
  } catch {
    return { available: false };
  }
}

export async function setAvailability(
  kv: KVNamespace,
  available: boolean,
  nowMs: number = Date.now(),
): Promise<AvailabilityRecord> {
  const record: AvailabilityRecord = {
    available,
    updatedAt: nowMs,
  };
  await kv.put(AVAILABILITY_KEY, JSON.stringify(record));
  return record;
}
