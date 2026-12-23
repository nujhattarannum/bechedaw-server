import { MongoClient, Db } from "mongodb";
import { env } from "./env.js";

const client = new MongoClient(env.MONGODB_URI);
let db: Db | null = null;

export async function connectDB(): Promise<Db> {
  if (db) return db;
  try {
    await client.connect();
    db = client.db( "bechedaw");
    console.log("You successfully connected to MongoDB!");
    return db;
  } catch (err) {
    console.dir(err);
    throw err;
  }
}

export function getDB(): Db {
  if (!db) throw new Error("Database not initialized. Call connectDB() first.");
  return db;
}