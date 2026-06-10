import { createRequire } from "node:module";
import type { Doc as YDoc } from "yjs"; // 타입 전용 import — 런타임에 erase되어 두 번째 yjs 인스턴스를 만들지 않음
import { ObjectId } from "mongodb";
import { getSnapshotsCollection, getDocumentsCollection } from "../db/mongo.js";

// persistence.ts 와 **동일한** yjs 인스턴스를 공유하기 위해 createRequire 사용.
// ESM `import * as Y from "yjs"` 를 쓰면 별도 인스턴스가 생겨 "Yjs was already imported" 경고 발생.
const require = createRequire(import.meta.url);
const Y = require("yjs") as typeof import("yjs");

/** 문서당 보관할 최대 스냅샷 수 (초과분은 오래된 것부터 정리). */
const MAX_SNAPSHOTS = 50;

export interface SnapshotMeta {
  id: string;
  documentId: string;
  label: string | null;
  triggeredBy: "manual" | "auto";
  createdAt: Date;
}

export interface SnapshotFull extends SnapshotMeta {
  state: Uint8Array;
}

/** Y.Doc → state 바이트열. (단일 yjs 인스턴스 보장) */
export function encodeState(ydoc: YDoc): Uint8Array {
  return Y.encodeStateAsUpdate(ydoc);
}

/**
 * #3 해결: 메모리에 올라온 Y.Doc 이 없을 때 documents.latestState 로 폴백한다.
 * → 아무도 편집기를 열지 않은 문서도 스냅샷 가능. 스냅샷할 내용이 없으면 null.
 *
 * 동시에 #4(`docs` Map 키 의존)의 안전망 역할도 한다: 키가 어긋나 메모리 조회가
 * 실패해도 영속화된 최신 state 로 스냅샷이 만들어진다.
 */
export async function loadLatestState(documentId: string): Promise<Uint8Array | null> {
  if (!ObjectId.isValid(documentId)) return null;
  const doc = await getDocumentsCollection().findOne(
    { _id: new ObjectId(documentId) },
    { projection: { latestState: 1 } },
  );
  const raw = (doc as { latestState?: unknown } | null)?.latestState;
  if (!raw) return null;
  // Mongo 드라이버는 Binary 로 반환 → Uint8Array 추출 (persistence.ts 와 동일 패턴)
  return raw instanceof Uint8Array ? raw : (raw as { buffer: Uint8Array }).buffer;
}

/**
 * 주어진 state 바이트열을 스냅샷으로 영속화.
 * Y.Doc 과 분리(state 인자)되어 있어 자동 트리거(라이브 ydoc)와
 * 수동 트리거(메모리 미존재 시 latestState 폴백) 양쪽에서 재사용된다.
 */
export async function saveSnapshot(
  documentId: string,
  state: Uint8Array,
  triggeredBy: "manual" | "auto",
  label?: string,
): Promise<string> {
  if (!ObjectId.isValid(documentId)) {
    throw new Error(`invalid documentId: ${documentId}`);
  }
  const col = getSnapshotsCollection();
  const result = await col.insertOne({
    documentId,
    label: label ?? null,
    triggeredBy,
    createdAt: new Date(),
    state: Buffer.from(state),
  });

  // Retention (race-safe): 최신 MAX_SNAPSHOTS 개만 남기고 오래된 것 일괄 삭제.
  // 내림차순(최신 우선)으로 정렬해 50개를 건너뛴 뒤 = "오래된 초과분"만 삭제 대상.
  // (_id 보조 정렬로 동일 createdAt 동률 시 경계 동작을 결정적으로 유지)
  const overflow = await col
    .find({ documentId }, { projection: { _id: 1 } })
    .sort({ createdAt: -1, _id: -1 })
    .skip(MAX_SNAPSHOTS)
    .toArray();
  if (overflow.length > 0) {
    await col.deleteMany({ _id: { $in: overflow.map((d) => d._id) } });
  }
  return result.insertedId.toHexString();
}

export async function listSnapshots(documentId: string): Promise<SnapshotMeta[]> {
  if (!ObjectId.isValid(documentId)) return [];
  const rows = await getSnapshotsCollection()
    .find({ documentId }, { projection: { state: 0 } })
    .sort({ createdAt: -1 })
    .toArray();
  return rows.map((r) => ({
    id: r._id.toHexString(),
    documentId: r.documentId,
    label: r.label,
    triggeredBy: r.triggeredBy,
    createdAt: r.createdAt,
  }));
}

export async function deleteSnapshot(snapshotId: string): Promise<boolean> {
  if (!ObjectId.isValid(snapshotId)) return false;
  const result = await getSnapshotsCollection().deleteOne({
    _id: new ObjectId(snapshotId),
  });
  return result.deletedCount > 0;
}

export async function getSnapshotById(snapshotId: string): Promise<SnapshotFull | null> {
  if (!ObjectId.isValid(snapshotId)) return null;
  const doc = await getSnapshotsCollection().findOne({ _id: new ObjectId(snapshotId) });
  if (!doc) return null;
  const raw = doc.state as unknown;
  const bytes: Uint8Array =
    raw instanceof Uint8Array ? raw : (raw as { buffer: Uint8Array }).buffer;
  return {
    id: doc._id.toHexString(),
    documentId: doc.documentId,
    label: doc.label,
    triggeredBy: doc.triggeredBy,
    createdAt: doc.createdAt,
    state: bytes,
  };
}
