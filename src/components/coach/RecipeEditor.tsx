'use client'
import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { detectNutrition, nutrientKeys, readNutrition, recipeFields, recipeInputs, type RecipeInput, type RecipeItem } from '@/lib/recipes'
import { readRecipePdf } from '@/lib/recipe-pdf'

type Resource = RecipeItem & { description?:string|null; file_url?:string|null }
type Draft = {
  id:string; title:string; description:string; origin:string; sourceNutrition:string
  nutrition:RecipeInput; tags:string; include:boolean; ingredients:Ingredient[]
}
type Props = {
  coachId:string; groupId:string; folder:string; recipes:Resource[]
  editing?:Resource; pdf?:Resource; onClose:()=>void; onSaved:()=>void
}
const titleKey=(s:string)=>s.trim().replace(/\s+/g,' ').toLowerCase()
function draftFor(item?:Resource):Draft {
  return {
    id:item?.id || crypto.randomUUID(),title:item?.title || '',description:item?.description || '',
    tags:(item?.tags||[]).filter(t=>t!=='recipe').join(', '),include:true,origin:'',sourceNutrition:'',
    nutrition:item?.metadata?.recipe ? recipeInputs(item.metadata.recipe) : detectNutrition(item?.description || ''),ingredients:[],
  }
}
function validate(row:Draft) {
  if (!row.title.trim()) return 'Add a name'
  if (!row.description.trim()) return 'Add the recipe text'
  if (!readNutrition(row.nutrition)) return 'Check calories, protein, carbs and fat. Use 0 for known zero values. Fiber is optional.'
  return ''
}
const button:React.CSSProperties={color:'#bdece7',background:'#163338',border:'1px solid #275054',borderRadius:8,fontSize:13,padding:'10px 14px',fontWeight:750,cursor:'pointer'}
const field:React.CSSProperties={display:'block',width:'100%',minWidth:0,fontSize:16,color:'#f3f6ff',background:'#10121d',border:'1px solid #383c4d',padding:'9px 10px',borderRadius:8,fontFamily:'inherit'}
const panel:React.CSSProperties={background:'#1b1e2c',borderRadius:12,padding:14,display:'grid',gap:10}
const muted='#aeb6cb',teal='#44e0c9',orange='#ffb54b'

