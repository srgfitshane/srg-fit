import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function compile(file,imports={}) {
  const source=readFileSync(new URL('../src/'+file,import.meta.url),'utf8').replaceAll('import.meta.url',"'file:///'")
  const result=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
  const exports={}
  new Function('exports','require',result.outputText)(exports,name=>imports[name] || require(name))
  return exports
}
const recipes=compile('lib/recipes.ts')
const {readRecipePage}=compile('lib/recipe-pdf.ts',{'./recipes':recipes})
const {detectNutrition,readNutrition,recipeFood,recipeSummary}=recipes

// Blank cover, then an ingredients column beside directions and a horizontal label.
assert.equal(readRecipePage([],600).text,'')
const fragments=[
  [200,680,'Test soup'],[200,640,'Serves 4'],[410,640,'30 minutes'],
  [14,590,'1 onion'],[200,590,'Chop the vegetables.'],
  [14,562,'4 cups vegetable'],[200,562,'Simmer until soft.'],
  [14,548,'stock'],[200,548,'Serve in bowls.'],
  [200,115,'Nutrition'],[270,115,'Energy'],[345,115,'Carbs'],[420,115,'Protein'],[510,115,'Fat'],
  [200,98,'Per Serve'],[270,80,'323kcal'],[345,80,'39g'],[420,80,'8g'],[510,80,'15g'],
  [30,63,'05932326'],
].map(([x,y,text])=>({text,x,y,width:60}))
const page=readRecipePage(fragments.reverse(),600)
assert.equal(page.title,'Test soup')
assert.match(page.description,/4 cups vegetable stock\n\nMethod\nChop/)
assert.doesNotMatch(page.description,/05932326/)
const facts=readNutrition(page.nutrition)
assert.deepEqual(facts,{servings:4,serving_size:'1 serving',calories:323,carbs_g:39,protein_g:8,fat_g:15,fiber_g:null})
assert.equal(recipeSummary(facts,.5),'161.5 kcal · 4 g protein · 19.5 g carbs · 7.5 g fat')
assert.match(recipeSummary(facts,2),/^646 kcal/)
assert.equal(readNutrition({...facts,calories:-1}),null)
assert.equal(readNutrition({...facts,protein_g:''}),null)
assert.equal(readNutrition({...facts,carbs_g:'NaN'}),null)
assert.equal(readNutrition({...facts,fiber_g:0}).fiber_g,0)
assert.equal(readNutrition(detectNutrition('Per 100 g: Calories: 98, Protein 2g, Fat 4 g, Carbs 12 g')),null)
assert.equal(readNutrition(detectNutrition('Serves 2. 50g oats, 2 eggs and 1 tsp fat')),null)
const label=detectNutrition('Yield: 6 servings\nNutrition: Serving size: 1 slice · Calories: 210 kcal · Protein: 7.5 g · Carbs: 25 g · Fat: 9 g · Fiber: 4 g')
assert.deepEqual(readNutrition(label),{servings:6,serving_size:'1 slice',calories:210,protein_g:7.5,carbs_g:25,fat_g:9,fiber_g:4})
const article={title:'Test soup',metadata:{recipe:facts},tags:['recipe']}
assert.equal(recipeFood({...article,tags:[]}),null)
assert.equal(recipeFood({...article,metadata:{}}),null)
assert.deepEqual(recipeFood(article),{food_name:'Test soup',source:'template',serving_size:'1 serving',calories:323,protein_g:8,carbs_g:39,fat_g:15,fiber_g:null})
console.log('Recipe checks passed: text layout, nutrition labels, validation, portion scaling and tracker mapping.')
