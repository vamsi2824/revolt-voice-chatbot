// server.js — Final version with audio stream handling

import express from "express";
import { createServer } from "http";
import { WebSocketServer } from "ws";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import fetch from "node-fetch";
import dotenv from "dotenv";

// Load environment variables
dotenv.config();

// --- Path and Server Setup ---
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = process.env.PORT || 3000;

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

// Serve static files from a 'public' directory for safety
app.use(express.static(path.join(__dirname, "public")));
app.use("/sounds", express.static(path.join(__dirname, "sounds")));

// --- Load Company Knowledge Base ---
const companyDataPath = path.join(__dirname, "companyData.json");
let companyData = {};
try {
  companyData = JSON.parse(fs.readFileSync(companyDataPath, "utf-8"));
} catch (err) {
  console.error("Error loading companyData.json:", err);
  companyData = {
    companyName: "Unknown",
    services: [],
    contact: { email: "", phone: "" },
    faq: [{ question: "", answer: "" }],
  };
}

// --- Helper to build prompt ---
function buildPrompt(userText) {
  const data = companyData;
  const knowledgeBase = `
        Company Name: ${data.companyName}
        Services Offered: ${data.services.join(", ")}
        Contact Email: ${data.contact.email}
        Contact Phone: ${data.contact.phone}
        FAQ: Q: ${data.faq[0].question} A: ${data.faq[0].answer}
    `;
  return `You are a helpful voice assistant for ${data.companyName}. Answer the user's question based on the following knowledge base. Keep answers concise and conversational.
    Knowledge Base: ${knowledgeBase}
    User's question: "${userText}"`;
}

// --- Function to call Gemini API ---
async function getGeminiResponse(userText) {
  const apiKey = "AIzaSyDIijQY602TncSaULYOEojAr3p-lUbiGHQ";
  if (!apiKey) throw new Error("GEMINI_API_KEY not set.");

  const prompt = buildPrompt(userText);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });
    if (!response.ok)
      throw new Error(`Gemini API request failed: ${response.status}`);
    const data = await response.json();
    return (
      data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
      "I couldn't process that."
    );
  } catch (err) {
    console.error("Error calling Gemini API:", err);
    return "I'm having trouble connecting right now.";
  }
}

// --- WebSocket Connection Handling ---
wss.on("connection", (ws) => {
  console.log("Client connected");
  let isProcessing = false;

  ws.send(JSON.stringify({ type: "status", message: "AI session opened." }));

  ws.on("message", async (message) => {
    if (!(message instanceof Buffer) || isProcessing) {
      return;
    }

    isProcessing = true;
    console.log("Received audio chunk from client.");

    // --- 1. STT (Speech-to-Text) ---
    const userText = "What services do you offer?"; // Hardcoded for demo
    console.log(`Simulated STT Result: "${userText}"`);

    // --- 2. LLM Integration ---
    const llmResponseText = await getGeminiResponse(userText);
    console.log(`LLM Response: "${llmResponseText}"`);

    // --- 3. TTS (Text-to-Speech) ---
    const cannedResponsePath = path.join(__dirname, "canned_response.raw");
    if (!fs.existsSync(cannedResponsePath)) {
      console.error("Error: canned_response.raw not found. Please create it.");
      ws.send(
        JSON.stringify({
          type: "error",
          message: "Server is missing required audio file.",
        })
      );
      isProcessing = false;
      return;
    }

    console.log("Streaming canned audio response to client...");
    const audioStream = fs.createReadStream(cannedResponsePath, {
      highWaterMark: 1024,
    });

    for await (const chunk of audioStream) {
      const prefix = Buffer.from([0x01]);
      const payload = Buffer.concat([prefix, chunk]);
      if (ws.readyState === ws.OPEN) {
        ws.send(payload);
      }
    }

    // --- 4. Send "Turn Complete" signal ---
    if (ws.readyState === ws.OPEN) {
      const turnCompleteMessage = Buffer.from([0x02]);
      ws.send(turnCompleteMessage);
      console.log("Sent turn complete signal.");
    }

    isProcessing = false;
  });

  ws.on("close", () => console.log("Client disconnected"));
  ws.on("error", (error) => console.error("WebSocket error:", error));
});

server.listen(PORT, () => {
  console.log(`✅ Server running and listening on http://localhost:${PORT}`);
});
