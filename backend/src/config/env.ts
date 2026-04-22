import dotenv from "dotenv";

dotenv.config();

export const env = {
  PORT: Number(process.env.PORT ?? 1234),
  MONGO_URI: process.env.MONGO_URI ?? "mongodb://localhost:27017",
  MONGO_DB: process.env.MONGO_DB ?? "docflow",
  CORS_ORIGIN: process.env.CORS_ORIGIN ?? "http://localhost:5173",
};
