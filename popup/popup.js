import { MESSAGE_TYPES } from '../shared/constants.js';
import {
  buildWikiPageUrl,
  normalizeBaseUrl,
  toHostPermissionPattern,
} from '../shared/pingcode-url.js';
import { findNodePath } from '../shared/wiki-tree.js';

const els = {
  hostForm: document.getElementById('hostForm'),
  inputBaseUrl: document.getElementById('inputBaseUrl'),
  useCurrentTabHostBtn: document.getElementById('useCurrentTabHostBtn'),
  statusDot: document.getElementById('statusDot'),
  statusTitle: document.getElementById('statusTitle'),
  statusDesc: document.getElementById('statusDesc'),
  refreshAllBtn: document.getElementById('refreshAllBtn'),
  grantPermBtn: document.getElementById('grantPermBtn'),
  openPingCodeLink: document.getElementById('openPingCodeLink'),
  bannerMsg: document.getElementById('bannerMsg'),
  refreshSpacesBtn: document.getElementById('refreshSpacesBtn'),
  spaceSelect: document.getElementById('spaceSelect'),
  popupTreeSearch: document.getElementById('popupTreeSearch'),
  popupTreeFolderOnlyBtn: document.getElementById('popupTreeFolderOnlyBtn'),
  refreshTreeBtn: document.getElementById('refreshTreeBtn'),
  popupTreeList: document.getElementById('popupTreeList'),
  selectedSummary: document.getElementById('selectedSummary'),
  prefSilentExport: document.getElementById('prefSilentExport'),
  prefPrependPrompt: document.getElementById('prefPrependPrompt'),
  historyList: document.getElementById('historyList'),
  clearHistoryBtn: document.getElementById('clearHistoryBtn'),
};

const state = {
  config: null,
  history: [],
  spaces: [],
  tree: {
    nodes: [],
    expandedIds: new Set(),
    onlyFolders: false,
    search: '',
    loadToken: 0,
  },
};

function sendMessage(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(resp);
    });
  });
}

function showBanner(text, type = 'info') {
  els.bannerMsg.textContent = text;
  els.bannerMsg.className = `banner-msg ${type}`;
  els.bannerMsg.hidden = false;
}

function hideBanner() {
  els.bannerMsg.hidden = true;
}

async function ensureHostPermission(origin) {
  const pattern = toHostPermissionPattern(origin);
  if (!pattern) return false;
  const already = await chrome.permissions.contains({ origins: [pattern] });
  if (already) return true;
  return chrome.permissions.request({ origins: [pattern] });
}

async function persistConfig(nextConfig) {
  const resp = await sendMessage({
    type: MESSAGE_TYPES.SAVE_CONFIG,
    config: nextConfig,
  });
  if (resp?.ok) {
    state.config = resp.config;
    renderPreferences();
    updateOpenWikiLink();
    updateSelectedSummary();
  }
}

function updateOpenWikiLink() {
  if (!state.config?.baseUrl) {
    els.openPingCodeLink.hidden = true;
    return;
  }
  const href = buildWikiPageUrl({
    baseUrl: state.config.baseUrl,
    spaceIdentifier: state.config.selectedSpaceIdentifier || '',
    shortId: state.config.selectedParentShortId || '',
  });
  els.openPingCodeLink.href = href;
  els.openPingCodeLink.hidden = false;
}

function updateSelectedSummary() {
  const spaceName = state.config?.selectedSpaceName || state.config?.selectedSpaceIdentifier || '未选择知识库';
  const parentId = state.config?.selectedParentId || '';
  if (!state.config?.selectedSpaceId) {
    els.selectedSummary.textContent = '当前默认位置：尚未选择知识库';
    return;
  }
  if (!parentId) {
    els.selectedSummary.textContent = `当前默认位置：${spaceName} / 知识库根目录`;
    return;
  }
  const pathNodes = findNodePath(state.tree.nodes, parentId);
  if (pathNodes.length > 0) {
    const label = pathNodes.map((n) => n.name).join(' / ');
    els.selectedSummary.textContent = `当前默认位置：${spaceName} / ${label}`;
  } else if (state.config?.selectedParentPathLabel) {
    els.selectedSummary.textContent = `当前默认位置：${spaceName} / ${state.config.selectedParentPathLabel}`;
  } else {
    els.selectedSummary.textContent = `当前默认位置：${spaceName} / 指定目录`;
  }
}

