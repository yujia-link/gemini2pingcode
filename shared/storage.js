import { DEFAULT_CONFIG, MAX_HISTORY_ITEMS, STORAGE_KEYS } from './constants.js';
import { normalizeBaseUrl } from './pingcode-url.js';

function cloneDefaultConfig() {
  const memoryCopy = {};
  for (const [k, v] of Object.entries(DEFAULT_CONFIG.spaceDirectoryMemory || {})) {
    memoryCopy[k] = { ...v };
  }
  return {
    ...DEFAULT_CONFIG,
    spaceDirectoryMemory: memoryCopy,
  };
}

/**
 * Normalize persisted config (including seamless migration from legacy `targets[]` format).
 * @param {any} raw
 */
export function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return cloneDefaultConfig();
  }

  // Seamless migration from earlier targets[] schema if present.
  let baseUrl = normalizeBaseUrl(raw.baseUrl || '');
  let selectedSpaceId = String(raw.selectedSpaceId || '').trim();
  let selectedSpaceName = String(raw.selectedSpaceName || '').trim();
  let selectedSpaceIdentifier = String(raw.selectedSpaceIdentifier || '').trim();
  let selectedParentId = typeof raw.selectedParentId === 'string' ? raw.selectedParentId.trim() : '';
  let selectedParentShortId = String(raw.selectedParentShortId || '').trim();
  let selectedParentPathLabel = String(raw.selectedParentPathLabel || '').trim();

  const spaceDirectoryMemory = {};
  if (raw.spaceDirectoryMemory && typeof raw.spaceDirectoryMemory === 'object') {
    for (const [sid, entry] of Object.entries(raw.spaceDirectoryMemory)) {
      if (!sid || !entry || typeof entry !== 'object') continue;
      spaceDirectoryMemory[sid] = {
        parentId: String(entry.parentId || '').trim(),
        shortId: String(entry.shortId || '').trim(),
        pathLabel: String(entry.pathLabel || '').trim(),
      };
    }
  }

  if (!baseUrl && Array.isArray(raw.targets) && raw.targets.length > 0) {
    const active = raw.targets.find((t) => t.id === raw.activeTargetId) || raw.targets[0];
    baseUrl = normalizeBaseUrl(active?.baseUrl || '');
    selectedSpaceId = selectedSpaceId || String(active?.spaceId || '').trim();
    selectedSpaceName = selectedSpaceName || String(active?.name || '').trim();
    selectedParentId = selectedParentId || String(active?.parentId || '').trim();
    const wikiMatch = String(active?.wikiUrl || '').match(
      /\/wiki\/spaces\/([^/?#]+)(?:\/pages\/([^/?#]+))?/i
    );
    if (wikiMatch) {
      selectedSpaceIdentifier = selectedSpaceIdentifier || wikiMatch[1] || '';
      selectedParentShortId = selectedParentShortId || wikiMatch[2] || '';
    }
    if (selectedSpaceId && !spaceDirectoryMemory[selectedSpaceId]) {
      spaceDirectoryMemory[selectedSpaceId] = {
        parentId: selectedParentId,
        shortId: selectedParentShortId,
        pathLabel: selectedParentPathLabel,
      };
    }
  }

  if (!baseUrl) {
    baseUrl = DEFAULT_CONFIG.baseUrl;
  }

  return {
    baseUrl,
    selectedSpaceId,
    selectedSpaceName,
    selectedSpaceIdentifier,
    selectedParentId,
    selectedParentShortId,
    selectedParentPathLabel,
    spaceDirectoryMemory,
    silentExport: Boolean(raw.silentExport),
    prependPromptQuote: Boolean(raw.prependPromptQuote),
  };
}

/**
 * Read extension configuration from chrome.storage.local.
 */
export async function getConfig() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.CONFIG);
  if (!result[STORAGE_KEYS.CONFIG]) {
    const initial = cloneDefaultConfig();
    await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: initial });
    return initial;
  }
  return normalizeConfig(result[STORAGE_KEYS.CONFIG]);
}

/**
 * Persist extension configuration to chrome.storage.local.
 * @param {any} nextConfig
 */
export async function saveConfig(nextConfig) {
  const normalized = normalizeConfig(nextConfig);
  await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: normalized });
  return normalized;
}

/**
 * Get export history list.
 */
export async function getHistory() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  return Array.isArray(result[STORAGE_KEYS.HISTORY]) ? result[STORAGE_KEYS.HISTORY] : [];
}

/**
 * Prepend an export history record, capping list size.
 * @param {object} entry
 */
export async function appendHistory(entry) {
  const existing = await getHistory();
  const next = [entry, ...existing].slice(0, MAX_HISTORY_ITEMS);
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });
  return next;
}

/**
 * Clear export history.
 */
export async function clearHistory() {
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: [] });
  return [];
}
