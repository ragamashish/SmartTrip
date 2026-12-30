
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { connectDatabase } from "./config/database.js";

dotenv.config();

const app = express();

const PORT = process.env.PORT || 5000;

// Middleware
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
  })
);

app.use(express.json());

connectDatabase().catch((error) => {
  console.error("MongoDB startup connection failed", {
    name: error?.name ?? "Error",
  });
});

// Root endpoint
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "SmartTrip Backend is running",
    project: "SmartTrip",
    team: "TEAM PASS",
  });
});

// Health check endpoint
app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    status: "healthy",
    service: "SmartTrip API",
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`SmartTrip Backend running on port ${PORT}`);
  console.log(`Server URL: http://localhost:${PORT}`);
});