async function refreshSessionStatus() {
  const baseUrl = state.config?.baseUrl;
  if (!baseUrl) {
    els.statusDot.className = 'status-dot warn';
    els.statusTitle.textContent = '尚未配置 PingCode 服务地址';
    els.statusDesc.textContent = '请在上方输入域名后保存';
    els.grantPermBtn.hidden = true;
    els.openPingCodeLink.hidden = true;
    return false;
  }

  els.statusDot.className = 'status-dot';
  els.statusTitle.textContent = '正在检测本地会话...';
  els.statusDesc.textContent = baseUrl;
  els.grantPermBtn.hidden = true;
  updateOpenWikiLink();

  try {
    const resp = await sendMessage({
      type: MESSAGE_TYPES.CHECK_SESSION,
      baseUrl,
    });
    const session = resp?.session;
    if (!session?.validUrl) {
      els.statusDot.className = 'status-dot err';
      els.statusTitle.textContent = 'PingCode 域名格式无效';
      els.statusDesc.textContent = baseUrl;
      return false;
    }

    if (!session.hasPermission) {
      els.statusDot.className = 'status-dot warn';
      els.statusTitle.textContent = '需要授予站点访问权限';
      els.statusDesc.textContent = session.origin;
      els.grantPermBtn.hidden = false;
      els.grantPermBtn.dataset.origin = session.origin;
      return false;
    }

    if (session.loggedIn) {
      els.statusDot.className = 'status-dot ok';
      els.statusTitle.textContent = 'PingCode 本地会话已就绪';
      els.statusDesc.textContent = `${session.origin.replace(/^https?:\/\//, '')} · 检测到 ${session.cookieCount} 项会话 Cookie`;
      els.openPingCodeLink.textContent = '打开 Wiki ↗';
      return true;
    }

    els.statusDot.className = 'status-dot warn';
    els.statusTitle.textContent = '未检测到 PingCode 登录会话';
    els.statusDesc.textContent = `请先在浏览器中登录 ${session.origin}`;
    els.openPingCodeLink.textContent = '去登录 ↗';
    return false;
  } catch (err) {
    els.statusDot.className = 'status-dot err';
    els.statusTitle.textContent = '会话检测失败';
    els.statusDesc.textContent = err?.message || '请稍后重试';
    return false;
  }
}

function populateSpaceSelect(spaces) {
  const select = els.spaceSelect;
  select.textContent = '';

  if (!spaces || spaces.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '暂无可用知识库（请确认已登录 PingCode）';
    select.appendChild(opt);
    select.disabled = true;
    return;
  }

  select.disabled = false;
  const favs = spaces.filter((s) => s.isFavorite);
  const others = spaces.filter((s) => !s.isFavorite);

  const appendItems = (parent, items, prefix = '') => {
    for (const s of items) {
      const opt = document.createElement('option');
      opt.value = s.id;
      const idSuffix = s.identifier ? ` (${s.identifier})` : '';
      opt.textContent = `${prefix}${s.name}${idSuffix}`;
      if (s.id === state.config?.selectedSpaceId) {
        opt.selected = true;
      }
      parent.appendChild(opt);
    }
  };

  if (favs.length > 0 && others.length > 0) {
    const g1 = document.createElement('optgroup');
    g1.label = `⭐ 星标知识库 (${favs.length})`;
    appendItems(g1, favs, '★ ');
    select.appendChild(g1);

    const g2 = document.createElement('optgroup');
    g2.label = `全部知识库 (${others.length})`;
    appendItems(g2, others, '');
    select.appendChild(g2);
  } else {
    appendItems(select, spaces, '');
  }
}

async function loadSpaces() {
  els.spaceSelect.textContent = '';
  const loadingOpt = document.createElement('option');
  loadingOpt.value = '';
  loadingOpt.textContent = '正在加载知识库列表...';
  els.spaceSelect.appendChild(loadingOpt);
  els.spaceSelect.disabled = true;

  try {
    const res = await sendMessage({
      type: MESSAGE_TYPES.FETCH_SPACES,
      baseUrl: state.config.baseUrl,
    });

    if (!res?.ok || !Array.isArray(res.spaces)) {
      state.spaces = [];
      populateSpaceSelect([]);
      renderTreeMessage(res?.message || '拉取知识库列表失败，请确认已登录 PingCode。');
      return;
    }

    state.spaces = res.spaces;
    const matched = res.spaces.find((s) => s.id === state.config.selectedSpaceId);
    const chosen = matched || res.spaces[0];

    if (chosen) {
      const spaceChanged = chosen.id !== state.config.selectedSpaceId;
      const remembered = state.config.spaceDirectoryMemory?.[chosen.id];
      const nextParentId = spaceChanged
        ? (remembered?.parentId || '')
        : (state.config.selectedParentId || '');
      const nextShortId = spaceChanged
        ? (remembered?.shortId || '')
        : (state.config.selectedParentShortId || '');
      const nextPathLabel = spaceChanged
        ? (remembered?.pathLabel || '')
        : (state.config.selectedParentPathLabel || '');

      await persistConfig({
        ...state.config,
        selectedSpaceId: chosen.id,
        selectedSpaceName: chosen.name,
        selectedSpaceIdentifier: chosen.identifier || '',
        selectedParentId: nextParentId,
        selectedParentShortId: nextShortId,
        selectedParentPathLabel: nextPathLabel,
      });
    }

    populateSpaceSelect(res.spaces);
    await loadPageTree();
  } catch (err) {
    state.spaces = [];
    populateSpaceSelect([]);
    renderTreeMessage(err?.message || '拉取知识库列表失败');
  }
}

