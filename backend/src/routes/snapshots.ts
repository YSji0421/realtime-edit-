import { createRequire } from "node:module";
import { Router } from "express";
import { ObjectId } from "mongodb";
import {
  saveSnapshot,
  encodeState,
  loadLatestState,
  listSnapshots,
  getSnapshotById,
  deleteSnapshot,
} from "../yjs/snapshotService.js";

// y-websocket이 메모리에 들고 있는 활성 Y.Doc 맵.
// 키는 docName = (req.url).slice(1).split('?')[0] = documentId (utils.cjs:257 검증됨)
const require = createRequire(import.meta.url);
const { docs } = require("y-websocket/bin/utils") as {
  docs: Map<string, import("yjs").Doc>;
};

const router = Router();

// GET /documents/:id/snapshots — 목록(메타만)
router.get("/documents/:id/snapshots", async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const snapshots = await listSnapshots(req.params.id);
  res.json(snapshots);
});

// POST /documents/:id/snapshots — 현재 상태를 스냅샷으로 저장
router.post("/documents/:id/snapshots", async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const label = typeof req.body?.label === "string" ? req.body.label : undefined;

  // 메모리에 있으면 라이브 ydoc, 없으면 Mongo latestState 폴백 (#3)
  const ydoc = docs.get(req.params.id);
  const state = ydoc ? encodeState(ydoc) : await loadLatestState(req.params.id);
  if (!state) {
    res.status(404).json({ error: "no content to snapshot" });
    return;
  }
  try {
    const snapshotId = await saveSnapshot(req.params.id, state, "manual", label);
    res.status(201).json({ snapshotId });
  } catch (err) {
    console.error("[snapshot] manual save failed:", err);
    res.status(500).json({ error: "snapshot failed" });
  }
});

// GET /documents/:id/snapshots/:snapshotId — 단건 메타 (state 제외)
router.get("/documents/:id/snapshots/:snapshotId", async (req, res) => {
  if (!ObjectId.isValid(req.params.id) || !ObjectId.isValid(req.params.snapshotId)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const snapshot = await getSnapshotById(req.params.snapshotId);
  if (!snapshot) {
    res.status(404).json({ error: "not found" });
    return;
  }
  const { state, ...meta } = snapshot;
  void state; // state는 응답에서 제외 (복원은 /state 엔드포인트 사용)
  res.json(meta);
});

// GET /documents/:id/snapshots/:snapshotId/state — 복원용 바이너리 state
router.get("/documents/:id/snapshots/:snapshotId/state", async (req, res) => {
  if (!ObjectId.isValid(req.params.id) || !ObjectId.isValid(req.params.snapshotId)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const snapshot = await getSnapshotById(req.params.snapshotId);
  if (!snapshot) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.type("application/octet-stream").send(Buffer.from(snapshot.state));
});

// DELETE /documents/:id/snapshots/:snapshotId — 단건 삭제
router.delete("/documents/:id/snapshots/:snapshotId", async (req, res) => {
  if (!ObjectId.isValid(req.params.id) || !ObjectId.isValid(req.params.snapshotId)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const deleted = await deleteSnapshot(req.params.snapshotId);
  res.json({ deleted });
});

export default router;
