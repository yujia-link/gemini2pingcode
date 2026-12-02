import { DNR_RULE_ID_BASE } from '../shared/constants.js';
import { prepareMarkdownContent, sanitizeMarkdownFilename } from '../shared/markdown-utils.js';
import {
  buildImportMarkdownUrl,
  buildPageTreeUrl,
  buildSpacesListUrl,
  normalizeBaseUrl,
  toHostPermissionPattern,
} from '../shared/pingcode-url.js';
import { buildWikiPageTree } from '../shared/wiki-tree.js';

let dnrRuleCounter = 0;

/**
 * Build the multipart/form-data payload expected by PingCode's Markdown importer.
 * Field order mirrors PingCode web UI: `parent_id` first (if set), then `uploadFile`.
 *
 * @param {{ markdown: string, filename: string, parentId?: string }} params
 * @returns {FormData}
 */
export function buildImportFormData({ markdown, filename, parentId }) {
  const formData = new FormData();
  const cleanParentId = String(parentId || '').trim();
  if (cleanParentId) {
    formData.append('parent_id', cleanParentId);
  }
  const mdBlob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  formData.append('uploadFile', mdBlob, filename);
  return formData;
}

/**
 * Parse and classify the HTTP response from PingCode's Markdown import API.
 * Expected success payload:
 *   { oid: "...", code: 200, data: { value: true, references: { filename: "xxx.md", uploaded_at: 1796222448382 } } }
 *
 * @param {{ status: number, contentType?: string, bodyText?: string, fallbackFilename?: string }} res
 */
export function parsePingCodeImportResponse({
  status,
  contentType = '',
  bodyText = '',
  fallbackFilename = '',
}) {
  const trimmed = String(bodyText || '').trim();
  const lowerType = String(contentType || '').toLowerCase();

  if (status === 401 || status === 403) {
    return {
      ok: false,
      errorCode: 'AUTH_REQUIRED',
      status,
      message: 'PingCode 登录会话已失效或当前账号无该空间写入权限，请先在浏览器中登录 PingCode 后重试。',
    };
  }

  // Reverse proxies / SSO gateways often return 200 with an HTML login page when session cookies expire.
  if (lowerType.includes('text/html') || /^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    return {
      ok: false,
      errorCode: 'AUTH_REQUIRED',
      status,
      message: '检测到 PingCode 返回了登录页面（会话可能已过期），请先在浏览器中打开 PingCode 登录后重试。',
    };
  }

  let parsed = null;
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (status >= 200 && status < 300 && parsed && typeof parsed === 'object') {
    const code = parsed.code;
    const value = parsed.data?.value;
    const refs = parsed.data?.references;

    if (code === 200 && (value === true || Boolean(refs?.filename))) {
      return {
        ok: true,
        status,
        oid: parsed.oid || '',
        filename: refs?.filename || fallbackFilename,
        uploadedAt: refs?.uploaded_at || Date.now(),
        raw: parsed,
      };
    }

    if (code === 401 || code === 403 || code === 100401 || code === 100403) {
      return {
        ok: false,
        errorCode: 'AUTH_REQUIRED',
        status,
        message: parsed.message || parsed.msg || 'PingCode 登录状态已失效，请重新登录后重试。',
        raw: parsed,
      };
    }

    const detail = parsed.message || parsed.msg || parsed.error || `业务返回码 ${code ?? 'unknown'}`;
    return {
      ok: false,
      errorCode: 'API_ERROR',
      status,
      message: `PingCode 导入失败：${detail}`,
      raw: parsed,
    };
  }

  if (status === 404) {
    return {
      ok: false,
      errorCode: 'NOT_FOUND',
      status,
      message: '未找到目标知识库或导入接口（HTTP 404），请检查 PingCode 域名与 Space ID 是否正确。',
    };
  }

  const serverDetail = parsed?.message || parsed?.msg || parsed?.error || trimmed.slice(0, 180);
  return {
    ok: false,
    errorCode: 'HTTP_ERROR',
    status,
    message: `PingCode 接口返回异常（HTTP ${status}）${serverDetail ? `：${serverDetail}` : ''}`,
    raw: parsed,
  };
}

/**
 * Temporarily register a declarativeNetRequest session rule so the background fetch
 * sends same-origin `Referer` (and `Origin` for POST) headers matching the PingCode web UI.
 */
