import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSuggestedTitle,
  prepareMarkdownContent,
  sanitizeMarkdownFilename,
  stripMarkdownInline,
} from '../shared/markdown-utils.js';

test('stripMarkdownInline removes links, formatting, and code ticks', () => {
  assert.equal(
    stripMarkdownInline('**Mendix** [模块化单体](https://example.com) `架构`'),
    'Mendix 模块化单体 架构'
  );
});

test('extractSuggestedTitle prefers user question over Markdown headings', () => {
  const md = [
    '# Mendix 模块化单体实践',
    '正文内容...',
  ].join('\n');

  assert.equal(
    extractSuggestedTitle(md, 'Mendix 如何设计模块化单体架构？\n请给示例'),
    'Mendix 如何设计模块化单体架构？'
  );
  assert.equal(
    extractSuggestedTitle(md, 'You said: 如何排查 GLSP 服务连接超时'),
    '如何排查 GLSP 服务连接超时'
  );
  assert.equal(
    extractSuggestedTitle(md, '你说：解释一下 PingCode Wiki 导入流程'),
    '解释一下 PingCode Wiki 导入流程'
  );
});

test('extractSuggestedTitle falls back to first heading outside fenced code blocks when prompt is empty', () => {
  const md = [
    '```bash',
    '# Not a heading',
    'echo hi',
    '```',
    '',
    '## Mendix **模块化单体** 实践',
    '正文内容...',
  ].join('\n');

  assert.equal(extractSuggestedTitle(md, ''), 'Mendix 模块化单体 实践');
});

test('extractSuggestedTitle falls back to timestamp when both markdown and prompt are empty', () => {
  const fixedDate = new Date(2026, 11, 2, 9, 5);
  assert.equal(extractSuggestedTitle('', '', fixedDate), 'Gemini回答_20261202_0905');
});

test('sanitizeMarkdownFilename cleans illegal characters and prevents double .md', () => {
  assert.equal(sanitizeMarkdownFilename('Mendix模块化单体.md'), 'Mendix模块化单体.md');
  assert.equal(sanitizeMarkdownFilename('架构设计: A/B*对比? "v1"'), '架构设计 A B 对比 v1.md');
  assert.equal(sanitizeMarkdownFilename('   '), 'Gemini回答_20261202_0905.md'.replace(/.*/, sanitizeMarkdownFilename('', new Date())));
  const fixedDate = new Date(2026, 11, 2, 22, 45);
  assert.equal(sanitizeMarkdownFilename('...///...', fixedDate), 'Gemini回答_20261202_2245.md');
});

test('prepareMarkdownContent normalizes line endings and optionally prepends prompt quote', () => {
  const raw = '\uFEFF# 标题\r\n\r\n正文\u200B内容';
  assert.equal(prepareMarkdownContent(raw), '# 标题\n\n正文内容\n');

  const withQuote = prepareMarkdownContent(raw, {
    prependPromptQuote: true,
    promptText: '第一行提问\n第二行补充',
    sourceUrl: 'https://gemini.google.com/app/abc123',
  });
  assert.match(withQuote, /^> \*\*提问\*\*\n>\n> 第一行提问\n> 第二行补充/);
  assert.match(withQuote, /来源：\[Gemini 对话\]\(https:\/\/gemini\.google\.com\/app\/abc123\)/);
  assert.match(withQuote, /\n---\n\n# 标题\n\n正文内容\n$/);
});
