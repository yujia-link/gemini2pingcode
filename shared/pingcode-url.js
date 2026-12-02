import { OBJECT_ID_REGEX } from './constants.js';

/**
 * Normalize a user-entered PingCode base URL into an origin (scheme + host + optional port).
 * @param {string} input
 * @returns {string}
 */
export function normalizeBaseUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin;
  } catch {
    return '';
  }
}

/**
 * Build Chrome host permission pattern (`https://host/*`) from a PingCode URL.
 * @param {string} baseUrl
 * @returns {string}
 */
export function toHostPermissionPattern(baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  return origin ? `${origin}/*` : '';
}

/**
 * Validate a 24-character hex PingCode ObjectId.
 * @param {string} id
 * @returns {boolean}
 */
export function isValidObjectId(id) {
  return OBJECT_ID_REGEX.test(String(id || '').trim());
}

/**
 * Build the PingCode Wiki Markdown import endpoint URL.
 * Verified against PingCode internal importer API:
 *   POST /api/wiki/importer/spaces/{spaceId}/import-pages/markdown
 * @param {string} baseUrl
 * @param {string} spaceId
 * @returns {string}
 */
export function buildImportMarkdownUrl(baseUrl, spaceId) {
  const origin = normalizeBaseUrl(baseUrl);
  const cleanSpaceId = String(spaceId || '').trim();
  if (!origin) {
    throw new Error('PingCode 域名格式无效，请输入完整地址（例如 https://pingcode.asiic.cn）');
  }
  if (!cleanSpaceId) {
    throw new Error('请填写目标知识库 Space ID');
  }
  return `${origin}/api/wiki/importer/spaces/${encodeURIComponent(cleanSpaceId)}/import-pages/markdown`;
}

/**
 * Build the PingCode Wiki visible spaces list endpoint URL.
 * Verified against PingCode internal API:
 *   GET /api/wiki/pilot/selectable-visible-entries?ps=500&t={timestamp}
 * @param {string} baseUrl
 * @param {number} [pageSize]
 * @param {number} [timestamp]
 * @returns {string}
 */
export function buildSpacesListUrl(baseUrl, pageSize = 500, timestamp = Date.now()) {
  const origin = normalizeBaseUrl(baseUrl);
  if (!origin) {
    throw new Error('PingCode 域名格式无效，请输入完整地址（例如 https://pingcode.asiic.cn）');
  }
  return `${origin}/api/wiki/pilot/selectable-visible-entries?ps=${encodeURIComponent(String(pageSize))}&t=${encodeURIComponent(String(timestamp))}`;
}

/**
 * Build the PingCode Wiki left navigation tree API endpoint URL.
 * Verified against PingCode internal API:
 *   GET /api/wiki/spaces/{spaceId}/page-tree-v2?scene=simple&only_fetch=child&t={timestamp}
 * @param {string} baseUrl
 * @param {string} spaceId
 * @param {number} [timestamp]
 * @returns {string}
 */
export function buildPageTreeUrl(baseUrl, spaceId, timestamp = Date.now()) {
  const origin = normalizeBaseUrl(baseUrl);
  const cleanSpaceId = String(spaceId || '').trim();
  if (!origin) {
    throw new Error('PingCode 域名格式无效，请输入完整地址（例如 https://pingcode.asiic.cn）');
  }
  if (!cleanSpaceId) {
    throw new Error('请填写目标知识库 Space ID');
  }
  return `${origin}/api/wiki/spaces/${encodeURIComponent(cleanSpaceId)}/page-tree-v2?scene=simple&only_fetch=child&t=${encodeURIComponent(String(timestamp))}`;
}

/**
 * Build a direct PingCode Wiki page/space URL using spaceIdentifier (or spaceKey from existingWikiUrl)
 * and a selected tree node's short_id.
 * @param {{ baseUrl: string, spaceIdentifier?: string, existingWikiUrl?: string, shortId?: string }} params
 * @returns {string}
 */
export function buildWikiPageUrl({
  baseUrl,
  spaceIdentifier = '',
  existingWikiUrl = '',
  shortId = '',
}) {
  const origin = normalizeBaseUrl(baseUrl);
  if (!origin) return existingWikiUrl || '';

  let spaceKey = String(spaceIdentifier || '').trim();
  if (!spaceKey) {
    const spaceMatch = String(existingWikiUrl || '').match(/\/wiki\/spaces\/([^/?#]+)/i);
    spaceKey = spaceMatch ? spaceMatch[1] : '';
  }
  const cleanShortId = String(shortId || '').trim();

  if (spaceKey && cleanShortId) {
    return `${origin}/wiki/spaces/${encodeURIComponent(spaceKey)}/pages/${encodeURIComponent(cleanShortId)}`;
  }
  if (spaceKey) {
    return `${origin}/wiki/spaces/${encodeURIComponent(spaceKey)}`;
  }
  return existingWikiUrl || `${origin}/wiki/`;
}

/**
 * Extract PingCode Wiki spaceId and parentId from browser PerformanceResourceTiming URLs
 * captured on an open PingCode Wiki tab.
 * Scans from newest to oldest so SPA navigation yields the currently viewed space/page.
 *
 * @param {string[]} resourceUrls
 * @param {string} [pageUrl]
 * @returns {{ spaceId: string, parentId: string, spaceKey: string, pageKey: string }}
 */
export function extractPingCodeIdsFromResources(resourceUrls = [], pageUrl = '') {
  let spaceKey = '';
  let pageKey = '';

  if (pageUrl) {
    const urlMatch = String(pageUrl).match(/\/wiki\/spaces\/([^/?#]+)(?:\/pages\/([^/?#]+))?/i);
    if (urlMatch) {
      spaceKey = urlMatch[1] || '';
      pageKey = urlMatch[2] || '';
    }
  }

  let spaceId = '';
  let parentId = '';

  // Scan backwards (most recent API calls first)
  for (let i = resourceUrls.length - 1; i >= 0; i -= 1) {
    const url = String(resourceUrls[i] || '');
    if (!url.includes('/api/wiki/')) continue;

    if (!spaceId) {
      const spaceMatch = url.match(/\/api\/wiki\/(?:[^/]+\/)*spaces\/([a-f0-9]{24})(?:[/?#]|$)/i);
      if (spaceMatch) {
        spaceId = spaceMatch[1];
      }
    }

    if (!parentId) {
      const pageMatch = url.match(/\/api\/wiki\/(?:[^/]+\/)*pages\/([a-f0-9]{24})(?:[/?#]|$)/i);
      if (pageMatch) {
        parentId = pageMatch[1];
      }
    }

    if (spaceId && parentId) break;
  }

  return { spaceId, parentId, spaceKey, pageKey };
}

/**
 * Clean PingCode page document.title into a readable preset label.
 * @param {string} documentTitle
 * @param {string} [spaceKey]
 * @returns {string}
 */
export function cleanPingCodePageTitle(documentTitle, spaceKey = '') {
  const raw = String(documentTitle || '').trim();
  const stripped = raw
    .replace(/\s*[-–—|]\s*(PingCode\s*Wiki|PingCode|知识库).*$/i, '')
    .trim();
  if (stripped) {
    return spaceKey ? `${stripped} (${spaceKey})` : stripped;
  }
  return spaceKey ? `PingCode Wiki (${spaceKey})` : 'PingCode 知识库';
}
