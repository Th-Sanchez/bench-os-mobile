import { Platform } from 'react-native';
import {
  Contact,
  ContactField,
  ContactsSortOrder,
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-contacts';
import { maskPhoneBR, unmaskDigits } from './masks';

export const CONTACTS_PAGE_SIZE = 100;
const MAX_EMPTY_PAGES_SCAN = 3;
const MAX_PREFIX_EMPTY_PAGES_SCAN = 6;
export const MAX_PREFIX_SCAN_UNIQUE = 2000;

export interface DeviceContactPhone {
  normalized: string;
  formatted: string;
  label?: string;
}

export interface DeviceContactEntry {
  id: string;
  name: string;
  phones: DeviceContactPhone[];
}

export type ContactsPermissionResult =
  | { status: 'granted' }
  | { status: 'denied'; canAskAgain: boolean }
  | { status: 'unsupported' };

export interface LoadDeviceContactsPageOptions {
  offset?: number;
  limit?: number;
  nameQuery?: string;
  prefixOnly?: boolean;
}

export interface DeviceContactsPage {
  contacts: DeviceContactEntry[];
  nextOffset: number;
  hasMore: boolean;
  rawFetchedCount: number;
}

export interface PrefixScanProgress {
  scannedRaw: number;
  matchedUnique: number;
  skippedDuplicates: number;
  skippedExisting: number;
}

export interface PrefixScanResult {
  contacts: DeviceContactEntry[];
  skippedDuplicates: number;
  skippedExisting: number;
  reachedCap: boolean;
  cancelled: boolean;
}

export type LoadDeviceContactsResult =
  | { status: 'granted'; contacts: DeviceContactEntry[]; nextOffset: number; hasMore: boolean }
  | { status: 'denied'; canAskAgain: boolean; contacts: [] }
  | { status: 'unsupported'; contacts: [] };

export type PickSingleContactResult =
  | { status: 'picked'; contact: DeviceContactEntry }
  | { status: 'cancelled' }
  | { status: 'no_phone'; name: string }
  | { status: 'denied'; canAskAgain: boolean }
  | { status: 'unsupported' };

type RawContactDetailsLike = {
  id?: string | null;
  fullName?: string | null;
  givenName?: string | null;
  familyName?: string | null;
  phones?: { number?: string | null; label?: string | null }[] | null;
};

/**
 * On Android, `ContactField.FULL_NAME` reads `Contacts.DISPLAY_NAME` directly from the
 * Contacts table without querying `StructuredName` rows in `ContactsContract.Data`,
 * cutting native memory and query work roughly in half on large address books.
 */
function getContactQueryFields(): ContactField[] {
  if (Platform.OS === 'android') {
    return [ContactField.FULL_NAME, ContactField.PHONES];
  }
  return [
    ContactField.FULL_NAME,
    ContactField.GIVEN_NAME,
    ContactField.FAMILY_NAME,
    ContactField.PHONES,
  ];
}

function foldForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Case- and accent-insensitive prefix check (e.g. `"Cliente João"` matches `"cliente"`).
 */
export function matchesContactPrefix(name: string, prefix: string): boolean {
  const trimmedPrefix = prefix.trim();
  if (!trimmedPrefix) return true;
  return foldForMatch(name.trim()).startsWith(foldForMatch(trimmedPrefix));
}

/**
 * Removes a matching leading prefix plus common separators (`-`, `:`, `.`, `/`, spaces)
 * from a contact name (e.g. `"Cliente - João Silva"` -> `"João Silva"`).
 * Falls back to the original trimmed name if stripping would leave an empty string.
 */
export function stripContactPrefix(name: string, prefix: string): string {
  const trimmedName = name.trim();
  const trimmedPrefix = prefix.trim();
  if (!trimmedName || !trimmedPrefix || !matchesContactPrefix(trimmedName, trimmedPrefix)) {
    return trimmedName;
  }

  const targetFolded = foldForMatch(trimmedPrefix);
  const chars = Array.from(trimmedName);
  let consumedFolded = '';
  let cutIndex = 0;

  while (cutIndex < chars.length && consumedFolded.length < targetFolded.length) {
    consumedFolded += foldForMatch(chars[cutIndex]);
    cutIndex += 1;
  }

  const rest = chars
    .slice(cutIndex)
    .join('')
    .replace(/^[\s\-–—:./|)_]+/, '')
    .trim();

  return rest.length > 0 ? rest.slice(0, 120) : trimmedName.slice(0, 120);
}

/**
 * Normalizes Brazilian phone numbers stored in Android/iOS address books
 * (removing +55, 0055, carrier codes like 015/021/041, or leading trunk 0)
 * so imported contacts match BenchOS's standard 10/11-digit storage format.
 */
