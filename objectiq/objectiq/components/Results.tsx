import type { Analysis } from "@/lib/schema";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const fmt = (r: { min: number | null; max: number | null }) =>
  r.min != null && r.max != null ? `${inr.format(r.min)} to ${inr.format(r.max)}` : r.min != null || r.max != null ? inr.format((r.min ?? r.max)!) : "Unknown";

export default function Results({ data, front, rear, onReset }: { data: Analysis; front: string; rear: string; onReset: () => void }) {
  const rows: [string, string][] = [
    ["Material", [data.primary_material, ...data.secondary_materials].filter((v, i) => i === 0 || v).join(", ")],
    ["Construction", data.construction],
    ["Design", data.design_style],
    ["Color", data.color],
    ["Cushioning", data.cushioning],
    ["Condition", data.condition],
    ["Quality", data.quality],
    ["AI confidence", data.confidence],
  ];
  return (
    <div className="mx-auto w-full max-w-3xl">
      <p className="text-mute">{data.category}</p>
      <h2 className="text-4xl font-semibold tracking-tight">{data.object_name}</h2>

      <div className="mt-6 grid grid-cols-2 gap-3">
        {[["Front", front], ["Rear", rear]].map(([l, src]) => (
          <figure key={l} className="overflow-hidden rounded-3xl bg-white">
            <img src={src} alt={`${l} view`} className="aspect-[4/3] w-full object-cover" />
            <figcaption className="px-4 py-2 text-sm text-mute">{l}</figcaption>
          </figure>
        ))}
      </div>

      <section className="mt-6 rounded-3xl bg-ink p-6 text-white">
        <p className="text-sm text-white/60">Estimated second-hand price</p>
        <p className="mt-1 text-3xl font-semibold">{fmt(data.price_used_inr)}</p>
        <p className="mt-4 text-sm text-white/60">Estimated new price</p>
        <p className="text-xl font-medium">{fmt(data.price_new_inr)}</p>
        <p className="mt-4 text-sm text-white/60">Approximate AI estimates from two photos. These are not verified market quotations.</p>
      </section>

      <dl className="mt-6 grid gap-3 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-line bg-white p-4">
            <dt className="text-sm text-mute">{k}</dt>
            <dd className="mt-0.5 font-medium">{v || "Unknown"}</dd>
          </div>
        ))}
      </dl>

      {[["Visible features", data.visible_features], ["Scratches and damage", data.damage]].map(([t, items]) =>
        (items as string[]).length ? (
          <section key={t as string} className="mt-4 rounded-2xl border border-line bg-white p-4">
            <h3 className="text-sm text-mute">{t as string}</h3>
            <ul className="mt-1 list-inside list-disc">{(items as string[]).map((i) => <li key={i}>{i}</li>)}</ul>
          </section>
        ) : null
      )}
      {data.notes && <p className="mt-4 text-sm text-mute">Note from the model: {data.notes}</p>}

      <button onClick={onReset} className="mt-8 rounded-full bg-cobalt px-7 py-3.5 font-medium text-white">Scan another object</button>
    </div>
  );
}
