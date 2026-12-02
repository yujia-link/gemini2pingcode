import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildImportFormData,
  checkPingCodeSession,
  fetchPingCodePageTree,
  fetchPingCodeSpaces,
  importMarkdownToPingCode,
  parsePingCodeImportResponse,
  parsePingCodePageTreeResponse,
  parsePingCodeSpacesResponse,
} from '../background/pingcode-api.js';
import { normalizeConfig } from '../shared/storage.js';

test('buildImportFormData preserves parent_id first and uploadFile binary with .md filename', async () => {
  const formData = buildImportFormData({
    markdown: '# Mendix\n\nHello Wiki',
    filename: 'Mendix模块化单体.md',
    parentId: '6abb291d388c6712aa4657dd',
  });

  const entries = [...formData.entries()];
  assert.equal(entries.length, 2);
  assert.equal(entries[0][0], 'parent_id');
  assert.equal(entries[0][1], '6abb291d388c6712aa4657dd');
  assert.equal(entries[1][0], 'uploadFile');
  assert.equal(entries[1][1].name, 'Mendix模块化单体.md');
  assert.equal(await entries[1][1].text(), '# Mendix\n\nHello Wiki');
});

test('buildImportFormData omits parent_id when empty', () => {
  const formData = buildImportFormData({
    markdown: '# Root doc',
    filename: 'Root doc.md',
    parentId: '   ',
  });
  const keys = [...formData.keys()];
  assert.deepEqual(keys, ['uploadFile']);
});

test('parsePingCodeImportResponse handles verified PingCode success response', () => {
  const realBody = JSON.stringify({
    oid: 'fcbb7225-0478-4a8d-ba12-a6e6fb95289c',
    code: 200,
    data: {
      value: true,
      references: {
        filename: 'Mendix模块化单体.md',
        uploaded_at: 1796222448382,
      },
    },
  });

  const result = parsePingCodeImportResponse({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    bodyText: realBody,
    fallbackFilename: 'fallback.md',
  });

  assert.equal(result.ok, true);
  assert.equal(result.oid, 'fcbb7225-0478-4a8d-ba12-a6e6fb95289c');
  assert.equal(result.filename, 'Mendix模块化单体.md');
  assert.equal(result.uploadedAt, 1796222448382);
});

test('parsePingCodeImportResponse detects 401, HTML SSO redirects, and 404', () => {
  const unauth = parsePingCodeImportResponse({ status: 401, bodyText: '' });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.errorCode, 'AUTH_REQUIRED');

  const htmlRedirect = parsePingCodeImportResponse({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    bodyText: '<!DOCTYPE html><html><body>Login</body></html>',
  });
  assert.equal(htmlRedirect.ok, false);
  assert.equal(htmlRedirect.errorCode, 'AUTH_REQUIRED');

  const notFound = parsePingCodeImportResponse({ status: 404, bodyText: '' });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.errorCode, 'NOT_FOUND');
});

test('importMarkdownToPingCode sends POST with credentials, FormData, and cleans up DNR rule', async () => {
  const dnrCalls = [];
  let capturedFetchArgs = null;

  const mockDnr = {
    async updateSessionRules(opts) {
      dnrCalls.push(opts);
    },
  };

  const mockFetch = async (url, init) => {
    capturedFetchArgs = { url, init };
    return {
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      async text() {
        return JSON.stringify({
          oid: 'oid-123',
          code: 200,
          data: {
            value: true,
            references: { filename: '测试文档.md', uploaded_at: 1796222448382 },
          },
        });
      },
    };
  };

  const mockPermissions = {
    async contains() {
      return true;
    },
  };

  const result = await importMarkdownToPingCode(
    {
      target: {
        name: '默认空间',
        baseUrl: 'https://pingcode.asiic.cn',
        spaceId: '6ab4e697388c6712aa4653c7',
        parentId: '6abb291d388c6712aa4657dd',
        wikiUrl: 'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/Q0GBTbX6',
      },
      title: '测试文档',
      markdown: '# 测试文档\n\n内容',
    },
    {
      fetchImpl: mockFetch,
      dnrImpl: mockDnr,
      permissionsImpl: mockPermissions,
    }
  );

  assert.equal(result.ok, true);
  assert.equal(result.filename, '测试文档.md');
  assert.equal(
    capturedFetchArgs.url,
    'https://pingcode.asiic.cn/api/wiki/importer/spaces/6ab4e697388c6712aa4653c7/import-pages/markdown'
  );
  assert.equal(capturedFetchArgs.init.method, 'POST');
  assert.equal(capturedFetchArgs.init.credentials, 'include');
  assert.equal(capturedFetchArgs.init.body instanceof FormData, true);
  assert.equal(capturedFetchArgs.init.body.get('parent_id'), '6abb291d388c6712aa4657dd');
  assert.equal(capturedFetchArgs.init.body.get('uploadFile').name, '测试文档.md');

  // Verify DNR rule added before fetch and removed after fetch
  assert.equal(dnrCalls.length, 2);
  assert.equal(dnrCalls[0].addRules.length, 1);
  assert.equal(dnrCalls[0].addRules[0].action.requestHeaders[0].value, 'https://pingcode.asiic.cn');
  assert.equal(
    dnrCalls[0].addRules[0].action.requestHeaders[1].value,
    'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/Q0GBTbX6'
  );
  assert.deepEqual(dnrCalls[1].removeRuleIds, [dnrCalls[0].addRules[0].id]);
});

