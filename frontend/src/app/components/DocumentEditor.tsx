import { useState, useEffect, useMemo, useRef } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { yDocToProsemirrorJSON, prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import {
  ArrowLeft,
  Share2,
  Bold,
  Italic,
  List,
  Code,
  Save,
  History,
  Trash2,
  RotateCcw,
} from "lucide-react";
import { format } from "date-fns";
import { Separator } from "./ui/separator";
import type { SessionUser } from "../App";
import {
  getDocument,
  updateDocument,
  listSnapshots,
  createSnapshot,
  deleteSnapshot,
  getSnapshotState,
  type SnapshotMeta,
} from "../lib/api";

// ProseMirror 기본 포커스 아웃라인을 제거하고
// 기존 textarea와 동일한 외형(폰트, 줄간격)을 유지하는 전역 스타일
const proseMirrorStyle = `
  .ProseMirror {
    outline: none;
    font-family: Georgia, serif;
    font-size: 1rem;
    line-height: 1.8;
    min-height: 750px;
    width: 100%;
    height: 100%;
    background: transparent;
    border: none;
  }
  /* 불릿 리스트, 순서 리스트 기본 스타일 복원 */
  .ProseMirror ul { list-style: disc; padding-left: 1.5rem; }
  .ProseMirror ol { list-style: decimal; padding-left: 1.5rem; }
  /* 코드 블록 스타일 */
  .ProseMirror pre {
    background: #f4f4f5;
    border-radius: 4px;
    padding: 0.75rem 1rem;
    font-family: monospace;
    font-size: 0.875rem;
  }
  /* 협업 커서 (CollaborationCaret) — 색은 user.color에서 inline 주입 */
  .collaboration-carets__caret {
    border-left: 1px solid;
    border-right: 1px solid;
    border-color: inherit;
    margin-left: -1px;
    margin-right: -1px;
    pointer-events: none;
    position: relative;
    word-break: normal;
  }
  .collaboration-carets__label {
    border-radius: 3px 3px 3px 0;
    color: #fff;
    font-family: system-ui, sans-serif;
    font-size: 12px;
    font-weight: 600;
    left: -1px;
    line-height: normal;
    padding: 0.1rem 0.3rem;
    position: absolute;
    top: -1.4em;
    user-select: none;
    white-space: nowrap;
  }
`;

interface DocumentEditorProps {
  documentId: string;
  onBack: () => void;
  user: SessionUser;
}

export function DocumentEditor({ documentId, onBack, user }: DocumentEditorProps) {
  const [title, setTitle] = useState("");
  const titleDirty = useRef(false);

  useEffect(() => {
    titleDirty.current = false;
    getDocument(documentId)
      .then((doc) => {
        titleDirty.current = false;
        setTitle(doc.title);
      })
      .catch((err) => console.error("Failed to load doc meta:", err));
  }, [documentId]);

  useEffect(() => {
    if (!titleDirty.current) return;
    const handle = setTimeout(() => {
      updateDocument(documentId, { title }).catch((err) =>
        console.error("Failed to update title:", err),
      );
    }, 500);
    return () => clearTimeout(handle);
  }, [title, documentId]);

  const ydoc = useMemo(() => new Y.Doc(), [documentId]);
  const provider = useMemo(
    () => new WebsocketProvider(import.meta.env.VITE_WS_URL, documentId, ydoc),
    [documentId, ydoc],
  );

  useEffect(() => {
    return () => {
      provider.destroy();
      ydoc.destroy();
    };
  }, [provider, ydoc]);

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ history: false }),
        Collaboration.configure({ document: ydoc }),
        CollaborationCaret.configure({ provider, user }),
      ],
      editorProps: {
        attributes: {
          class: "ProseMirror",
        },
      },
    },
    [ydoc, provider],
  );

  useEffect(() => {
    return () => {
      editor?.destroy();
    };
  }, [editor]);

  const handleShare = () => {
    console.log("Opening share dialog");
  };

  // ── 스냅샷(버전 기록) ─────────────────────────────────────────
  const [snapshotToast, setSnapshotToast] = useState<string | null>(null);
  const [snapshotList, setSnapshotList] = useState<SnapshotMeta[] | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const handleSaveSnapshot = async () => {
    const label = window.prompt("스냅샷 라벨을 입력하세요 (취소하면 저장 안 함)");
    if (label === null) return; // 취소
    setSaving(true);
    try {
      await createSnapshot(documentId, label);
      setSnapshotToast("스냅샷 저장됨");
      if (listOpen) setSnapshotList(await listSnapshots(documentId)); // 열려 있으면 갱신
    } catch (err) {
      console.error("Failed to save snapshot:", err);
      setSnapshotToast("스냅샷 저장 실패");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleList = async () => {
    if (listOpen) {
      setListOpen(false);
      return;
    }
    try {
      setSnapshotList(await listSnapshots(documentId));
      setListOpen(true);
    } catch (err) {
      console.error("Failed to load snapshots:", err);
    }
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    try {
      await deleteSnapshot(documentId, snapshotId);
      setSnapshotList((prev) => prev?.filter((s) => s.id !== snapshotId) ?? null);
    } catch (err) {
      console.error("Failed to delete snapshot:", err);
    }
  };

  const handleRestore = async (snapshotId: string) => {
    if (!editor || restoring) return;
    if (
      !window.confirm(
        "이 시점으로 되돌립니다. 현재 내용은 '복원 전 자동 백업' 스냅샷으로 저장됩니다. 계속할까요?",
      )
    )
      return;
    setRestoring(true);
    try {
      // 1) 되돌리기 직전 상태를 안전 백업 (실패해도 복원은 진행)
      await createSnapshot(documentId, "복원 전 자동 백업").catch(() => {});
      // 2) 스냅샷 바이너리 → 임시 Y.Doc → ProseMirror JSON
      const state = await getSnapshotState(documentId, snapshotId);
      const tmp = new Y.Doc();
      Y.applyUpdate(tmp, state);
      const json = yDocToProsemirrorJSON(tmp, "default");
      tmp.destroy();
      // 3) 라이브 fragment를 스냅샷 내용으로 교체 (내부에서 ydoc.transact + diff)
      //    → Collaboration 바인딩이 에디터·서버·타 클라이언트에 자동 전파
      const fragment = ydoc.getXmlFragment("default");
      prosemirrorJSONToYXmlFragment(editor.schema, json, fragment);
      setSnapshotToast("복원됨");
      setListOpen(false);
    } catch (err) {
      console.error("Failed to restore snapshot:", err);
      setSnapshotToast("복원 실패");
    } finally {
      setRestoring(false);
    }
  };

  // 드롭다운 외부 클릭 시 닫기
  useEffect(() => {
    if (!listOpen) return;
    const onClick = (e: MouseEvent) => {
      if (!dropdownRef.current?.contains(e.target as Node)) setListOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [listOpen]);

  // 토스트 자동 사라짐
  useEffect(() => {
    if (!snapshotToast) return;
    const t = setTimeout(() => setSnapshotToast(null), 2000);
    return () => clearTimeout(t);
  }, [snapshotToast]);

  return (
    <>
      {/* ProseMirror 전용 전역 스타일 (컴포넌트 범위 내 삽입) */}
      <style>{proseMirrorStyle}</style>

      <div className="min-h-screen bg-white flex flex-col">
        {/* Header */}
        <header className="border-b bg-white sticky top-0 z-10">
          <div className="px-6 py-3 flex items-center justify-between">
            <Button variant="ghost" size="sm" onClick={onBack} className="gap-2">
              <ArrowLeft className="size-4" />
              Back to Dashboard
            </Button>

            <input
              type="text"
              value={title}
              onChange={(e) => {
                titleDirty.current = true;
                setTitle(e.target.value);
              }}
              className="text-center font-medium text-base bg-transparent border-none outline-none focus:bg-accent/30 px-3 py-1 rounded transition-colors max-w-md"
              placeholder="Untitled Document"
            />

            <Button onClick={handleShare} className="gap-2">
              <Share2 className="size-4" />
              Share
            </Button>
          </div>

          {/* Toolbar - editor가 준비된 후에만 렌더링 */}
          {editor && (
            <div className="px-6 py-2 border-t bg-accent/20">
              <div className="flex items-center gap-1">
                {/* Bold: 활성 상태에 따라 variant를 동적으로 전환 */}
                <Button
                  variant={editor.isActive("bold") ? "secondary" : "ghost"}
                  size="icon"
                  className="size-8"
                  title="Bold"
                  onClick={() => editor.chain().focus().toggleBold().run()}
                >
                  <Bold className="size-4" />
                </Button>

                {/* Italic */}
                <Button
                  variant={editor.isActive("italic") ? "secondary" : "ghost"}
                  size="icon"
                  className="size-8"
                  title="Italic"
                  onClick={() => editor.chain().focus().toggleItalic().run()}
                >
                  <Italic className="size-4" />
                </Button>

                <Separator orientation="vertical" className="h-6 mx-1" />

                {/* Bullet List */}
                <Button
                  variant={editor.isActive("bulletList") ? "secondary" : "ghost"}
                  size="icon"
                  className="size-8"
                  title="Bullet List"
                  onClick={() => editor.chain().focus().toggleBulletList().run()}
                >
                  <List className="size-4" />
                </Button>

                {/* Code Block */}
                <Button
                  variant={editor.isActive("codeBlock") ? "secondary" : "ghost"}
                  size="icon"
                  className="size-8"
                  title="Code Block"
                  onClick={() => editor.chain().focus().toggleCodeBlock().run()}
                >
                  <Code className="size-4" />
                </Button>

                {/* 스냅샷(버전 기록) — toolbar 우측 */}
                <div className="ml-auto flex items-center gap-1" ref={dropdownRef}>
                  <Separator orientation="vertical" className="h-6 mx-1" />

                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5"
                    title="현재 상태를 스냅샷으로 저장"
                    onClick={handleSaveSnapshot}
                    disabled={saving}
                  >
                    <Save className="size-4" />
                    스냅샷 저장
                  </Button>

                  <div className="relative">
                    <Button
                      variant={listOpen ? "secondary" : "ghost"}
                      size="sm"
                      className="gap-1.5"
                      title="버전 기록"
                      onClick={handleToggleList}
                    >
                      <History className="size-4" />
                      버전 기록
                    </Button>

                    {listOpen && (
                      <div className="absolute right-0 top-full mt-1 w-72 max-h-80 overflow-y-auto rounded-md border bg-white shadow-lg z-20">
                        {snapshotList && snapshotList.length > 0 ? (
                          snapshotList.map((s) => (
                            <div
                              key={s.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 border-b last:border-b-0 hover:bg-accent/30"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-sm font-medium">
                                    {s.label || "자동 저장"}
                                  </span>
                                  <Badge
                                    variant={
                                      s.triggeredBy === "auto" ? "secondary" : "default"
                                    }
                                    className="shrink-0 text-[10px] px-1.5 py-0"
                                  >
                                    {s.triggeredBy === "auto" ? "auto" : "manual"}
                                  </Badge>
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {format(new Date(s.createdAt), "yyyy-MM-dd HH:mm:ss")}
                                </div>
                              </div>
                              <div className="flex items-center shrink-0">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="size-7"
                                  title="이 시점으로 복원"
                                  disabled={restoring}
                                  onClick={() => handleRestore(s.id)}
                                >
                                  <RotateCcw className="size-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="size-7"
                                  title="삭제"
                                  onClick={() => handleDeleteSnapshot(s.id)}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            </div>
                          ))
                        ) : (
                          <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                            저장된 스냅샷이 없습니다
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 스냅샷 저장 토스트 */}
          {snapshotToast && (
            <div className="fixed bottom-6 right-6 z-50 rounded-md bg-foreground px-4 py-2 text-sm text-background shadow-lg">
              {snapshotToast}
            </div>
          )}
        </header>

        {/* Document Canvas */}
        <main className="flex-1 flex justify-center py-12 px-6">
          <div className="w-full max-w-3xl">
            <div
              className="min-h-[800px] bg-white p-12 shadow-sm border rounded-lg"
              style={{ lineHeight: "1.8" }}
            >
              <EditorContent editor={editor} />
            </div>
          </div>
        </main>
      </div>
    </>
  );
}
