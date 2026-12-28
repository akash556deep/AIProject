import { NextResponse } from "next/server";
import { analysisSchema } from "@/lib/schema";

export const runtime = "nodejs";
export const maxDuration = 60;

const PROMPT = `You are an appraisal assistant. You receive two photographs of the same physical object: image 1 is the front view, image 2 is a second viewpoint (intended as the rear). The object is usually furniture, but identify whatever object is actually visible.

Rules:
- Describe only what is visible. Never invent hidden specifications.
- If a property cannot be determined from the photos, use "Unknown" or "Uncertain".
- Do not state exact measurements or weight; ordinary photos cannot support them.
- Prices are approximate estimates for the Indian market in INR (whole numbers). Give a min and max for a new item and for a second-hand item in the visible condition. If you cannot estimate, use null.
- "confidence" must be one of: "Low", "Medium", "High".
- If image 2 does not appear to show a different side, say so in "notes".

Return ONLY one JSON object with exactly these keys:
{
  "object_name": string,
  "category": string,
  "primary_material": string,
  "secondary_materials": string[],
  "construction": string,
  "color": string,
  "design_style": string,
  "cushioning": string,
  "upholstery": string,
  "visible_features": string[],
  "condition": string,
  "damage": string[],
  "quality": string,
  "price_new_inr": { "min": number|null, "max": number|null },
  "price_used_inr": { "min": number|null, "max": number|null },
  "confidence": "Low"|"Medium"|"High",
  "notes": string
}`;

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const key = process.env.GROQ_API_KEY;
  const model = process.env.GROQ_VISION_MODEL;
  if (!key || !model) return fail(500, "Server is missing GROQ_API_KEY or GROQ_VISION_MODEL. Add them to .env.local and restart.");

  let body: { images?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail(400, "Invalid request body.");
  }
  const images = body.images;
  const valid =
    Array.isArray(images) &&
    images.length === 2 &&
    images.every((i) => typeof i === "string" && /^data:image\/jpeg;base64,/.test(i) && i.length < 5_000_000);
  if (!valid) return fail(400, "Send exactly two JPEG images as base64 data URLs (under ~3.5 MB each).");

  let res: Response;
  try {
    res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_completion_tokens: 1500,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PROMPT },
              ...(images as string[]).map((url) => ({ type: "image_url", image_url: { url } })),
            ],
          },
        ],
      }),
    });
  } catch {
    return fail(502, "Could not reach Groq. Check the server’s internet connection.");
  }

  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    return fail(502, `Groq returned ${res.status}. ${detail}`);
  }

  const data = await res.json().catch(() => null);
  let content: string = data?.choices?.[0]?.message?.content ?? "";
  content = content.replace(/<think>[\s\S]*?<\/think>/g, "");
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return fail(502, "The model did not return JSON. Try scanning again.");

  let json: unknown;
  try {
    json = JSON.parse(content.slice(start, end + 1));
  } catch {
    return fail(502, "The model returned malformed JSON. Try scanning again.");
  }
  const parsed = analysisSchema.safeParse(json);
  if (!parsed.success) return fail(502, "The model response was missing an object name. Try scanning again.");
  return NextResponse.json(parsed.data);
}
