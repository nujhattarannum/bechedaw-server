import { Router, Request, Response } from "express";
import { GoogleGenAI } from "@google/genai";
import { getDB } from "../../config/db.js";

const router = Router();
const ai = new GoogleGenAI({}); // reads GEMINI_API_KEY from env

router.post("/chat", async (req: Request, res: Response) => {
  try {
    const { message, history = [] } = req.body as {
      message?: string;
      history?: Array<{ role: "user" | "assistant"; content: string }>;
    };

    if (!message?.trim()) {
      return res.status(400).json({ message: "Message is required." });
    }

    // Only expose safe, public, approved listings (no PII, no emails, no internal IDs needed beyond public listing id)
    const safeListings = await getDB()
      .collection("listings")
      .find(
        { status: "approved" },
        {
          projection: {
            _id: 1,
            title: 1,
            category: 1,
            condition: 1,
            price: 1,
            location: 1,
            description: 1,
          },
        }
      )
      .sort({ views: -1, createdAt: -1 })
      .limit(30)
      .toArray();

    const catalogContext = JSON.stringify(
      safeListings.map((l) => ({
        id: String(l._id),
        title: l.title,
        category: l.category,
        condition: l.condition,
        priceBDT: l.price,
        location: l.location,
        summary: String(l.description || "").slice(0, 140),
      }))
    );

    const formattedHistory = history
      .slice(-6)
      .map((m) => `${m.role === "user" ? "User" : "Bechedaw Assistant"}: ${m.content}`)
      .join("\n");

    const prompt = [
      formattedHistory ? `Recent conversation:\n${formattedHistory}\n` : "",
      `Approved platform listings (source of truth):\n${catalogContext}\n`,
      `User question: ${message.trim()}`,
    ]
      .filter(Boolean)
      .join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: prompt,
      config: {
        systemInstruction: [
          "You are Bechedaw Assistant, the shopping helper for Bechedaw.com.",
          "Recommend ONLY listings present in the provided approved platform listings.",
          "Never invent listings, prices, locations, or stock availability.",
          "Explain categories, conditions, pricing, buying/selling steps, Stripe payments, shipping, and reviews clearly.",
          "If no matching listing exists in the catalog, say so plainly and suggest the closest category or filter.",
        ].join(" "),
      },
    });

    return res.json({
      reply: response.text || "I could not generate a response right now.",
    });
  } catch (err) {
    console.error("Bechedaw Assistant error:", err);
    return res.status(502).json({
      message: "Bechedaw Assistant is temporarily unavailable. Please try again.",
    });
  }
});

export default router;