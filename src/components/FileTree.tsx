import { useEffect, useState } from 'react';

// 复制文本：优先 Clipboard API（需用户手势），失败退回 execCommand（兼容性兜底）
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}
import { childrenOf, isDescendant, useStore } from '../store/app';
import { desktopRoot, pickAndOpenFile, pickAndOpenFolder, relativePath } from '../lib/desktop';
import type { DecryptedDoc } from '../lib/types';
import { NewNodeDialog } from './NewNodeDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { IconDoc, IconFolder, IconFolderOpen, IconFolderPlus, IconPlus, IconPencil, IconTrash, IconChevronDown, IconChevronRight } from './Icons';

type DropPos = 'into';

export function FileTree() {
  const docs = useStore((s) => s.docs);
  const activeId = useStore((s) => s.activeId);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [rootDragOver, setRootDragOver] = useState(false);
  // 新建对话框：null 关闭；打开时预选目录（默认当前文档所在目录）
  const [creating, setCreating] = useState<{ isFolder: boolean; parent: string | null } | null>(null);
  const [openMenu, setOpenMenu] = useState(false);
  // 右键菜单：复制路径
  const [pathMenu, setPathMenu] = useState<{ doc: DecryptedDoc; x: number; y: number } | null>(null);
  useEffect(() => { void desktopRoot(); }, []); // 预热根路径缓存（相对路径计算用）
  // 待确认删除：Tauri WebView 的 window.confirm 不弹窗，必须自绘
  const [pendingDelete, setPendingDelete] = useState<{ id: string; label: string; hasChildren: boolean } | null>(null);
  const roots = childrenOf(docs, null);

  const openFolder = async () => {
    try {
      const result = await pickAndOpenFolder();
      if (result) await useStore.getState().openPath(result);
    } catch (e) {
      useStore.getState().showToast((e as Error)?.message ?? '打开失败');
    }
  };
  const openFile = async () => {
    try {
      const result = await pickAndOpenFile();
      if (result) await useStore.getState().openPath(result);
    } catch (e) {
      useStore.getState().showToast((e as Error)?.message ?? '打开失败');
    }
  };

  const openCreate = (isFolder: boolean, parent?: string | null) => {
    const fallback = activeId ? (docs[activeId]?.parentId ?? null) : null;
    setCreating({ isFolder, parent: parent !== undefined ? parent : fallback });
  };

  return (
    <aside className="filetree">
      <div className="filetree-header">
        <span className="filetree-title">文档库</span>
        <span className="filetree-actions">
          <div className="open-wrap">
            <button title="打开本地文件夹或文件" onClick={() => setOpenMenu((v) => !v)}>
              <IconFolderOpen />
            </button>
            {openMenu && (
              <>
                <div className="menu-mask" onClick={() => setOpenMenu(false)} />
                <div className="open-menu">
                  <button onClick={() => { setOpenMenu(false); void openFolder(); }}>
                    <IconFolder /> 打开文件夹…
                  </button>
                  <button onClick={() => { setOpenMenu(false); void openFile(); }}>
                    <IconDoc /> 打开文件…
                  </button>
                </div>
              </>
            )}
          </div>
          {pathMenu && (
            <>
              <div className="menu-mask" onClick={() => setPathMenu(null)} onContextMenu={(e) => e.preventDefault()} />
              <div className="open-menu path-menu" style={{ top: Math.min(pathMenu.y, window.innerHeight - 120), left: Math.min(pathMenu.x, window.innerWidth - 180) }}>
                <button
                  onClick={() => {
                    void copyText(relativePath(pathMenu.doc.id)).then((ok) => {
                      useStore.getState().showToast(ok ? '已复制相对路径' : '复制失败');
                      setPathMenu(null);
                    });
                  }}
                >
                  复制相对路径
                </button>
                <button
                  onClick={() => {
                    void copyText(pathMenu.doc.id).then((ok) => {
                      useStore.getState().showToast(ok ? '已复制绝对路径' : '复制失败');
                      setPathMenu(null);
                    });
                  }}
                >
                  复制绝对路径
                </button>
              </div>
            </>
          )}
          <button title="新建文档（可选目录）" onClick={() => openCreate(false)}>
            <IconPlus />
          </button>
          <button title="新建文件夹（可选目录）" onClick={() => openCreate(true)}>
            <IconFolderPlus />
          </button>
        </span>
      </div>
      <div
        className={`filetree-body${rootDragOver ? ' root-dragover' : ''}`}
        onDragOver={(e) => {
          if (!draggingId) return;
          e.preventDefault();
          setRootDragOver(true);
        }}
        onDragLeave={() => setRootDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setRootDragOver(false);
          if (draggingId) {
            void useStore.getState().moveNode(draggingId, null);
          }
          setDraggingId(null);
        }}
      >
        {roots.map((d) => (
          <TreeNode
            key={d.id}
            doc={d}
            depth={0}
            draggingId={draggingId}
            setDraggingId={setDraggingId}
            onCreateIn={openCreate}
            onRequestDelete={(d) =>
              setPendingDelete({ id: d.id, label: d.title || (d.isFolder ? '文件夹' : '文档'), hasChildren: d.isFolder && childrenOf(docs, d.id).length > 0 })
            }
            onContextMenuPath={(d, x, y) => setPathMenu({ doc: d, x, y })}
          />
        ))}
        {roots.length === 0 && (
          <p className="filetree-empty">
            暂无文档
            <br />
            点上方按钮新建
          </p>
        )}
      </div>
      {pendingDelete && (
        <ConfirmDialog
          message={
            pendingDelete.hasChildren
              ? `删除文件夹「${pendingDelete.label}」及其全部内容？此操作不可恢复。`
              : `删除「${pendingDelete.label}」？`
          }
          onConfirm={() => {
            void useStore.getState().deleteNode(pendingDelete.id);
            setPendingDelete(null);
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}
      {creating && (
        <NewNodeDialog
          docs={docs}
          isFolder={creating.isFolder}
          defaultParent={creating.parent}
          onClose={() => setCreating(null)}
          onSubmit={(parent, name) => void useStore.getState().createNodeNamed(parent, creating.isFolder, name)}
        />
      )}
    </aside>
  );
}

function TreeNode({
  doc,
  depth,
  draggingId,
  setDraggingId,
  onCreateIn,
  onRequestDelete,
  onContextMenuPath,
}: {
  doc: DecryptedDoc;
  depth: number;
  draggingId: string | null;
  setDraggingId: (id: string | null) => void;
  onCreateIn: (isFolder: boolean, parent?: string | null) => void;
  onRequestDelete: (doc: DecryptedDoc) => void;
  onContextMenuPath: (doc: DecryptedDoc, x: number, y: number) => void;
}) {
  const docs = useStore((s) => s.docs);
  const activeId = useStore((s) => s.activeId);
  const isExpanded = useStore((s) => !!s.expanded[doc.id]);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(doc.title);
  const [dropPos, setDropPos] = useState<DropPos | null>(null);

  const { selectDoc, toggleFolder, renameNode, moveNode } = useStore.getState();
  const isFolder = doc.isFolder;
  const isOpen = isFolder && isExpanded;
  const children = isFolder ? childrenOf(docs, doc.id) : [];
  const active = activeId === doc.id;

  function commitRename() {
    setRenaming(false);
    const t = title.trim();
    if (t && t !== doc.title) void renameNode(doc.id, t);
  }

  function confirmDelete() {
    onRequestDelete(doc);
  }

  function handleDragOver(e: React.DragEvent) {
    if (!draggingId || draggingId === doc.id) return;
    if (isDescendant(docs, draggingId, doc.id)) return; // 不能拖进自身子树
    if (!isFolder) return; // 文档行不作为放置目标（文件按名称排序，无前后插入意义）
    e.preventDefault();
    e.stopPropagation();
    setDropPos('into');
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    const id = draggingId;
    setDropPos(null);
    setDraggingId(null);
    if (!id || id === doc.id || !dropPos) return;
    void moveNode(id, doc.id);
  }

  return (
    <>
      <div
        className={`tree-row${active ? ' active' : ''}${dropPos ? ` drop-${dropPos}` : ''}${draggingId === doc.id ? ' dragging' : ''}`}
        style={{ paddingLeft: depth * 16 + 8 }}
        draggable={!renaming}
        onDragStart={(e) => {
          setDraggingId(doc.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => setDraggingId(null)}
        onDragOver={handleDragOver}
        onDragLeave={() => setDropPos(null)}
        onDrop={handleDrop}
        onClick={() => (isFolder ? toggleFolder(doc.id) : selectDoc(doc.id))}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenuPath(doc, e.clientX, e.clientY);
        }}
      >
        {isFolder ? <span className="tree-caret">{isOpen ? <IconChevronDown /> : <IconChevronRight />}</span> : <span className="tree-caret-leaf" />}
        <span className="tree-icon">{isFolder ? (isOpen ? <IconFolderOpen /> : <IconFolder />) : <IconDoc />}</span>
        {renaming ? (
          <input
            className="tree-rename"
            value={title}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') setRenaming(false);
            }}
          />
        ) : (
          <span className="tree-label" title={doc.title}>
            {doc.title || '无标题'}
          </span>
        )}
        <span className="tree-ops" onClick={(e) => e.stopPropagation()}>
          {isFolder && (
            <>
              <button title="在此新建文档" onClick={() => onCreateIn(false, doc.id)}>
                <IconPlus />
              </button>
              <button title="在此新建文件夹" onClick={() => onCreateIn(true, doc.id)}>
                <IconFolderPlus />
              </button>
            </>
          )}
          <button
            title="重命名"
            onClick={() => {
              setTitle(doc.title);
              setRenaming(true);
            }}
          >
            <IconPencil />
          </button>
          <button title="删除" onClick={confirmDelete}>
            <IconTrash />
          </button>
        </span>
      </div>
      {isOpen && children.map((c) => (
        <TreeNode
          key={c.id}
          doc={c}
          depth={depth + 1}
          draggingId={draggingId}
          setDraggingId={setDraggingId}
          onCreateIn={onCreateIn}
          onRequestDelete={onRequestDelete}
          onContextMenuPath={onContextMenuPath}
        />
      ))}
    </>
  );
}
