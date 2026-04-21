import { useState, useEffect } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Button } from "./ui/button";
import { ArrowLeft, Share2, Bold, Italic, List, Code } from "lucide-react";
import { Separator } from "./ui/separator";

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
`;

interface Collaborator {
  id: string;
  name: string;
  color: string;
  // Tiptap ProseMirror 문서 내 character position (0-based)
  position: number;
}

interface DocumentEditorProps {
  documentId: string;
  onBack: () => void;
}

export function DocumentEditor({ documentId, onBack }: DocumentEditorProps) {
  const [title, setTitle] = useState("Product Roadmap 2026");

  // 초기 콘텐츠는 HTML로 변환하여 Tiptap에 주입
  const initialHTML = `<p>Welcome to DocFlow</p>
<p>This is a collaborative document editor where multiple team members can work together in real-time. You'll notice other users' cursors moving around the document as they type and edit.</p>
<p><strong>Key Features:</strong></p>
<ul>
  <li>Real-time collaboration with multiple users</li>
  <li>Simple formatting tools for better content structure</li>
  <li>Distraction-free writing environment</li>
  <li>Auto-save functionality to never lose your work</li>
</ul>
<p><strong>Getting Started</strong></p>
<p>Start typing anywhere in this document to see your changes. Use the toolbar above to format your text with bold, italic, lists, and code blocks. Share this document with your team using the Share button in the top right corner.</p>
<p>The cursor indicators show where other team members are currently editing. This helps prevent conflicts and makes collaboration seamless.</p>`;

  const [collaborators] = useState<Collaborator[]>([
    { id: "1", name: "Alice", color: "#3B82F6", position: 145 },
    { id: "2", name: "Bob", color: "#10B981", position: 312 },
  ]);

  // Tiptap 에디터 인스턴스 초기화
  // onUpdate: 내용이 바뀔 때마다 외부로 HTML을 노출할 수 있는 콜백 지점
  const editor = useEditor({
    extensions: [StarterKit],
    content: initialHTML,
    editorProps: {
      // ProseMirror DOM 요소에 직접 클래스 주입 (outline 제거 등은 위 <style> 태그로 처리)
      attributes: {
        class: "ProseMirror",
      },
    },
    onUpdate: ({ editor }) => {
      // 추후 실시간 동기화(WebSocket 등) 연결 시 이 값을 전송
      const html = editor.getHTML();
      console.debug("[DocumentEditor] content updated:", html.slice(0, 80));
    },
  });

  // 에디터가 언마운트될 때 자동 destroy (메모리 누수 방지)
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
              onChange={(e) => setTitle(e.target.value)}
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
            {/*
              relative 컨테이너: CollaboratorCursor는 absolute로 이 요소 기준 배치.
              에디터(z-0)와 커서 레이어(z-10)를 스택으로 분리하여
              커서 렌더링이 에디터 입력을 방해하지 않도록 pointer-events-none 적용.
            */}
            <div
              className="min-h-[800px] bg-white p-12 shadow-sm border rounded-lg relative"
              style={{ lineHeight: "1.8" }}
            >
              {/* Tiptap 에디터 (z-0) */}
              <EditorContent editor={editor} className="relative z-0" />

              {/* 협업 커서 레이어 (포인터 이벤트 차단, z-10) */}
              <div className="absolute inset-0 pointer-events-none z-10">
                {collaborators.map((collab) => (
                  <CollaboratorCursor
                    key={collab.id}
                    name={collab.name}
                    color={collab.color}
                    position={collab.position}
                  />
                ))}
              </div>
            </div>
          </div>
        </main>
      </div>
    </>
  );
}

// ─── CollaboratorCursor ───────────────────────────────────────────────────────
// 현재는 character position을 픽셀 좌표로 근사 변환하는 방식 유지.
// 추후 editor.view.coordsAtPos(pos)를 사용하면 ProseMirror 내부 좌표로
// 정확한 위치 계산이 가능합니다.
interface CollaboratorCursorProps {
  name: string;
  color: string;
  position: number;
}

function CollaboratorCursor({ name, color, position }: CollaboratorCursorProps) {
  const lineHeight = 1.8 * 16; // 1.8em × 16px 기본 폰트
  const avgCharsPerLine = 80;

  const lineNumber = Math.floor(position / avgCharsPerLine);
  const charInLine = position % avgCharsPerLine;

  // 48px = 부모 p-12(3rem) 패딩 오프셋
  const top = lineNumber * lineHeight + 48;
  const left = charInLine * 8 + 48; // 글자당 약 8px

  return (
    <div
      className="absolute pointer-events-none z-20 animate-pulse"
      style={{ top: `${top}px`, left: `${left}px` }}
    >
      {/* 커서 막대 */}
      <div className="w-0.5 h-5" style={{ backgroundColor: color }} />

      {/* 이름 태그 */}
      <div
        className="absolute -top-7 left-0 px-2 py-0.5 rounded text-xs text-white whitespace-nowrap shadow-md font-sans"
        style={{ backgroundColor: color }}
      >
        {name}
      </div>
    </div>
  );
}
