import { detectNutrition } from '@/lib/recipes'
import { resolve4 } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { createServerSupabaseClient } from '@/lib/supabase-server'

const excluded = new BlockList()
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
]) {
  const [address, prefix] = range.split('/')
  excluded.addSubnet(address, Number(prefix))
}

// Accept only public HTTPS pages. Pin each request to a checked address,
// including after redirects, while keeping the original TLS name and Host.
async function readRecipePage(url: URL, signal: AbortSignal) {
  for (let hop = 0; hop <= 3; hop++) {
    const { hostname, protocol, port, username, password } = url
    if (protocol !== 'https:' || port || username || password || isIP(hostname) ||
        !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(hostname)) throw new Error('Invalid recipe URL')
    const addresses = await resolve4(hostname)
    if (!addresses.length || addresses.some(ip=>excluded.check(ip))) throw new Error('Invalid host')
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      get({
        hostname:addresses[0], servername:hostname, agent:false, signal,
        path:url.pathname+url.search,
        headers:{ Host:hostname, Accept:'text/html', 'Accept-Encoding':'identity', 'User-Agent':'SRG Fit Recipe Importer' },
      },resolve).on('error',reject)
    })
    try {
      if ([301,302,303,307,308].includes(response.statusCode || 0) && response.headers.location) {
        url = new URL(response.headers.location,url)
        continue
      }
      if (response.statusCode !== 200 || !response.headers['content-type']?.startsWith('text/html')) throw new Error('Expected a recipe page')
      const chunks:Buffer[] = []
      let bytes = 0
      for await (const chunk of response) {
        bytes += chunk.length
        if (bytes > 3_000_000) throw new Error('Page too large')
        chunks.push(chunk)
      }
      return { html:Buffer.concat(chunks).toString('utf8'), source:url.href }
    } finally { response.destroy() }
  }
  throw new Error('Too many redirects')
}

function plain(value:unknown):string {
  if (typeof value !== 'number' && typeof value !== 'string') return ''
  const entities:Record<string,string> = { amp:'&',nbsp:' ',lt:'<',gt:'>',quot:'"',apos:"'",frac12:'½',frac14:'¼',frac34:'¾' }
  return String(value).replace(/<[^<>]{1,500}>/g,' ').replace(/&(#\d{1,6}|\w{2,10});/g,
    (s,key)=>key[0]==='#'?String.fromCodePoint(Number(key.slice(1))):entities[key]||s).replace(/\s+/g,' ').trim()
}

function steps(value:any):string[] {
  if (Array.isArray(value)) return value.flatMap(steps)
  if (value?.itemListElement) return steps(value.itemListElement)
  return [plain(value?.text || value?.name || value)].filter(Boolean)
}

function time(value:unknown) {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?$/i.exec(plain(value))
  return match ? [match[1] && match[1]+' hr',match[2] && match[2]+' min'].filter(Boolean).join(' ') : plain(value)
}

function extractRecipe(html:string, source:string) {
  // Read structured data only. Never execute page scripts or return page HTML.
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/application\/ld\+json/i.test(match[1])) continue
    let json
    try { json = JSON.parse(match[2]) } catch { continue }
    const nodes = [json].flat().flatMap(x => x?.['@graph'] || x)
    for (const recipe of nodes) {
      if (![recipe?.['@type']].flat().includes('Recipe')) continue
      const title = plain(recipe.name)
      const ingredients = steps(recipe.recipeIngredient)
      const method = steps(recipe.recipeInstructions)
      if (!title || !ingredients.length || !method.length) continue
      const portions = plain([recipe.recipeYield].flat()[0])
      const prep = time(recipe.prepTime), cook = time(recipe.cookTime)
      const details = [portions && 'Yield: '+portions, prep && 'Prep: '+prep, cook && 'Cook: '+cook].filter(Boolean).join('  ·  ')
      const nutrition = ['servingSize','calories','proteinContent','carbohydrateContent','fatContent','fiberContent']
        .map((field,i) => {
          const value = plain(recipe.nutrition?.[field])
          return value && ['Serving size','Calories','Protein','Carbs','Fat','Fiber'][i]+': '+value
        }).filter(Boolean).join('  ·  ')
      const description = [details, 'Ingredients\n'+ingredients.map(s=>'• '+s).join('\n'),
        'Method\n'+method.map((s,i)=>`${i+1}. ${s}`).join('\n'), 'Source: '+source]
        .filter(Boolean).join('\n\n')
      if (description.length>40000 || title.length>500) continue
      return { title, description, nutrition:detectNutrition(details+'\nNutrition: '+nutrition), sourceNutrition:nutrition }
    }
  }
  return null
}

export async function POST(req: Request) {
  const db = await createServerSupabaseClient()
  const { data:{ user } } = await db.auth.getUser()
  if (!user) return Response.json({ error:'Sign in again to import a recipe.' }, { status:401 })
  const { data } = await db.from('profiles').select('role').eq('id',user.id).single()
  if (data?.role !== 'coach') return Response.json({ error:'Coach access required.' }, { status:403 })
  try {
    const { url } = await req.json()
    if (typeof url !== 'string' || url.length>2048) throw new Error('Invalid URL')
    const { html, source } = await readRecipePage(new URL(url),AbortSignal.timeout(10000))
    const recipe = extractRecipe(html,source)
    if (recipe) return Response.json(recipe)
    return Response.json({ error:'This page has no readable recipe card. Paste the recipe text below.' }, { status:422 })
  } catch {
    return Response.json({ error:'Could not read that page. Use a public HTTPS recipe page or paste the text below.' }, { status:400 })
  }
}