export function normalizeBrazilianContactPhone(raw: string): string {
  let digits = unmaskDigits(raw);
  if (!digits) return '';

  // International 0055 prefix
  if (digits.startsWith('0055') && digits.length >= 14) {
    digits = digits.slice(4);
  }
  // Brazilian +55 country code (12 = 55 + 10-digit landline, 13 = 55 + 11-digit mobile)
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }
  // Long-distance carrier prefix: 0 + 2-digit CSP + 10/11-digit DDD+number (13 or 14 digits)
  if (digits.startsWith('0') && (digits.length === 13 || digits.length === 14)) {
    digits = digits.slice(3);
  }
  // Trunk zero before DDD: 0 + 10/11-digit number (11 or 12 digits)
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }

  if (digits.length < 8 || digits.length > 15) {
    return '';
  }

  return digits;
}

export function formatContactPhoneDisplay(normalized: string): string {
  if (normalized.length === 10 || normalized.length === 11) {
    return maskPhoneBR(normalized);
  }
  return normalized;
}

function mapRawContactToEntry(
  rawContact: RawContactDetailsLike,
  fallbackIndex: number
): DeviceContactEntry | null {
  const displayName = (
    rawContact.fullName ||
    [rawContact.givenName, rawContact.familyName].filter(Boolean).join(' ')
  ).trim();

  if (!displayName || !rawContact.phones?.length) {
    return null;
  }

  const seenForContact = new Set<string>();
  const phones: DeviceContactPhone[] = [];

  for (const phoneEntry of rawContact.phones) {
    const rawNumber = phoneEntry.number ?? '';
    const normalized = normalizeBrazilianContactPhone(rawNumber);
    if (!normalized || seenForContact.has(normalized)) {
      continue;
    }
    seenForContact.add(normalized);
    phones.push({
      normalized,
      formatted: formatContactPhoneDisplay(normalized),
      label: phoneEntry.label ?? undefined,
    });
  }

  if (phones.length === 0) {
    return null;
  }

  // Prefer 11-digit mobile numbers first (most common for WhatsApp)
  phones.sort((a, b) => {
    const aMobile = a.normalized.length === 11 && a.normalized[2] === '9' ? 0 : 1;
    const bMobile = b.normalized.length === 11 && b.normalized[2] === '9' ? 0 : 1;
    return aMobile - bMobile;
  });

  return {
    id: rawContact.id || `contact-${fallbackIndex}`,
    name: displayName.slice(0, 120),
    phones,
  };
}

export async function ensureContactsPermission(): Promise<ContactsPermissionResult> {
  if (Platform.OS === 'web') {
    return { status: 'unsupported' };
  }

  const current = await getPermissionsAsync();
  if (current.status === 'granted') {
    return { status: 'granted' };
  }

  const requested = await requestPermissionsAsync();
  if (requested.status === 'granted') {
    return { status: 'granted' };
  }

  return {
    status: 'denied',
    canAskAgain: requested.canAskAgain ?? true,
  };
}

export async function getDeviceContactsCount(): Promise<number | null> {
  if (Platform.OS === 'web') {
    return null;
  }
  try {
    return await Contact.getCount();
  } catch {
    return null;
  }
}

/**
 * Fetches a bounded page of contacts using native SQLite pagination (`limit`/`offset`)
 * and optional native name filtering (`name`) so address books with tens of thousands
 * of contacts never exhaust the Android JVM heap.
 */
export async function loadDeviceContactsPage(
  options: LoadDeviceContactsPageOptions = {}
): Promise<DeviceContactsPage> {
  const limit = options.limit ?? CONTACTS_PAGE_SIZE;
  const trimmedName = options.nameQuery?.trim() ?? '';
  const prefixOnly = Boolean(options.prefixOnly && trimmedName);
  const fields = getContactQueryFields();
  const maxScans = prefixOnly ? MAX_PREFIX_EMPTY_PAGES_SCAN : MAX_EMPTY_PAGES_SCAN;

  let cursorOffset = options.offset ?? 0;
  let totalRawFetched = 0;
  let hasMore = false;
  const collected: DeviceContactEntry[] = [];
  const seenIds = new Set<string>();

  for (let scan = 0; scan < maxScans; scan++) {
    const rawContacts = await Contact.getAllDetails(fields, {
      limit,
      offset: cursorOffset,
      sortOrder: ContactsSortOrder.GivenName,
      ...(trimmedName ? { name: trimmedName } : {}),
    });

    const rawCount = rawContacts.length;
    totalRawFetched += rawCount;
    cursorOffset += rawCount;
    hasMore = rawCount >= limit;

    for (let i = 0; i < rawCount; i++) {
      const entry = mapRawContactToEntry(rawContacts[i], cursorOffset - rawCount + i);
      if (!entry || seenIds.has(entry.id)) {
        continue;
      }
      if (prefixOnly && !matchesContactPrefix(entry.name, trimmedName)) {
        continue;
      }
      seenIds.add(entry.id);
      collected.push(entry);
    }

    if (collected.length > 0 || !hasMore) {
      break;
    }
  }

  return {
    contacts: collected,
    nextOffset: cursorOffset,
    hasMore,
    rawFetchedCount: totalRawFetched,
  };
}

