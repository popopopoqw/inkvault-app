import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import type { DecryptedDoc } from './types';

/**
 * 桌面端（Tauri）本地文件后端：文档是 ~/墨匣 下的 .md 文件，
 * 文件树即目录结构，图片在 .assets/ 下。无网络请求。
 * doc.id 就是文件绝对路径。
 */

interface FsNode {
  path: string;
  name: string;
  is_folder: boolean;
}

interface PathChange {
  old_path: string;
  new_path: string;
}

let rootCache: string | null = null;

export async function desktopRoot(): Promise<string> {
  if (!rootCache) rootCache = await invoke<string>('vault_root_path');
  return rootCache;
}

// 打开新目录后使缓存的根路径失效，下次调用重新从后端获取
export function invalidateRootCache() {
  rootCache = null;
}

/** 文档绝对路径 → 相对库根路径（如 产品/QDM/用例准备.md） */
export function relativePath(docId: string): string {
  if (rootCache && docId.startsWith(rootCache)) {
    const sep = rootCache.includes('\\') ? '\\' : '/';
    return docId.slice(rootCache.length + sep.length) || docId;
  }
  return docId;
}

function parentOf(path: string): string {
  const sep = path.includes('\\') ? '\\' : '/';
  const idx = path.lastIndexOf(sep);
  return idx > 0 ? path.slice(0, idx) : path;
}

function baseName(path: string): string {
  const sep = path.includes('\\') ? '\\' : '/';
  return path.slice(path.lastIndexOf(sep) + 1);
}

export function isMdTitle(path: string): string {
  return baseName(path).replace(/\.md$/i, '');
}

export async function desktopListDocs(): Promise<Record<string, DecryptedDoc>> {
  const [nodes, root] = await Promise.all([invoke<FsNode[]>('list_tree'), desktopRoot()]);
  const docs: Record<string, DecryptedDoc> = {};
  for (const n of nodes) {
    const content = n.is_folder ? '' : await invoke<string>('read_doc', { path: n.path });
    docs[n.path] = {
      id: n.path,
      parentId: parentOf(n.path) === root ? null : parentOf(n.path),
      isFolder: n.is_folder,
      title: n.is_folder ? baseName(n.path) : isMdTitle(n.path),
      content,
    };
  }
  return docs;
}

export async function desktopCreateNode(parentId: string | null, isFolder: boolean, name?: string): Promise<DecryptedDoc> {
  const node = await invoke<FsNode>('create_node', {
    parent: parentId,
    name: name ?? (isFolder ? '新文件夹' : '无标题'),
    isFolder,
  });
  // 根目录下的节点 parentId 归一化为 null（与 desktopListDocs 同规则），
  // 否则文件树按 parentId===null 找顶层节点时看不到它
  const root = await desktopRoot();
  const parent = parentOf(node.path);
  return {
    id: node.path,
    parentId: parent === root ? null : parent,
    isFolder: node.is_folder,
    title: node.is_folder ? baseName(node.path) : isMdTitle(node.path),
    content: '',
  };
}

export async function desktopWriteDoc(path: string, content: string): Promise<void> {
  await invoke('write_doc', { path, content });
}

export async function desktopRename(id: string, newName: string): Promise<PathChange> {
  return invoke<PathChange>('rename_node', { path: id, newName });
}

export async function desktopMove(id: string, newParent: string | null): Promise<PathChange> {
  return invoke<PathChange>('move_node', { path: id, newParent });
}

export async function desktopDelete(id: string): Promise<void> {
  await invoke('delete_node', { path: id });
}

// 图片：写入 .assets/<id>.<ext>，返回 asset 引用 id
export async function desktopSaveAsset(data: Uint8Array, ext: string): Promise<string> {
  return invoke<string>('save_asset', { ext, data: Array.from(data) });
}

export async function desktopAssetUrl(id: string): Promise<string> {
  if (!/^[a-f0-9]{6,64}\.[a-z0-9]{1,8}$/i.test(id)) throw new Error('bad asset id');
  const root = await desktopRoot();
  const sep = root.includes('\\') ? '\\' : '/';
  return convertFileSrc(`${root}${sep}.assets${sep}${id}`);
}

// 外部程序改动笔记库文件时，Rust 端推送 fs-change 事件（已过滤应用自身的写操作）
export function onFsChange(callback: (paths: string[]) => void): Promise<() => void> {
  return listen<string[]>('fs-change', (event) => callback(event.payload));
}

// ---- 全库搜索 ----

export interface SearchHit {
  path: string;
  title: string;
  line_no: number;
  line_text: string;
}

export function searchAll(query: string): Promise<SearchHit[]> {
  return invoke<SearchHit[]>('search_all', { query });
}

// ---- 版本历史 ----

export interface VersionInfo {
  seq: number;
  time_ms: number;
  added: number;
  removed: number;
  is_full: boolean;
  kind: string;
  line_count: number;
  content_bytes: number;
}

export interface DiffLine {
  kind: 'add' | 'del';
  text: string;
}

export function listVersions(path: string): Promise<VersionInfo[]> {
  return invoke<VersionInfo[]>('list_versions', { path });
}

export function recordUnsavedSnapshot(path: string, content: string): Promise<boolean> {
  return invoke<boolean>('record_unsaved_snapshot', { path, content });
}

export function readVersionDiff(path: string, seq: number): Promise<DiffLine[]> {
  return invoke<DiffLine[]>('read_version_diff', { path, seq });
}

export function readVersion(path: string, seq: number): Promise<string> {
  return invoke<string>('read_version', { path, seq });
}

/** 恢复历史版本；恢复前当前内容会自动存为一版 */
export function restoreVersion(path: string, seq: number): Promise<string> {
  return invoke<string>('restore_version', { path, seq });
}

// ---- 打开本地文件夹 / 文件 ----

interface OpenResult {
  root: string;
  select_path: string | null;
}

/** 弹出文件夹选择框，把所选文件夹作为笔记库根目录 */
export async function pickAndOpenFolder(): Promise<OpenResult | null> {
  const picked = await openFileDialog({ directory: true, multiple: false, title: '打开文件夹' });
  if (typeof picked !== 'string' || !picked) return null;
  return invoke<OpenResult>('open_path', { path: picked });
}

/** 弹出文件选择框，打开单个 Markdown 文件（以其所在文件夹为根并选中） */
export async function pickAndOpenFile(): Promise<OpenResult | null> {
  const picked = await openFileDialog({
    directory: false,
    multiple: false,
    title: '打开 Markdown 文件',
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
  });
  if (typeof picked !== 'string' || !picked) return null;
  return invoke<OpenResult>('open_path', { path: picked });
}
