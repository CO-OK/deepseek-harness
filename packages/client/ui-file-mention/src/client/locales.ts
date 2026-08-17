/** `file-mention` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'file-mention'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'menu.empty': '当前工作区无可引用文件',
  'menu.loading': '加载中…',
  'menu.error': '无法列出工作区文件',
  'menu.placeholder': '输入文件或目录名',
}

/** English dictionary (same key set, English values). */
export const en = {
  'menu.empty': 'No files in the current workspace',
  'menu.loading': 'Loading…',
  'menu.error': 'Cannot list workspace files',
  'menu.placeholder': 'Type a file or directory name',
}

/** Key set for the `file-mention` namespace. */
export type FileMentionKey = keyof typeof zh
