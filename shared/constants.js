export const STORAGE_KEYS = {
  CONFIG: 'g2p_config_v1',
  HISTORY: 'g2p_history_v1',
};

export const MESSAGE_TYPES = {
  GET_CONFIG: 'G2P_GET_CONFIG',
  SAVE_CONFIG: 'G2P_SAVE_CONFIG',
  CHECK_SESSION: 'G2P_CHECK_SESSION',
  FETCH_SPACES: 'G2P_FETCH_SPACES',
  FETCH_PAGE_TREE: 'G2P_FETCH_PAGE_TREE',
  EXPORT_MARKDOWN: 'G2P_EXPORT_MARKDOWN',
  GET_HISTORY: 'G2P_GET_HISTORY',
  CLEAR_HISTORY: 'G2P_CLEAR_HISTORY',
};

export const MAX_HISTORY_ITEMS = 20;

export const DNR_RULE_ID_BASE = 41001;

export const OBJECT_ID_REGEX = /^[a-f0-9]{24}$/i;

export const DEFAULT_CONFIG = {
  baseUrl: 'https://pingcode.asiic.cn',
  selectedSpaceId: '6ab4e697388c6712aa4653c7',
  selectedSpaceName: '羽嘉4.0',
  selectedSpaceIdentifier: 'YJ4',
  selectedParentId: '6abb291d388c6712aa4657dd',
  selectedParentShortId: 'Q0GBTbX6',
  selectedParentPathLabel: '',
  // Remembers last chosen directory per spaceId: { [spaceId]: { parentId, shortId, pathLabel } }
  spaceDirectoryMemory: {
    '6ab4e697388c6712aa4653c7': {
      parentId: '6abb291d388c6712aa4657dd',
      shortId: 'Q0GBTbX6',
      pathLabel: '',
    },
  },
  silentExport: false,
  prependPromptQuote: false,
};
