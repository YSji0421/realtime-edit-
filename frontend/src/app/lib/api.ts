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

export interface SnapshotMeta {
  id: string;
  documentId: string;
  label: string | null;
  triggeredBy: "manual" | "auto";
  createdAt: string;
}

export function listSnapshots(documentId: string): Promise<SnapshotMeta[]> {
  return request<SnapshotMeta[]>(`/api/documents/${documentId}/snapshots`);
}

export function createSnapshot(
  documentId: string,
  label?: string,
): Promise<{ snapshotId: string }> {
  return request<{ snapshotId: string }>(
    `/api/documents/${documentId}/snapshots`,
    {
      method: "POST",
      body: JSON.stringify({ label }),
    },
  );
}

export function deleteSnapshot(
  documentId: string,
  snapshotId: string,
): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(
    `/api/documents/${documentId}/snapshots/${snapshotId}`,
    { method: "DELETE" },
  );
}

// 복원용: 스냅샷의 Yjs 바이너리 state를 받아온다 (JSON이 아니라 octet-stream)
export async function getSnapshotState(
  documentId: string,
  snapshotId: string,
): Promise<Uint8Array> {
  const res = await fetch(
    `${API_URL}/api/documents/${documentId}/snapshots/${snapshotId}/state`,
  );
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}
