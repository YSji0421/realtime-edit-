import { useState, useEffect, useMemo, useRef } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { Button } from "./ui/button";
import { ArrowLeft, Share2, Bold, Italic, List, Code } from "lucide-react";
import { Separator } from "./ui/separator";
import type { SessionUser } from "../App";
import { getDocument, updateDocument } from "../lib/api";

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
              </div>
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
