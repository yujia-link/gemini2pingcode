/**
 * Pure PingCode Wiki page-tree transformer & helpers.
 * Converts the flat `data.value` array from `/api/wiki/spaces/{spaceId}/page-tree-v2`
 * into a sorted, cycle-safe nested tree matching PingCode's left navigation sidebar.
 */

function compareNodes(a, b) {
  const posA = typeof a.position === 'number' && Number.isFinite(a.position) ? a.position : Number.MAX_SAFE_INTEGER;
  const posB = typeof b.position === 'number' && Number.isFinite(b.position) ? b.position : Number.MAX_SAFE_INTEGER;
  if (posA !== posB) return posA - posB;
  return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
}

/**
 * Normalize a single raw PingCode page-tree item.
 * @param {any} raw
 */
export function normalizePageTreeNode(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw._id || raw.id || '').trim();
  if (!id) return null;
  if (raw.is_deleted === 1 || raw.is_deleted === true) return null;

  const type = Number(raw.type);
  const icon = String(raw.icon || '').trim();
  const isFolder = type === 2 || icon.includes('folder');
  const rawParentId = raw.parent_id ? String(raw.parent_id).trim() : '';

  return {
    id,
    spaceId: String(raw.space_id || '').trim(),
    parentId: rawParentId === id ? '' : rawParentId,
    parentIds: Array.isArray(raw.parent_ids) ? raw.parent_ids.map((x) => String(x || '').trim()).filter(Boolean) : [],
    name: String(raw.name || raw.title || '未命名页面').trim() || '未命名页面',
    type: Number.isFinite(type) ? type : 1,
    isFolder,
    position: typeof raw.position === 'number' ? raw.position : Number(raw.position) || 0,
    shortId: String(raw.short_id || '').trim(),
    emojiIcon: String(raw.emoji_icon || '').trim(),
    icon,
    color: String(raw.color || '').trim(),
    children: [],
  };
}

/**
 * Build a nested, sorted, cycle-safe tree from PingCode `page-tree-v2` items.
 * @param {any[]} rawItems
 * @param {string} [spaceId]
 * @returns {{ roots: any[], flatCount: number, folderCount: number }}
 */
export function buildWikiPageTree(rawItems, spaceId = '') {
  const items = Array.isArray(rawItems) ? rawItems : [];
  const byId = new Map();
  let folderCount = 0;

  for (const raw of items) {
    const node = normalizePageTreeNode(raw);
    if (!node) continue;
    // If parent_id points to the space itself, treat as root level.
    if (spaceId && node.parentId === spaceId) {
      node.parentId = '';
    }
    byId.set(node.id, node);
    if (node.isFolder) folderCount += 1;
  }

  // Detect whether attaching child -> parent would form a cycle.
  function wouldCreateCycle(nodeId, candidateParentId) {
    let cursor = candidateParentId;
    const seen = new Set([nodeId]);
    while (cursor) {
      if (seen.has(cursor)) return true;
      seen.add(cursor);
      const parentNode = byId.get(cursor);
      cursor = parentNode ? parentNode.parentId : '';
    }
    return false;
  }

  const roots = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : null;
    if (parent && !wouldCreateCycle(node.id, parent.id)) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  function sortRecursively(list) {
    list.sort(compareNodes);
    for (const item of list) {
      if (item.children.length > 0) {
        sortRecursively(item.children);
      }
    }
  }

  sortRecursively(roots);

  return {
    roots,
    flatCount: byId.size,
    folderCount,
  };
}

/**
 * Find the ancestor path (array of nodes from root down to targetId) in a nested tree.
 * @param {any[]} roots
 * @param {string} targetId
 * @returns {any[]}
 */
export function findNodePath(roots, targetId) {
  if (!targetId || !Array.isArray(roots)) return [];
  for (const node of roots) {
    if (node.id === targetId) return [node];
    if (Array.isArray(node.children) && node.children.length > 0) {
      const subPath = findNodePath(node.children, targetId);
      if (subPath.length > 0) {
        return [node, ...subPath];
      }
    }
  }
  return [];
}
