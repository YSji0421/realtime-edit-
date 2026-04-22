import { useState } from "react";
import { Routes, Route, Navigate, useNavigate, useParams } from "react-router";
import { LoginCard } from "./components/LoginCard";
import { Dashboard } from "./components/Dashboard";
import { DocumentEditor } from "./components/DocumentEditor";

const COLOR_PALETTE = [
  "#3B82F6",
  "#10B981",
  "#F59E0B",
  "#EF4444",
  "#8B5CF6",
  "#EC4899",
  "#14B8A6",
  "#F97316",
];

function pickColor() {
  return COLOR_PALETTE[Math.floor(Math.random() * COLOR_PALETTE.length)];
}

export interface SessionUser {
  name: string;
  color: string;
}

const SESSION_KEY = "docflow.user";

function loadUser(): SessionUser | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

function DocumentEditorRoute({ user }: { user: SessionUser }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  if (!id) return <Navigate to="/" replace />;
  return (
    <DocumentEditor
      documentId={id}
      user={user}
      onBack={() => navigate("/")}
    />
  );
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(() => loadUser());

  const handleLogin = (name: string) => {
    const u: SessionUser = { name, color: pickColor() };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(u));
    setUser(u);
  };

  const handleLogout = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setUser(null);
  };

  if (!user) {
    return (
      <div className="size-full min-h-screen bg-white flex items-center justify-center p-6">
        <LoginCard onLogin={handleLogin} />
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Dashboard onLogout={handleLogout} />} />
      <Route path="/documents/:id" element={<DocumentEditorRoute user={user} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
