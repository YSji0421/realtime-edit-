import { useState } from "react";
import { LoginCard } from "./components/LoginCard";
import { Dashboard } from "./components/Dashboard";
import { DocumentEditor } from "./components/DocumentEditor";

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentView, setCurrentView] = useState<"dashboard" | "editor">("dashboard");
  const [currentDocumentId, setCurrentDocumentId] = useState<string | null>(null);

  const handleOpenDocument = (documentId: string) => {
    setCurrentDocumentId(documentId);
    setCurrentView("editor");
  };

  const handleBackToDashboard = () => {
    setCurrentView("dashboard");
    setCurrentDocumentId(null);
  };

  if (!isLoggedIn) {
    return (
      <div className="size-full min-h-screen bg-white flex items-center justify-center p-6">
        <LoginCard onLogin={() => setIsLoggedIn(true)} />
      </div>
    );
  }

  if (currentView === "editor" && currentDocumentId) {
    return (
      <DocumentEditor
        documentId={currentDocumentId}
        onBack={handleBackToDashboard}
      />
    );
  }

  return (
    <Dashboard
      onLogout={() => setIsLoggedIn(false)}
      onOpenDocument={handleOpenDocument}
    />
  );
}