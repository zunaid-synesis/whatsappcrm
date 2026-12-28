import type { SupabaseClient } from "@supabase/supabase-js";
import {
  normalizePhone,
  parseInternationalPhone,
  phonesMatch,
  phoneVariants,
} from "@/lib/whatsapp/phone-utils";
import {
  phoneLookupKeys,
  readPhone,
  samePhone,
  type CountryCode,
} from "@/lib/phone/normalize";
import { accountCountry } from "@/lib/phone/account-country";

/**
 * Contact de-duplication helpers, shared by the WhatsApp webhook, the
 * manual contact form, and CSV import so all paths agree on what
 * "same number" means (issue #212).
 *
 * The canonical key is `normalizePhone` (digits-only) — the same form
 * the DB stores in the generated `contacts.phone_normalized` column
 * and enforces unique per account. `phonesMatch` adds trunk-prefix
 * tolerance for the softer "possible duplicate" surfaces.
 */

/** Canonical de-dup key for a phone string (digits only). */
export function normalizeKey(phone: string): string {
  return normalizePhone(phone);
}

/** Minimal shape we need back from a contacts lookup. */
export interface ExistingContact {
  id: string;
  phone: string;
  name?: string | null;
  [key: string]: unknown;
}

/**
 * Find an existing contact in `accountId` whose phone matches `phone`,
 * or null.
 */
export async function findExistingContact(
  db: SupabaseClient,
  accountId: string,
  phone: string,
  country?: CountryCode | null,
): Promise<ExistingContact | null> {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;

  // Every saved spelling of this number: the trunk-zero variants plus,
  // with the workspace's country, local and international forms
  // ("01712345678" and "8801712345678" are one number).
  const c = country === undefined ? await accountCountry(db, accountId) : country;
  const keys = Array.from(new Set([...phoneVariants(normalized), ...phoneLookupKeys(phone, c)]));

  const { data, error } = await db
    .from("contacts")
    .select("*")
    .eq("account_id", accountId)
    .in("phone_normalized", keys);

  if (error || !data) return null;

  return pickBestPhoneMatch(data as ExistingContact[], phone, c);
}

export function pickBestPhoneMatch<T extends { phone: string }>(
  candidates: T[],
  phone: string,
  country: CountryCode | null = null,
): T | null {
  const key = normalizeKey(phone);
  return (
    candidates.find((c) => normalizeKey(c.phone) === key) ??
    candidates.find((c) => samePhone(c.phone, phone, country)) ??
    candidates.find((c) => phonesMatch(c.phone, phone)) ??
    null
  );
}

/**
 * True when an existing contact is an *exact* normalized match for
 * `phone` (vs only a fuzzy trunk-variant match). The form hard-blocks
 * exact matches but only warns on fuzzy ones.
 */
export function isExactMatch(existing: ExistingContact, phone: string): boolean {
  return normalizeKey(existing.phone) === normalizeKey(phone);
}

/**
 * True for a Postgres unique-constraint violation (SQLSTATE 23505).
 * Used as the backstop when the DB unique index rejects a racing or
 * format-equal insert that slipped past the in-app check.
 */
export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { code?: string }).code === "23505";
}

/**
 * De-duplicate parsed CSV rows by normalized phone, keeping the first
 * occurrence of each. Rows whose phone is not a usable international
 * number are dropped too, but counted separately as `invalid` rather
 * than folded into `duplicates` — they never duplicated anything, and
 * the import result should say so instead of telling the user a
 * contact with a real, unique number was skipped as a dupe.
 *
 * "Usable" means `parseInternationalPhone` accepts it: a leading `+`
 * and country code are required. A CSV of national-format numbers
 * ("4155551212") is the bulk version of issue #586 — every row would
 * be stored and later delivered to the wrong country — so those rows
 * are reported as invalid here, before anything is written.
 */
export function dedupeByPhone<T extends { phone: string }>(
  rows: T[],
  country?: CountryCode | null,
): { unique: T[]; duplicates: number; invalid: number } {
  const seen = new Set<string>();
  const unique: T[] = [];
  let duplicates = 0;
  let invalid = 0;

  for (let row of rows) {
    // With a default country, local numbers ("01712345678") are read in
    // that country and stored in full international form.
    const reading = country !== undefined ? readPhone(row.phone, country) : null;
    const key = reading ? (reading.e164 ? reading.e164.slice(1) : null) : parseInternationalPhone(row.phone);
    if (reading?.e164 && reading.e164 !== row.phone) row = { ...row, phone: reading.e164 };
    if (!key) {
      invalid++;
      continue;
    }
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    unique.push(row);
  }

  return { unique, duplicates, invalid };
}