test('checkPingCodeSession recognizes real PingCode session cookies', async () => {
  const session = await checkPingCodeSession('https://pingcode.asiic.cn', {
    permissionsImpl: { async contains() { return true; } },
    cookiesImpl: {
      async getAll() {
        return [
          { name: 'wt_aid', value: 'f075d209' },
          { name: 's-6553310fa277888e41a95656', value: '0fcef415' },
          { name: 'd-aid', value: '6b748caa' },
        ];
      },
    },
  });

  assert.equal(session.hasPermission, true);
  assert.equal(session.loggedIn, true);
  assert.equal(session.hasTenantSession, true);
  assert.equal(session.cookieCount, 3);
});

test('parsePingCodePageTreeResponse parses verified page-tree-v2 payload', () => {
  const realBody = JSON.stringify({
    oid: '93ac2e22-80aa-4c0d-9a63-14d4ccc4b06b',
    code: 200,
    data: {
      value: [
        {
          _id: '6acc35a8388c6712aa466e93',
          space_id: '6ab4e697388c6712aa4653c7',
          position: 8192,
          parent_id: null,
          type: 2,
          name: '前端规范',
          icon: 'folder-fill',
          color: '#f6c659',
          short_id: 'rootShort',
          is_deleted: 0,
        },
        {
          _id: '6b064bbe388c6712aa470aff',
          space_id: '6ab4e697388c6712aa4653c7',
          position: 24576,
          parent_id: '6acc35a8388c6712aa466e93',
          type: 2,
          name: 'XPath',
          icon: 'folder-fill',
          color: '#f6c659',
          short_id: 'hB-8n3Wm',
          is_deleted: 0,
        },
      ],
    },
  });

  const parsed = parsePingCodePageTreeResponse({
    status: 200,
    contentType: 'application/json',
    bodyText: realBody,
    spaceId: '6ab4e697388c6712aa4653c7',
  });

  assert.equal(parsed.ok, true);
  assert.equal(parsed.flatCount, 2);
  assert.equal(parsed.folderCount, 2);
  assert.equal(parsed.tree.length, 1);
  assert.equal(parsed.tree[0].name, '前端规范');
  assert.equal(parsed.tree[0].children[0].name, 'XPath');
  assert.equal(parsed.tree[0].children[0].shortId, 'hB-8n3Wm');
});

test('fetchPingCodePageTree sends GET with credentials, Referer DNR rule (no Origin), and cleans up rule', async () => {
  const dnrCalls = [];
  let captured = null;

  const result = await fetchPingCodePageTree(
    {
      baseUrl: 'https://pingcode.asiic.cn',
      spaceId: '6ab4e697388c6712aa4653c7',
      wikiUrl: 'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/t6HWbhYl',
    },
    {
      nowImpl: () => 1796224823822,
      permissionsImpl: { async contains() { return true; } },
      dnrImpl: {
        async updateSessionRules(opts) {
          dnrCalls.push(opts);
        },
      },
      fetchImpl: async (url, init) => {
        captured = { url, init };
        return {
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          async text() {
            return JSON.stringify({ oid: 'o', code: 200, data: { value: [] } });
          },
        };
      },
    }
  );

  assert.equal(result.ok, true);
  assert.equal(
    captured.url,
    'https://pingcode.asiic.cn/api/wiki/spaces/6ab4e697388c6712aa4653c7/page-tree-v2?scene=simple&only_fetch=child&t=1796224823822'
  );
  assert.equal(captured.init.method, 'GET');
  assert.equal(captured.init.credentials, 'include');
  assert.equal(captured.init.headers.Accept, 'application/json, text/plain, */*');

  // Verify GET DNR rule sets Referer only (no Origin header) and cleans up
  assert.equal(dnrCalls.length, 2);
  const reqHeaders = dnrCalls[0].addRules[0].action.requestHeaders;
  assert.equal(reqHeaders.length, 1);
  assert.equal(reqHeaders[0].header, 'Referer');
  assert.equal(reqHeaders[0].value, 'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/t6HWbhYl');
  assert.deepEqual(dnrCalls[1].removeRuleIds, [dnrCalls[0].addRules[0].id]);
});

