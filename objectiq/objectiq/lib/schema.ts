import { z } from "zod";

const text = z.string().trim().min(1).catch("Unknown");
const list = z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : typeof v === "string" && v ? [v] : []), z.array(z.string()));
const num = z.preprocess((v) => {
  if (typeof v === "number" && isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/[,₹\s]/g, ""));
    return v.trim() !== "" && isFinite(n) ? n : null;
  }
  return null;
}, z.number().nonnegative().nullable());

const range = z
  .object({ min: num, max: num })
  .catch({ min: null, max: null })
  .transform((r) => (r.min != null && r.max != null && r.min > r.max ? { min: r.max, max: r.min } : r));

export const analysisSchema = z.object({
  object_name: z.string().trim().min(1),
  category: text,
  primary_material: text,
  secondary_materials: list,
  construction: text,
  color: text,
  design_style: text,
  cushioning: text,
  upholstery: text,
  visible_features: list,
  condition: text,
  damage: list,
  quality: text,
  price_new_inr: range,
  price_used_inr: range,
  confidence: z
    .string()
    .transform((s) => s.trim().toLowerCase())
    .transform((s) => (s.startsWith("high") ? "High" : s.startsWith("med") ? "Medium" : s.startsWith("low") ? "Low" : "Uncertain"))
    .catch("Uncertain"),
  notes: z.string().catch(""),
});

export type Analysis = z.infer<typeof analysisSchema>;


