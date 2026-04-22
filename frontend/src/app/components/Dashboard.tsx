import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Header } from "./Header";
import { DocumentList } from "./DocumentList";
import { Button } from "./ui/button";
import { Plus } from "lucide-react";
import { listDocuments, createDocument } from "../lib/api";

interface Document {
  id: string;
  title: string;
  lastModified: Date;
}

export function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [documents, setDocuments] = useState<Document[]>([]);
  const navigate = useNavigate();

  useEffect(() => {
    listDocuments()
      .then((docs) => {
        setDocuments(
          docs.map((d) => ({
            id: d.id,
            title: d.title,
            lastModified: new Date(d.updatedAt),
          })),
        );
      })
      .catch((err) => {
        console.error("Failed to load documents:", err);
        setDocuments([]);
      });
  }, []);

  const handleCreateDocument = async () => {
    try {
      const doc = await createDocument("Untitled Document");
      navigate(`/documents/${doc.id}`);
    } catch (err) {
      console.error("Failed to create document:", err);
    }
  };

  const handleDocumentClick = (doc: Document) => {
    navigate(`/documents/${doc.id}`);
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
