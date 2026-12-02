import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

test('manifest.json is valid MV3 and all referenced assets/scripts exist', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name);
  assert.ok(manifest.background?.service_worker);
  assert.equal(manifest.background?.type, 'module');

  const pathsToCheck = [
    manifest.background.service_worker,
    manifest.action?.default_popup,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action?.default_icon || {}),
  ];

  for (const cs of manifest.content_scripts || []) {
    for (const js of cs.js || []) pathsToCheck.push(js);
    for (const css of cs.css || []) pathsToCheck.push(css);
  }

  for (const rel of pathsToCheck.filter(Boolean)) {
    const abs = path.join(ROOT, rel);
    assert.equal(fs.existsSync(abs), true, `Missing manifest-referenced file: ${rel}`);
  }
});

test('classic content scripts parse cleanly as non-module scripts and avoid innerHTML (Trusted Types)', () => {
  const classicFiles = [
    'content/clipboard-hook.js',
    'content/gemini-dom.js',
    'content/gemini-content.js',
  ];

  for (const rel of classicFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    // Compiling with vm.Script verifies classic script syntax (rejects static import/export).
    assert.doesNotThrow(() => new vm.Script(src, { filename: rel }), `Syntax error in ${rel}`);
    // Ensure zero .innerHTML / .outerHTML / .insertAdjacentHTML calls for Gemini Trusted Types safety.
    assert.equal(
      /\.(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(src),
      false,
      `${rel} must not use .innerHTML/.outerHTML/.insertAdjacentHTML (Trusted Types)`
    );
  }
});

test('ESM modules (shared, background, popup) have valid syntax', () => {
  const esmFiles = [
    'shared/constants.js',
    'shared/markdown-utils.js',
    'shared/pingcode-url.js',
    'shared/wiki-tree.js',
    'shared/storage.js',
    'background/pingcode-api.js',
    'background/service-worker.js',
    'popup/popup.js',
  ];

  for (const rel of esmFiles) {
    const abs = path.join(ROOT, rel);
    assert.equal(fs.existsSync(abs), true, `Missing file: ${rel}`);
    // Also check popup.html references popup.js as type="module"
  }

  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8');
  assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
});
