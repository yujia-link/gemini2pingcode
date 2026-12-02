/**
 * MAIN-world clipboard interceptor for https://gemini.google.com/*
 *
 * Runs at `document_start` so we cleanly observe Gemini's own native Copy button
 * writing Markdown to the clipboard (via `clipboard.write`, `clipboard.writeText`,
 * or `execCommand('copy')` + `copy` event) WITHOUT blocking or altering normal copy behavior.
 *
 * Only emits captured text during an explicitly armed export request window.
 */
(() => {
  if (globalThis.__G2P_CLIPBOARD_HOOK_INSTALLED__) {
    return;
  }
  globalThis.__G2P_CLIPBOARD_HOOK_INSTALLED__ = true;

  const MSG_SOURCE_ISOLATED = 'G2P_ISOLATED';
  const MSG_SOURCE_MAIN = 'G2P_MAIN';
  const ARM_EVENT_NAME = 'g2p:arm-clipboard-hook';
  const DISARM_EVENT_NAME = 'g2p:disarm-clipboard-hook';

  let armedRequestId = null;
  let disarmTimer = null;
  let capturedForCurrentRequest = false;

  function arm(requestId, timeoutMs) {
    if (typeof requestId !== 'string' || !requestId) return;
    disarm();
    armedRequestId = requestId;
    capturedForCurrentRequest = false;
    const ttl = Number(timeoutMs) > 0 ? Number(timeoutMs) : 3000;
    disarmTimer = setTimeout(disarm, ttl);
  }

  function disarm() {
    armedRequestId = null;
    capturedForCurrentRequest = false;
    if (disarmTimer !== null) {
      clearTimeout(disarmTimer);
      disarmTimer = null;
    }
  }

  function emitCaptured(text, method) {
    if (!armedRequestId || capturedForCurrentRequest) return;
    if (typeof text !== 'string' || !text.trim()) return;

    const reqId = armedRequestId;
    capturedForCurrentRequest = true;
    disarm();

    window.postMessage(
      {
        source: MSG_SOURCE_MAIN,
        type: 'CLIPBOARD_CAPTURED',
        requestId: reqId,
        text,
        method,
      },
      window.location.origin
    );
  }

  // Synchronous arming via CustomEvent so copyButton.click() stays in the exact user gesture call stack.
  document.addEventListener(ARM_EVENT_NAME, (event) => {
    try {
      const payload = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
      if (payload && payload.requestId) {
        arm(payload.requestId, payload.timeoutMs);
      }
    } catch {
      // Ignore malformed events.
    }
  });

  document.addEventListener(DISARM_EVENT_NAME, (event) => {
    try {
      const payload = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
      if (!payload?.requestId || payload.requestId === armedRequestId) {
        disarm();
      }
    } catch {
      disarm();
    }
  });

  // Also support postMessage arming/disarming as backup channel.
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== MSG_SOURCE_ISOLATED) return;

    if (data.type === 'ARM_CLIPBOARD_HOOK' && typeof data.requestId === 'string') {
      arm(data.requestId, data.timeoutMs);
    } else if (data.type === 'DISARM_CLIPBOARD_HOOK') {
      if (!data.requestId || data.requestId === armedRequestId) {
        disarm();
      }
    }
  });

  // 1. Patch Clipboard.prototype.writeText & Clipboard.prototype.write
  try {
    const ClipboardProto = globalThis.Clipboard && globalThis.Clipboard.prototype;
    if (ClipboardProto) {
      if (typeof ClipboardProto.writeText === 'function') {
        const origWriteText = ClipboardProto.writeText;
        ClipboardProto.writeText = function patchedWriteText(text) {
          if (armedRequestId && typeof text === 'string') {
            emitCaptured(text, 'clipboard.writeText');
          }
          return origWriteText.apply(this, arguments);
        };
      }

      if (typeof ClipboardProto.write === 'function') {
        const origWrite = ClipboardProto.write;
        ClipboardProto.write = function patchedWrite(items) {
          if (armedRequestId && items && typeof items[Symbol.iterator] === 'function') {
            const reqIdSnapshot = armedRequestId;
            // Read text/plain asynchronously without delaying or blocking the real clipboard write.
            (async () => {
              try {
                for (const item of items) {
                  if (item && Array.isArray(item.types) && item.types.includes('text/plain')) {
                    const blob = await item.getType('text/plain');
                    const text = await blob.text();
                    if (armedRequestId === reqIdSnapshot && text) {
                      emitCaptured(text, 'clipboard.write');
                      return;
                    }
                  }
                }
              } catch {
                // Ignore extraction failures; ISOLATED script has clipboard.readText fallback.
              }
            })();
          }
          return origWrite.apply(this, arguments);
        };
      }
    }
  } catch {
    // Non-fatal; fallback hooks below still apply.
  }

  // 2. Patch DataTransfer.prototype.setData (captures copy-event based writers)
  try {
    const DTProto = globalThis.DataTransfer && globalThis.DataTransfer.prototype;
    if (DTProto && typeof DTProto.setData === 'function') {
      const origSetData = DTProto.setData;
      DTProto.setData = function patchedSetData(format, data) {
        if (
          armedRequestId &&
          typeof format === 'string' &&
          format.toLowerCase().includes('text/plain') &&
          typeof data === 'string'
        ) {
          emitCaptured(data, 'dataTransfer.setData');
        }
        return origSetData.apply(this, arguments);
      };
    }
  } catch {
    // Non-fatal.
  }

  // 3. Patch document.execCommand('copy') (Angular CDK Clipboard temporary textarea fallback)
  try {
    if (typeof document.execCommand === 'function') {
      const origExecCommand = document.execCommand;
      document.execCommand = function patchedExecCommand(commandId) {
        let candidateText = '';
        if (armedRequestId && String(commandId || '').toLowerCase() === 'copy') {
          const active = document.activeElement;
          if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') && typeof active.value === 'string') {
            candidateText = active.value;
          } else {
            const sel = window.getSelection ? window.getSelection() : null;
            candidateText = sel ? sel.toString() : '';
          }
        }
        const result = origExecCommand.apply(this, arguments);
        if (armedRequestId && !capturedForCurrentRequest && candidateText) {
          emitCaptured(candidateText, 'execCommand.copy');
        }
        return result;
      };
    }
  } catch {
    // Non-fatal.
  }
})();