function renderTreeMessage(text) {
  els.popupTreeList.textContent = '';
  const div = document.createElement('div');
  div.className = 'empty-hint';
  div.textContent = text;
  els.popupTreeList.appendChild(div);
}

function filterTree(nodes, queryLower, onlyFolders) {
  const result = [];
  for (const node of nodes || []) {
    const children = filterTree(node.children || [], queryLower, onlyFolders);
    const nameMatch = !queryLower || String(node.name || '').toLowerCase().includes(queryLower);
    const typeMatch = !onlyFolders || Boolean(node.isFolder);
    if ((nameMatch && typeMatch) || children.length > 0) {
      result.push({ ...node, children });
    }
  }
  return result;
}

function renderPageTree(scrollSelected = false) {
  const list = els.popupTreeList;
  list.textContent = '';

  const selectedId = state.config?.selectedParentId || '';
  const queryLower = state.tree.search.trim().toLowerCase();
  const visible = filterTree(state.tree.nodes, queryLower, state.tree.onlyFolders);
  let selectedEl = null;

  const chooseDirectory = async (parentId, shortId, pathLabel) => {
    const spaceId = state.config.selectedSpaceId;
    const nextMemory = {
      ...(state.config.spaceDirectoryMemory || {}),
      [spaceId]: { parentId, shortId, pathLabel },
    };
    await persistConfig({
      ...state.config,
      selectedParentId: parentId,
      selectedParentShortId: shortId,
      selectedParentPathLabel: pathLabel,
      spaceDirectoryMemory: nextMemory,
    });
    renderPageTree(false);
  };

  if (!queryLower) {
    const rootRow = document.createElement('div');
    rootRow.className = `popup-tree-row${selectedId === '' ? ' selected' : ''}`;
    rootRow.style.paddingLeft = '8px';

    const spacer = document.createElement('span');
    spacer.className = 'popup-tree-spacer';
    const label = document.createElement('span');
    label.className = 'popup-tree-name';
    label.textContent = '🏠 知识库根目录';

    rootRow.appendChild(spacer);
    rootRow.appendChild(label);
    rootRow.addEventListener('click', () => chooseDirectory('', '', '知识库根目录'));
    if (selectedId === '') selectedEl = rootRow;
    list.appendChild(rootRow);
  }

  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-hint';
    empty.textContent = queryLower
      ? '无匹配目录或页面'
      : state.tree.onlyFolders
        ? '当前知识库暂无文件夹节点，可取消「仅目录」查看全部页面'
        : '当前知识库暂无子页面，可直接导入到根目录';
    list.appendChild(empty);
    return;
  }

  const renderLevel = (nodes, depth) => {
    for (const node of nodes) {
      const hasChildren = node.children && node.children.length > 0;
      const expanded = Boolean(queryLower) || state.tree.expandedIds.has(node.id);
      const isSelected = selectedId === node.id;

      const row = document.createElement('div');
      row.className = `popup-tree-row${isSelected ? ' selected' : ''}`;
      row.style.paddingLeft = `${8 + depth * 15}px`;
      row.title = node.name;

      if (hasChildren) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'popup-tree-toggle';
        toggle.textContent = expanded ? '▾' : '▸';
        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.tree.expandedIds.has(node.id)) {
            state.tree.expandedIds.delete(node.id);
          } else {
            state.tree.expandedIds.add(node.id);
          }
          renderPageTree(false);
        });
        row.appendChild(toggle);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'popup-tree-spacer';
        row.appendChild(spacer);
      }

      const iconPrefix = node.emojiIcon || (node.isFolder ? '📁' : '📄');
      const nameEl = document.createElement('span');
      nameEl.className = 'popup-tree-name';
      nameEl.textContent = `${iconPrefix} ${node.name}`;
      row.appendChild(nameEl);

      row.addEventListener('click', () => {
        const pathNodes = findNodePath(state.tree.nodes, node.id);
        const pathLabel = pathNodes.length > 0 ? pathNodes.map((n) => n.name).join(' / ') : node.name;
        chooseDirectory(node.id, node.shortId || '', pathLabel);
      });

      if (isSelected) selectedEl = row;
      list.appendChild(row);

      if (hasChildren && expanded) {
        renderLevel(node.children, depth + 1);
      }
    }
  };

  renderLevel(visible, 0);

  if (scrollSelected && selectedEl) {
    setTimeout(() => selectedEl.scrollIntoView({ block: 'nearest' }), 0);
  }
}

