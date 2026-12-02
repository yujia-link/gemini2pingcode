import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWikiPageTree, findNodePath, normalizePageTreeNode } from '../shared/wiki-tree.js';

test('normalizePageTreeNode classifies folders (type 2) and pages (type 1) and skips deleted nodes', () => {
  const folder = normalizePageTreeNode({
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
  });
  assert.equal(folder.isFolder, true);
  assert.equal(folder.shortId, 'hB-8n3Wm');

  const page = normalizePageTreeNode({
    _id: '6af1dd0170b94ae36f78a142',
    type: 1,
    name: 'GLSP服务开发流程',
    icon: 'file-fill',
    is_deleted: 0,
  });
  assert.equal(page.isFolder, false);

  const deleted = normalizePageTreeNode({
    _id: 'deleted-id',
    name: '已删除',
    is_deleted: 1,
  });
  assert.equal(deleted, null);
});

test('buildWikiPageTree reconstructs nested hierarchy sorted by position ascending', () => {
  const raw = [
    { _id: 'child-b', parent_id: 'root-1', position: 32768, type: 1, name: '文档B', short_id: 'sB' },
    { _id: 'child-a', parent_id: 'root-1', position: 16384, type: 2, name: '子目录A', short_id: 'sA' },
    { _id: 'grandchild', parent_id: 'child-a', position: 8192, type: 1, name: '孙页面', short_id: 'sG' },
    { _id: 'root-2', parent_id: '', position: 40960, type: 2, name: '根目录2', short_id: 'r2' },
    { _id: 'root-1', parent_id: null, position: 8192, type: 2, name: '根目录1', short_id: 'r1' },
    { _id: 'orphan', parent_id: 'missing-parent', position: 24576, type: 2, name: '跨权限节点', short_id: 'o1' },
    { _id: 'deleted', parent_id: 'root-1', position: 1, type: 1, name: '已删除', is_deleted: 1 },
  ];

  const { roots, flatCount, folderCount } = buildWikiPageTree(raw, 'space-1');
  assert.equal(flatCount, 6);
  assert.equal(folderCount, 4);

  // Root order by position: root-1 (8192), orphan (24576), root-2 (40960)
  assert.deepEqual(
    roots.map((n) => n.id),
    ['root-1', 'orphan', 'root-2']
  );

  // Children of root-1 sorted by position: child-a (16384), child-b (32768)
  assert.deepEqual(
    roots[0].children.map((n) => n.id),
    ['child-a', 'child-b']
  );
  assert.deepEqual(
    roots[0].children[0].children.map((n) => n.id),
    ['grandchild']
  );

  // Breadcrumb path lookup
  const path = findNodePath(roots, 'grandchild');
  assert.deepEqual(
    path.map((n) => n.name),
    ['根目录1', '子目录A', '孙页面']
  );
});

test('buildWikiPageTree guards against cyclic parent references without infinite loops', () => {
  const raw = [
    { _id: 'a', parent_id: 'b', position: 100, type: 2, name: 'A' },
    { _id: 'b', parent_id: 'a', position: 200, type: 2, name: 'B' },
    { _id: 'self', parent_id: 'self', position: 300, type: 2, name: 'Self' },
  ];

  const { roots, flatCount } = buildWikiPageTree(raw);
  assert.equal(flatCount, 3);
  assert.ok(roots.length >= 2);
});
