/**
 * Pure Markdown & filename helpers used by the background uploader and tests.
 */

const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g;
const PROMPT_PREFIX_RE = /^(?:you\s+said|你说|您说|您說)\s*[:：]?\s*/i;

/**
 * Strip inline Markdown syntax so a heading/line becomes clean plain text.
 * @param {string} text
 * @returns {string}
 */
export function stripMarkdownInline(text) {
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

/**
 * Extract a concise, meaningful page title, prioritizing the user's Gemini question first,
 * then falling back to the answer's first Markdown heading, first content line, or timestamp.
 * @param {string} markdown
 * @param {string} [promptText]
 * @param {Date} [now]
 * @returns {string}
 */
export function extractSuggestedTitle(markdown, promptText = '', now = new Date()) {
  // 1. Prefer the user's question in Gemini as the Wiki page title.
  const promptLines = String(promptText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => stripMarkdownInline(line.replace(PROMPT_PREFIX_RE, '')))
    .filter(Boolean);
  if (promptLines.length > 0) {
    return truncateTitle(promptLines[0], 60);
  }

  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');

  // 2. Fallback to the first Markdown heading (# .. ######) outside fenced code blocks.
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
      if (cleaned.length >= 2) {
        return truncateTitle(cleaned, 60);
      }
    }
  }

  // 3. Fallback to first meaningful non-empty content line.
  inFence = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed || /^[-*_]{3,}$/.test(trimmed)) continue;
    const withoutListPrefix = trimmed.replace(/^([>*+-]|\d+[.)])\s+/, '');
    const cleaned = stripMarkdownInline(withoutListPrefix);
    if (cleaned.length >= 2) {
      return truncateTitle(cleaned, 50);
    }
  }

  // 4. Timestamp fallback.
  return formatFallbackTitle(now);
}

/**
 * Truncate a title cleanly without leaving dangling whitespace or punctuation.
 * @param {string} text
 * @param {number} maxLen
 * @returns {string}
 */
export function truncateTitle(text, maxLen = 60) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return normalized.slice(0, maxLen).replace(/[\s,，。.:：;；\-_/]+$/, '').trim() || normalized.slice(0, maxLen);
}

/**
 * Build a timestamp-based fallback title.
 * @param {Date} [now]
 * @returns {string}
 */
export function formatFallbackTitle(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = pad(now.getMonth() + 1);
  const d = pad(now.getDate());
  const hh = pad(now.getHours());
  const mm = pad(now.getMinutes());
  return `Gemini回答_${y}${m}${d}_${hh}${mm}`;
}

/**
 * Sanitize a user-provided title into a valid PingCode `.md` upload filename.
 * PingCode derives the imported Wiki page title from the `.md` filename.
 * @param {string} title
 * @param {Date} [now]
 * @returns {string}
 */
export function sanitizeMarkdownFilename(title, now = new Date()) {
  let base = String(title || '').trim();
  // Strip any existing .md / .markdown extension so we don't produce foo.md.md
  base = base.replace(/\.(md|markdown)$/i, '').trim();
  // Replace forbidden filesystem/HTTP filename characters with spaces or dashes
  base = base
    .replace(INVALID_FILENAME_CHARS, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();

  if (!base) {
    base = formatFallbackTitle(now);
  }

  base = truncateTitle(base, 80);
  return `${base}.md`;
}

/**
 * Normalize Gemini copied Markdown and optionally prepend a user prompt quote block.
 * @param {string} markdown
 * @param {{ prependPromptQuote?: boolean, promptText?: string, sourceUrl?: string }} [options]
 * @returns {string}
 */
export function prepareMarkdownContent(markdown, options = {}) {
  const normalized = String(markdown || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();

  if (!normalized) return '';

  if (options.prependPromptQuote && options.promptText && options.promptText.trim()) {
    const quotedPrompt = options.promptText
      .trim()
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    const sourceLine = options.sourceUrl ? `\n>\n> 来源：[Gemini 对话](${options.sourceUrl})` : '';
    return `> **提问**\n>\n${quotedPrompt}${sourceLine}\n\n---\n\n${normalized}\n`;
  }

  return `${normalized}\n`;
}
