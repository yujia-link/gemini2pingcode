/**
 * Classic-script DOM & title helpers for Gemini web (ISOLATED world + testable in Node).
 * Avoids ES module syntax so it loads synchronously in MV3 content_scripts without
 * requiring web_accessible_resources or dynamic import inside gemini.google.com's CSP.
 */
((globalScope) => {
  const CODE_BLOCK_SELECTOR = [
    'code-block',
    'pre',
    'code',
    '.code-block',
    '.code-block-decoration',
    '[data-test-id="code-copy-button"]',
  ].join(',');

  const CODE_COPY_LABEL_RE = /(copy\s+code|复制代码|複製程式碼|コードをコピー)/i;
  const RESPONSE_COPY_LABEL_RE =
    /^(copy(\s+(response|message|text|markdown|all))?|复制(回答|内容|文本|全部)?|複製(回答|內容|全部)?|コピー)/i;
  const GENERIC_COPY_LABEL_RE = /(copy|复制|複製|コピー)/i;

  const ACTION_BAR_SELECTOR = [
    'message-actions',
    '.actions-container-v2',
    '.buttons-container-v2',
    '.response-actions',
    '.response-footer',
  ].join(',');

  const RESPONSE_CONTAINER_SELECTOR = [
    'model-response',
    'response-container',
    '[data-test-id="model-response"]',
  ].join(',');

  const USER_QUERY_SELECTOR = [
    'user-query',
    '.user-query-container',
    '.query-text',
    '[data-test-id="user-query"]',
    'user-query-content',
  ].join(',');

  function isInsideCodeBlock(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest(CODE_BLOCK_SELECTOR));
  }

  function getButtonLabelText(button) {
    if (!button || typeof button.getAttribute !== 'function') return '';
    return [
      button.getAttribute('aria-label') || '',
      button.getAttribute('mattooltip') || '',
      button.getAttribute('title') || '',
      button.getAttribute('data-tooltip') || '',
    ]
      .join(' ')
      .trim();
  }

  function hasCopyIcon(button) {
    if (!button || typeof button.querySelector !== 'function') return false;
    const icon = button.querySelector('mat-icon, .material-icons, .google-symbols, .material-symbols-outlined');
    if (!icon) return false;
    const fontIcon = (icon.getAttribute('fonticon') || icon.getAttribute('data-mat-icon-name') || '').trim();
    const text = (icon.textContent || '').trim();
    return fontIcon === 'content_copy' || text === 'content_copy';
  }

  /**
   * Determine whether a <button> is Gemini's primary response-level Copy button
   * (and NOT a code-block copy button or unrelated action).
   */
  function isResponseCopyButton(button) {
    if (!button || button.tagName !== 'BUTTON') return false;
    if (button.getAttribute('data-g2p-button') === 'true') return false;
    if (isInsideCodeBlock(button)) return false;

    const label = getButtonLabelText(button);
    if (label && CODE_COPY_LABEL_RE.test(label)) {
      return false;
    }

    const testId = (button.getAttribute('data-test-id') || '').toLowerCase();
    if (testId === 'copy-button') {
      return true;
    }

    const inCopyComponent = Boolean(button.closest('copy-button'));
    if (inCopyComponent) {
      return true;
    }

    if (label && RESPONSE_COPY_LABEL_RE.test(label)) {
      return true;
    }

    const inActionBar = Boolean(button.closest(ACTION_BAR_SELECTOR));
    if (inActionBar) {
      if (label && GENERIC_COPY_LABEL_RE.test(label)) {
        return true;
      }
      if (hasCopyIcon(button)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Find the main response Copy button inside a response container or action bar.
   */
  function findResponseCopyButton(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return null;

    // 1. Prefer buttons inside the response's dedicated message-actions bar first.
    const actionBar = container.matches?.(ACTION_BAR_SELECTOR)
      ? container
      : container.querySelector(ACTION_BAR_SELECTOR);

    if (actionBar) {
      const actionButtons = actionBar.querySelectorAll('button');
      for (const btn of actionButtons) {
        if (isResponseCopyButton(btn)) return btn;
      }
    }

    // 2. Fallback: scan direct/non-code-block buttons inside the response container.
    const allButtons = container.querySelectorAll('button');
    for (const btn of allButtons) {
      if (isResponseCopyButton(btn)) return btn;
    }

    return null;
  }

  /**
   * Determine the DOM element right after which our injected export button should be placed.
   */
  function findInjectionAnchor(copyButton) {
    if (!copyButton) return null;
    const copyWrapper = copyButton.closest('copy-button');
    if (copyWrapper && copyWrapper.parentElement) {
      return copyWrapper;
    }
    return copyButton;
  }

  const PROMPT_PREFIX_RE = /^(?:you\s+said|你说|您说|您說)\s*[:：]?\s*/i;

  const NOISE_IN_QUERY_SELECTOR = [
    '.cdk-visually-hidden',
    '.sr-only',
    '[aria-hidden="true"]',
    'button',
    'mat-icon',
    '.material-icons',
    '.google-symbols',
    '.material-symbols-outlined',
  ].join(',');

  /**
   * Extract clean user question text from a Gemini <user-query> element,
   * excluding screen-reader prefixes ("You said" / "你说") and action icons.
   */
  function extractPromptTextFromElement(queryEl) {
    if (!queryEl) return '';

    // 1. Prefer Gemini's dedicated query text lines (preserves multiline structure cleanly).
    if (typeof queryEl.querySelectorAll === 'function') {
      const lineEls = queryEl.querySelectorAll('.query-text-line');
      if (lineEls && lineEls.length > 0) {
        const joined = Array.from(lineEls)
          .map((el) => String(el.textContent || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join('\n')
          .replace(PROMPT_PREFIX_RE, '')
          .trim();
        if (joined) return joined;
      }
    }

    // 2. Next prefer the inner .query-text container.
    if (typeof queryEl.querySelector === 'function') {
      const inner = queryEl.querySelector(
        '.query-text, [data-test-id="user-query-text"], .user-query-text'
      );
      if (inner) {
        const cleaned = cleanPromptBlockText(inner);
        if (cleaned) return cleaned;
      }
    }

    // 3. Fallback: strip visually-hidden / icon / button children from the query element.
    return cleanPromptBlockText(queryEl);
  }

  function cleanPromptBlockText(el) {
    if (!el) return '';
    let raw = '';
    if (typeof el.cloneNode === 'function') {
      const clone = el.cloneNode(true);
      if (typeof clone.querySelectorAll === 'function') {
        const noiseNodes = clone.querySelectorAll(NOISE_IN_QUERY_SELECTOR);
        for (const n of noiseNodes) {
          if (typeof n.remove === 'function') n.remove();
        }
      }
      raw = String(clone.textContent || '');
    } else {
      raw = String(el.textContent || '');
    }

    const lines = raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    if (lines.length === 0) return '';
    lines[0] = lines[0].replace(PROMPT_PREFIX_RE, '').trim();
    return lines.filter(Boolean).join('\n').trim();
  }

  /**
   * Locate the user prompt text associated with a given Gemini model response.
   */
  function findAssociatedPromptText(responseContainer, rootDoc) {
    if (!responseContainer) return '';

    // Strategy 1: Look within the same conversation turn wrapper.
    const turn = responseContainer.closest?.(
      '.conversation-container, [data-test-id="conversation-turn"], .turn-container'
    );
    if (turn && typeof turn.querySelector === 'function') {
      const queryEl = turn.querySelector(USER_QUERY_SELECTOR);
      const text = extractPromptTextFromElement(queryEl);
      if (text) return text;
    }

    // Strategy 2: Walk previous siblings of the response container (or its ancestors).
    let cursor = responseContainer;
    for (let depth = 0; depth < 4 && cursor; depth += 1) {
      let prev = cursor.previousElementSibling;
      let steps = 0;
      while (prev && steps < 4) {
        const candidate = prev.matches?.(USER_QUERY_SELECTOR)
          ? prev
          : prev.querySelector?.(USER_QUERY_SELECTOR);
        const text = extractPromptTextFromElement(candidate);
        if (text) return text;
        prev = prev.previousElementSibling;
        steps += 1;
      }
      cursor = cursor.parentElement;
    }

    // Strategy 3: Document-order fallback — find the nearest <user-query> preceding this response.
    const scope = rootDoc || responseContainer.ownerDocument || globalScope.document;
    if (scope && typeof scope.querySelectorAll === 'function') {
      const sequence = Array.from(
        scope.querySelectorAll(
          `user-query, [data-test-id="user-query"], ${RESPONSE_CONTAINER_SELECTOR}`
        )
      );
      const idx = sequence.indexOf(responseContainer);
      if (idx > 0) {
        for (let i = idx - 1; i >= 0; i -= 1) {
          const item = sequence[i];
          if (item.matches?.('user-query, [data-test-id="user-query"]')) {
            const text = extractPromptTextFromElement(item);
            if (text) return text;
          }
        }
      }
    }

    return '';
  }

  /**
   * Discover all response-level injection targets on the current page.
   * Deduplicates by copyButton reference so nested containers don't inject twice.
   */
  function findResponseTargets(root) {
    const scope = root || globalScope.document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return [];

    const seenButtons = new Set();
    const targets = [];

    const containers = [
      ...scope.querySelectorAll(RESPONSE_CONTAINER_SELECTOR),
      ...scope.querySelectorAll('message-actions'),
    ];

    for (const container of containers) {
      const copyButton = findResponseCopyButton(container);
      if (!copyButton || seenButtons.has(copyButton)) continue;
      seenButtons.add(copyButton);

      const anchorEl = findInjectionAnchor(copyButton);
      const responseContainer =
        copyButton.closest(RESPONSE_CONTAINER_SELECTOR) || container;

      targets.push({
        responseContainer,
        copyButton,
        anchorEl,
      });
    }

    return targets;
  }

  function stripMarkdownInline(text) {
    if (!text) return '';
    return String(text)
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/(\*\*|__)(.*?)\1/g, '$2')
      .replace(/(\*|_)(.*?)\1/g, '$2')
      .replace(/~~(.*?)~~/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function truncateTitle(text, maxLen) {
    const limit = maxLen || 60;
    const normalized = String(text || '').replace(/\s+/g, ' ').trim();
    if (normalized.length <= limit) return normalized;
    return normalized.slice(0, limit).replace(/[\s,，。.:：;；\-_/]+$/, '').trim() || normalized.slice(0, limit);
  }

  function formatFallbackTitle(now) {
    const d = now || new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `Gemini回答_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  }

  function suggestTitle(markdown, promptText, now) {
    // 1. Always prefer the user's question in Gemini as the Wiki document title.
    const promptLines = String(promptText || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => stripMarkdownInline(line.replace(PROMPT_PREFIX_RE, '')))
      .filter(Boolean);
    if (promptLines.length > 0) {
      return truncateTitle(promptLines[0], 60);
    }

    // 2. Fallback: first Markdown heading outside fenced code blocks.
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    let inFence = false;
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (/^(`{3,}|~{3,})/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const headingMatch = trimmed.match(/^#{1,6}\s+(.+?)\s*#*$/);
      if (headingMatch) {
        const cleaned = stripMarkdownInline(headingMatch[1]);
        if (cleaned.length >= 2) return truncateTitle(cleaned, 60);
      }
    }

    // 3. Fallback: first meaningful non-empty content line.
    inFence = false;
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (/^(`{3,}|~{3,})/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence || !trimmed || /^[-*_]{3,}$/.test(trimmed)) continue;
      const withoutPrefix = trimmed.replace(/^([>*+-]|\d+[.)])\s+/, '');
      const cleaned = stripMarkdownInline(withoutPrefix);
      if (cleaned.length >= 2) return truncateTitle(cleaned, 50);
    }

    return formatFallbackTitle(now);
  }

  function sanitizeFilenamePreview(title, now) {
    let base = String(title || '').trim();
    base = base.replace(/\.(md|markdown)$/i, '').trim();
    base = base
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^\.+|\.+$/g, '')
      .trim();
    if (!base) base = formatFallbackTitle(now);
    return `${truncateTitle(base, 80)}.md`;
  }

  function isGeminiDarkTheme(doc) {
    const d = doc || globalScope.document;
    if (!d) return false;
    const html = d.documentElement;
    const body = d.body;
    const cls = `${html?.className || ''} ${body?.className || ''}`.toLowerCase();
    if (cls.includes('dark-theme') || cls.includes('theme-dark') || cls.includes('dark_mode')) {
      return true;
    }
    if (cls.includes('light-theme') || cls.includes('theme-light')) {
      return false;
    }
    try {
      if (body && globalScope.getComputedStyle) {
        const bg = globalScope.getComputedStyle(body).backgroundColor || '';
        const rgb = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (rgb) {
          const luminance = 0.299 * Number(rgb[1]) + 0.587 * Number(rgb[2]) + 0.114 * Number(rgb[3]);
          return luminance < 128;
        }
      }
    } catch {
      // ignore
    }
    return Boolean(globalScope.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  }

  globalScope.GeminiPingCodeDOM = {
    isInsideCodeBlock,
    isResponseCopyButton,
    findResponseCopyButton,
    findInjectionAnchor,
    extractPromptTextFromElement,
    findAssociatedPromptText,
    findResponseTargets,
    suggestTitle,
    sanitizeFilenamePreview,
    isGeminiDarkTheme,
  };
})(globalThis);