/**
 * Paginates through all native contacts matching `prefix` in bounded 100-item chunks,
 * filtering strictly by leading prefix and deduplicating by normalized phone number
 * (important for Google address books with accumulated duplicate entries).
 */
export async function collectAllContactsByPrefix(
  prefix: string,
  options: {
    existingPhones: Set<string>;
    alreadySelectedPhones?: Set<string>;
    maxResults?: number;
    signal?: { cancelled: boolean };
    onProgress?: (progress: PrefixScanProgress) => void;
  }
): Promise<PrefixScanResult> {
  const trimmedPrefix = prefix.trim();
  if (!trimmedPrefix) {
    return {
      contacts: [],
      skippedDuplicates: 0,
      skippedExisting: 0,
      reachedCap: false,
      cancelled: false,
    };
  }

  const maxResults = options.maxResults ?? MAX_PREFIX_SCAN_UNIQUE;
  const fields = getContactQueryFields();
  const seenPhones = new Set<string>(options.alreadySelectedPhones ?? []);
  const seenIds = new Set<string>();
  const matched: DeviceContactEntry[] = [];

  let offset = 0;
  let scannedRaw = 0;
  let skippedDuplicates = 0;
  let skippedExisting = 0;
  let reachedCap = false;

  while (true) {
    if (options.signal?.cancelled) {
      return {
        contacts: matched,
        skippedDuplicates,
        skippedExisting,
        reachedCap,
        cancelled: true,
      };
    }

    const rawContacts = await Contact.getAllDetails(fields, {
      limit: CONTACTS_PAGE_SIZE,
      offset,
      sortOrder: ContactsSortOrder.GivenName,
      name: trimmedPrefix,
    });

    const rawCount = rawContacts.length;
    scannedRaw += rawCount;
    offset += rawCount;

    for (let i = 0; i < rawCount; i++) {
      const entry = mapRawContactToEntry(rawContacts[i], offset - rawCount + i);
      if (!entry || seenIds.has(entry.id)) {
        continue;
      }
      if (!matchesContactPrefix(entry.name, trimmedPrefix)) {
        continue;
      }
      seenIds.add(entry.id);

      const firstNewPhone = entry.phones.find((p) => !options.existingPhones.has(p.normalized));
      if (!firstNewPhone) {
        skippedExisting += 1;
        continue;
      }

      if (seenPhones.has(firstNewPhone.normalized)) {
        skippedDuplicates += 1;
        continue;
      }

      seenPhones.add(firstNewPhone.normalized);
      matched.push(entry);

      if (matched.length >= maxResults) {
        reachedCap = true;
        break;
      }
    }

    options.onProgress?.({
      scannedRaw,
      matchedUnique: matched.length,
      skippedDuplicates,
      skippedExisting,
    });

    if (reachedCap || rawCount < CONTACTS_PAGE_SIZE) {
      break;
    }
  }

  return {
    contacts: matched,
    skippedDuplicates,
    skippedExisting,
    reachedCap,
    cancelled: Boolean(options.signal?.cancelled),
  };
}

/**
 * Opens the OS native Contacts picker (`ACTION_PICK` on Android, `CNContactPicker` on iOS)
 * and loads details for ONLY the chosen contact. Zero memory overhead even on 60k+ address books.
 */
export async function pickSingleDeviceContact(): Promise<PickSingleContactResult> {
  const permission = await ensureContactsPermission();
  if (permission.status === 'unsupported') {
    return { status: 'unsupported' };
  }
  if (permission.status === 'denied') {
    return permission;
  }

  const picked = await Contact.presentPicker();
  if (!picked) {
    return { status: 'cancelled' };
  }

  const details = await picked.getDetails(getContactQueryFields());
  const entry = mapRawContactToEntry(details, 0);
  if (!entry) {
    const fallbackName = (details.fullName ?? '').trim();
    return { status: 'no_phone', name: fallbackName };
  }

  return { status: 'picked', contact: entry };
}

export async function loadDeviceContacts(): Promise<LoadDeviceContactsResult> {
  const permission = await ensureContactsPermission();
  if (permission.status === 'unsupported') {
    return { status: 'unsupported', contacts: [] };
  }
  if (permission.status === 'denied') {
    return {
      status: 'denied',
      canAskAgain: permission.canAskAgain,
      contacts: [],
    };
  }

  const page = await loadDeviceContactsPage({ offset: 0, limit: CONTACTS_PAGE_SIZE });
  return {
    status: 'granted',
    contacts: page.contacts,
    nextOffset: page.nextOffset,
    hasMore: page.hasMore,
  };
}
