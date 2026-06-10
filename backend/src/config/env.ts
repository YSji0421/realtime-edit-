import dotenv from "dotenv";

dotenv.config();

export const env = {
  PORT: Number(process.env.PORT ?? 1234),
  MONGO_URI: process.env.MONGO_URI ?? "mongodb://localhost:27017",
  MONGO_DB: process.env.MONGO_DB ?? "docflow",
  CORS_ORIGIN: process.env.CORS_ORIGIN ?? "http://localhost:5173",
  // 자동 스냅샷 주기 (Yjs update 이벤트 누적 기준). 검증 시 .env에서 낮춰 빠르게 트리거 가능.
  SNAPSHOT_INTERVAL: Number(process.env.SNAPSHOT_INTERVAL ?? 100),
};
