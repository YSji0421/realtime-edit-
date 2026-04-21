import { FileText } from "lucide-react";
import { formatDistanceToNow } from "date-fns";

interface Document {
  id: string;
  title: string;
  lastModified: Date;
}

interface DocumentListProps {
  documents: Document[];
  onDocumentClick: (doc: Document) => void;
}

export function DocumentList({ documents, onDocumentClick }: DocumentListProps) {
  if (documents.length === 0) {
    return (
      <div className="text-center py-16">
        <FileText className="size-12 mx-auto text-muted-foreground mb-4" strokeWidth={1.5} />
        <p className="text-muted-foreground">No documents yet. Create your first document to get started.</p>
      </div>
    );
  }

  return (
    <div className="border rounded-lg overflow-hidden bg-white">
      {documents.map((doc, index) => (
        <button
          key={doc.id}
          onClick={() => onDocumentClick(doc)}
          className="w-full px-6 py-4 flex items-center justify-between hover:bg-accent/50 transition-colors text-left border-b last:border-b-0 focus:outline-none focus-visible:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="flex items-center gap-4 min-w-0 flex-1">
            <FileText className="size-5 text-muted-foreground shrink-0" strokeWidth={1.5} />
            <div className="min-w-0 flex-1">
              <h3 className="font-medium truncate">{doc.title}</h3>
            </div>
          </div>
          <div className="text-sm text-muted-foreground ml-4 shrink-0">
            {formatDistanceToNow(doc.lastModified, { addSuffix: true })}
          </div>
        </button>
      ))}
    </div>
  );
}