async function loadPageTree() {
  const spaceId = state.config?.selectedSpaceId;
  if (!spaceId) {
    state.tree.nodes = [];
    renderTreeMessage('请先选择目标知识库');
    updateSelectedSummary();
    return;
  }

  const token = ++state.tree.loadToken;
  renderTreeMessage('正在加载 Wiki 左侧目录树...');

  try {
    const res = await sendMessage({
      type: MESSAGE_TYPES.FETCH_PAGE_TREE,
      baseUrl: state.config.baseUrl,
      spaceId,
      spaceIdentifier: state.config.selectedSpaceIdentifier || '',
    });
    if (token !== state.tree.loadToken) return;

    if (!res?.ok) {
      state.tree.nodes = [];
      renderTreeMessage(res?.message || '加载目录树失败');
      updateSelectedSummary();
      return;
    }

    state.tree.nodes = res.tree || [];
    state.tree.expandedIds = new Set();

    const currentParentId = state.config.selectedParentId || '';
    if (currentParentId) {
      const pathNodes = findNodePath(state.tree.nodes, currentParentId);
      if (pathNodes.length > 0) {
        for (let i = 0; i < pathNodes.length - 1; i += 1) {
          state.tree.expandedIds.add(pathNodes[i].id);
        }
        const leaf = pathNodes[pathNodes.length - 1];
        const pathLabel = pathNodes.map((n) => n.name).join(' / ');
        if (
          leaf.shortId !== state.config.selectedParentShortId ||
          pathLabel !== state.config.selectedParentPathLabel
        ) {
          await persistConfig({
            ...state.config,
            selectedParentShortId: leaf.shortId || '',
            selectedParentPathLabel: pathLabel,
            spaceDirectoryMemory: {
              ...(state.config.spaceDirectoryMemory || {}),
              [spaceId]: {
                parentId: currentParentId,
                shortId: leaf.shortId || '',
                pathLabel,
              },
            },
          });
        }
      }
    }

    updateSelectedSummary();
    renderPageTree(true);
  } catch (err) {
    if (token !== state.tree.loadToken) return;
    state.tree.nodes = [];
    renderTreeMessage(err?.message || '加载目录树失败');
  }
}

function renderPreferences() {
  els.prefSilentExport.checked = Boolean(state.config?.silentExport);
  els.prefPrependPrompt.checked = Boolean(state.config?.prependPromptQuote);
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderHistory() {
  const list = els.historyList;
  list.textContent = '';

  const items = state.history || [];
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-hint';
    empty.textContent = '还没有导出记录';
    list.appendChild(empty);
    return;
  }

  for (const item of items.slice(0, 8)) {
    const row = document.createElement('div');
    row.className = 'history-item';

    const left = document.createElement('div');
    left.className = 'history-left';

    const fileEl = document.createElement('div');
    fileEl.className = 'history-file';
    fileEl.textContent = item.filename || '未命名.md';
    fileEl.title = item.filename || '';

    const subEl = document.createElement('div');
    subEl.className = 'history-sub';
    subEl.textContent = `${item.targetName || 'PingCode'} · ${formatTime(item.exportedAt)}`;

    left.appendChild(fileEl);
    left.appendChild(subEl);
    row.appendChild(left);

    if (item.wikiUrl) {
      const link = document.createElement('a');
      link.className = 'btn-link btn-xs';
      link.href = item.wikiUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '打开 ↗';
      row.appendChild(link);
    }

    list.appendChild(row);
  }
}