async function withSameOriginHeaders(
  { endpointUrl, baseUrl, refererUrl, includeOrigin = true, dnrImpl },
  task
) {
  const dnr = dnrImpl ?? globalThis.chrome?.declarativeNetRequest;
  if (!dnr || typeof dnr.updateSessionRules !== 'function') {
    return task();
  }

  dnrRuleCounter = (dnrRuleCounter + 1) % 500;
  const ruleId = DNR_RULE_ID_BASE + dnrRuleCounter;
  const safeOrigin = normalizeBaseUrl(baseUrl);
  const safeReferer = refererUrl && refererUrl.startsWith(safeOrigin) ? refererUrl : `${safeOrigin}/wiki/`;

  const requestHeaders = [];
  if (includeOrigin) {
    requestHeaders.push({ header: 'Origin', operation: 'set', value: safeOrigin });
  }
  requestHeaders.push({ header: 'Referer', operation: 'set', value: safeReferer });

  let ruleInstalled = false;
  try {
    await dnr.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders,
          },
          condition: {
            urlFilter: endpointUrl,
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        },
      ],
    });
    ruleInstalled = true;
  } catch (err) {
    console.warn('[Gemini->PingCode] Failed to install DNR header rule, continuing with default headers:', err);
  }

  try {
    return await task();
  } finally {
    if (ruleInstalled) {
      try {
        await dnr.updateSessionRules({ removeRuleIds: [ruleId] });
      } catch (err) {
        console.warn('[Gemini->PingCode] Failed to clean up DNR header rule:', err);
      }
    }
  }
}

/**
 * Normalize & parse PingCode `selectable-visible-entries` Spaces list API response.
 * Expected payload:
 *   { code: 200, data: { value: [{ _id, name, identifier, color, name_pinyin, is_favorite, ... }], count: 21 } }
 *
 * @param {{ status: number, contentType?: string, bodyText?: string }} res
 */
export function parsePingCodeSpacesResponse({
  status,
  contentType = '',
  bodyText = '',
}) {
  const trimmed = String(bodyText || '').trim();
  const lowerType = String(contentType || '').toLowerCase();

  if (status === 401 || status === 403) {
    return {
      ok: false,
      errorCode: 'AUTH_REQUIRED',
      status,
      message: 'PingCode 登录会话已失效，请先在浏览器中登录 PingCode 后重试。',
    };
  }

  if (lowerType.includes('text/html') || /^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    return {
      ok: false,
      errorCode: 'AUTH_REQUIRED',
      status,
      message: '检测到 PingCode 返回了登录页面，本地会话可能已过期，请先登录 PingCode。',
    };
  }

  let parsed = null;
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (status >= 200 && status < 300 && parsed && typeof parsed === 'object') {
    const code = parsed.code;
    const rawList = parsed.data?.value;
    if (code === 200 && Array.isArray(rawList)) {
      const spaces = rawList
        .filter((item) => item && typeof item === 'object' && (item._id || item.id))
        .map((item) => ({
          id: String(item._id || item.id).trim(),
          name: String(item.name || '未命名知识库').trim(),
          identifier: String(item.identifier || '').trim(),
          color: String(item.color || '#56ABFB').trim(),
          pinyin: String(item.name_pinyin || '').trim(),
          isFavorite: item.is_favorite === 1 || item.is_favorite === true,
          team: String(item.team || '').trim(),
        }));

      // Keep starred spaces first while preserving PingCode's server order within each group.
      const favorites = spaces.filter((s) => s.isFavorite);
      const others = spaces.filter((s) => !s.isFavorite);
      const ordered = [...favorites, ...others];

      return {
        ok: true,
        status,
        spaces: ordered,
        count: typeof parsed.data?.count === 'number' ? parsed.data.count : ordered.length,
      };
    }

    if (code === 401 || code === 403 || code === 100401 || code === 100403) {
      return {
        ok: false,
        errorCode: 'AUTH_REQUIRED',
        status,
        message: parsed.message || parsed.msg || 'PingCode 登录状态已失效，请重新登录。',
      };
    }

    const detail = parsed.message || parsed.msg || parsed.error || `业务返回码 ${code ?? 'unknown'}`;
    return {
      ok: false,
      errorCode: 'API_ERROR',
      status,
      message: `获取 PingCode 知识库列表失败：${detail}`,
    };
  }

  const serverDetail = parsed?.message || parsed?.msg || parsed?.error || trimmed.slice(0, 160);
  return {
    ok: false,
    errorCode: 'HTTP_ERROR',
    status,
    message: `获取知识库列表接口异常（HTTP ${status}）${serverDetail ? `：${serverDetail}` : ''}`,
  };
}

