/* lib/usda.js: food lookups in USDA FoodData Central (https://fdc.nal.usda.gov).
   Owns: searching foods, fetching one food, and turning USDA's formats into one simple shape:
     { fdc_id, name, brand, type, per_100g: { calories, protein_g, carbs_g, fat_g, fiber_g }, portions: [{ label, grams }] }
   Talks to: api.nal.usda.gov with plain fetch. Used by lib/mcp.js (search_foods, get_food, log_food by fdc_id).
   Env: USDA_API_KEY (free from api.data.gov; Sensitive). Without it, lookups are switched off and Claude estimates.

   USDA formats this handles (checked against the live API, Nov 2026):
   - Search (POST /v1/foods/search): foodNutrients[] with nutrientNumber "208" kcal, "203" protein, "204" fat,
     "205" carbs, "291" fiber, values per 100 g. Branded items can repeat a nutrient: the first one wins.
   - Portions: "Survey (FNDDS)" foods list foodMeasures[] {disseminationText, gramWeight} right in search results;
     "SR Legacy"/"Foundation" foods only have foodPortions[] {amount, modifier, portionDescription, gramWeight}
     in the detail call (GET /v1/food/{id}); "Branded" foods have servingSize + servingSizeUnit ("GRM"/"MLT")
     + householdServingFullText. In detail calls nutrients look like { nutrient: { number }, amount }. */

const BASE = 'https://api.nal.usda.gov/fdc/v1';
const TYPES = { generic: ['Survey (FNDDS)', 'Foundation', 'SR Legacy'], branded: ['Branded'] };
TYPES.any = [...TYPES.generic, ...TYPES.branded];
const ENERGY = ['208', '957', '958'];          // kcal; Foundation foods sometimes only have the Atwater variants
const r1 = n => Math.round(n * 10) / 10;

export const enabled = () => !!process.env.USDA_API_KEY;

async function call(path, body) {
  const key = process.env.USDA_API_KEY;
  if (!key) throw new Error('USDA lookups aren’t set up (no USDA_API_KEY). Estimate the numbers instead and say so.');
  const res = await fetch(`${BASE}${path}${path.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429) throw new Error('USDA rate limit reached for now. Estimate the numbers instead and say so.');
  if (res.status === 404) throw new Error('No USDA food with that id.');
  if (!res.ok) throw new Error(`USDA lookup failed (HTTP ${res.status}).`);
  return res.json();
}

// Nutrients per 100 g from either the search format or the detail format.
function per100(nutrients = []) {
  const first = {};
  for (const n of nutrients) {
    const num = String(n.nutrientNumber ?? n.nutrient?.number ?? '');
    const unit = String(n.unitName ?? n.nutrient?.unitName ?? '').toLowerCase();
    const val = Number(n.value ?? n.amount);
    if (!num || !Number.isFinite(val) || num in first) continue;
    if (ENERGY.includes(num) && unit && unit !== 'kcal') continue;   // skip kJ
    first[num] = val;
  }
  const kcal = ENERGY.map(k => first[k]).find(v => v !== undefined);
  return { calories: kcal ?? null, protein_g: first['203'] ?? null, carbs_g: first['205'] ?? null, fat_g: first['204'] ?? null, fiber_g: first['291'] ?? null };
}

function portions(f) {
  const out = [];
  for (const m of f.foodMeasures || []) if (m.gramWeight > 0 && m.disseminationText && !/not specified/i.test(m.disseminationText)) out.push({ label: m.disseminationText, grams: r1(m.gramWeight) });
  for (const p of f.foodPortions || []) {
    if (!(p.gramWeight > 0)) continue;
    const what = p.portionDescription || [p.amount, p.modifier].filter(x => x !== undefined && x !== null && x !== '').join(' ');
    if (what) out.push({ label: what, grams: r1(p.gramWeight) });
  }
  if (f.servingSize > 0 && /^(g|grm|gram)/i.test(f.servingSizeUnit || '')) out.push({ label: `1 serving${f.householdServingFullText ? ` (${f.householdServingFullText})` : ''}`, grams: r1(f.servingSize) });
  return out.slice(0, 8);
}

const simplify = f => ({
  fdc_id: f.fdcId, name: f.description, brand: f.brandName || f.brandOwner || undefined,
  type: f.dataType, per_100g: per100(f.foodNutrients), portions: portions(f),
});

export async function search(query, { kind = 'any', limit = 8 } = {}) {
  const d = await call('/foods/search', { query, dataType: TYPES[kind] || TYPES.any, pageSize: Math.min(Math.max(limit, 1), 20) });
  return (d.foods || []).map(simplify).filter(f => f.per_100g.calories !== null);
}

// Details are cached per warm server instance: logging the same food twice shouldn't spend two lookups.
const cache = new Map();
export async function get(fdcId) {
  const id = Number(fdcId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('fdc_id must be a positive whole number.');
  if (!cache.has(id)) cache.set(id, simplify(await call(`/food/${id}`)));
  return cache.get(id);
}

// Nutrition for `grams` of a food, from its per-100 g values.
export function forGrams(food, grams) {
  const k = grams / 100, p = food.per_100g, s = v => (v === null ? null : r1(v * k));
  return { calories: Math.round((p.calories || 0) * k), protein_g: s(p.protein_g), carbs_g: s(p.carbs_g), fat_g: s(p.fat_g), fiber_g: s(p.fiber_g ?? null) };
}
