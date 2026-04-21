import { useState } from "react";
import { Header } from "./Header";
import { DocumentList } from "./DocumentList";
import { Button } from "./ui/button";
import { Plus } from "lucide-react";

interface Document {
  id: string;
  title: string;
  lastModified: Date;
}

export function Dashboard({ 
  onLogout, 
  onOpenDocument 
}: { 
  onLogout: () => void;
  onOpenDocument: (documentId: string) => void;
}) {
  const [documents, setDocuments] = useState<Document[]>([
    {
      id: "1",
      title: "Product Roadmap 2026",
      lastModified: new Date(2026, 3, 7, 14, 30),
    },
    {
      id: "2",
      title: "Marketing Strategy Q2",
      lastModified: new Date(2026, 3, 6, 10, 15),
    },
    {
      id: "3",
      title: "Team Meeting Notes",
      lastModified: new Date(2026, 3, 5, 16, 45),
    },
    {
      id: "4",
      title: "Design System Guidelines",
      lastModified: new Date(2026, 3, 3, 9, 20),
    },
    {
      id: "5",
      title: "Q1 Performance Review",
      lastModified: new Date(2026, 2, 28, 11, 0),
    },
  ]);

  const handleCreateDocument = () => {
    const newDoc: Document = {
      id: Date.now().toString(),
      title: "Untitled Document",
      lastModified: new Date(),
    };
    setDocuments([newDoc, ...documents]);
    onOpenDocument(newDoc.id);
  };

  const handleDocumentClick = (doc: Document) => {
    onOpenDocument(doc.id);
  };

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <Header onLogout={onLogout} />
      
      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8">
        {/* Create Button */}
        <div className="flex justify-end mb-8">
          <Button onClick={handleCreateDocument} size="lg" className="gap-2">
            <Plus className="size-5" />
            Create New Document
          </Button>
        </div>

        {/* Documents List */}
        <DocumentList documents={documents} onDocumentClick={handleDocumentClick} />
      </main>
    </div>
  );
}