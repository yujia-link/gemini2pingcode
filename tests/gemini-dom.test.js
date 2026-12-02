import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadGeminiDom() {
  const code = fs.readFileSync(new URL('../content/gemini-dom.js', import.meta.url), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  return sandbox.GeminiPingCodeDOM;
}

function makeMockButton({
  attrs = {},
  inCodeBlock = false,
  inCopyComponent = false,
  inActionBar = false,
  iconName = '',
} = {}) {
  return {
    tagName: 'BUTTON',
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    closest(selector) {
      if (inCodeBlock && selector.includes('code-block')) return {};
      if (inCopyComponent && selector === 'copy-button') return { parentElement: {} };
      if (inActionBar && selector.includes('message-actions')) return {};
      return null;
    },
    querySelector(selector) {
      if (iconName && selector.includes('mat-icon')) {
        return {
          getAttribute(name) {
            return name === 'fonticon' ? iconName : null;
          },
          textContent: iconName,
        };
      }
      return null;
    },
  };
}

test('isResponseCopyButton matches Gemini response copy buttons in English and Chinese', () => {
  const dom = loadGeminiDom();

  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ attrs: { 'data-test-id': 'copy-button' } })),
    true
  );
  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ attrs: { 'aria-label': 'Copy response' } })),
    true
  );
  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ attrs: { 'aria-label': '复制回答' } })),
    true
  );
  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ inCopyComponent: true })),
    true
  );
  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ inActionBar: true, iconName: 'content_copy' })),
    true
  );
});

test('isResponseCopyButton strictly rejects code block copy buttons and injected export buttons', () => {
  const dom = loadGeminiDom();

  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ attrs: { 'aria-label': 'Copy' }, inCodeBlock: true })),
    false
  );
  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ attrs: { 'aria-label': 'Copy code' }, inActionBar: true })),
    false
  );
  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ attrs: { 'aria-label': '复制代码' }, inActionBar: true })),
    false
  );
  assert.equal(
    dom.isResponseCopyButton(makeMockButton({ attrs: { 'data-g2p-button': 'true', 'aria-label': 'Copy' } })),
    false
  );
});

test('gemini-dom suggestTitle prefers user question and falls back cleanly when absent', () => {
  const dom = loadGeminiDom();
  assert.equal(
    dom.suggestTitle('# **Mendix** 模块化单体\n\n正文内容', 'Mendix 如何落地模块化单体？'),
    'Mendix 如何落地模块化单体？'
  );
  assert.equal(
    dom.suggestTitle('# **Mendix** 模块化单体\n\n正文内容', ''),
    'Mendix 模块化单体'
  );
  assert.equal(dom.sanitizeFilenamePreview('Mendix: 模块化/单体.md'), 'Mendix 模块化 单体.md');
});

test('extractPromptTextFromElement strips Gemini screen-reader prefix and prefers .query-text-line', () => {
  const dom = loadGeminiDom();
  const mockQueryEl = {
    querySelectorAll(sel) {
      if (sel === '.query-text-line') {
        return [
          { textContent: '  GLSP 服务开发流程是什么？  ' },
          { textContent: '请列出关键步骤' },
        ];
      }
      return [];
    },
  };
  assert.equal(
    dom.extractPromptTextFromElement(mockQueryEl),
    'GLSP 服务开发流程是什么？\n请列出关键步骤'
  );

  const fallbackQueryEl = {
    textContent: 'You said\n如何导出 Gemini 到 PingCode',
  };
  assert.equal(
    dom.extractPromptTextFromElement(fallbackQueryEl),
    '如何导出 Gemini 到 PingCode'
  );
});

test('findAssociatedPromptText finds preceding user-query via document-order fallback', () => {
  const dom = loadGeminiDom();
  const q1 = {
    matches: (s) => s.includes('user-query'),
    querySelectorAll: (s) => (s === '.query-text-line' ? [{ textContent: '第一个问题' }] : []),
  };
  const r1 = { matches: () => false };
  const q2 = {
    matches: (s) => s.includes('user-query'),
    querySelectorAll: (s) => (s === '.query-text-line' ? [{ textContent: '第二个问题' }] : []),
  };
  const r2 = { matches: () => false };

  const mockDoc = {
    querySelectorAll: () => [q1, r1, q2, r2],
  };

  assert.equal(dom.findAssociatedPromptText(r1, mockDoc), '第一个问题');
  assert.equal(dom.findAssociatedPromptText(r2, mockDoc), '第二个问题');
});