/**
 * Fetch all visible PingCode Wiki spaces using local browser session cookies.
 *
 * @param {{ baseUrl: string, pageSize?: number, refererUrl?: string }} params
 * @param {{ fetchImpl?: typeof fetch, dnrImpl?: any, permissionsImpl?: any, nowImpl?: () => number }} [deps]
 */
export async function fetchPingCodeSpaces(params, deps = {}) {
  const { baseUrl, pageSize = 500, refererUrl } = params || {};
  const fetchFn = deps.fetchImpl ?? globalThis.fetch;
  const permissionsApi = deps.permissionsImpl ?? globalThis.chrome?.permissions;
  const nowFn = deps.nowImpl ?? Date.now;

  const origin = normalizeBaseUrl(baseUrl);
  if (!origin) {
    return {
      ok: false,
      errorCode: 'INVALID_TARGET',
      message: '请先配置有效的 PingCode 域名（例如 https://pingcode.asiic.cn）。',
    };
  }

  if (permissionsApi && typeof permissionsApi.contains === 'function') {
    const hasPerm = await permissionsApi.contains({
      origins: [toHostPermissionPattern(origin)],
    });
    if (!hasPerm) {
      return {
        ok: false,
        errorCode: 'PERMISSION_REQUIRED',
        message: `插件尚未获得 ${origin} 的访问权限，请先在插件弹窗中保存域名并授予站点权限。`,
        baseUrl: origin,
      };
    }
  }

  const endpointUrl = buildSpacesListUrl(origin, pageSize, nowFn());

  try {
    const response = await withSameOriginHeaders(
      {
        endpointUrl,
        baseUrl: origin,
        refererUrl: refererUrl || `${origin}/wiki/`,
        includeOrigin: false,
        dnrImpl: deps.dnrImpl,
      },
      () =>
        fetchFn(endpointUrl, {
          method: 'GET',
          credentials: 'include',
          headers: {
            Accept: 'application/json, text/plain, */*',
          },
        })
    );

    const bodyText = await response.text();
    const contentType = response.headers?.get?.('content-type') || '';
    const parsed = parsePingCodeSpacesResponse({
      status: response.status,
      contentType,
      bodyText,
    });

    return {
      ...parsed,
      baseUrl: origin,
      wikiUrl: `${origin}/wiki/`,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      message: `无法连接 PingCode 获取知识库列表（${origin}）：${err?.message || err}`,
      baseUrl: origin,
      wikiUrl: `${origin}/wiki/`,
    };
  }
}

/**
 * Parse PingCode `page-tree-v2` API response and construct a sorted nested navigation tree.
 * @param {{ status: number, contentType?: string, bodyText?: string, spaceId?: string }} res
 */
export function parsePingCodePageTreeResponse({
  status,
  contentType = '',
  bodyText = '',
  spaceId = '',
}) {
  const trimmed = String(bodyText || '').trim();
  const lowerType = String(contentType || '').toLowerCase();

  if (status === 401 || status === 403) {
    return {
      ok: false,
      errorCode: 'AUTH_REQUIRED',
      status,
      message: 'PingCode 登录会话已失效或无该知识库访问权限，请先登录 PingCode 后重试。',
    };
  }

  if (lowerType.includes('text/html') || /^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    return {
      ok: false,
      errorCode: 'AUTH_REQUIRED',
      status,
      message: '检测到 PingCode 返回了登录页面，本地会话可能已过期，请先登录 PingCode。',
    };
  }

  let parsed = null;
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (status >= 200 && status < 300 && parsed && typeof parsed === 'object') {
    const code = parsed.code;
    const rawList = parsed.data?.value;
    if (code === 200 && Array.isArray(rawList)) {
      const { roots, flatCount, folderCount } = buildWikiPageTree(rawList, spaceId);
      return {
        ok: true,
        status,
        spaceId,
        tree: roots,
        flatCount,
        folderCount,
      };
    }

    if (code === 401 || code === 403 || code === 100401 || code === 100403) {
      return {
        ok: false,
        errorCode: 'AUTH_REQUIRED',
        status,
        message: parsed.message || parsed.msg || 'PingCode 登录状态已失效，请重新登录。',
      };
    }

    const detail = parsed.message || parsed.msg || parsed.error || `业务返回码 ${code ?? 'unknown'}`;
    return {
      ok: false,
      errorCode: 'API_ERROR',
      status,
      message: `获取 PingCode 目录树失败：${detail}`,
    };
  }

  if (status === 404) {
    return {
      ok: false,
      errorCode: 'NOT_FOUND',
      status,
      message: '未找到目标知识库（HTTP 404），请检查域名与 Space ID 是否正确。',
    };
  }

  const serverDetail = parsed?.message || parsed?.msg || parsed?.error || trimmed.slice(0, 160);
  return {
    ok: false,
    errorCode: 'HTTP_ERROR',
    status,
    message: `获取目录树接口异常（HTTP ${status}）${serverDetail ? `：${serverDetail}` : ''}`,
  };
}

