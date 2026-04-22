import { MongoClient, Db, Collection } from "mongodb";
import { env } from "../config/env.js";

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectMongo(): Promise<Db> {
  if (db) return db;
  client = new MongoClient(env.MONGO_URI);
  await client.connect();
  db = client.db(env.MONGO_DB);
  await db.collection("documents").createIndex({ updatedAt: -1 });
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
