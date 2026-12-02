import { MESSAGE_TYPES } from '../shared/constants.js';
import { buildWikiPageUrl, normalizeBaseUrl } from '../shared/pingcode-url.js';
import { appendHistory, clearHistory, getConfig, getHistory, saveConfig } from '../shared/storage.js';
import {
  checkPingCodeSession,
  fetchPingCodePageTree,
  fetchPingCodeSpaces,
  importMarkdownToPingCode,
} from './pingcode-api.js';

chrome.runtime.onInstalled.addListener(async () => {
  await getConfig();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  handleMessage(message)
    .then((result) => sendResponse(result))
    .catch((err) => {
      console.error('[Gemini->PingCode] Unhandled message error:', err);
      sendResponse({
        ok: false,
        errorCode: 'INTERNAL_ERROR',
        message: err?.message || '插件内部发生未知错误',
      });
    });

  return true;
});

async function handleMessage(message) {
  switch (message.type) {
    case MESSAGE_TYPES.GET_CONFIG: {
      const config = await getConfig();
      return { ok: true, config };
    }

    case MESSAGE_TYPES.SAVE_CONFIG: {
      const config = await saveConfig(message.config);
      return { ok: true, config };
    }

    case MESSAGE_TYPES.CHECK_SESSION: {
      const config = await getConfig();
      const session = await checkPingCodeSession(message.baseUrl || config.baseUrl);
      return { ok: true, session };
    }

    case MESSAGE_TYPES.FETCH_SPACES: {
      const config = await getConfig();
      const baseUrl = normalizeBaseUrl(message.baseUrl || config.baseUrl);
      return fetchPingCodeSpaces({ baseUrl });
    }

    case MESSAGE_TYPES.FETCH_PAGE_TREE: {
      const config = await getConfig();
      const baseUrl = normalizeBaseUrl(message.baseUrl || config.baseUrl);
      const spaceId = String(message.spaceId || config.selectedSpaceId || '').trim();
      const spaceIdentifier = String(
        message.spaceIdentifier || config.selectedSpaceIdentifier || ''
      ).trim();
      const wikiUrl =
        message.wikiUrl ||
        buildWikiPageUrl({
          baseUrl,
          spaceIdentifier,
        });

      return fetchPingCodePageTree({ baseUrl, spaceId, wikiUrl });
    }

    case MESSAGE_TYPES.GET_HISTORY: {
      const history = await getHistory();
      return { ok: true, history };
    }

    case MESSAGE_TYPES.CLEAR_HISTORY: {
      await clearHistory();
      return { ok: true, history: [] };
    }

    case MESSAGE_TYPES.EXPORT_MARKDOWN: {
      const config = await getConfig();
      const payload = message.payload || {};

      const baseUrl = normalizeBaseUrl(payload.baseUrl || config.baseUrl);
      const spaceId = String(payload.spaceId || config.selectedSpaceId || '').trim();
      const spaceName = String(payload.spaceName || config.selectedSpaceName || '').trim();
      const spaceIdentifier = String(
        payload.spaceIdentifier ?? config.selectedSpaceIdentifier ?? ''
      ).trim();

      if (!baseUrl || !spaceId) {
        return {
          ok: false,
          errorCode: 'NO_TARGET',
          message: '尚未选择目标知识库，请在弹窗中选择知识库或在插件图标中完成配置。',
        };
      }

      const hasParentOverride = typeof payload.parentId === 'string';
      const rememberedDir = config.spaceDirectoryMemory?.[spaceId];
      const resolvedParentId = hasParentOverride
        ? payload.parentId.trim()
        : (rememberedDir?.parentId ?? config.selectedParentId ?? '');
      const resolvedShortId = hasParentOverride
        ? String(payload.parentShortId || '').trim()
        : (rememberedDir?.shortId ?? config.selectedParentShortId ?? '');
      const resolvedPathLabel = hasParentOverride
        ? String(payload.parentPathLabel || '').trim()
        : (rememberedDir?.pathLabel ?? config.selectedParentPathLabel ?? '');

      const resolvedWikiUrl = buildWikiPageUrl({
        baseUrl,
        spaceIdentifier,
        shortId: resolvedShortId,
      });

      const spaceDisplay = spaceName || spaceIdentifier || spaceId;
      const targetDisplayLabel =
        resolvedPathLabel && resolvedPathLabel !== '知识库根目录'
          ? `${spaceDisplay} / ${resolvedPathLabel}`
          : spaceDisplay;

      // Remember selected Space and its chosen directory for future / silent exports.
      const nextMemory = {
        ...(config.spaceDirectoryMemory || {}),
        [spaceId]: {
          parentId: resolvedParentId,
          shortId: resolvedShortId,
          pathLabel: resolvedPathLabel,
        },
      };

      await saveConfig({
        ...config,
        baseUrl,
        selectedSpaceId: spaceId,
        selectedSpaceName: spaceDisplay,
        selectedSpaceIdentifier: spaceIdentifier,
        selectedParentId: resolvedParentId,
        selectedParentShortId: resolvedShortId,
        selectedParentPathLabel: resolvedPathLabel,
        spaceDirectoryMemory: nextMemory,
      });

      const prependPromptQuote =
        typeof payload.prependPromptQuote === 'boolean'
          ? payload.prependPromptQuote
          : config.prependPromptQuote;

      const result = await importMarkdownToPingCode({
        target: {
          name: targetDisplayLabel,
          baseUrl,
          spaceId,
          parentId: resolvedParentId,
          wikiUrl: resolvedWikiUrl,
        },
        title: payload.title || '',
        markdown: payload.markdown || '',
        promptText: payload.promptText || '',
        sourceUrl: payload.sourceUrl || '',
        prependPromptQuote,
      });

      if (result.ok) {
        await appendHistory({
          id: result.oid || `exp-${Date.now()}`,
          filename: result.filename,
          targetName: targetDisplayLabel,
          wikiUrl: result.wikiUrl,
          exportedAt: result.uploadedAt || Date.now(),
        });
      }

      return result;
    }

    default:
      return { ok: false, errorCode: 'UNKNOWN_MESSAGE', message: `未知消息类型: ${message.type}` };
  }
}