test('parsePingCodeSpacesResponse puts starred spaces first and preserves identifier & metadata', () => {
  const realBody = JSON.stringify({
    oid: 'cd460197-0aa9-46b5-bc0a-1d4ea9a3fbaa',
    code: 200,
    data: {
      value: [
        {
          _id: '6553312519dc51352f1b2fe5',
          name: '示例空间',
          color: '#FB7894',
          identifier: 'DEMO',
          name_pinyin: 'slzsk,shilizhishiku',
          is_favorite: 0,
        },
        {
          _id: '6ab4e697388c6712aa4653c7',
          name: '羽嘉4.0',
          color: '#56ABFB',
          identifier: 'YJ4',
          name_pinyin: 'yj40,yujia40',
          is_favorite: 1,
        },
      ],
      count: 2,
    },
  });

  const res = parsePingCodeSpacesResponse({
    status: 200,
    contentType: 'application/json',
    bodyText: realBody,
  });

  assert.equal(res.ok, true);
  assert.equal(res.count, 2);
  assert.equal(res.spaces[0].id, '6ab4e697388c6712aa4653c7');
  assert.equal(res.spaces[0].name, '羽嘉4.0');
  assert.equal(res.spaces[0].identifier, 'YJ4');
  assert.equal(res.spaces[0].isFavorite, true);
  assert.equal(res.spaces[1].id, '6553312519dc51352f1b2fe5');
  assert.equal(res.spaces[1].isFavorite, false);
});

test('fetchPingCodeSpaces calls selectable-visible-entries with credentials and Referer DNR rule', async () => {
  const dnrCalls = [];
  let captured = null;

  const result = await fetchPingCodeSpaces(
    { baseUrl: 'https://pingcode.asiic.cn' },
    {
      nowImpl: () => 1796226027997,
      permissionsImpl: { async contains() { return true; } },
      dnrImpl: { async updateSessionRules(opts) { dnrCalls.push(opts); } },
      fetchImpl: async (url, init) => {
        captured = { url, init };
        return {
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          async text() {
            return JSON.stringify({ code: 200, data: { value: [], count: 0 } });
          },
        };
      },
    }
  );

  assert.equal(result.ok, true);
  assert.equal(
    captured.url,
    'https://pingcode.asiic.cn/api/wiki/pilot/selectable-visible-entries?ps=500&t=1796226027997'
  );
  assert.equal(captured.init.method, 'GET');
  assert.equal(captured.init.credentials, 'include');
  assert.equal(dnrCalls.length, 2);
});

test('normalizeConfig seamlessly migrates legacy targets[] storage schema', () => {
  const migrated = normalizeConfig({
    activeTargetId: 't1',
    silentExport: true,
    targets: [
      {
        id: 't1',
        name: '羽嘉4.0',
        baseUrl: 'https://pingcode.asiic.cn',
        spaceId: '6ab4e697388c6712aa4653c7',
        parentId: '6abb291d388c6712aa4657dd',
        wikiUrl: 'https://pingcode.asiic.cn/wiki/spaces/YJ4/pages/Q0GBTbX6',
      },
    ],
  });

  assert.equal(migrated.baseUrl, 'https://pingcode.asiic.cn');
  assert.equal(migrated.selectedSpaceId, '6ab4e697388c6712aa4653c7');
  assert.equal(migrated.selectedSpaceIdentifier, 'YJ4');
  assert.equal(migrated.selectedParentId, '6abb291d388c6712aa4657dd');
  assert.equal(migrated.selectedParentShortId, 'Q0GBTbX6');
  assert.equal(migrated.silentExport, true);
});
