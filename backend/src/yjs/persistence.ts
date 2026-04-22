import { createRequire } from "node:module";
import { ObjectId } from "mongodb";
import { getDocumentsCollection } from "../db/mongo.js";

const require = createRequire(import.meta.url);
const Y = require("yjs") as typeof import("yjs");

const DEBOUNCE_MS = 2000;
const pendingFlushes = new Map<string, NodeJS.Timeout>();

async function persistNow(docName: string, ydoc: Y.Doc): Promise<void> {
  if (!ObjectId.isValid(docName)) return;
  const state = Y.encodeStateAsUpdate(ydoc);
  await getDocumentsCollection().updateOne(
    { _id: new ObjectId(docName) },
    { $set: { latestState: Buffer.from(state), updatedAt: new Date() } },
  );
}

function scheduleFlush(docName: string, ydoc: Y.Doc): void {
  const existing = pendingFlushes.get(docName);
  if (existing) clearTimeout(existing);
  const t = setTimeout(async () => {
    pendingFlushes.delete(docName);
    try {
      await persistNow(docName, ydoc);
    } catch (err) {
      console.error("[persistence] flush failed:", err);
    }
  }, DEBOUNCE_MS);
  pendingFlushes.set(docName, t);
}

export const persistence = {
  bindState: async (docName: string, ydoc: Y.Doc): Promise<void> => {
    if (!ObjectId.isValid(docName)) {
      console.warn("[persistence] invalid docName, skipping mongo bind:", docName);
      return;
    }
    const _id = new ObjectId(docName);
    const col = getDocumentsCollection();
    const existing = await col.findOne({ _id });
    const now = new Date();
    if (!existing) {
      await col.insertOne({
        _id,
        title: "Untitled Document",
        createdAt: now,
        updatedAt: now,
      });
    } else if (existing.latestState) {
      const raw = existing.latestState as unknown;
      const bytes: Uint8Array =
        raw instanceof Uint8Array ? raw : (raw as { buffer: Uint8Array }).buffer;
      Y.applyUpdate(ydoc, bytes);
    }
    ydoc.on("update", () => {
      scheduleFlush(docName, ydoc);
    });
  },

  writeState: async (docName: string, ydoc: Y.Doc): Promise<void> => {
    if (!ObjectId.isValid(docName)) return;
    const pending = pendingFlushes.get(docName);
    if (pending) {
      clearTimeout(pending);
      pendingFlushes.delete(docName);
    }
    try {
      await persistNow(docName, ydoc);
    } catch (err) {
      console.error("[persistence] writeState failed:", err);
    }
  },
};
