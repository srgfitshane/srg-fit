import { detectNutrition } from './recipes'

type Fragment = { text:string; x:number; y:number; width:number }
type Line = { y:number; parts:Fragment[]; text:string }
const join = (parts:Fragment[])=>parts.map(p=>p.text).join(' ').replace(/\s+/g,' ').trim()
const nutritionMark = /\b(?:nutrition(?:al)?(?: facts)?|per serv(?:ing|e)|calories\s*[:=]|\d+\s*kcal)\b/i

// Read left to right within a row. For the recipe pack layout, read down
// each column separately so ingredients never splice into a method step.
export function readRecipePage(parts:Fragment[],width:number) {
  const lines:Line[]=[]
  for (const part of parts.filter(p=>p.text.trim()).sort((a,b)=>b.y-a.y)) {
    let line=lines.at(-1)
    if (!line || Math.abs(line.y-part.y)>2.5) {
      line={y:part.y,parts:[],text:''}
      lines.push(line)
    }
    line.parts.push(part)
  }
  for (const line of lines) line.text=join(line.parts.sort((a,b)=>a.x-b.x))
  const text=lines.map(l=>l.text).join('\n')
  const yieldAt=lines.findIndex(l=>/\b(?:serves|servings|yield|makes)\s*:?\s*\d+/i.test(l.text))
  const table=lines.findIndex(l=>nutritionMark.test(l.text))
  const nutrition=detectNutrition(text)
  const sourceNutrition=table<0?'':lines.slice(table,table+6).map(l=>l.text).join(' ').slice(0,320)
  let title=lines[0]?.text || ''
  let description=lines.slice(1).map(l=>l.text).join('\n').trim()
  if (yieldAt>0 && yieldAt<6 && table>yieldAt) {
    const split=lines[yieldAt].parts[0].x
    const body=lines.slice(yieldAt+1,table).filter(l=>!/^(?:\d{7,}|myfitnesspal)$/i.test(l.text) && !/^[A-Z]{1,3}(?:\s+[A-Z]{1,3})*$/.test(l.text))
    if (split>width*.22 && split<width*.6) {
      const left=body.map(l=>join(l.parts.filter(p=>p.x<split-width*.035))).filter(Boolean)
      const right=body.map(l=>join(l.parts.filter(p=>p.x>=split-width*.035))).filter(Boolean)
      if (left.length>=2 && right.length>=2) {
        title=lines.slice(0,yieldAt).map(l=>l.text).join(' ')
        const ingredients:string[]=[]
        for (const line of left) {
          if (ingredients.length && /^[a-z]/.test(line)) ingredients[ingredients.length-1]+=' '+line
          else ingredients.push(line)
        }
        const method=right.join(' ').replace(/([.!?])\s+(?=[A-Z])/g,'$1\n')
        description=[lines[yieldAt].text, 'Ingredients\n'+ingredients.map(line=>'• '+line).join('\n'), 'Method\n'+method].join('\n\n')
      }
    }
  }
  return {title,description,nutrition,sourceNutrition,text}
}

export async function readRecipePdf(file:File, pageRange:string) {
  if (file.size>50*1024*1024) throw new Error('Choose a PDF under 50 MB.')
  const range=/^(\d+)(?:\s*-\s*(\d+))?$/.exec(pageRange.trim())
  if (pageRange.trim() && !range) throw new Error('Enter a page or a range like 2-12.')
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs',import.meta.url).toString()
  const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false})
  try {
    const doc=await task.promise
    const first=range?Number(range[1]):1
    const last=range?Number(range[2]||first):doc.numPages
    if (first<1 || last<first || last>doc.numPages) throw new Error(`Choose pages between 1 and ${doc.numPages}.`)
    const pages=[]
    for(let n=first;n<=last;n++) {
      const page=await doc.getPage(n)
      const content=await page.getTextContent()
      const parts=content.items.flatMap(item=>'str' in item ? [{
        text:item.str, x:item.transform[4], y:item.transform[5], width:item.width,
      }]:[])
      const parsed=readRecipePage(parts,page.getViewport({scale:1}).width)
      page.cleanup()
      if (parsed.text) pages.push({...parsed,origin:`${file.name} · p. ${n}`})
    }
    if (!pages.length) throw new Error('This PDF has no selectable text. Paste the recipe text instead.')
    const detected=pages.filter(p=>p.description && (p.nutrition.calories || (p.nutrition.servings && (p.sourceNutrition || /\bingredients\b/i.test(p.text)))))
    if (detected.length>1) {
      const skipped=pages.filter(p=>!detected.includes(p)).length
      if (skipped) detected[0].origin+=` · ${skipped} other text page(s) skipped. Check the pack before saving.`
      return detected
    }
    const main=detected[0] || pages[0]
    if (pages.length===1) return [main]
    if (detected.length===1 && pages.every(p=>p===main || p.text.length<160)) return [main]
    const combined=pages.map(p=>p.text).join('\n\n')
    if (combined.length>40000) throw new Error('Choose a shorter page range for this pack.')
    return [{...main,description:combined,nutrition:detectNutrition(combined)}]
  } finally { await task.destroy() }
}