/**
 * Fetch PingCode Wiki left navigation tree for a given Space using local browser session cookies.
 *
 * @param {{ baseUrl: string, spaceId: string, wikiUrl?: string }} params
 * @param {{ fetchImpl?: typeof fetch, dnrImpl?: any, permissionsImpl?: any, nowImpl?: () => number }} [deps]
 */
export async function fetchPingCodePageTree(params, deps = {}) {
  const { baseUrl, spaceId, wikiUrl } = params || {};
  const fetchFn = deps.fetchImpl ?? globalThis.fetch;
  const permissionsApi = deps.permissionsImpl ?? globalThis.chrome?.permissions;
  const nowFn = deps.nowImpl ?? Date.now;

  const origin = normalizeBaseUrl(baseUrl);
  const cleanSpaceId = String(spaceId || '').trim();
  if (!origin || !cleanSpaceId) {
    return {
      ok: false,
      errorCode: 'INVALID_TARGET',
      message: '缺少有效的 PingCode 域名或 Space ID。',
    };
  }

  if (permissionsApi && typeof permissionsApi.contains === 'function') {
    const hasPerm = await permissionsApi.contains({
      origins: [toHostPermissionPattern(origin)],
    });
    if (!hasPerm) {
      return {
        ok: false,
        errorCode: 'PERMISSION_REQUIRED',
        message: `插件尚未获得 ${origin} 的访问权限，请先在插件弹窗中授予该站点权限。`,
        baseUrl: origin,
      };
    }
  }

  const endpointUrl = buildPageTreeUrl(origin, cleanSpaceId, nowFn());

  try {
    const response = await withSameOriginHeaders(
      {
        endpointUrl,
        baseUrl: origin,
        refererUrl: wikiUrl,
        includeOrigin: false,
        dnrImpl: deps.dnrImpl,
      },
      () =>
        fetchFn(endpointUrl, {
          method: 'GET',
          credentials: 'include',
          headers: {
            Accept: 'application/json, text/plain, */*',
          },
        })
    );

    const bodyText = await response.text();
    const contentType = response.headers?.get?.('content-type') || '';
    const parsed = parsePingCodePageTreeResponse({
      status: response.status,
      contentType,
      bodyText,
      spaceId: cleanSpaceId,
    });

    return {
      ...parsed,
      baseUrl: origin,
      wikiUrl: wikiUrl || `${origin}/wiki/`,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      message: `无法连接 PingCode 获取目录树（${origin}）：${err?.message || err}`,
      baseUrl: origin,
      wikiUrl: wikiUrl || `${origin}/wiki/`,
    };
  }
}

/**
 * Upload Markdown text as a `.md` file to PingCode Wiki using local browser cookies.
 *
 * @param {{
 *   target: { id?: string, name?: string, baseUrl: string, spaceId: string, parentId?: string, wikiUrl?: string },
 *   title: string,
 *   markdown: string,
 *   promptText?: string,
 *   sourceUrl?: string,
 *   prependPromptQuote?: boolean,
 * }} params
 * @param {{ fetchImpl?: typeof fetch, dnrImpl?: any, permissionsImpl?: any }} [deps]
 */
