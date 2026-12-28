import { MongoClient, Db } from "mongodb";
import { env } from "./env.js";

const globalForMongo = globalThis as typeof globalThis & {
  __mongoClient?: MongoClient;
  __mongoClientPromise?: Promise<MongoClient>;
  __mongoDb?: Db;
};

export async function connectDB(): Promise<Db> {
  if (globalForMongo.__mongoDb) {
    return globalForMongo.__mongoDb;
  }

  if (!globalForMongo.__mongoClient) {
    globalForMongo.__mongoClient = new MongoClient(env.MONGODB_URI);
  }

  if (!globalForMongo.__mongoClientPromise) {
    globalForMongo.__mongoClientPromise = globalForMongo.__mongoClient.connect();
  }

  try {
    const client = await globalForMongo.__mongoClientPromise;
    const db = client.db("bechedaw");
    globalForMongo.__mongoDb = db;
    console.log("You successfully connected to MongoDB!");
    return db;
  } catch (err) {
    // Reset the failed promise so the next request can retry
    globalForMongo.__mongoClientPromise = undefined;
    console.dir(err);
    throw err;
  }
}

export function getDB(): Db {
  if (!globalForMongo.__mongoDb) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return globalForMongo.__mongoDb;
}