import mongoose from "mongoose";

export const DATABASE_NAME = "smarttrip";

let connectionPromise = null;

export async function connectDatabase({ uri = process.env.MONGODB_URI } = {}) {
  if (typeof uri !== "string" || uri.trim().length === 0) {
    throw new TypeError("MONGODB_URI must be configured");
  }

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  if (connectionPromise) {
    return connectionPromise;
  }
  if (mongoose.connection.readyState === 2) {
    connectionPromise = mongoose.connection.asPromise().then(() => {
      console.info(`MongoDB connected to ${DATABASE_NAME}`);
      connectionPromise = null;
      return mongoose.connection;
    }).catch((error) => {
      connectionPromise = null;
      console.error("MongoDB connection failed", {
        name: error?.name ?? "Error",
        code: error?.code ?? null,
      });
      throw error;
    });
    return connectionPromise;
  }

  connectionPromise = mongoose.connect(uri, { dbName: DATABASE_NAME })
    .then(() => {
      console.info(`MongoDB connected to ${DATABASE_NAME}`);
      connectionPromise = null;
      return mongoose.connection;
    })
    .catch((error) => {
      connectionPromise = null;
      console.error("MongoDB connection failed", {
        name: error?.name ?? "Error",
        code: error?.code ?? null,
      });
      throw error;
    });

  return connectionPromise;
}

export async function disconnectDatabase() {
  connectionPromise = null;
  await mongoose.disconnect();
}
