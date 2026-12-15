// A recipe lives on its Resources article. Every nutrient is for ONE serving.
export const recipeFields = {
  calories:'Calories', protein_g:'Protein (g)', carbs_g:'Carbs (g)', fat_g:'Fat (g)', fiber_g:'Fiber (g)',
} as const
export type Nutrient = keyof typeof recipeFields
export const nutrientKeys = Object.keys(recipeFields) as Nutrient[]
export type RecipeNutrition = {
  servings:number | null
  serving_size:string
  calories:number
  protein_g:number
  carbs_g:number
  fat_g:number
  fiber_g:number | null
}
export type RecipeInput = Record<keyof RecipeNutrition,string>
export type RecipeItem = {
  id:string
  title:string
  tags?:string[] | null
  metadata?:{ recipe?:RecipeNutrition } | null
}

export function recipeInputs(info?:Partial<RecipeNutrition>):RecipeInput {
  return {
    servings:String(info?.servings ?? ''), serving_size:info?.serving_size || '',
    calories:String(info?.calories ?? ''), protein_g:String(info?.protein_g ?? ''),
    carbs_g:String(info?.carbs_g ?? ''), fat_g:String(info?.fat_g ?? ''), fiber_g:String(info?.fiber_g ?? ''),
  }
}

export function readNutrition(input?:RecipeInput | RecipeNutrition | null):RecipeNutrition | null {
  if (!input) return null
  const parse = (v:unknown) => {
    if (v == null || v==='') return null
    return /^(?:\d+\.?\d*|\.\d+)$/.test(String(v)) ? Number(v) : NaN
  }
  const servings = parse(input.servings), calories = parse(input.calories), protein_g = parse(input.protein_g)
  const carbs_g = parse(input.carbs_g), fat_g = parse(input.fat_g), fiber_g = parse(input.fiber_g)
  if (calories==null || protein_g==null || carbs_g==null || fat_g==null) return null
  if (servings!==null && !(servings>0 && servings<=10000)) return null
  if ([calories,protein_g,carbs_g,fat_g,fiber_g].some(n=>n!=null && (!Number.isFinite(n) || n<0 || n>99999))) return null
  if (calories===0 && !protein_g && !carbs_g && !fat_g) return null
  const label = typeof input.serving_size==='string' ? input.serving_size.trim() : ''
  return { servings, serving_size:label || '1 serving', calories, protein_g, carbs_g, fat_g, fiber_g }
}

export function recipeFood(item:RecipeItem) {
  const facts = readNutrition(item.metadata?.recipe)
  if (!facts || !item.tags?.includes('recipe')) return null
  const {calories,protein_g,carbs_g,fat_g,fiber_g,serving_size} = facts
  return {food_name:item.title,source:'template',serving_size,calories,protein_g,carbs_g,fat_g,fiber_g}
}

export function recipeSummary(info:Pick<RecipeNutrition,Nutrient>, count=1) {
  const n = (value:number) => Math.round(value*count*10)/10
  return [`${n(info.calories)} kcal`,`${n(info.protein_g)} g protein`,`${n(info.carbs_g)} g carbs`,
    `${n(info.fat_g)} g fat`,info.fiber_g==null ? '' : `${n(info.fiber_g)} g fiber`].filter(Boolean).join(' · ')
}

const labels:Record<Nutrient,string> = {
  calories:'energy|calories|kcal', carbs_g:'carb(?:s|ohydrates?)?', protein_g:'protein', fat_g:'(?:total )?fat', fiber_g:'fib(?:re|er)',
}

// Only suggest values with recognizable labels and units. A quantity in
// the ingredient list must never be mistaken for a per-serving nutrient.
export function detectNutrition(text:string):RecipeInput {
  const draft = recipeInputs()
  draft.servings = text.match(/\b(?:serves|servings|yield|makes)\s*:?\s*(\d+(?:\.\d+)?)\b(?!\s*[-–])/i)?.[1] || ''
  draft.serving_size = text.match(/\bserving size[ \t]*:[ \t]*([^\n·|;]+)/i)?.[1]?.trim() || ''
  const start = text.search(/\b(?:nutrition(?:al)?|per serv(?:e|ing)|calories\s*[:=]|\d+\s*kcal\b)/i)
  if (start<0 || /per\s*100\s*g|whole (?:recipe|batch)|entire (?:recipe|batch)/i.test(text.slice(Math.max(0,start-60),start))) return draft
  const block = text.slice(start,start+700).replace(/\s+/g,' ')
  if (/per 100\s*g|whole (?:recipe|batch)|entire (?:recipe|batch)/i.test(block)) return draft
  // Column headings come before the values in many two-column recipe packs.
  // Match in header order, not the order used by the tracker.
  const firstNumber = block.search(/\b\d+(?:\.\d+)?\s*kcal\b/i)
  if (firstNumber>0) {
    const header = block.slice(0,firstNumber)
    const keys = nutrientKeys.map(key=>({key,pos:header.search(new RegExp(`\\b(?:${labels[key]})\\b`,'i'))}))
      .filter(x=>x.pos>=0).sort((a,b)=>a.pos-b.pos)
    const cells = [...block.slice(firstNumber).matchAll(/(\d+(?:\.\d+)?)\s*(kcal|g)\b/gi)]
    if (keys.length>=4 && keys[0].key==='calories' && cells.length===keys.length && cells.slice(1).every(c=>c[2].toLowerCase()==='g')) {
      keys.forEach(({key},i)=>{draft[key]=cells[i][1]})
      return draft
    }
  }
  const normalized = block.replace(/\bcalories from fat\s*:?\s*\d+/gi,'').replace(/\b(?:saturated|trans|unsaturated|polyunsaturated|monounsaturated) fat\b/gi,'other')
  for (const key of nutrientKeys) {
    const units = key==='calories'?'kcal|calories?':'g|grams?'
    const match = normalized.match(new RegExp(`\\b(?:${labels[key]})\\s*[:=]?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:${units})?\\b(?!\\s*(?:mg|kj|kg|%))`,'i'))
    const reversed = normalized.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${units})\\s*\\b(?:${labels[key]})\\b`,'i'))
    draft[key]=match?.[1] || reversed?.[1] || ''
  }
  if (!draft.calories) draft.calories=normalized.match(/(\d+(?:\.\d+)?)\s*kcal\b/i)?.[1] || ''
  return draft
}
