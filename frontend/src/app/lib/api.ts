const API_URL = import.meta.env.VITE_API_URL;

export interface DocumentMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export function listDocuments(): Promise<DocumentMeta[]> {
  return request<DocumentMeta[]>("/api/documents");
}

export function createDocument(title?: string): Promise<DocumentMeta> {
  return request<DocumentMeta>("/api/documents", {
    method: "POST",
    body: JSON.stringify({ title }),
  });
}

export function getDocument(id: string): Promise<DocumentMeta> {
  return request<DocumentMeta>(`/api/documents/${id}`);
}

export function updateDocument(
  id: string,
  patch: { title: string },
): Promise<DocumentMeta> {
  return request<DocumentMeta>(`/api/documents/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}
