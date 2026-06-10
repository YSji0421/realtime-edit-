import { createRequire } from "node:module";
import type { Doc as YDoc } from "yjs"; // 타입 전용 import — 런타임 erase, 단일 yjs 인스턴스 유지
import { ObjectId } from "mongodb";
import { getDocumentsCollection } from "../db/mongo.js";
import { saveSnapshot, encodeState } from "./snapshotService.js";
import { env } from "../config/env.js";

const require = createRequire(import.meta.url);
const Y = require("yjs") as typeof import("yjs");

const DEBOUNCE_MS = 2000;
const pendingFlushes = new Map<string, NodeJS.Timeout>();
// 문서별 update 누적 카운터 — SNAPSHOT_INTERVAL 도달 시 자동 스냅샷
const updateCounters = new Map<string, number>();

async function persistNow(docName: string, ydoc: YDoc): Promise<void> {
  if (!ObjectId.isValid(docName)) return;
  const state = Y.encodeStateAsUpdate(ydoc);
  await getDocumentsCollection().updateOne(
    { _id: new ObjectId(docName) },
    { $set: { latestState: Buffer.from(state), updatedAt: new Date() } },
  );
}

function scheduleFlush(docName: string, ydoc: YDoc): void {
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
  bindState: async (docName: string, ydoc: YDoc): Promise<void> => {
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

      // 자동 스냅샷: update 누적이 SNAPSHOT_INTERVAL 배수에 도달하면 1건 저장.
      // (applyUpdate는 핸들러 등록 전이라 초기 로드는 카운트되지 않음 — 의도된 동작)
      const next = (updateCounters.get(docName) ?? 0) + 1;
      updateCounters.set(docName, next);
      if (env.SNAPSHOT_INTERVAL > 0 && next % env.SNAPSHOT_INTERVAL === 0) {
        // fire-and-forget이지만 반드시 .catch — unhandledRejection 방지
        saveSnapshot(docName, encodeState(ydoc), "auto").catch((err) =>
          console.error("[snapshot] auto save failed:", err),
        );
      }
    });
  },

  writeState: async (docName: string, ydoc: YDoc): Promise<void> => {
    if (!ObjectId.isValid(docName)) return;
    // 모든 연결 종료로 Y.Doc 폐기 시 호출 — counter 정리로 Map 누수 방지
    updateCounters.delete(docName);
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
