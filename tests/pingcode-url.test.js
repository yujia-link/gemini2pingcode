import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildImportMarkdownUrl,
  buildPageTreeUrl,
  buildSpacesListUrl,
  buildWikiPageUrl,
  cleanPingCodePageTitle,
  extractPingCodeIdsFromResources,
  isValidObjectId,
  normalizeBaseUrl,
  toHostPermissionPattern,
} from '../shared/pingcode-url.js';

test('normalizeBaseUrl and permission patterns handle bare hosts and full URLs', () => {
  assert.equal(normalizeBaseUrl('https://pingcode.asiic.cn/wiki/spaces/YJ4'), 'https://pingcode.asiic.cn');
  assert.equal(normalizeBaseUrl('pingcode.asiic.cn'), 'https://pingcode.asiic.cn');
  assert.equal(normalizeBaseUrl('javascript:alert(1)'), '');
  assert.equal(toHostPermissionPattern('https://pingcode.asiic.cn/foo'), 'https://pingcode.asiic.cn/*');
});

test('isValidObjectId validates 24-hex PingCode ObjectIds', () => {
  assert.equal(isValidObjectId('6ab4e697388c6712aa4653c7'), true);
  assert.equal(isValidObjectId('6abb291d388c6712aa4657dd'), true);
  assert.equal(isValidObjectId('YJ4'), false);
  assert.equal(isValidObjectId('not-an-id'), false);
});

test('buildImportMarkdownUrl builds verified PingCode importer endpoint', () => {
  assert.equal(
    buildImportMarkdownUrl('https://pingcode.asiic.cn/', '6ab4e697388c6712aa4653c7'),
    'https://pingcode.asiic.cn/api/wiki/importer/spaces/6ab4e697388c6712aa4653c7/import-pages/markdown'
  );
});

test('buildSpacesListUrl, buildPageTreeUrl, and buildWikiPageUrl match verified PingCode Wiki URLs', () => {
  assert.equal(
    buildSpacesListUrl('https://pingcode.asiic.cn', 500, 1796226027997),
    'https://pingcode.asiic.cn/api/wiki/pilot/selectable-visible-entries?ps=500&t=1796226027997'
  );

  assert.equal(
    buildPageTreeUrl('https://pingcode.asiic.cn', '6ab4e697388c6712aa4653c7', 1796224823822),
    'https://pingcode.asiic.cn/api/wiki/spaces/6ab4e697388c6712aa4653c7/page-tree-v2?scene=simple&only_fetch=child&t=1796224823822'
  );

  assert.equal(
    buildWikiPageUrl({
      baseUrl: 'https://pingcode.asiic.cn',
      spaceIdentifier: 'YJ4',
      shortId: 'hB-8n3Wm',
    }),
    'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/hB-8n3Wm'
  );

  assert.equal(
    buildWikiPageUrl({
      baseUrl: 'https://pingcode.asiic.cn',
      existingWikiUrl: 'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/Q0GBTbX6',
      shortId: '',
    }),
    'https://pingcode.asiic.cn/wiki/spaces/YJ4'
  );
});

test('extractPingCodeIdsFromResources picks most recent spaceId & parentId after SPA navigation', () => {
  const resources = [
    'https://pingcode.asiic.cn/api/wiki/spaces/111111111111111111111111/pages/222222222222222222222222',
    'https://pingcode.asiic.cn/static/main.js',
    'https://pingcode.asiic.cn/api/wiki/spaces/6ab4e697388c6712aa4653c7/info',
    'https://pingcode.asiic.cn/api/wiki/spaces/6ab4e697388c6712aa4653c7/pages/6abb291d388c6712aa4657dd/content',
  ];

  const ids = extractPingCodeIdsFromResources(
    resources,
    'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/Q0GBTbX6'
  );

  assert.deepEqual(ids, {
    spaceId: '6ab4e697388c6712aa4653c7',
    parentId: '6abb291d388c6712aa4657dd',
    spaceKey: 'YJ4',
    pageKey: 'Q0GBTbX6',
  });
});

test('cleanPingCodePageTitle strips PingCode suffix cleanly', () => {
  assert.equal(cleanPingCodePageTitle('架构文档 - PingCode Wiki', 'YJ4'), '架构文档 (YJ4)');
  assert.equal(cleanPingCodePageTitle('PingCode', 'YJ4'), 'PingCode (YJ4)');
  assert.equal(cleanPingCodePageTitle('', 'YJ4'), 'PingCode Wiki (YJ4)');
});
