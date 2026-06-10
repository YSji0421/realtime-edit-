import { MongoClient, Db, Collection, ObjectId } from "mongodb";
import { env } from "../config/env.js";

/**
 * 버전 스냅샷 1건.
 * documentId 는 documents._id 의 hex **문자열**로 보관한다(ObjectId 아님).
 * 라우트 파라미터·쿼리가 모두 문자열 기준이라 변환을 없애기 위한 의도적 선택이며,
 * 직접 $lookup 조인이 필요하면 `{ $toObjectId: "$documentId" }` 로 캐스팅해야 한다.
 */
export interface SnapshotDoc {
  _id?: ObjectId; // insert 시 생략(드라이버 생성), 조회 시 WithId 가 보장
  documentId: string;
  label: string | null;
  triggeredBy: "manual" | "auto";
  createdAt: Date;
  state: Buffer;
}

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectMongo(): Promise<Db> {
  if (db) return db;
  client = new MongoClient(env.MONGO_URI);
  await client.connect();
  db = client.db(env.MONGO_DB);
  await db.collection("documents").createIndex({ updatedAt: -1 });
  await db.collection("snapshots").createIndex({ documentId: 1, createdAt: -1 });
  console.log(`Mongo connected to ${env.MONGO_DB}`);
  return db;
}

export function getDb(): Db {
  if (!db) throw new Error("Mongo not connected");
  return db;
}

export function getDocumentsCollection(): Collection {
  return getDb().collection("documents");
}

export function getSnapshotsCollection(): Collection<SnapshotDoc> {
  return getDb().collection<SnapshotDoc>("snapshots");
}
