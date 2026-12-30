import { fileURLToPath, pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";

dotenv.config();

export async function startServer({
  port = process.env.PORT || 5000,
  logger = console,
  appFactory = createApp,
} = {}) {
  const app = await appFactory({ logger });
  const server = app.listen(port, () => {
    logger.info?.(`SmartTrip Backend running on port ${port}`);
  });

  const databaseConnectionAttempt = connectDatabase().catch((error) => {
    logger.error?.("MongoDB startup connection failed", {
      name: error?.name ?? "Error",
    });
  });

  let shutdownPromise = null;
  const shutdown = () => {
    if (shutdownPromise) {
      return shutdownPromise;
    }
    shutdownPromise = new Promise((resolve, reject) => {
      server.close(async (error) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          await databaseConnectionAttempt;
          await disconnectDatabase();
          resolve();
        } catch (disconnectError) {
          reject(disconnectError);
        }
      });
      server.closeIdleConnections?.();
    });
    return shutdownPromise;
  };

  const onSignal = () => {
    shutdown().catch((error) => {
      logger.error?.("Graceful shutdown failed", {
        name: error?.name ?? "Error",
      });
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  server.once("close", () => {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  });

  return { app, server, shutdown };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  startServer().catch((error) => {
    console.error("SmartTrip API startup failed", {
      name: error?.name ?? "Error",
    });
    process.exitCode = 1;
  });
}
