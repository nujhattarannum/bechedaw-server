import { Router, Request, Response } from "express";
import { GoogleGenAI } from "@google/genai";
import { getDB } from "../../config/db.js";
import { env } from "../../config/env.js";

const router = Router();
const ai = env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }) : null;

router.post("/chat", async (req: Request, res: Response) => {
  try {
    const { message } = req.body;
    if (!String(message || "").trim()) {
      return res.status(400).json({ message: "Message is required." });
    }

    const recentListings = await getDB()
      .collection("listings")
      .find({ status: "approved" })
      .sort({ createdAt: -1 })
      .limit(12)
      .project({ title: 1, price: 1, condition: 1, location: 1, category: 1 })
      .toArray();

    if (!ai) {
      return res.json({
        reply: `Gemini API key is not configured yet. We currently have ${recentListings.length} approved listings available.`,
      });
    }

    const catalogText = recentListings
      .map(
        (l) => `- ${l.title} (${l.category}, ${l.condition}) — ৳${l.price} in ${l.location}`
      )
      .join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `You are Bechedaw Assistant, a helpful shopping helper for a Bangladeshi pre-owned marketplace. Use ONLY this catalog when recommending items:\n${catalogText || "No listings currently available."}\n\nUser: ${message}`,
    });

    return res.json({ reply: response.text || "I could not generate a response." });
  } catch (err) {
    console.error("AI error:", err);
    return res.status(500).json({ message: "AI assistant is unavailable." });
  }
});

export default router;