export default function RecipeEditor({coachId,groupId,folder,recipes,editing,pdf,onClose,onSaved}:Props) {
  const key=`recipe-import:${coachId}:${editing?.id || pdf?.id || groupId}`
  const [session]=useState(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem(key)||'null')
      if (saved?.rows?.length) return {...saved,restored:true}
    } catch {}
    return {rows:[draftFor(editing)],index:0,link:'',pages:'',restored:false}
  })
  const [rows,setRows]=useState<Draft[]>(session.rows)
  const [index,setIndex]=useState<number>(session.index)
  const [link,setLink]=useState<string>(session.link)
  const [pages,setPages]=useState<string>(session.pages)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [storageWarning,setStorageWarning]=useState(false)
  const dirty=useRef(!!session.restored)
  const opened=useRef(false)
  const row=rows[index]
  const selected=rows.filter(r=>r.include)
  const issues=rows.map(r=>{
    const name=titleKey(r.title)
    const duplicate=recipes.some(x=>x.id!==r.id && titleKey(x.title)===name) ||
      rows.some(x=>x.id!==r.id && x.include && titleKey(x.title)===name)
    return name && duplicate ? 'Duplicate name in this folder. Rename or deselect it.' : validate(r)
  })
  const invalid=rows.findIndex((r,i)=>r.include && issues[i])
  const busy=!!status
  const change=(patch:Partial<Draft>)=>{
    dirty.current=true
    setError('')
    setRows(prev=>prev.map((r,i)=>i===index?{...r,...patch}:r))
  }
  useEffect(()=>{
    if(!dirty.current)return
    try { localStorage.setItem(key,JSON.stringify({rows,index,link,pages})); setStorageWarning(false) }
    catch { setStorageWarning(true) }
  },[key,rows,index,link,pages])
  function clearDraft() {
    dirty.current=false
    try { localStorage.removeItem(key) } catch {}
  }
  function discard() {
    if (!confirm('Discard all unsaved recipe changes in this editor?')) return
    clearDraft()
    onClose()
  }

  async function importRecipes(source:File[]|'link'|'resource') {
    if (busy) return
    setError('')
    setStatus('Reading…')
    try {
      const incoming:Draft[]=[]
      const failures:string[]=[]
      if(source==='link') {
        const response=await fetch('/api/recipes/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:link.trim()})})
        const result=await response.json()
        if (!response.ok || !result.title || !result.description) throw new Error(result.error || 'Could not read this recipe.')
        incoming.push({...draftFor(),title:result.title,description:result.description,nutrition:result.nutrition,sourceNutrition:result.sourceNutrition,origin:link})
      } else {
        let files:File[]
        if(source==='resource') {
          if (!pdf?.file_url) throw new Error('PDF unavailable.')
          const response=await fetch(pdf.file_url)
          if (!response.ok) throw new Error('Could not read this PDF from Resources.')
          files=[new File([await response.blob()],pdf.title,{type:'application/pdf'})]
        } else files=source
        for(const [i,file] of files.entries()) {
          setStatus(`Reading PDF ${i+1} of ${files.length}…`)
          try {
            const parsed=await readRecipePdf(file,pages)
            for(const {title,description,nutrition,sourceNutrition,origin} of parsed)
              incoming.push({...draftFor(),title,description,nutrition,sourceNutrition,origin})
          } catch(err:any) { failures.push(file.name+' — '+err.message) }
        }
      }
      if (failures.length) setError(failures.join('\n'))
      if (!incoming.length) return
      if (editing && incoming.length!==1) throw new Error('Choose one recipe for this edit, or start a new import for the entire pack.')
      if (editing && !confirm('Replace the current text and serving values with this import?')) return
      const keep=editing || (rows.length===1 && !rows[0].title && !rows[0].description && !rows[0].ingredients.length) ? [] : rows
      if (editing) incoming[0]={...incoming[0],id:editing.id,tags:row.tags}
      const seen=new Set([...recipes.filter(x=>x.id!==editing?.id),...keep].map(x=>titleKey(x.title)))
      for (const draft of incoming) {
        const name=titleKey(draft.title)
        if (name && seen.has(name)) draft.include=false
        seen.add(name)
      }
      dirty.current=true
      setRows([...keep,...incoming])
      setIndex(keep.length)
      setLink('')
    } catch(err:any) { setError(err.message || 'Import failed.') }
    finally { setStatus('') }
  }

  useEffect(()=>{
    if (pdf && !opened.current && !session.restored) {
      opened.current=true
      void importRecipes('resource')
    }
  },[])

  async function save() {
    if (busy || !selected.length) return
    if (invalid!==-1) { setIndex(invalid);setError(issues[invalid]);return }
    if (selected.length>1 && !confirm(`Share ${selected.length} recipes in ${folder} with clients?`)) return
    setStatus('Saving…')
    setError('')
    try {
      const payload=selected.map(r=>({
        id:r.id,coach_id:coachId,group_id:groupId,content_type:'article',title:r.title.trim(),description:r.description.trim(),
        tags:Array.from(new Set(['recipe',...r.tags.split(',').map(s=>s.trim()).filter(Boolean)])),
        metadata:{...editing?.metadata,recipe:readNutrition(r.nutrition)},
      }))
      const db=createClient()
      const request=editing ? db.from('content_items').update(payload[0]).eq('id',editing.id).eq('coach_id',coachId) :
        db.from('content_items').insert(payload)
      const {data,error}=await request.select('id')
      if (error || data?.length!==payload.length) throw new Error(error?.message || 'Could not verify the saved recipes. Check Resources before retrying.')
      clearDraft()
      onSaved()
    } catch(err:any) { setError(err.message || 'Could not save. Your draft is still here.') }
    finally { setStatus('') }
  }
  const setField=(k:keyof RecipeInput,v:string)=>change({nutrition:{...row.nutrition,[k]:v}})
  return <div style={{position:'fixed',inset:0,background:'#050810c9',zIndex:1000,display:'grid',placeItems:'center',padding:12}}>
    <div role="dialog" aria-modal="true" aria-label="Recipe editor" style={{background:'#121521',color:'#eff3fd',width:'min(100%,1050px)',border:'1px solid '+orange,borderRadius:18,maxHeight:'94dvh',display:'flex',flexDirection:'column',fontSize:13}}>
      <style>{`.srg-recipe input:focus,.srg-recipe textarea:focus,.srg-recipe select:focus{outline:2px solid ${teal}}.srg-recipe button:disabled{opacity:.5;cursor:default}.srg-recipe label{display:grid;gap:5px;color:${muted};font-weight:600}.srg-recipe .columns{display:grid;gap:18px;grid-template-columns:minmax(0,1.4fr) minmax(280px,1fr)}@media(max-width:760px){.srg-recipe .columns{grid-template-columns:minmax(0,1fr)}}`}</style>
      <div style={{padding:'18px 22px',display:'flex',alignItems:'center',gap:12}}>
        <strong style={{fontSize:18,flex:1}}>{editing?'Edit recipe':'Import recipes'} <span style={{fontSize:13,color:teal}}> / {folder}</span></strong>
        {session.restored && <span style={{color:orange}}>Draft restored</span>}
        <button onClick={onClose} disabled={busy} aria-label="Close recipe editor" style={button}>✕</button>
      </div>
      <div style={{overflowY:'auto',minHeight:0,padding:'0 20px 16px'}}>
        <fieldset className="srg-recipe" disabled={busy} style={{border:0,minWidth:0,padding:0,display:'grid',gap:15}}>
          <div style={{...panel,fontSize:13,color:muted}}>
            <div>Choose one or more text PDFs, import a recipe link, or paste the recipe below. Review the serving values before sharing.</div>
            <div style={{display:'flex',flexWrap:'wrap',gap:10}}>
              <input style={{...field,flex:'1 1 130px'}} value={pages} placeholder="All pages or 2-12" aria-label="PDF pages" onChange={e=>{dirty.current=true;setPages(e.target.value)}}/>
              <label style={{...button,display:'inline-flex',alignItems:'center',color:teal}}>Choose PDFs
                <input type="file" multiple={!editing} accept="application/pdf,.pdf" style={{position:'absolute',opacity:0,width:1,height:1}} onChange={e=>{const files=Array.from(e.target.files || []);e.target.value='';if(files.length)void importRecipes(files)}}/>
              </label>
              {pdf && <button style={button} onClick={()=>importRecipes('resource')}>Read PDF again</button>}
              <input style={{...field,flex:'2 1 200px'}} type="url" value={link} maxLength={2048} placeholder="https://… recipe page" aria-label="Recipe link" onChange={e=>{dirty.current=true;setLink(e.target.value)}}/>
              <button disabled={!link.trim()} style={button} onClick={()=>importRecipes('link')}>Import link</button>
            </div>
          </div>
          {!editing && <div style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:10}}>
            <select aria-label="Recipes to review" style={{...field,flex:'1 1 200px'}} value={index} onChange={e=>{setIndex(+e.target.value);setError('')}}>
              {rows.map((r,i)=><option key={r.id} value={i}>{i+1}. {r.title||'New recipe'} · {!r.include?'Skipped':issues[i]?'Needs review':'Ready'}</option>)}
            </select>
            <button disabled={index===0} onClick={()=>setIndex(index-1)} style={button}>‹ Prev</button>
            <button disabled={index===rows.length-1} onClick={()=>setIndex(index+1)} style={button}>Next ›</button>
            <label style={{display:'flex',alignItems:'center',gap:6}}><input type="checkbox" checked={row.include} onChange={e=>change({include:e.target.checked})}/>Include</label>
          </div>}
          {row.origin && <div style={{fontSize:12,color:muted,overflowWrap:'anywhere'}}>{row.origin} {!row.include && ' · Skipped. Check for a duplicate before including.'}</div>}
          <div className="columns">
            <div style={{minWidth:0,display:'grid',alignContent:'start',gap:12}}>
              <label>Recipe name<input style={field} placeholder="Recipe name" value={row.title} onChange={e=>change({title:e.target.value})}/></label>
              <label>Ingredients &amp; directions<textarea style={{...field,resize:'vertical',lineHeight:1.5}} rows={12} value={row.description}
                onChange={e=>change({description:e.target.value})} placeholder="Paste the recipe, then read its nutrition values or enter them on the right."/></label>
              <label>Search tags<input style={field} placeholder="Soup, vegetarian, lunch" value={row.tags} onChange={e=>change({tags:e.target.value})}/></label>
            </div>
            <div style={{...panel,alignContent:'start',gap:13}}>
              <strong style={{fontSize:16}}>Nutrition per serving</strong>
              <div style={{color:muted,lineHeight:1.5}}>Enter values for one portion. Servings in batch describes the yield.</div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:12}}>
                <label>Servings in batch<input style={field} type="number" min="0" step="any" placeholder="Optional" value={row.nutrition.servings} onChange={e=>setField('servings',e.target.value)}/></label>
                <label>Serving size<input style={field} placeholder="1 serving" value={row.nutrition.serving_size} onChange={e=>setField('serving_size',e.target.value)}/></label>
                {nutrientKeys.map(k=><label key={k}>{recipeFields[k]}<input style={field} inputMode="decimal" type="number" min="0" step="any" value={row.nutrition[k]} placeholder={k==='fiber_g'?'Optional':'Required'} onChange={e=>setField(k,e.target.value)}/></label>)}
              </div>
              {row.sourceNutrition && <div style={{color:muted,fontSize:12,lineHeight:1.6,overflowWrap:'anywhere'}}>From source · {row.sourceNutrition}</div>}
              <button style={button} onClick={()=>{
                const facts=detectNutrition(row.description)
                const found=Object.entries(facts).filter(([,v])=>v)
                if(!found.length){setError('No labeled nutrition values found. Enter the values or use the ingredient calculator.');return}
                change({nutrition:{...row.nutrition,...Object.fromEntries(found)}})
              }}>Read values from pasted text</button>
              <Calculator key={row.id} row={row} change={change}/>
            </div>
          </div>
        </fieldset>
      </div>
      <div style={{padding:'12px 20px',borderTop:'1px solid #303449',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
        <div style={{flex:'1 1 180px',color:muted,lineHeight:1.5}}>
          {storageWarning && <div style={{color:orange}}>Browser storage full. Keep this editor open until saved.</div>}
          {error && <div role="alert" style={{color:'#ff9a94',maxHeight:72,overflowY:'auto',whiteSpace:'pre-wrap'}}>{error}</div>}
          {status || (invalid!==-1 ? `Recipe ${invalid+1} · ${issues[invalid]}` : `${selected.length} of ${rows.length} selected for Resources and Nutrition`)}
        </div>
        <button style={{...button,background:'none',border:0,color:muted}} disabled={busy} onClick={discard}>Discard draft</button>
        <button style={button} disabled={busy} onClick={onClose}>Close</button>
        <button style={{...button,color:'#151520',background:orange,opacity:!selected.length||busy?0.5:1}} disabled={busy||!selected.length} onClick={save}>{invalid!==-1?'Review missing values':selected.length>1?`Save ${selected.length} recipes`:'Save recipe'}</button>
      </div>
    </div>
  </div>
}

type Serving = {serving_description:string; calories:string; protein:string; carbohydrate:string; fat:string; fiber?:string}
type Ingredient = {name:string; amount:number; serving:Serving}
async function lookup(key:'food_id'|'q',value:string) {
  const url=`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/nutrition-search?${key}=${encodeURIComponent(value)}`
  const response=await fetch(url,{headers:{Authorization:`Bearer ${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}`}})
  const data=await response.json()
  if (!response.ok || data.error) throw new Error('Food search unavailable. Try again or enter values above.')
  return data
}

function Calculator({row,change}:{row:Draft;change:(patch:Partial<Draft>)=>void}) {
  const [term,setTerm]=useState('')
  const [foods,setFoods]=useState<{food_id:string;food_name:string;brand_name?:string}[]>([])
  const [units,setUnits]=useState<Serving[]>([])
  const [unit,setUnit]=useState(0)
  const [name,setName]=useState('')
  const [quantity,setQuantity]=useState('1')
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const portions=Number(row.nutrition.servings)
  async function search(foodId?:string) {
    setLoading(true);setError('');setUnits([]);setFoods([])
    try {
      if (foodId) {
        const {food}=await lookup('food_id',foodId)
        const choices:Serving[]=[food?.servings?.serving].flat().filter(s=>s &&
          [s.calories,s.protein,s.carbohydrate,s.fat].every(v=>v!=null && v!=='' && Number.isFinite(+v) && +v>=0))
        if (!choices.length) throw new Error('Missing nutrition values. Choose another result.')
        setUnits(choices);setName(food.food_name);setUnit(0);setQuantity('1')
      } else {
        const data=await lookup('q',term.trim())
        const results=[data?.foods?.food].flat().filter(Boolean)
        if (!results.length) throw new Error('No matches. Try a shorter food name.')
        setFoods(results)
      }
    } catch(err:any) { setError(err.message) }
    finally { setLoading(false) }
  }
  function calculate() {
    if (!(portions>0) || !row.ingredients.length) return
    const sum=(key:keyof Serving)=>{
      if (row.ingredients.some(i=>i.serving[key]==null || i.serving[key]==='' || !Number.isFinite(Number(i.serving[key])))) return ''
      const total=row.ingredients.reduce((n,i)=>n+Number(i.serving[key])*i.amount,0)
      return String(Math.round(total/portions*10)/10)
    }
    change({nutrition:{...row.nutrition,calories:sum('calories'),protein_g:sum('protein'),carbs_g:sum('carbohydrate'),fat_g:sum('fat'),fiber_g:sum('fiber')}})
  }
  return <details open={row.ingredients.length>0 || undefined}>
    <summary style={{color:teal,cursor:'pointer',fontWeight:750}}>Calculate from ingredients</summary>
    <div style={{display:'grid',gap:9,marginTop:10}}>
      <span style={{color:muted,lineHeight:1.5}}>Match each ingredient and add the amount for the full batch. Enter the batch yield above, then apply the estimates.</span>
      <div style={{display:'flex',gap:6}}>
        <input disabled={loading} style={field} value={term} onKeyDown={e=>{if(e.key==='Enter' && term.trim())void search()}}
          onChange={e=>{setTerm(e.target.value);setFoods([]);setUnits([])}} placeholder="Search foods"/>
        <button style={button} disabled={loading||!term.trim()} onClick={()=>search()}>{loading?'…':'Find'}</button>
      </div>
      {error && <div role="alert" style={{color:orange}}>{error}</div>}
      {!!foods.length && <div style={{maxHeight:155,overflowY:'auto'}}>{foods.map(f=>
        <button key={f.food_id} style={{...button,textAlign:'left',width:'100%'}} onClick={()=>search(f.food_id)}>{f.food_name} {f.brand_name}</button>)}</div>}
      {units.length>0 && <>
        <strong>{name}</strong>
        <select aria-label="Ingredient serving" style={field} value={unit} onChange={e=>setUnit(+e.target.value)}>
          {units.map((s,i)=><option key={i} value={i}>{s.serving_description} · {s.calories} kcal</option>)}
        </select>
        <label>Number of these servings<input type="number" step="any" min="0" style={field} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
        <button style={button} disabled={!(Number(quantity)>0)} onClick={()=>{
          change({ingredients:[...row.ingredients,{name,amount:Number(quantity),serving:units[unit]}]})
          setUnits([]);setTerm('')
        }}>Add ingredient</button>
      </>}
      {row.ingredients.map((i,n)=><div key={n} style={{display:'flex',alignItems:'center',gap:6}}>
        <span style={{flex:1}}>{i.name} · {i.amount} × {i.serving.serving_description}</span>
        <button aria-label={`Remove ${i.name}`} style={button} onClick={()=>change({ingredients:row.ingredients.filter((_,idx)=>idx!==n)})}>×</button>
      </div>)}
      <button style={button} disabled={!(portions>0) || !row.ingredients.length} onClick={calculate}>Apply per-serving estimates</button>
    </div>
  </details>
}
