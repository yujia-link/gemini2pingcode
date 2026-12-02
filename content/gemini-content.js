/**
 * ISOLATED-world content script for https://gemini.google.com/*
 *
 * - Injects a sleek "PingCode" export button right next to each Gemini response's Copy button.
 * - Uses Gemini's own native Copy button + MAIN-world clipboard hook (with clipboard.readText fallback)
 *   to obtain Gemini's clean Markdown output.
 * - Displays a Trusted-Types-safe modal (pure createElement/createElementNS, zero innerHTML) or runs
 *   in one-click silent mode, then delegates upload to the background service worker.
 */
(() => {
  if (globalThis.__G2P_CONTENT_LOADED__) return;
  globalThis.__G2P_CONTENT_LOADED__ = true;

  const DOM = globalThis.GeminiPingCodeDOM;
  if (!DOM) {
    console.error('[Gemini->PingCode] Missing GeminiPingCodeDOM helper.');
    return;
  }

  const MSG_SOURCE_ISOLATED = 'G2P_ISOLATED';
  const MSG_SOURCE_MAIN = 'G2P_MAIN';
  const ARM_EVENT_NAME = 'g2p:arm-clipboard-hook';
  const DISARM_EVENT_NAME = 'g2p:disarm-clipboard-hook';

  const MESSAGE_TYPES = {
    GET_CONFIG: 'G2P_GET_CONFIG',
    FETCH_SPACES: 'G2P_FETCH_SPACES',
    FETCH_PAGE_TREE: 'G2P_FETCH_PAGE_TREE',
    EXPORT_MARKDOWN: 'G2P_EXPORT_MARKDOWN',
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SPACES_CACHE_TTL_MS = 120 * 1000;
  const TREE_CACHE_TTL_MS = 60 * 1000;
  const spacesCache = new Map();
  const pageTreeCache = new Map();
  const boundCopyButtons = new WeakSet();
  const pendingClipboardRequests = new Map();
  let scanScheduled = false;
  let activeModalEl = null;
  let toastContainerEl = null;

  // Listen for Markdown captured by MAIN-world clipboard-hook.js
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== MSG_SOURCE_MAIN || data.type !== 'CLIPBOARD_CAPTURED') return;

    const pending = pendingClipboardRequests.get(data.requestId);
    if (pending) {
      pendingClipboardRequests.delete(data.requestId);
      clearTimeout(pending.timer);
      pending.resolve({ text: data.text, method: data.method });
    }
  });

  /**
   * Trigger Gemini's own Copy button synchronously inside the click gesture
   * and return the exact Markdown copied to clipboard.
   */
  async function captureMarkdownViaGeminiCopy(copyButton) {
    const requestId = `g2p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    const hookPromise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingClipboardRequests.delete(requestId);
        resolve(null);
      }, 950);
      pendingClipboardRequests.set(requestId, { resolve, timer });
    });

    // Synchronously arm the MAIN-world interceptor BEFORE clicking Gemini's Copy button
    // so copyButton.click() runs in the exact same user-activation call stack.
    document.dispatchEvent(
      new CustomEvent(ARM_EVENT_NAME, {
        detail: JSON.stringify({ requestId, timeoutMs: 2500 }),
      })
    );

    copyButton.click();

    const hooked = await hookPromise;
    if (hooked && hooked.text && hooked.text.trim()) {
      return hooked.text;
    }

    // Disarm hook if it timed out.
    document.dispatchEvent(
      new CustomEvent(DISARM_EVENT_NAME, {
        detail: JSON.stringify({ requestId }),
      })
    );
    window.postMessage(
      {
        source: MSG_SOURCE_ISOLATED,
        type: 'DISARM_CLIPBOARD_HOOK',
        requestId,
      },
      window.location.origin
    );

    // Fallback: read directly from system clipboard after Gemini finishes copying.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await new Promise((r) => setTimeout(r, 140));
      try {
        const clipText = await navigator.clipboard.readText();
        if (clipText && clipText.trim()) {
          return clipText;
        }
      } catch {
        // Retry briefly in case focus/clipboard is settling.
      }
    }

    throw new Error('未能从 Gemini 复制按钮获取到 Markdown 内容，请手动点击一次 Gemini 复制按钮确认后再试。');
  }

  function createSvgIcon(type) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('g2p-icon');

    if (type === 'export') {
      const docPath = document.createElementNS(SVG_NS, 'path');
      docPath.setAttribute(
        'd',
        'M5.5 2.75h5.75L15.25 6.75v9.5a1.5 1.5 0 0 1-1.5 1.5h-8.25a1.5 1.5 0 0 1-1.5-1.5v-12a1.5 1.5 0 0 1 1.5-1.5Z'
      );
      docPath.setAttribute('stroke', 'currentColor');
      docPath.setAttribute('stroke-width', '1.5');
      docPath.setAttribute('stroke-linejoin', 'round');

      const arrow = document.createElementNS(SVG_NS, 'path');
      arrow.setAttribute('d', 'M10 13.75V8.5m0 0-2.25 2.25M10 8.5l2.25 2.25');
      arrow.setAttribute('stroke', 'currentColor');
      arrow.setAttribute('stroke-width', '1.6');
      arrow.setAttribute('stroke-linecap', 'round');
      arrow.setAttribute('stroke-linejoin', 'round');

      svg.appendChild(docPath);
      svg.appendChild(arrow);
      return svg;
    }

    if (type === 'check') {
      const check = document.createElementNS(SVG_NS, 'path');
      check.setAttribute('d', 'M4.5 10.5 8.25 14.25 15.5 6.5');
      check.setAttribute('stroke', 'currentColor');
      check.setAttribute('stroke-width', '2');
      check.setAttribute('stroke-linecap', 'round');
      check.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(check);
      return svg;
    }

    if (type === 'folder') {
      const folder = document.createElementNS(SVG_NS, 'path');
      folder.setAttribute(
        'd',
        'M2.75 5.25A1.75 1.75 0 0 1 4.5 3.5h3.38c.46 0 .9.18 1.23.51l1.14 1.14c.19.19.44.3.71.3h4.54a1.75 1.75 0 0 1 1.75 1.75v7.55a1.75 1.75 0 0 1-1.75 1.75H4.5a1.75 1.75 0 0 1-1.75-1.75V5.25Z'
      );
      folder.setAttribute('fill', 'currentColor');
      svg.appendChild(folder);
      return svg;
    }

    if (type === 'file') {
      const page = document.createElementNS(SVG_NS, 'path');
      page.setAttribute(
        'd',
        'M5.25 2.75h6.1l3.9 3.9v9.6a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5v-12a1.5 1.5 0 0 1 1.5-1.5Z'
      );
      page.setAttribute('fill', 'currentColor');
      page.setAttribute('fill-opacity', '0.18');
      page.setAttribute('stroke', 'currentColor');
      page.setAttribute('stroke-width', '1.4');
      page.setAttribute('stroke-linejoin', 'round');

      const lines = document.createElementNS(SVG_NS, 'path');
      lines.setAttribute('d', 'M7 9.5h6M7 12.5h4.5');
      lines.setAttribute('stroke', 'currentColor');
      lines.setAttribute('stroke-width', '1.4');
      lines.setAttribute('stroke-linecap', 'round');

      svg.appendChild(page);
      svg.appendChild(lines);
      return svg;
    }

    if (type === 'root') {
      const home = document.createElementNS(SVG_NS, 'path');
      home.setAttribute(
        'd',
        'M3.5 9.25 10 3.75l6.5 5.5v6.5a1.25 1.25 0 0 1-1.25 1.25h-10.5A1.25 1.25 0 0 1 3.5 15.75v-6.5Z'
      );
      home.setAttribute('stroke', 'currentColor');
      home.setAttribute('stroke-width', '1.5');
      home.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(home);
      return svg;
    }

    // Spinner
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', '10');
    circle.setAttribute('cy', '10');
    circle.setAttribute('r', '7');
    circle.setAttribute('stroke', 'currentColor');
    circle.setAttribute('stroke-width', '2');
    circle.setAttribute('stroke-dasharray', '32 14');
    circle.setAttribute('stroke-linecap', 'round');
    svg.classList.add('g2p-spin');
    svg.appendChild(circle);
    return svg;
  }

  function setButtonVisualState(button, state) {
    button.dataset.g2pState = state;
    while (button.firstChild) {
      button.removeChild(button.firstChild);
    }

    const label = document.createElement('span');
    label.className = 'g2p-btn-label';

    if (state === 'loading') {
      button.disabled = true;
      button.appendChild(createSvgIcon('spinner'));
      label.textContent = '导出中...';
      button.appendChild(label);
    } else if (state === 'success') {
      button.disabled = false;
      button.appendChild(createSvgIcon('check'));
      label.textContent = '已导入';
      button.appendChild(label);
    } else {
      button.disabled = false;
      button.appendChild(createSvgIcon('export'));
      label.textContent = 'PingCode';
      button.appendChild(label);
    }
  }

  function createExportButton(responseContainer, copyButton) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'g2p-export-btn';
    btn.setAttribute('data-g2p-button', 'true');
    btn.setAttribute('aria-label', '导出到 PingCode Wiki');
    btn.title = '导出此回答到 PingCode Wiki（按住 Shift 点击可静默直接导入）';

    setButtonVisualState(btn, 'idle');

    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      handleExportTrigger({
        button: btn,
        responseContainer,
        copyButton,
        forceSilent: Boolean(event.shiftKey),
      });
    });

    return btn;
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const err = chrome.runtime.lastError;
          if (err) {
            reject(new Error(err.message));
            return;
          }
          resolve(response);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  async function handleExportTrigger({ button, responseContainer, copyButton, forceSilent }) {
    if (button.dataset.g2pState === 'loading') return;

    setButtonVisualState(button, 'loading');
    try {
      const markdown = await captureMarkdownViaGeminiCopy(copyButton);
      const promptText = DOM.findAssociatedPromptText(responseContainer);
      const suggestedTitle = DOM.suggestTitle(markdown, promptText);

      const cfgResp = await sendRuntimeMessage({ type: MESSAGE_TYPES.GET_CONFIG });
      if (!cfgResp?.ok) {
        throw new Error(cfgResp?.message || '读取插件配置失败，请刷新页面后重试。');
      }

      const config = cfgResp.config;
      if (!config?.baseUrl) {
        setButtonVisualState(button, 'idle');
        showToast({
          type: 'error',
          title: '未配置 PingCode 服务地址',
          message: '请点击浏览器右上角的「Gemini to PingCode Wiki」图标配置 PingCode 域名。',
        });
        return;
      }

      if ((forceSilent || config.silentExport) && config.selectedSpaceId) {
        await performPingCodeUpload({
          button,
          title: suggestedTitle,
          markdown,
          promptText,
          baseUrl: config.baseUrl,
          spaceId: config.selectedSpaceId,
          spaceName: config.selectedSpaceName || '',
          spaceIdentifier: config.selectedSpaceIdentifier || '',
          parentId: config.selectedParentId || '',
          parentShortId: config.selectedParentShortId || '',
          parentPathLabel: config.selectedParentPathLabel || '',
          prependPromptQuote: Boolean(config.prependPromptQuote),
        });
      } else {
        setButtonVisualState(button, 'idle');
        openExportModal({
          button,
          config,
          suggestedTitle,
          markdown,
          promptText,
        });
      }
    } catch (err) {
      setButtonVisualState(button, 'idle');
      showToast({
        type: 'error',
        title: '获取回答失败',
        message: err?.message || '请稍后重试',
      });
    }
  }

  async function performPingCodeUpload({
    button,
    title,
    markdown,
    promptText,
    baseUrl,
    spaceId,
    spaceName,
    spaceIdentifier,
    parentId,
    parentShortId,
    parentPathLabel,
    prependPromptQuote,
  }) {
    setButtonVisualState(button, 'loading');
    try {
      const payload = {
        title,
        markdown,
        promptText,
        sourceUrl: window.location.href,
        baseUrl,
        spaceId,
        spaceName: spaceName || '',
        spaceIdentifier: spaceIdentifier || '',
        prependPromptQuote,
      };
      if (typeof parentId === 'string') {
        payload.parentId = parentId;
        payload.parentShortId = parentShortId || '';
        payload.parentPathLabel = parentPathLabel || '';
      }

      const res = await sendRuntimeMessage({
        type: MESSAGE_TYPES.EXPORT_MARKDOWN,
        payload,
      });

      if (res?.ok) {
        setButtonVisualState(button, 'success');
        setTimeout(() => {
          if (button.isConnected && button.dataset.g2pState === 'success') {
            setButtonVisualState(button, 'idle');
          }
        }, 2800);

        showToast({
          type: 'success',
          title: '导入 PingCode Wiki 成功',
          message: `已导入「${res.filename}」至 ${res.targetName || 'PingCode'}`,
          actionText: res.wikiUrl ? '打开 Wiki ↗' : '',
          actionUrl: res.wikiUrl || '',
        });
        return { ok: true, res };
      }

      setButtonVisualState(button, 'idle');
      const isAuthErr = res?.errorCode === 'AUTH_REQUIRED';
      showToast({
        type: 'error',
        title: isAuthErr ? 'PingCode 会话未登录或已过期' : '导入 PingCode 失败',
        message: res?.message || '导入失败，请检查 PingCode 配置和登录状态。',
        actionText: isAuthErr && res?.baseUrl ? '去登录 PingCode ↗' : '',
        actionUrl: isAuthErr ? (res?.wikiUrl || res?.baseUrl || '') : '',
      });
      return { ok: false, res };
    } catch (err) {
      setButtonVisualState(button, 'idle');
      const msg = String(err?.message || err);
      const friendly = msg.includes('Extension context invalidated')
        ? '插件刚刚已更新，请刷新当前 Gemini 页面后重试。'
        : msg;
      showToast({
        type: 'error',
        title: '导入失败',
        message: friendly,
      });
      return { ok: false, error: friendly };
    }
  }

  function findTreePath(nodes, targetId) {
    if (!targetId || !Array.isArray(nodes)) return [];
    for (const node of nodes) {
      if (node.id === targetId) return [node];
      if (Array.isArray(node.children) && node.children.length > 0) {
        const sub = findTreePath(node.children, targetId);
        if (sub.length > 0) return [node, ...sub];
      }
    }
    return [];
  }

  function filterTreeNodes(nodes, queryLower, onlyFolders) {
    const out = [];
    for (const node of nodes || []) {
      const filteredChildren = filterTreeNodes(node.children || [], queryLower, onlyFolders);
      const nameMatches = !queryLower || String(node.name || '').toLowerCase().includes(queryLower);
      const typeMatches = !onlyFolders || Boolean(node.isFolder);

      if ((nameMatches && typeMatches) || filteredChildren.length > 0) {
        out.push({
          ...node,
          _selfMatch: nameMatches && typeMatches,
          children: filteredChildren,
        });
      }
    }
    return out;
  }

  async function fetchVisibleSpaces(baseUrl, forceRefresh = false) {
    const cached = spacesCache.get(baseUrl);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < SPACES_CACHE_TTL_MS) {
      return cached.result;
    }

    const res = await sendRuntimeMessage({
      type: MESSAGE_TYPES.FETCH_SPACES,
      baseUrl,
    });

    if (res?.ok) {
      spacesCache.set(baseUrl, { fetchedAt: Date.now(), result: res });
    }
    return res;
  }

  async function fetchSpacePageTree({ baseUrl, spaceId, spaceIdentifier }, forceRefresh = false) {
    const cacheKey = `${baseUrl}|${spaceId}`;
    const cached = pageTreeCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < TREE_CACHE_TTL_MS) {
      return cached.result;
    }

    const res = await sendRuntimeMessage({
      type: MESSAGE_TYPES.FETCH_PAGE_TREE,
      baseUrl,
      spaceId,
      spaceIdentifier: spaceIdentifier || '',
    });

    if (res?.ok) {
      pageTreeCache.set(cacheKey, { fetchedAt: Date.now(), result: res });
    }
    return res;
  }

  function closeModal() {
    if (activeModalEl) {
      activeModalEl.remove();
      activeModalEl = null;
    }
  }

  function openExportModal({ button, config, suggestedTitle, markdown, promptText }) {
    closeModal();

    const baseUrl = config.baseUrl;
    const hostLabel = baseUrl.replace(/^https?:\/\//, '');
    const dark = DOM.isGeminiDarkTheme(document);

    const backdrop = document.createElement('div');
    backdrop.className = `g2p-modal-backdrop${dark ? ' g2p-dark' : ''}`;
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', '导出到 PingCode Wiki');

    const card = document.createElement('div');
    card.className = 'g2p-modal-card';

    // Header
    const header = document.createElement('div');
    header.className = 'g2p-modal-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'g2p-modal-title-wrap';
    const heading = document.createElement('h2');
    heading.className = 'g2p-modal-title';
    heading.textContent = '导出到 PingCode Wiki';
    const badge = document.createElement('span');
    badge.className = 'g2p-badge';
    badge.textContent = hostLabel;
    titleWrap.appendChild(heading);
    titleWrap.appendChild(badge);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'g2p-modal-close';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closeModal);

    header.appendChild(titleWrap);
    header.appendChild(closeBtn);

    // Body
    const body = document.createElement('div');
    body.className = 'g2p-modal-body';

    // Field 1: Document Title (defaults to user's Gemini question)
    const titleGroup = document.createElement('div');
    titleGroup.className = 'g2p-field';
    const titleLabel = document.createElement('label');
    titleLabel.className = 'g2p-label';
    titleLabel.textContent = '文档标题（默认取自 Gemini 提问，作为导入的 .md 文件名）';
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'g2p-input';
    titleInput.value = suggestedTitle;
    titleInput.placeholder = '请输入 Wiki 页面标题';

    const filenameHint = document.createElement('div');
    filenameHint.className = 'g2p-hint';
    const updateFilenameHint = () => {
      filenameHint.textContent = `导入文件名：${DOM.sanitizeFilenamePreview(titleInput.value)}`;
    };
    updateFilenameHint();
    titleInput.addEventListener('input', updateFilenameHint);

    titleGroup.appendChild(titleLabel);
    titleGroup.appendChild(titleInput);
    titleGroup.appendChild(filenameHint);

    // Field 2: Live Space Selector (fetched from selectable-visible-entries)
    const spaceGroup = document.createElement('div');
    spaceGroup.className = 'g2p-field';

    const spaceHeaderRow = document.createElement('div');
    spaceHeaderRow.className = 'g2p-tree-header';
    const spaceLabel = document.createElement('label');
    spaceLabel.className = 'g2p-label';
    spaceLabel.textContent = '目标知识库';

    const refreshSpacesBtn = document.createElement('button');
    refreshSpacesBtn.type = 'button';
    refreshSpacesBtn.className = 'g2p-chip-btn';
    refreshSpacesBtn.textContent = '刷新知识库';
    spaceHeaderRow.appendChild(spaceLabel);
    spaceHeaderRow.appendChild(refreshSpacesBtn);

    const spaceSelect = document.createElement('select');
    spaceSelect.className = 'g2p-select';

    const spaceStatusEl = document.createElement('div');
    spaceStatusEl.className = 'g2p-hint';
    spaceStatusEl.hidden = true;

    spaceGroup.appendChild(spaceHeaderRow);
    spaceGroup.appendChild(spaceSelect);
    spaceGroup.appendChild(spaceStatusEl);

    // Field 3: Interactive Wiki Left Navigation Tree Directory Picker
    const treeGroup = document.createElement('div');
    treeGroup.className = 'g2p-field';

    const treeHeaderRow = document.createElement('div');
    treeHeaderRow.className = 'g2p-tree-header';
    const treeLabel = document.createElement('label');
    treeLabel.className = 'g2p-label';
    treeLabel.textContent = '选择导入目录（Wiki 左侧导航树）';

    const treeControls = document.createElement('div');
    treeControls.className = 'g2p-tree-controls';

    const folderOnlyBtn = document.createElement('button');
    folderOnlyBtn.type = 'button';
    folderOnlyBtn.className = 'g2p-chip-btn';
    folderOnlyBtn.textContent = '仅目录';
    folderOnlyBtn.title = '切换显示仅文件夹目录 / 全部页面节点';

    const refreshTreeBtn = document.createElement('button');
    refreshTreeBtn.type = 'button';
    refreshTreeBtn.className = 'g2p-chip-btn';
    refreshTreeBtn.textContent = '刷新目录';
    refreshTreeBtn.title = '重新从 PingCode 拉取最新目录树';

    treeControls.appendChild(folderOnlyBtn);
    treeControls.appendChild(refreshTreeBtn);
    treeHeaderRow.appendChild(treeLabel);
    treeHeaderRow.appendChild(treeControls);

    const treeSearchInput = document.createElement('input');
    treeSearchInput.type = 'search';
    treeSearchInput.className = 'g2p-input g2p-tree-search';
    treeSearchInput.placeholder = '搜索目录或页面名称...';

    const treeBox = document.createElement('div');
    treeBox.className = 'g2p-tree-box';
    treeBox.setAttribute('role', 'tree');

    const selectedPathBar = document.createElement('div');
    selectedPathBar.className = 'g2p-selected-path';

    treeGroup.appendChild(treeHeaderRow);
    treeGroup.appendChild(treeSearchInput);
    treeGroup.appendChild(treeBox);
    treeGroup.appendChild(selectedPathBar);

    const spaceState = {
      spaces: [],
      selectedSpaceId: config.selectedSpaceId || '',
      selectedSpaceName: config.selectedSpaceName || '',
      selectedSpaceIdentifier: config.selectedSpaceIdentifier || '',
      loadToken: 0,
    };

    const treeState = {
      tree: [],
      loading: false,
      error: null,
      onlyFolders: false,
      searchQuery: '',
      expandedIds: new Set(),
      selectedParentId: config.selectedParentId || '',
      selectedShortId: config.selectedParentShortId || '',
      selectedPathLabel: config.selectedParentPathLabel || '',
      loadToken: 0,
    };

    function getCurrentSpace() {
      const fromList = spaceState.spaces.find((s) => s.id === spaceState.selectedSpaceId);
      if (fromList) return fromList;
      if (spaceState.selectedSpaceId) {
        return {
          id: spaceState.selectedSpaceId,
          name: spaceState.selectedSpaceName || spaceState.selectedSpaceId,
          identifier: spaceState.selectedSpaceIdentifier || '',
        };
      }
      return null;
    }

    function updateSelectedPathDisplay() {
      const currentSpace = getCurrentSpace();
      const spacePrefix = currentSpace ? currentSpace.name : '未选择知识库';

      if (!treeState.selectedParentId) {
        treeState.selectedShortId = '';
        treeState.selectedPathLabel = '知识库根目录';
        selectedPathBar.textContent = `已选导入位置：${spacePrefix} / 知识库根目录`;
        return;
      }

      const pathNodes = findTreePath(treeState.tree, treeState.selectedParentId);
      if (pathNodes.length > 0) {
        const leaf = pathNodes[pathNodes.length - 1];
        treeState.selectedShortId = leaf.shortId || '';
        treeState.selectedPathLabel = pathNodes.map((n) => n.name).join(' / ');
        selectedPathBar.textContent = `已选导入位置：${spacePrefix} / ${treeState.selectedPathLabel}`;
      } else {
        treeState.selectedPathLabel = '';
        selectedPathBar.textContent = `已选导入位置：${spacePrefix} / 预设目录 (${treeState.selectedParentId})`;
      }
    }

    function populateSpaceSelect(spaces) {
      while (spaceSelect.firstChild) {
        spaceSelect.removeChild(spaceSelect.firstChild);
      }

      if (!spaces || spaces.length === 0) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '暂无可用知识库';
        spaceSelect.appendChild(emptyOpt);
        spaceSelect.disabled = true;
        return;
      }

      spaceSelect.disabled = false;
      const favSpaces = spaces.filter((s) => s.isFavorite);
      const otherSpaces = spaces.filter((s) => !s.isFavorite);

      const appendOptions = (parentEl, items, prefix = '') => {
        for (const s of items) {
          const opt = document.createElement('option');
          opt.value = s.id;
          const idPart = s.identifier ? ` (${s.identifier})` : '';
          opt.textContent = `${prefix}${s.name}${idPart}`;
          if (s.id === spaceState.selectedSpaceId) {
            opt.selected = true;
          }
          parentEl.appendChild(opt);
        }
      };

      if (favSpaces.length > 0 && otherSpaces.length > 0) {
        const favGroup = document.createElement('optgroup');
        favGroup.label = `⭐ 星标知识库 (${favSpaces.length})`;
        appendOptions(favGroup, favSpaces, '★ ');
        spaceSelect.appendChild(favGroup);

        const otherGroup = document.createElement('optgroup');
        otherGroup.label = `全部知识库 (${otherSpaces.length})`;
        appendOptions(otherGroup, otherSpaces, '');
        spaceSelect.appendChild(otherGroup);
      } else {
        appendOptions(spaceSelect, spaces, '');
      }
    }

    function renderTreeBox(scrollSelectedIntoView = false) {
      while (treeBox.firstChild) {
        treeBox.removeChild(treeBox.firstChild);
      }

      if (treeState.loading) {
        const loadingEl = document.createElement('div');
        loadingEl.className = 'g2p-tree-status';
        loadingEl.appendChild(createSvgIcon('spinner'));
        const txt = document.createElement('span');
        txt.textContent = '正在加载 PingCode Wiki 目录树...';
        loadingEl.appendChild(txt);
        treeBox.appendChild(loadingEl);
        return;
      }

      if (treeState.error) {
        const errWrap = document.createElement('div');
        errWrap.className = 'g2p-tree-error';

        const errText = document.createElement('div');
        errText.textContent = treeState.error.message || '加载目录树失败';
        errWrap.appendChild(errText);

        const errActions = document.createElement('div');
        errActions.className = 'g2p-tree-error-actions';

        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'g2p-chip-btn';
        retryBtn.textContent = '重试加载';
        retryBtn.addEventListener('click', () => loadTreeForCurrentSpace(true));
        errActions.appendChild(retryBtn);

        if (treeState.error.errorCode === 'AUTH_REQUIRED' && treeState.error.baseUrl) {
          const loginLink = document.createElement('a');
          loginLink.className = 'g2p-toast-link';
          loginLink.href = treeState.error.wikiUrl || treeState.error.baseUrl;
          loginLink.target = '_blank';
          loginLink.rel = 'noopener noreferrer';
          loginLink.textContent = '去登录 PingCode ↗';
          errActions.appendChild(loginLink);
        }

        errWrap.appendChild(errActions);
        treeBox.appendChild(errWrap);
        return;
      }

      if (!spaceState.selectedSpaceId) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'g2p-tree-status';
        emptyEl.textContent = '请先选择一个目标知识库';
        treeBox.appendChild(emptyEl);
        return;
      }

      const queryLower = treeState.searchQuery.trim().toLowerCase();
      const visibleNodes = filterTreeNodes(treeState.tree, queryLower, treeState.onlyFolders);
      let selectedRowEl = null;

      if (!queryLower) {
        const rootRow = document.createElement('div');
        rootRow.className = `g2p-tree-row${treeState.selectedParentId === '' ? ' is-selected' : ''}`;
        rootRow.setAttribute('role', 'treeitem');
        rootRow.style.paddingLeft = '10px';

        const spacer = document.createElement('span');
        spacer.className = 'g2p-tree-toggle-spacer';

        const iconWrap = document.createElement('span');
        iconWrap.className = 'g2p-tree-node-icon g2p-tree-root-icon';
        iconWrap.appendChild(createSvgIcon('root'));

        const nameEl = document.createElement('span');
        nameEl.className = 'g2p-tree-node-name';
        nameEl.textContent = '知识库根目录';

        rootRow.appendChild(spacer);
        rootRow.appendChild(iconWrap);
        rootRow.appendChild(nameEl);

        rootRow.addEventListener('click', () => {
          treeState.selectedParentId = '';
          updateSelectedPathDisplay();
          renderTreeBox(false);
        });

        if (treeState.selectedParentId === '') {
          selectedRowEl = rootRow;
        }
        treeBox.appendChild(rootRow);
      }

      if (visibleNodes.length === 0) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'g2p-tree-status';
        emptyEl.textContent = queryLower
          ? `未找到包含「${treeState.searchQuery.trim()}」的目录或页面`
          : treeState.onlyFolders
            ? '当前知识库暂无文件夹节点，可取消「仅目录」查看全部页面'
            : '当前知识库暂无子页面，可直接导入到根目录';
        treeBox.appendChild(emptyEl);
        return;
      }

      const renderLevel = (nodes, depth) => {
        for (const node of nodes) {
          const hasChildren = Array.isArray(node.children) && node.children.length > 0;
          const isExpanded = Boolean(queryLower) || treeState.expandedIds.has(node.id);
          const isSelected = treeState.selectedParentId === node.id;

          const row = document.createElement('div');
          row.className = `g2p-tree-row${isSelected ? ' is-selected' : ''}`;
          row.setAttribute('role', 'treeitem');
          row.setAttribute('aria-selected', String(isSelected));
          row.style.paddingLeft = `${10 + depth * 18}px`;
          row.title = node.name;

          if (hasChildren) {
            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'g2p-tree-toggle';
            toggleBtn.setAttribute('aria-label', isExpanded ? '收起' : '展开');
            toggleBtn.textContent = isExpanded ? '▾' : '▸';
            toggleBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              if (treeState.expandedIds.has(node.id)) {
                treeState.expandedIds.delete(node.id);
              } else {
                treeState.expandedIds.add(node.id);
              }
              renderTreeBox(false);
            });
            row.appendChild(toggleBtn);
          } else {
            const spacer = document.createElement('span');
            spacer.className = 'g2p-tree-toggle-spacer';
            row.appendChild(spacer);
          }

          const iconWrap = document.createElement('span');
          iconWrap.className = 'g2p-tree-node-icon';
          if (node.emojiIcon) {
            iconWrap.textContent = node.emojiIcon;
          } else {
            const iconSvg = createSvgIcon(node.isFolder ? 'folder' : 'file');
            iconWrap.style.color = node.color || (node.isFolder ? '#f6c659' : '#7c8cf8');
            iconWrap.appendChild(iconSvg);
          }

          const nameEl = document.createElement('span');
          nameEl.className = 'g2p-tree-node-name';
          nameEl.textContent = node.name;

          row.appendChild(iconWrap);
          row.appendChild(nameEl);

          row.addEventListener('click', () => {
            treeState.selectedParentId = node.id;
            updateSelectedPathDisplay();
            renderTreeBox(false);
          });

          if (hasChildren) {
            row.addEventListener('dblclick', () => {
              if (treeState.expandedIds.has(node.id)) {
                treeState.expandedIds.delete(node.id);
              } else {
                treeState.expandedIds.add(node.id);
              }
              renderTreeBox(false);
            });
          }

          if (isSelected) {
            selectedRowEl = row;
          }
          treeBox.appendChild(row);

          if (hasChildren && isExpanded) {
            renderLevel(node.children, depth + 1);
          }
        }
      };

      renderLevel(visibleNodes, 0);

      if (scrollSelectedIntoView && selectedRowEl) {
        setTimeout(() => {
          selectedRowEl.scrollIntoView({ block: 'nearest' });
        }, 0);
      }
    }

    async function loadTreeForCurrentSpace(forceRefresh = false) {
      const currentSpace = getCurrentSpace();
      if (!currentSpace || !currentSpace.id) {
        treeState.tree = [];
        treeState.loading = false;
        treeState.error = null;
        updateSelectedPathDisplay();
        renderTreeBox(false);
        return;
      }

      const token = ++treeState.loadToken;
      treeState.loading = true;
      treeState.error = null;
      treeState.tree = [];
      updateSelectedPathDisplay();
      renderTreeBox(false);

      try {
        const res = await fetchSpacePageTree(
          {
            baseUrl,
            spaceId: currentSpace.id,
            spaceIdentifier: currentSpace.identifier || '',
          },
          forceRefresh
        );
        if (token !== treeState.loadToken) return;

        treeState.loading = false;
        if (res?.ok) {
          treeState.tree = Array.isArray(res.tree) ? res.tree : [];
          treeState.expandedIds.clear();

          if (treeState.selectedParentId) {
            const pathNodes = findTreePath(treeState.tree, treeState.selectedParentId);
            if (pathNodes.length > 0) {
              for (let i = 0; i < pathNodes.length - 1; i += 1) {
                treeState.expandedIds.add(pathNodes[i].id);
              }
            } else {
              // Remembered parent no longer exists in this space; default cleanly to root.
              treeState.selectedParentId = '';
            }
          }

          if (treeState.expandedIds.size === 0 && treeState.tree.length <= 6) {
            for (const rootNode of treeState.tree) {
              if (rootNode.isFolder && rootNode.children?.length) {
                treeState.expandedIds.add(rootNode.id);
              }
            }
          }

          updateSelectedPathDisplay();
          renderTreeBox(true);
        } else {
          treeState.error = res || { message: '获取 PingCode 目录树失败' };
          updateSelectedPathDisplay();
          renderTreeBox(false);
        }
      } catch (err) {
        if (token !== treeState.loadToken) return;
        treeState.loading = false;
        treeState.error = { message: err?.message || '获取目录树失败' };
        updateSelectedPathDisplay();
        renderTreeBox(false);
      }
    }

    async function loadSpacesList(forceRefresh = false) {
      const token = ++spaceState.loadToken;
      spaceStatusEl.hidden = true;

      // Show loading placeholder if list not yet populated
      if (spaceState.spaces.length === 0) {
        while (spaceSelect.firstChild) spaceSelect.removeChild(spaceSelect.firstChild);
        const loadingOpt = document.createElement('option');
        loadingOpt.value = spaceState.selectedSpaceId || '';
        loadingOpt.textContent = spaceState.selectedSpaceName
          ? `${spaceState.selectedSpaceName}（正在同步知识库列表...）`
          : '正在加载 PingCode 知识库列表...';
        spaceSelect.appendChild(loadingOpt);
      }

      try {
        const res = await fetchVisibleSpaces(baseUrl, forceRefresh);
        if (token !== spaceState.loadToken) return;

        if (res?.ok && Array.isArray(res.spaces)) {
          spaceState.spaces = res.spaces;
          const exists = res.spaces.find((s) => s.id === spaceState.selectedSpaceId);
          const chosen = exists || res.spaces[0] || null;

          if (chosen) {
            const changed = chosen.id !== spaceState.selectedSpaceId;
            spaceState.selectedSpaceId = chosen.id;
            spaceState.selectedSpaceName = chosen.name;
            spaceState.selectedSpaceIdentifier = chosen.identifier || '';

            if (changed) {
              const remembered = config.spaceDirectoryMemory?.[chosen.id];
              treeState.selectedParentId = remembered?.parentId || '';
              treeState.selectedShortId = remembered?.shortId || '';
              treeState.selectedPathLabel = remembered?.pathLabel || '';
            }
          }

          populateSpaceSelect(res.spaces);
          loadTreeForCurrentSpace(forceRefresh);
        } else {
          // Keep fallback option if we had a remembered space
          if (spaceState.selectedSpaceId) {
            populateSpaceSelect([
              {
                id: spaceState.selectedSpaceId,
                name: spaceState.selectedSpaceName || spaceState.selectedSpaceId,
                identifier: spaceState.selectedSpaceIdentifier || '',
                isFavorite: false,
              },
            ]);
          } else {
            populateSpaceSelect([]);
          }

          spaceStatusEl.textContent = '';
          spaceStatusEl.hidden = false;
          spaceStatusEl.className = 'g2p-hint g2p-hint-error';
          const msgSpan = document.createElement('span');
          msgSpan.textContent = `${res?.message || '获取知识库列表失败'} `;
          spaceStatusEl.appendChild(msgSpan);

          if (res?.errorCode === 'AUTH_REQUIRED') {
            const loginLink = document.createElement('a');
            loginLink.className = 'g2p-toast-link';
            loginLink.href = `${baseUrl}/wiki/`;
            loginLink.target = '_blank';
            loginLink.rel = 'noopener noreferrer';
            loginLink.textContent = '去登录 PingCode ↗';
            spaceStatusEl.appendChild(loginLink);
          }

          // Still try to load tree if a remembered space exists
          if (spaceState.selectedSpaceId) {
            loadTreeForCurrentSpace(false);
          }
        }
      } catch (err) {
        if (token !== spaceState.loadToken) return;
        spaceStatusEl.hidden = false;
        spaceStatusEl.className = 'g2p-hint g2p-hint-error';
        spaceStatusEl.textContent = err?.message || '获取知识库列表失败';
      }
    }

    spaceSelect.addEventListener('change', () => {
      const nextId = spaceSelect.value;
      const found = spaceState.spaces.find((s) => s.id === nextId);
      spaceState.selectedSpaceId = nextId;
      spaceState.selectedSpaceName = found?.name || '';
      spaceState.selectedSpaceIdentifier = found?.identifier || '';

      const remembered = config.spaceDirectoryMemory?.[nextId];
      treeState.selectedParentId = remembered?.parentId || '';
      treeState.selectedShortId = remembered?.shortId || '';
      treeState.selectedPathLabel = remembered?.pathLabel || '';
      treeState.searchQuery = '';
      treeSearchInput.value = '';

      loadTreeForCurrentSpace(false);
    });

    refreshSpacesBtn.addEventListener('click', () => {
      loadSpacesList(true);
    });

    folderOnlyBtn.addEventListener('click', () => {
      treeState.onlyFolders = !treeState.onlyFolders;
      folderOnlyBtn.classList.toggle('is-active', treeState.onlyFolders);
      renderTreeBox(false);
    });

    refreshTreeBtn.addEventListener('click', () => {
      loadTreeForCurrentSpace(true);
    });

    treeSearchInput.addEventListener('input', () => {
      treeState.searchQuery = treeSearchInput.value;
      renderTreeBox(false);
    });

    // Kick off live spaces fetch (which cascades into loading the space's left navigation tree).
    loadSpacesList(false);

    // Field 4: Optional prompt quote toggle
    const optionsRow = document.createElement('label');
    optionsRow.className = 'g2p-checkbox-row';
    const quoteCheckbox = document.createElement('input');
    quoteCheckbox.type = 'checkbox';
    quoteCheckbox.checked = Boolean(config.prependPromptQuote);
    const quoteText = document.createElement('span');
    quoteText.textContent = promptText
      ? '在正文顶部附加当前 Gemini 提问引用块'
      : '在正文顶部附加提问引用块（未检测到关联提问）';
    if (!promptText) {
      quoteCheckbox.checked = false;
      quoteCheckbox.disabled = true;
    }
    optionsRow.appendChild(quoteCheckbox);
    optionsRow.appendChild(quoteText);

    // Field 5: Collapsible Markdown Preview & Editor
    const previewDetails = document.createElement('details');
    previewDetails.className = 'g2p-details';
    const previewSummary = document.createElement('summary');
    previewSummary.className = 'g2p-summary';
    previewSummary.textContent = `查看 / 编辑 Markdown 内容（已通过 Gemini 原生复制获取，共 ${markdown.length} 字符）`;
    const mdTextarea = document.createElement('textarea');
    mdTextarea.className = 'g2p-textarea';
    mdTextarea.value = markdown;
    mdTextarea.rows = 7;
    previewDetails.appendChild(previewSummary);
    previewDetails.appendChild(mdTextarea);

    // Inline error box
    const errorBox = document.createElement('div');
    errorBox.className = 'g2p-inline-error';
    errorBox.hidden = true;

    body.appendChild(titleGroup);
    body.appendChild(spaceGroup);
    body.appendChild(treeGroup);
    body.appendChild(optionsRow);
    body.appendChild(previewDetails);
    body.appendChild(errorBox);

    // Footer
    const footer = document.createElement('div');
    footer.className = 'g2p-modal-footer';

    const shortcutHint = document.createElement('span');
    shortcutHint.className = 'g2p-shortcut-hint';
    shortcutHint.textContent = '标题框 Enter 或 Ctrl+Enter 快速导入 · Esc 取消';

    const actions = document.createElement('div');
    actions.className = 'g2p-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'g2p-btn g2p-btn-secondary';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', closeModal);

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'g2p-btn g2p-btn-primary';
    submitBtn.textContent = '导入到 PingCode';

    let submitting = false;
    const doSubmit = async () => {
      if (submitting) return;
      const currentSpace = getCurrentSpace();
      if (!currentSpace || !currentSpace.id) {
        errorBox.textContent = '请先选择一个目标知识库。';
        errorBox.hidden = false;
        return;
      }

      const finalMarkdown = mdTextarea.value.trim();
      if (!finalMarkdown) {
        errorBox.textContent = 'Markdown 内容不能为空。';
        errorBox.hidden = false;
        return;
      }

      submitting = true;
      errorBox.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = '正在导入...';

      const outcome = await performPingCodeUpload({
        button,
        title: titleInput.value.trim() || suggestedTitle,
        markdown: finalMarkdown,
        promptText,
        baseUrl,
        spaceId: currentSpace.id,
        spaceName: currentSpace.name,
        spaceIdentifier: currentSpace.identifier || '',
        parentId: treeState.selectedParentId,
        parentShortId: treeState.selectedShortId,
        parentPathLabel: treeState.selectedPathLabel,
        prependPromptQuote: quoteCheckbox.checked,
      });

      submitting = false;
      if (outcome.ok) {
        pageTreeCache.delete(`${baseUrl}|${currentSpace.id}`);
        closeModal();
      } else {
        submitBtn.disabled = false;
        submitBtn.textContent = '重试导入';
        errorBox.textContent = outcome.res?.message || outcome.error || '导入失败，请稍后重试。';
        errorBox.hidden = false;
      }
    };

    submitBtn.addEventListener('click', doSubmit);

    actions.appendChild(cancelBtn);
    actions.appendChild(submitBtn);
    footer.appendChild(shortcutHint);
    footer.appendChild(actions);

    card.appendChild(header);
    card.appendChild(body);
    card.appendChild(footer);
    backdrop.appendChild(card);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && !submitting) {
        closeModal();
      }
    });

    const onKeyDown = (e) => {
      if (!activeModalEl) {
        document.removeEventListener('keydown', onKeyDown, true);
        return;
      }
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        closeModal();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.target === titleInput)) {
        e.preventDefault();
        doSubmit();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    document.body.appendChild(backdrop);
    activeModalEl = backdrop;

    setTimeout(() => {
      titleInput.focus();
      titleInput.select();
    }, 20);
  }

  function ensureToastContainer() {
    if (toastContainerEl && toastContainerEl.isConnected) {
      toastContainerEl.classList.toggle('g2p-dark', DOM.isGeminiDarkTheme(document));
      return toastContainerEl;
    }
    const container = document.createElement('div');
    container.className = `g2p-toast-container${DOM.isGeminiDarkTheme(document) ? ' g2p-dark' : ''}`;
    document.body.appendChild(container);
    toastContainerEl = container;
    return container;
  }

  function showToast({ type = 'info', title, message, actionText = '', actionUrl = '' }) {
    const container = ensureToastContainer();
    const toast = document.createElement('div');
    toast.className = `g2p-toast g2p-toast-${type}`;

    const content = document.createElement('div');
    content.className = 'g2p-toast-content';

    const titleEl = document.createElement('div');
    titleEl.className = 'g2p-toast-title';
    titleEl.textContent = title;

    const msgEl = document.createElement('div');
    msgEl.className = 'g2p-toast-msg';
    msgEl.textContent = message;

    content.appendChild(titleEl);
    content.appendChild(msgEl);

    if (actionText && actionUrl) {
      const link = document.createElement('a');
      link.className = 'g2p-toast-link';
      link.href = actionUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = actionText;
      content.appendChild(link);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'g2p-toast-close';
    closeBtn.setAttribute('aria-label', '关闭提示');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => toast.remove());

    toast.appendChild(content);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    const lifetime = type === 'error' ? 8000 : 5500;
    setTimeout(() => {
      if (toast.isConnected) {
        toast.classList.add('g2p-toast-hide');
        setTimeout(() => toast.remove(), 220);
      }
    }, lifetime);
  }

  function scanAndInject() {
    scanScheduled = false;
    const targets = DOM.findResponseTargets(document);
    const dark = DOM.isGeminiDarkTheme(document);

    for (const { responseContainer, copyButton, anchorEl } of targets) {
      if (boundCopyButtons.has(copyButton)) continue;
      if (!anchorEl || !anchorEl.parentElement) continue;

      // Guard against duplicate button next to the same anchor
      const parent = anchorEl.parentElement;
      if (parent.querySelector(':scope > [data-g2p-button="true"]')) {
        boundCopyButtons.add(copyButton);
        continue;
      }

      const exportBtn = createExportButton(responseContainer, copyButton);
      exportBtn.classList.toggle('g2p-dark', dark);
      anchorEl.insertAdjacentElement('afterend', exportBtn);
      boundCopyButtons.add(copyButton);
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    setTimeout(scanAndInject, 180);
  }

  // Initial scan + MutationObserver for streaming responses and SPA route switches.
  scanAndInject();

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.addedNodes && m.addedNodes.length > 0) {
        scheduleScan();
        return;
      }
    }
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