async function handleSaveHost(event) {
  event.preventDefault();
  hideBanner();

  const nextBaseUrl = normalizeBaseUrl(els.inputBaseUrl.value);
  if (!nextBaseUrl) {
    showBanner('请输入有效的 PingCode 域名（例如 https://pingcode.asiic.cn）。', 'error');
    return;
  }

  const granted = await ensureHostPermission(nextBaseUrl);
  if (!granted) {
    showBanner(`未获得 ${nextBaseUrl} 的站点访问权限，插件无法携带本地会话 Cookie。`, 'error');
    return;
  }

  const hostChanged = nextBaseUrl !== state.config.baseUrl;
  await persistConfig({
    ...state.config,
    baseUrl: nextBaseUrl,
    ...(hostChanged
      ? {
          selectedSpaceId: '',
          selectedSpaceName: '',
          selectedSpaceIdentifier: '',
          selectedParentId: '',
          selectedParentShortId: '',
          selectedParentPathLabel: '',
          spaceDirectoryMemory: {},
        }
      : {}),
  });

  els.inputBaseUrl.value = nextBaseUrl;
  showBanner(`已保存 PingCode 域名：${nextBaseUrl}`, 'success');
  await refreshSessionStatus();
  await loadSpaces();
}

async function handleUseCurrentTabHost() {
  hideBanner();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const origin = normalizeBaseUrl(tab?.url || '');
    if (!origin) {
      showBanner('当前标签页不是有效的网页地址。', 'error');
      return;
    }
    els.inputBaseUrl.value = origin;
    showBanner(`已填入当前页域名 ${origin}，点击「保存」生效。`, 'info');
  } catch (err) {
    showBanner(`获取当前标签页失败：${err?.message || err}`, 'error');
  }
}

async function init() {
  const [cfgResp, histResp] = await Promise.all([
    sendMessage({ type: MESSAGE_TYPES.GET_CONFIG }),
    sendMessage({ type: MESSAGE_TYPES.GET_HISTORY }),
  ]);

  state.config = cfgResp?.config || {};
  state.history = histResp?.history || [];

  els.inputBaseUrl.value = state.config.baseUrl || '';
  renderPreferences();
  renderHistory();
  updateOpenWikiLink();
  updateSelectedSummary();

  els.hostForm.addEventListener('submit', handleSaveHost);
  els.useCurrentTabHostBtn.addEventListener('click', handleUseCurrentTabHost);

  els.refreshAllBtn.addEventListener('click', async () => {
    hideBanner();
    await refreshSessionStatus();
    await loadSpaces();
  });

  els.grantPermBtn.addEventListener('click', async () => {
    const origin = els.grantPermBtn.dataset.origin;
    if (!origin) return;
    const granted = await ensureHostPermission(origin);
    if (granted) {
      showBanner(`已授予 ${origin} 站点权限。`, 'success');
      await refreshSessionStatus();
      await loadSpaces();
    }
  });

  els.refreshSpacesBtn.addEventListener('click', loadSpaces);
  els.refreshTreeBtn.addEventListener('click', loadPageTree);

  els.spaceSelect.addEventListener('change', async () => {
    const nextId = els.spaceSelect.value;
    const found = state.spaces.find((s) => s.id === nextId);
    if (!found) return;

    const remembered = state.config.spaceDirectoryMemory?.[nextId];
    await persistConfig({
      ...state.config,
      selectedSpaceId: found.id,
      selectedSpaceName: found.name,
      selectedSpaceIdentifier: found.identifier || '',
      selectedParentId: remembered?.parentId || '',
      selectedParentShortId: remembered?.shortId || '',
      selectedParentPathLabel: remembered?.pathLabel || '',
    });

    state.tree.search = '';
    els.popupTreeSearch.value = '';
    await loadPageTree();
  });

  els.popupTreeFolderOnlyBtn.addEventListener('click', () => {
    state.tree.onlyFolders = !state.tree.onlyFolders;
    els.popupTreeFolderOnlyBtn.classList.toggle('is-active', state.tree.onlyFolders);
    renderPageTree(false);
  });

  els.popupTreeSearch.addEventListener('input', () => {
    state.tree.search = els.popupTreeSearch.value;
    renderPageTree(false);
  });

  els.prefSilentExport.addEventListener('change', async () => {
    await persistConfig({
      ...state.config,
      silentExport: els.prefSilentExport.checked,
    });
  });

  els.prefPrependPrompt.addEventListener('change', async () => {
    await persistConfig({
      ...state.config,
      prependPromptQuote: els.prefPrependPrompt.checked,
    });
  });

  els.clearHistoryBtn.addEventListener('click', async () => {
    await sendMessage({ type: MESSAGE_TYPES.CLEAR_HISTORY });
    state.history = [];
    renderHistory();
  });

  const ok = await refreshSessionStatus();
  if (ok) {
    await loadSpaces();
  } else {
    renderTreeMessage('检测到 PingCode 会话后将自动加载知识库与目录树');
  }
}

init();