export async function importMarkdownToPingCode(params, deps = {}) {
  const { target, title, markdown, promptText, sourceUrl, prependPromptQuote } = params || {};
  const fetchFn = deps.fetchImpl ?? globalThis.fetch;
  const permissionsApi = deps.permissionsImpl ?? globalThis.chrome?.permissions;

  if (!target || !target.baseUrl || !target.spaceId) {
    return {
      ok: false,
      errorCode: 'INVALID_TARGET',
      message: '尚未配置有效的 PingCode 目标知识库，请点击浏览器工具栏插件图标完成配置。',
    };
  }

  const origin = normalizeBaseUrl(target.baseUrl);
  const endpointUrl = buildImportMarkdownUrl(origin, target.spaceId);

  // Verify host permission before sending request so custom domains get an actionable prompt.
  if (permissionsApi && typeof permissionsApi.contains === 'function') {
    const pattern = toHostPermissionPattern(origin);
    const hasPerm = await permissionsApi.contains({ origins: [pattern] });
    if (!hasPerm) {
      return {
        ok: false,
        errorCode: 'PERMISSION_REQUIRED',
        message: `插件尚未获得 ${origin} 的访问权限，请在插件弹窗中保存该目标并授予站点权限。`,
      };
    }
  }

  const preparedMarkdown = prepareMarkdownContent(markdown, {
    prependPromptQuote: Boolean(prependPromptQuote),
    promptText,
    sourceUrl,
  });

  if (!preparedMarkdown) {
    return {
      ok: false,
      errorCode: 'EMPTY_CONTENT',
      message: '未获取到有效的 Markdown 内容，请确认 Gemini 回答已生成完毕后重试。',
    };
  }

  const filename = sanitizeMarkdownFilename(title);
  const formData = buildImportFormData({
    markdown: preparedMarkdown,
    filename,
    parentId: target.parentId,
  });

  try {
    const response = await withSameOriginHeaders(
      {
        endpointUrl,
        baseUrl: origin,
        refererUrl: target.wikiUrl,
        dnrImpl: deps.dnrImpl,
      },
      () =>
        fetchFn(endpointUrl, {
          method: 'POST',
          credentials: 'include',
          headers: {
            Accept: '*/*',
          },
          body: formData,
        })
    );

    const bodyText = await response.text();
    const contentType = response.headers?.get?.('content-type') || '';
    const parsed = parsePingCodeImportResponse({
      status: response.status,
      contentType,
      bodyText,
      fallbackFilename: filename,
    });

    if (parsed.ok) {
      return {
        ...parsed,
        targetName: target.name || target.spaceId,
        wikiUrl: target.wikiUrl || `${origin}/wiki/`,
        baseUrl: origin,
      };
    }

    return {
      ...parsed,
      wikiUrl: target.wikiUrl || `${origin}/wiki/`,
      baseUrl: origin,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      message: `无法连接到 PingCode（${origin}），请检查网络/内网 VPN 状态后重试。详情：${err?.message || err}`,
      wikiUrl: target.wikiUrl || `${origin}/wiki/`,
      baseUrl: origin,
    };
  }
}

/**
 * Inspect local browser cookies for the target PingCode origin to give instant login status feedback.
 * Looks for PingCode session cookies (`s-<tenantId>`, `wt_aid`, `d-aid`).
 *
 * @param {string} baseUrl
 * @param {{ cookiesImpl?: any, permissionsImpl?: any }} [deps]
 */
export async function checkPingCodeSession(baseUrl, deps = {}) {
  const origin = normalizeBaseUrl(baseUrl);
  if (!origin) {
    return { validUrl: false, hasPermission: false, loggedIn: false, cookieCount: 0 };
  }

  const permissionsApi = deps.permissionsImpl ?? globalThis.chrome?.permissions;
  const cookiesApi = deps.cookiesImpl ?? globalThis.chrome?.cookies;

  if (permissionsApi && typeof permissionsApi.contains === 'function') {
    const hasPermission = await permissionsApi.contains({
      origins: [toHostPermissionPattern(origin)],
    });
    if (!hasPermission) {
      return { validUrl: true, hasPermission: false, loggedIn: false, cookieCount: 0, origin };
    }
  }

  if (!cookiesApi || typeof cookiesApi.getAll !== 'function') {
    return { validUrl: true, hasPermission: true, loggedIn: false, cookieCount: 0, origin };
  }

  const cookies = await cookiesApi.getAll({ url: origin });
  const names = cookies.map((c) => c.name);
  const hasTenantSession = names.some((name) => /^s-[a-f0-9]{12,}$/i.test(name));
  const hasWtAuth = names.includes('wt_aid') || names.includes('d-aid') || names.includes('sid');
  const loggedIn = hasTenantSession || (hasWtAuth && cookies.length >= 2);

  return {
    validUrl: true,
    hasPermission: true,
    loggedIn,
    hasTenantSession,
    cookieCount: cookies.length,
    origin,
  };
}
