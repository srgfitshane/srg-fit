import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { resolveSignedMediaUrl } from '@/lib/media'
import { alpha } from '@/lib/theme'
import { recipeFood, recipeSummary, type RecipeItem } from '@/lib/recipes'
import { enqueueFoodEntry, flushFoodQueue, pendingFoodForDate, pendingFoodCount, removeQueuedFoodEntry } from '@/lib/food-offline-queue'
import { toastInfo, toastSuccess } from '@/components/ui/Toast'

const FS_API = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/nutrition-search`
const USDA_API_KEY = process.env.NEXT_PUBLIC_USDA_API_KEY || 'DEMO_KEY'

// Auth header required by the Edge Function — use the public anon key
const fsHeaders = {
  'Authorization': `Bearer ${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}`,
  'Content-Type': 'application/json',
}

const MEAL_LABELS = [
  { id:'breakfast',   label:'Breakfast',   icon:'🌅' },
  { id:'lunch',       label:'Lunch',       icon:'🥙' },
  { id:'dinner',      label:'Dinner',      icon:'🍽️' },
  { id:'snack',       label:'Snack',       icon:'🍎' },
  { id:'pre_workout', label:'Pre-Workout', icon:'⚡' },
  { id:'post_workout',label:'Post-Workout',icon:'💪' },
]

type FoodEntry = {
  id: string
  food_name: string
  meal_time: string
  calories: number | null
  protein_g: number | null
  carbs_g: number | null
  fat_g: number | null
  fiber_g: number | null
  serving_size: string
  serving_qty?: number | null
  logged_at: string
  photo_url?: string | null
  source?: string | null
  // True for offline-queued entries that haven't reached the DB yet;
  // their id is the queue item's client_uid, not a DB row id.
  pending?: boolean
}
type AddMode = 'none' | 'search' | 'quick' | 'barcode' | 'saved' | 'image' | 'confirmed'

type NutritionPlan = {
  id: string
  name?: string | null
  notes?: string | null
  calories_target?: number | null
  protein_g?: number | null
  carbs_g?: number | null
  fat_g?: number | null
  fiber_g?: number | null
  meal_plan?: Array<{
    name?: string | null
    time?: string | null
    items?: Array<{ food?: string | null; qty?: string | null }> | null
    calories?: number | null
    protein_g?: number | null
    carbs_g?: number | null
    fat_g?: number | null
  }> | null
  meal_plan_notes?: string | null
}

type NutritionDailyLog = {
  id: string
  log_date: string
  total_calories?: number | null
  total_protein?: number | null
  total_carbs?: number | null
  total_fat?: number | null
  total_fiber?: number | null
}

type SavedFood = {
  food_name: string
  calories: number | null
  protein_g: number | null
  carbs_g: number | null
  fat_g: number | null
  fiber_g: number | null
  serving_size: string
  serving_qty?: number | null
  logged_at?: string
}

type PrevDayEntry = {
  food_name: string
  meal_time: string | null
  calories: number | null
  protein_g: number | null
  carbs_g: number | null
  fat_g: number | null
  fiber_g: number | null
  serving_size: string
  serving_qty: number | null
}

type SearchResult = FatSecretSearchFood | USDAFoodSearchResult

type FatSecretServing = {
  calories?: string | number | null
  protein?: string | number | null
  carbohydrate?: string | number | null
  fat?: string | number | null
  fiber?: string | number | null
  serving_description?: string | null
  metric_serving_amount?: string | number | null
}

type FatSecretFoodDetail = {
  food_name: string
  servings?: { serving?: FatSecretServing | FatSecretServing[] }
}

type FatSecretSearchFood = {
  food_id: string
  food_name: string
  food_description?: string | null
  food_type?: string | null
}

type USDANutrient = {
  nutrientName?: string | null
  value?: number | null
}

type USDAFoodPortion = {
  gramWeight?: number | string | null
  amount?: number | string | null
  modifier?: string | null
  portionDescription?: string | null
  measureUnit?: { name?: string | null } | null
}

type USDAFoodSearchResult = {
  fdcId?: number
  description?: string | null
  dataType?: string | null
  foodNutrients?: USDANutrient[]
  servingSize?: number | string | null
  servingSizeUnit?: string | null
  householdServingFullText?: string | null
  foodPortions?: USDAFoodPortion[]
  foodMeasures?: USDAFoodPortion[]
}

type NutritionTabProps = {
  clientRecord: {
    id: string
    coach_id?: string | null
    show_macros?: boolean | null
  } | null
  supabase: ReturnType<typeof createClient>
  t: {
    surface: string
    surfaceHigh: string
    border: string
    text: string
    textDim: string
    textMuted: string
    teal: string
    orange: string
  }
  /** Preselect a day (YYYY-MM-DD) — used when deep-linked from the calendar. */
  initialDate?: string
}

function isFatSecretFood(food: SearchResult): food is FatSecretSearchFood {
  return 'food_id' in food
}

export default function NutritionTab({ clientRecord, supabase, t, initialDate }: NutritionTabProps) {
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` })()
  const [plan,            setPlan]            = useState<NutritionPlan | null>(null)
  const [log,             setLog]             = useState<NutritionDailyLog | null>(null)
  const [entries,         setEntries]         = useState<FoodEntry[]>([])
  const [loading,         setLoading]         = useState(true)
  const [addMode,         setAddMode]         = useState<AddMode>('none')
  const [lastSavedLabel,  setLastSavedLabel]  = useState('')   // e.g. "Chicken Breast → Lunch"
  const [returnMode,      setReturnMode]      = useState<AddMode>('search') // where Add More goes back to
  const [selectedDate,    setSelectedDate]    = useState(() => (initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)) ? initialDate : today)
  const [recipeId,setRecipeId]=useState(()=>typeof window==='undefined' ? null : new URLSearchParams(window.location.search).get('recipe'))
  const [recipes,setRecipes]=useState<RecipeItem[]>([])
  const [recipeError,setRecipeError]=useState('')
  const [recipeLoading,setRecipeLoading]=useState(false)
  const [recipeLimit,setRecipeLimit]=useState(5)
  const [recipeOnly,setRecipeOnly]=useState(false)
  const [saveError,setSaveError]=useState('')
  const [savedOffline,setSavedOffline]=useState(false)
  const [searchQ,         setSearchQ]         = useState('')
  const [searchResults,   setSearchResults]   = useState<SearchResult[]>([])
  const [searching,       setSearching]       = useState(false)
  const [searchError,     setSearchError]     = useState('')
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [quick, setQuick] = useState({ food_name:'', calories:'', protein_g:'', carbs_g:'', fat_g:'', fiber_g:'', serving_size:'1 serving' })
  const [pendingFood,     setPendingFood]     = useState<Partial<FoodEntry> | null>(null)
  const [pendingServings, setPendingServings] = useState(1)
  // Free-text draft for the servings field so clients can type any small
  // amount (0.1, 0.25, 0.3...). The numeric state above stays the source of
  // truth for macro math; these strings just hold what's being typed and
  // resync from the number (effects below) whenever +/− or a reset changes it.
  const [pendingServingsStr, setPendingServingsStr] = useState('1')
  const [saving,          setSaving]          = useState(false)
  const [editingEntry,    setEditingEntry]    = useState<string|null>(null)
  const [editServings,    setEditServings]    = useState(1)
  const [editServingsStr, setEditServingsStr] = useState('1')
  useEffect(() => { setPendingServingsStr(String(pendingServings)) }, [pendingServings,pendingFood])
  const validPortion = /^\d*(?:\.\d{1,2})?$/.test(pendingServingsStr) && Number(pendingServingsStr)>0 && Number(pendingServingsStr)===pendingServings
  useEffect(() => { setEditServingsStr(String(editServings)) }, [editServings])
  const [savedFoods,      setSavedFoods]      = useState<SavedFood[]>([])
  // Previous day's entries grouped by meal — powers the one-tap "same as
  // yesterday" copy chips. Keyed off selectedDate, not literal yesterday.
  const [prevDayMeals,    setPrevDayMeals]    = useState<Record<string, PrevDayEntry[]>>({})
  const [copyingMeal,     setCopyingMeal]     = useState<string|null>(null)
  const [barcodeVal,      setBarcodeVal]      = useState('')
  const [barcodeLoading,  setBarcodeLoading]  = useState(false)
  const [barcodeErr,      setBarcodeErr]      = useState('')
  const [cameraOpen,      setCameraOpen]      = useState(false)
  const [cameraKey,       setCameraKey]       = useState(0)
  const videoRef = useRef<HTMLVideoElement>(null)
  const cameraStreamRef = useRef<MediaStream | null>(null)
  const scanningRef = useRef(false)
  // ZXing is the iOS Safari fallback. Keep the returned controls and a
  // session id so old callbacks cannot report a cached result into the
  // next scan after "Add More".
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null)
  const scanSessionRef = useRef(0)
  const scanStartedAtRef = useRef(0)
  const lastAcceptedBarcodeRef = useRef<{ code: string; at: number } | null>(null)
  // Photo log state (replaces old AI recognition)
  const imageInputRef     = useRef<HTMLInputElement>(null)
  const imageGalleryRef   = useRef<HTMLInputElement>(null)
  const [photoCaption,    setPhotoCaption]    = useState('')
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string|null>(null)
  const [photoStorageUrl, setPhotoStorageUrl] = useState<string|null>(null)
  const [photoUploading,  setPhotoUploading]  = useState(false)
  const [photoErr,        setPhotoErr]        = useState('')
  // Offline queue state — mirrors the workout logger's banner
  const [isOffline,       setIsOffline]       = useState(false)
  const [queuedFoodCount, setQueuedFoodCount] = useState(0)

  const coachId=clientRecord?.coach_id
  const wantRecipes=!!recipeId || addMode==='search'
  const loadedFor=useRef('')
  const pickRecipe=useCallback((item:RecipeItem)=>{
    const food=recipeFood(item)
    if (!food) return
    setAddMode('search')
    setPendingServings(1)
    setPendingFood(food)
    setSaveError('')
  },[])

  // Only the resource id travels in the URL. Read the reviewed serving values
  // from this client's coach, then use the normal meal and portion chooser.
  useEffect(()=>{
    if (!wantRecipes) { loadedFor.current='';return }
    if (!coachId || loadedFor.current===coachId) return
    let cancelled=false
    setRecipeError('')
    setRecipeLoading(true)
    void (async()=>{
      try {
        const catalog:RecipeItem[]=[]
        for(let offset=0; ;offset+=500) {
          const {data,error}=await supabase.from('content_items').select('id,title,tags,metadata')
            .eq('coach_id',coachId).eq('content_type','article').contains('tags',['recipe'])
            .order('title').order('id').range(offset,offset+499)
          if (cancelled) return
          if (error || !data) throw new Error('Could not load coach recipes. Reopen Search to retry.')
          catalog.push(...data.filter(r=>recipeFood(r)))
          if (data.length<500) break
        }
        setRecipes(catalog)
        if (recipeId) {
          const recipe=catalog.find(r=>r.id===recipeId)
          if (recipe) pickRecipe(recipe)
          else setRecipeError('This recipe is no longer available. Search for another recipe.')
        }
      } catch(err:any) {
        if (!cancelled) { setRecipes([]);setRecipeError(err.message) }
      } finally {
        if (!cancelled) {
          loadedFor.current=coachId
          setRecipeLoading(false)
          if (recipeId) {
            const url=new URL(window.location.href)
            url.searchParams.delete('recipe')
            window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash)
            setAddMode('search')
            setRecipeId(null)
          }
        }
      }
    })()
    return ()=>{cancelled=true}
  },[coachId,wantRecipes,recipeId,supabase,pickRecipe])

  const searchTerms=searchQ.toLowerCase().trim().split(/\s+/)
  const recipeMatches=recipes.filter(r=>{
    const words=[r.title,...(r.tags||[])].join(' ').toLowerCase()
    return searchTerms.every(word=>words.includes(word))
  })

  const loadData = useCallback(async () => {
    if (!clientRecord?.id) return
    setLoading(true)
    const [{ data: activePlan }, { data: dailyLog }] = await Promise.all([
      supabase.from('nutrition_plans').select('*').eq('client_id', clientRecord.id).eq('is_active', true).single(),
      supabase.from('nutrition_daily_logs').select('*').eq('client_id', clientRecord.id).eq('log_date', selectedDate).single()
    ])
    setPlan(activePlan)
    // Offline-queued entries for this date render alongside DB rows so a
    // just-logged food never silently vanishes from the list. They feed
    // the macro rings too (the totals reduce runs over `entries`).
    // photo_url in a queued payload is a raw storage path — unsignable
    // while offline — so null it for display; the row falls back to the
    // standard (non-image) branch until it syncs.
    const pendingLocal: FoodEntry[] = pendingFoodForDate(clientRecord.id, selectedDate)
      .map(q => ({ ...(q.payload as unknown as FoodEntry), id: q.client_uid, pending: true, photo_url: null }))
    if (dailyLog) {
      setLog(dailyLog)
      const { data: ents } = await supabase.from('food_entries').select('*').eq('daily_log_id', dailyLog.id).order('logged_at')
      // photo_url holds a raw storage path for new photo entries, or a
      // legacy Supabase public URL for entries saved before the security
      // migration. Either way resolveSignedMediaUrl handles it — it strips
      // the public-URL prefix if present and signs. Bucket is private so
      // getPublicUrl would 403, and a signed URL written at save time
      // would expire in an hour. One signer call per photo entry, in
      // parallel.
      const signedEnts = await Promise.all((ents || []).map(async (e: FoodEntry) => {
        if (e.source === 'photo' && e.photo_url) {
          const signed = await resolveSignedMediaUrl(supabase, 'workout-reviews', e.photo_url)
          return { ...e, photo_url: signed }
        }
        return e
      }))
      setEntries([...signedEnts, ...pendingLocal])
    } else { setLog(null); setEntries(pendingLocal) }
    const { data: prev } = await supabase.from('food_entries')
      .select('food_name,calories,protein_g,carbs_g,fat_g,fiber_g,serving_size,serving_qty,logged_at,source')
      .eq('client_id', clientRecord.id)
      .or('source.is.null,source.neq.photo')
      .order('logged_at', { ascending: false }).limit(30)
    if (prev) {
      const seen = new Set<string>()
      setSavedFoods((prev as SavedFood[])
        .filter((food) => { if (seen.has(food.food_name)) return false; seen.add(food.food_name); return true })
        .map((food) => ({
          ...food,
          // Strip "Nx " prefix baked into serving_size when it was logged (e.g. "2x 1 packet" → "1 packet")
          serving_size: food.serving_size
            ? food.serving_size.replace(/^\d+(\.\d+)?x\s+/, '')
            : food.serving_size,
          // Normalise calories/macros back to per-serving-unit values
          calories:  food.serving_qty && food.serving_qty > 0 && food.serving_qty !== 1 && food.calories  != null ? Math.round(food.calories  / food.serving_qty * 10) / 10 : food.calories,
          protein_g: food.serving_qty && food.serving_qty > 0 && food.serving_qty !== 1 && food.protein_g != null ? Math.round(food.protein_g / food.serving_qty * 10) / 10 : food.protein_g,
          carbs_g:   food.serving_qty && food.serving_qty > 0 && food.serving_qty !== 1 && food.carbs_g   != null ? Math.round(food.carbs_g   / food.serving_qty * 10) / 10 : food.carbs_g,
          fat_g:     food.serving_qty && food.serving_qty > 0 && food.serving_qty !== 1 && food.fat_g     != null ? Math.round(food.fat_g     / food.serving_qty * 10) / 10 : food.fat_g,
          fiber_g:   food.serving_qty && food.serving_qty > 0 && food.serving_qty !== 1 && food.fiber_g   != null ? Math.round(food.fiber_g   / food.serving_qty * 10) / 10 : food.fiber_g,
        }))
      )
    }
    // Previous day's entries (relative to the selected date) for the copy
    // chips. Joined through the daily log's log_date — logged_at is when
    // the entry was created, not the day it belongs to. Photo logs are
    // excluded; a photo of yesterday's lunch isn't today's lunch.
    const prevDate = (() => {
      const d = new Date(selectedDate + 'T12:00:00'); d.setDate(d.getDate() - 1)
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    })()
    const { data: prevDayEnts } = await supabase.from('food_entries')
      .select('food_name, meal_time, calories, protein_g, carbs_g, fat_g, fiber_g, serving_size, serving_qty, log:nutrition_daily_logs!inner(log_date)')
      .eq('client_id', clientRecord.id)
      .eq('log.log_date', prevDate)
      .or('source.is.null,source.neq.photo')
    const grouped: Record<string, PrevDayEntry[]> = {}
    for (const e of (prevDayEnts || []) as unknown as PrevDayEntry[]) {
      const k = e.meal_time || 'snack'
      if (!grouped[k]) grouped[k] = []
      grouped[k].push(e)
    }
    setPrevDayMeals(grouped)
    setLoading(false)
  }, [clientRecord?.id, selectedDate, supabase])

  useEffect(() => { if (clientRecord?.id) void loadData() }, [clientRecord?.id, loadData, selectedDate])
  // Stop camera on unmount
  useEffect(() => () => { stopCamera() }, [])

  // Offline queue: track navigator state, drain pending food logs on
  // reconnect. Same shape as the workout logger's effect.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const initialOnline = window.navigator.onLine !== false
    setIsOffline(!initialOnline)
    setQueuedFoodCount(pendingFoodCount())

    let flushing = false
    const tryFlush = async () => {
      if (flushing) return
      flushing = true
      try {
        const before = pendingFoodCount()
        const { flushed, remaining } = await flushFoodQueue(supabase)
        setQueuedFoodCount(remaining)
        if (flushed > 0 && before > 0) {
          toastSuccess(`Synced ${flushed} pending food log${flushed === 1 ? '' : 's'}`)
          // Reload so the synced rows come back as real DB entries
          void loadData()
        }
      } finally {
        flushing = false
      }
    }

    const handleOnline  = () => { setIsOffline(false); void tryFlush() }
    const handleOffline = () => { setIsOffline(true) }
    window.addEventListener('online',  handleOnline)
    window.addEventListener('offline', handleOffline)
    if (initialOnline) void tryFlush()

    return () => {
      window.removeEventListener('online',  handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [supabase, loadData])

  async function ensureLog() {
    if (!clientRecord) return null
    if (log && log.log_date===selectedDate) return log
    const { data: newLog, error } = await supabase.from('nutrition_daily_logs').upsert({
      client_id: clientRecord.id, coach_id: clientRecord.coach_id,
      plan_id: plan?.id || null, log_date: selectedDate,
    }, { onConflict: 'client_id,log_date' }).select().single()
    if (error) {
      if (!error.code && /fetch|network|offline/i.test(error.message)) throw error
      console.error('ensureLog error:', error.message, error.code, error.details)
      return null
    }
    setLog(newLog); return newLog
  }

  async function commitEntry(meal_time: string) {
    if (!pendingFood || saving || (pendingFood.source!=='photo' && !validPortion)) return
    if (!clientRecord) { setSaveError('Session expired. Refresh before logging.');return }
    setSaveError('')
    setSavedOffline(false)
    setSaving(true)
    let succeeded = false
    const s = pendingServings
    const isPhoto = pendingFood.source === 'photo'
    // Insert body sans daily_log_id (the queue path resolves the daily log
    // at flush time). logged_at is stamped client-side so the flush can
    // dedupe if an insert landed but the network ack was lost.
    const entryBody = {
      client_id: clientRecord.id, meal_time,
      food_name:    pendingFood.food_name || '',
      serving_size: isPhoto ? '1 photo' : `${s !== 1 ? s+'x ' : ''}${pendingFood.serving_size || '1 serving'}`,
      serving_qty:  isPhoto ? null : s,
      source:       pendingFood.source || null,
      photo_url:    pendingFood.photo_url || null,
      calories:  !isPhoto && pendingFood.calories  != null ? Math.round(pendingFood.calories  * s * 10) / 10 : null,
      protein_g: !isPhoto && pendingFood.protein_g != null ? Math.round(pendingFood.protein_g * s * 10) / 10 : null,
      carbs_g:   !isPhoto && pendingFood.carbs_g   != null ? Math.round(pendingFood.carbs_g   * s * 10) / 10 : null,
      fat_g:     !isPhoto && pendingFood.fat_g     != null ? Math.round(pendingFood.fat_g     * s * 10) / 10 : null,
      fiber_g:   !isPhoto && pendingFood.fiber_g   != null ? Math.round(pendingFood.fiber_g   * s * 10) / 10 : null,
      logged_at: new Date().toISOString(),
    }
    const markSaved = (offline=false) => {
      setSavedOffline(offline)
      succeeded = true
      const mealLabel = MEAL_LABELS.find(m => m.id === meal_time)?.label || meal_time
      setLastSavedLabel(`${pendingFood.food_name} → ${mealLabel}`)
      setReturnMode(
        addMode === 'image' ? 'image' :
        addMode === 'barcode' ? 'barcode' :
        addMode === 'quick' ? 'quick' :
        addMode === 'saved' ? 'saved' : 'search'
      )
    }
    // Offline or network interruption — park in localStorage, show
    // the entry as pending in the list, and let the 'online' flush land it.
    // Same optimistic pattern as the workout logger's logSet.
    const queueEntry = () => {
      const queued = enqueueFoodEntry({
        client_id: clientRecord.id,
        coach_id:  clientRecord.coach_id || null,
        plan_id:   plan?.id || null,
        log_date:  selectedDate,
        payload:   entryBody,
      })
      if (!pendingFoodForDate(clientRecord.id,selectedDate).some(item=>item.client_uid===queued.client_uid)) {
        setSaveError('Could not store this entry offline. Reconnect and try again.')
        return
      }
      setQueuedFoodCount(pendingFoodCount())
      // photo_url stays null in the optimistic row — it's a raw storage
      // path, unsignable offline; the real signed entry arrives post-flush
      setEntries(prev => [...prev, { ...(entryBody as unknown as FoodEntry), id: queued.client_uid, pending: true, photo_url: null }])
      markSaved(true)
      toastInfo('Saved offline — will sync when you reconnect', 4000)
    }
    try {
      // Skip the network entirely if the device is offline — queue immediately.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { queueEntry(); return }
      const currentLog = await ensureLog()
      if (!currentLog?.id) {
        setSaveError('Could not open the daily log. Refresh your session and try again.')
        return
      }
      const { data: saved, error } = await supabase.from('food_entries')
        .insert({ daily_log_id: currentLog.id, ...entryBody }).select().single()
      if (error || !saved) {
        if (error && !error.code && /fetch|network|offline/i.test(error.message)) { queueEntry();return }
        setSaveError('Could not log this food. '+(error?.message || 'Check your connection and try again.'))
        return
      }
      markSaved()
      const fresh = await supabase.from('food_entries').select('calories,protein_g,carbs_g,fat_g,fiber_g').eq('daily_log_id', currentLog.id)
      if (fresh.error || !fresh.data) toastInfo('Food logged. Could not refresh daily totals.',5000)
      else await recalcTotals(currentLog.id, fresh.data)
      await loadData()
    } catch (e) {
      console.error('commitEntry exception:', e)
      // Queue network interruptions only. If the row DID land
      // and something after the insert threw, succeeded is already true
      // (and even a lost-ack queue would be deduped on logged_at at flush).
      if (!succeeded) {
        if (navigator.onLine===false || /fetch|network|offline/i.test(String((e as Error)?.message))) queueEntry()
        else setSaveError('Could not confirm this entry. Check your food log before trying again.')
      }
    }
    finally {
      if (succeeded) {
        setPendingFood(null); setPendingServings(1); setAddMode('confirmed')
        setSearchQ(''); setSearchResults([])
        setPhotoCaption(''); setPhotoPreviewUrl(null); setPhotoStorageUrl(null)
        setQuick({ food_name:'', calories:'', protein_g:'', carbs_g:'', fat_g:'', fiber_g:'', serving_size:'1 serving' })
      }
      setSaving(false)
    }
  }

  // One-tap re-log of a whole meal from the previous day. Values are copied
  // as-is (already scaled by serving_qty when originally logged).
  async function copyMeal(mealId: string) {
    const src = prevDayMeals[mealId]
    if (!src || src.length === 0 || !clientRecord) return
    setCopyingMeal(mealId)
    const currentLog = await ensureLog()
    if (!currentLog?.id) {
      setCopyingMeal(null)
      alert('Could not start a daily log. Please refresh and try again.')
      return
    }
    const rows = src.map(e => ({
      daily_log_id: currentLog.id, client_id: clientRecord.id, meal_time: mealId,
      food_name: e.food_name, serving_size: e.serving_size, serving_qty: e.serving_qty,
      calories: e.calories, protein_g: e.protein_g, carbs_g: e.carbs_g, fat_g: e.fat_g, fiber_g: e.fiber_g,
      // 'manual' — a copied meal is a user-initiated re-log. NOT 'saved':
      // the food_entries_source_check constraint only allows manual /
      // barcode / search / template / photo, so 'saved' failed every insert.
      source: 'manual',
    }))
    const { error } = await supabase.from('food_entries').insert(rows)
    if (error) {
      setCopyingMeal(null)
      alert('Could not copy meal: ' + error.message)
      return
    }
    const fresh = await supabase.from('food_entries').select('calories,protein_g,carbs_g,fat_g,fiber_g').eq('daily_log_id', currentLog.id)
    await recalcTotals(currentLog.id, fresh.data || [])
    await loadData()
    setCopyingMeal(null)
  }

  async function removeEntry(id: string) {
    // Pending (offline-queued) entries live in localStorage, not the DB
    const target = entries.find(e => e.id === id)
    if (target?.pending) {
      removeQueuedFoodEntry(id)
      setQueuedFoodCount(pendingFoodCount())
      setEntries(prev => prev.filter(e => e.id !== id))
      return
    }
    await supabase.from('food_entries').delete().eq('id', id)
    if (log) {
      const fresh = await supabase.from('food_entries').select('calories,protein_g,carbs_g,fat_g,fiber_g').eq('daily_log_id', log.id)
      await recalcTotals(log.id, fresh.data || [])
    }
    await loadData()
  }

  async function updateEntryServings(entry: FoodEntry, newServings: number) {
    const oldQty = entry.serving_qty || 1
    const scale  = newServings / oldQty
    const updated = {
      serving_qty:  newServings,
      serving_size: `${newServings !== 1 ? newServings+'x ' : ''}${(entry.serving_size || '').replace(/^\d+(\.\d+)?x\s*/,'')}`,
      calories:  entry.calories  != null ? Math.round(entry.calories  * scale * 10) / 10 : null,
      protein_g: entry.protein_g != null ? Math.round(entry.protein_g * scale * 10) / 10 : null,
      carbs_g:   entry.carbs_g   != null ? Math.round(entry.carbs_g   * scale * 10) / 10 : null,
      fat_g:     entry.fat_g     != null ? Math.round(entry.fat_g     * scale * 10) / 10 : null,
      fiber_g:   entry.fiber_g   != null ? Math.round(entry.fiber_g   * scale * 10) / 10 : null,
    }
    const { error } = await supabase.from('food_entries').update(updated).eq('id', entry.id)
    if (error) { alert('Could not update servings: ' + error.message); return }
    setEditingEntry(null)
    if (log) {
      const fresh = await supabase.from('food_entries').select('calories,protein_g,carbs_g,fat_g,fiber_g').eq('daily_log_id', log.id)
      await recalcTotals(log.id, fresh.data || [])
    }
    await loadData()
  }

  async function recalcTotals(logId: string, ents: Array<Pick<FoodEntry, 'calories' | 'protein_g' | 'carbs_g' | 'fat_g' | 'fiber_g'>>) {
    const totals = ents.reduce((acc, e) => ({
      total_calories: acc.total_calories + (e.calories  || 0),
      total_protein:  acc.total_protein  + (e.protein_g || 0),
      total_carbs:    acc.total_carbs    + (e.carbs_g   || 0),
      total_fat:      acc.total_fat      + (e.fat_g     || 0),
      total_fiber:    acc.total_fiber    + (e.fiber_g   || 0),
    }), { total_calories:0, total_protein:0, total_carbs:0, total_fat:0, total_fiber:0 })
    const { data: updated, error } = await supabase.from('nutrition_daily_logs').update(totals).eq('id', logId).select().single()
    if (error || !updated) { toastInfo('Daily totals could not be saved. Check the food log before retrying.',5000);return }
    setLog(updated)
  }

  // ── Search ────────────────────────────────────────────────────────────────
  function handleSearchInput(val: string) {
    setSearchQ(val); setSearchError(''); setRecipeLimit(recipeOnly?20:5)
    if (searchTimer.current) clearTimeout(searchTimer.current)
    if (recipeOnly || !val.trim()) { setSearchResults([]); return }
    searchTimer.current = setTimeout(() => doSearch(val), 350)
  }

  async function doSearch(q: string) {
    setSearching(true)
    try {
      const res  = await fetch(`${FS_API}?q=${encodeURIComponent(q)}`, { headers: fsHeaders })
      const data = await res.json()
      if (data?.foods?.food) {
        const raw = data.foods.food
        setSearchResults(Array.isArray(raw) ? raw : [raw])
        setSearching(false); return
      }
      const usda = await fetch(
        `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${USDA_API_KEY}&query=${encodeURIComponent(q)}&pageSize=12&dataType=Branded,Foundation,SR%20Legacy`
      )
      const usdaData = await usda.json()
      setSearchResults((usdaData.foods || []).slice(0, 10))
    } catch { setSearchResults([]) }
    setSearching(false)
  }

  // ── USDA serving resolution ───────────────────────────────────────────────
  function getUSDAServing(food: USDAFoodSearchResult): { grams: number; label: string } | null {
    const sSize = Number(food?.servingSize)
    const sUnit = typeof food?.servingSizeUnit === 'string' ? food.servingSizeUnit.toLowerCase() : ''
    if (sSize > 0) {
      const grams = sUnit.includes('oz') ? Math.round(sSize * 28.3495 * 10) / 10 : sSize
      const label = food?.householdServingFullText?.trim() || `${sSize}${food.servingSizeUnit}`
      return { grams, label }
    }
    const portions = Array.isArray(food?.foodPortions) ? food.foodPortions
      : Array.isArray(food?.foodMeasures) ? food.foodMeasures : []
    const portion = portions.find((p) => Number(p?.gramWeight) > 0)
    if (portion) {
      const amt = Number(portion.amount || 1)
      const parts = [amt !== 1 ? amt : '', portion.modifier || portion.measureUnit?.name || portion.portionDescription].filter(Boolean)
      return { grams: Number(portion.gramWeight), label: parts.join(' ').trim() || `${Math.round(Number(portion.gramWeight))}g` }
    }
    if (food?.householdServingFullText) {
      const m = String(food.householdServingFullText).match(/\(([\d.]+)\s*g\)/i)
      if (m) return { grams: Number(m[1]), label: String(food.householdServingFullText).trim() }
    }
    return null
  }

  async function pickUSDAFood(food: USDAFoodSearchResult) {
    const nutrients = food.foodNutrients || []
    const get = (name: string) => { const n = nutrients.find((item) => item.nutrientName?.toLowerCase().includes(name)); return n?.value ?? null }
    const isBranded = food.dataType === 'Branded'
    let cal = get('energy'); let pro = get('protein'); let carb = get('carbohydrate'); let fat = get('total lipid'); let fib = get('fiber')
    const name = food.description || ''
    const cleaned = name === name.toUpperCase() ? name.toLowerCase().replace(/(^\w|,\s*\w)/g, (c:string) => c.toUpperCase()) : name
    if (isBranded) {
      const sSize = Number(food.servingSize)
      const sLabel = food.householdServingFullText?.trim() || (sSize > 0 ? `${sSize}${food.servingSizeUnit||'g'}` : '1 serving')
      setPendingFood({ food_name: cleaned, calories: cal != null ? Math.round(cal*10)/10 : null, protein_g: pro != null ? Math.round(pro*10)/10 : null, carbs_g: carb != null ? Math.round(carb*10)/10 : null, fat_g: fat != null ? Math.round(fat*10)/10 : null, fiber_g: fib != null ? Math.round(fib*10)/10 : null, serving_size: sLabel })
      return
    }
    let serving = getUSDAServing(food)
    if (!serving && food?.fdcId) {
      try {
        const det = await fetch(`https://api.nal.usda.gov/fdc/v1/food/${food.fdcId}?api_key=${USDA_API_KEY}`)
        const detFood = await det.json()
        serving = getUSDAServing(detFood)
        const dn = detFood.foodNutrients || []
        const dget = (name: string) => { const n = (dn as Array<{ nutrient?: { name?: string | null } | null; amount?: number | null }>).find((v) => v.nutrient?.name?.toLowerCase().includes(name)); return n?.amount ?? null }
        if (cal == null) cal = dget('energy'); if (pro == null) pro = dget('protein')
        if (carb == null) carb = dget('carbohydrat'); if (fat == null) fat = dget('total lipid')
        if (fib == null) fib = dget('fiber')
      } catch { serving = null }
    }
    if (!serving) { setSearchError('No serving size found for this food. Try a branded result or Quick Add.'); return }
    const scale = serving.grams / 100
    const r = (v: number | null) => v != null ? Math.round(v * scale * 10) / 10 : null
    setPendingFood({ food_name: cleaned, calories: r(cal), protein_g: r(pro), carbs_g: r(carb), fat_g: r(fat), fiber_g: r(fib), serving_size: serving.label })
  }

  // ── FatSecret food picker ─────────────────────────────────────────────────
  function pickBestFSServing(food: FatSecretFoodDetail): FatSecretServing | null {
    const raw = food.servings?.serving; if (!raw) return null
    const all = Array.isArray(raw) ? raw : [raw]
    return all.find((s) => { const amt = parseFloat(String(s.metric_serving_amount || '0')); return amt > 0 && Math.round(amt) !== 100 }) || all[0]
  }

  function pickFSFood(food: FatSecretFoodDetail | FatSecretSearchFood) {
    const serving = pickBestFSServing(food); if (!serving) return
    const r = (v: string | number | null | undefined) => v != null ? Math.round(parseFloat(String(v)) * 10) / 10 : null
    setPendingFood({ food_name: food.food_name, calories: r(serving.calories), protein_g: r(serving.protein), carbs_g: r(serving.carbohydrate), fat_g: r(serving.fat), fiber_g: r(serving.fiber), serving_size: serving.serving_description || '1 serving' })
  }

  function parseFSDescription(desc: string) {
    if (!desc) return { cal: null, pro: null, servingLabel: '1 serving' }
    const calM = desc.match(/(\d+\.?\d*)\s*Calorie/); const proM = desc.match(/(\d+\.?\d*)g\s*Protein/); const perM = desc.match(/^Per ([^:]+):/)
    return { cal: calM ? parseFloat(calM[1]) : null, pro: proM ? parseFloat(proM[1]) : null, servingLabel: perM ? perM[1] : '1 serving' }
  }

  // ── Barcode lookup ────────────────────────────────────────────────────────
  async function lookupBarcode(code: string) {
    setBarcodeLoading(true); setBarcodeErr('')
    try {
      const fsRes  = await fetch(`${FS_API}?barcode=${encodeURIComponent(code)}`, { headers: fsHeaders })
      const fsData = await fsRes.json()
      const foodId = fsData?.food_id?.value || fsData?.food_id
      if (foodId) {
        const detRes  = await fetch(`${FS_API}?food_id=${foodId}`, { headers: fsHeaders })
        const detData = await detRes.json()
        const food = detData?.food
        if (food) { pickFSFood(food); setBarcodeVal(''); setBarcodeLoading(false); return }
      }
      const offRes  = await fetch(`https://world.openfoodfacts.org/api/v0/product/${code}.json`)
      const offData = await offRes.json()
      if (offData?.status === 1) {
        const p = offData.product; const n = p.nutriments || {}
        const r = (v: string | number | null | undefined) => v != null ? Math.round(parseFloat(String(v)) * 10) / 10 : null
        if (!p.serving_size && n['energy-kcal_serving'] == null) {
          setBarcodeErr('Product found but serving info is missing. Try search or Quick Add.')
        } else {
          setPendingFood({ food_name: p.product_name || 'Unknown product', calories: r(n['energy-kcal_serving']), protein_g: r(n.proteins_serving), carbs_g: r(n.carbohydrates_serving), fat_g: r(n.fat_serving), fiber_g: r(n.fiber_serving), serving_size: p.serving_size || '1 serving' })
          setBarcodeVal('')
        }
      } else { setBarcodeErr('Product not found. Try searching by name or Quick Add.') }
    } catch { setBarcodeErr('Lookup failed. Try Quick Add instead.') }
    setBarcodeLoading(false)
  }

  // ── Photo log — upload to storage, then go to meal picker ─────────────────
  async function handlePhotoFile(file: File) {
    if (!clientRecord) return
    setPhotoErr(''); setPhotoUploading(true)
    const localUrl = URL.createObjectURL(file)
    setPhotoPreviewUrl(localUrl)
    try {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `food-photos/${clientRecord.id}/${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('workout-reviews').upload(path, file, { upsert: false })
      if (upErr) throw new Error(upErr.message)
      // Store the raw storage path — not a URL. The bucket is private,
      // so any URL we generate here would either expire (signed) or
      // 403 (public). photo_url in food_entries holds the path; loadData
      // signs it on read. Preview in the meal picker uses the local
      // object URL via photoPreviewUrl instead of this value.
      setPhotoStorageUrl(path)
    } catch (e) {
      setPhotoErr('Upload failed — try again.')
      setPhotoPreviewUrl(null)
      console.error('Photo upload error:', e)
    }
    setPhotoUploading(false)
  }

  function confirmPhoto(storageUrl: string) {
    setPendingFood({
      food_name:   photoCaption.trim() || 'Photo Log',
      serving_size:'1 photo',
      calories:    null,
      protein_g:   null,
      carbs_g:     null,
      fat_g:       null,
      fiber_g:     null,
      source:      'photo',
      photo_url:   storageUrl,
    })
  }

  // ── Derived state ─────────────────────────────────────────────────────────
  const totals = entries.reduce((acc, e) => ({
    calories: acc.calories + (e.calories || 0),
    protein:  acc.protein  + (e.protein_g || 0),
    carbs:    acc.carbs    + (e.carbs_g   || 0),
    fat:      acc.fat      + (e.fat_g     || 0),
    fiber:    acc.fiber    + (e.fiber_g   || 0),
  }), { calories:0, protein:0, carbs:0, fat:0, fiber:0 })
  const pct = (val: number, target: number) => target > 0 ? Math.min(100, Math.round((val/target)*100)) : 0
  const macros = [
    // Bare number for calories — "kcal" doesn't fit the 5-across cards.
    { label:'Cals',    val:Math.round(totals.calories), target:plan?.calories_target, unit:'',  color:'#c8f545' },
    { label:'Protein', val:Math.round(totals.protein),  target:plan?.protein_g,       unit:'g', color:'#60a5fa' },
    { label:'Carbs',   val:Math.round(totals.carbs),    target:plan?.carbs_g,         unit:'g', color:'#f5a623' },
    { label:'Fat',     val:Math.round(totals.fat),      target:plan?.fat_g,           unit:'g', color:'#f472b6' },
    { label:'Fiber',   val:Math.round(totals.fiber),    target:plan?.fiber_g,         unit:'g', color:'#22c55e' },
  ]
  const byMeal: Record<string, FoodEntry[]> = {}
  for (const e of entries) { const k = e.meal_time||'snack'; if (!byMeal[k]) byMeal[k]=[]; byMeal[k].push(e) }
  const mealOrder = MEAL_LABELS.map(m => m.id)
  const usedMeals = [...new Set([...mealOrder.filter(m=>byMeal[m]),...Object.keys(byMeal).filter(m=>!mealOrder.includes(m))])]
  const inp = { width:'100%', background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:9, padding:'9px 12px', color:t.text, fontSize:14, fontFamily:"'DM Sans',sans-serif", outline:'none' } as const
  const macroRow = { display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(72px,1fr))', gap:6 } as const

  if (!clientRecord) return null

  // 📷 Camera barcode scanner ───────────────────────────────────────────────
  function wait(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  async function waitForFreshVideoFrame(video: HTMLVideoElement) {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0) {
      await new Promise<void>((resolve) => {
        const done = () => { video.removeEventListener('loadeddata', done); resolve() }
        video.addEventListener('loadeddata', done, { once: true })
      })
    }
    const frameCallback = (video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback
    if (frameCallback) await new Promise<void>(resolve => frameCallback.call(video, () => resolve()))
    else await wait(350)
  }

  function shouldAcceptBarcode(code: string, sessionId: number) {
    if (!scanningRef.current || scanSessionRef.current !== sessionId) return false
    // Persistent dup window: same code seen within 5 seconds of last accept is
    // rejected, even if it spans multiple scan sessions. iOS Safari is the
    // reason this exists — reopening the camera replays a cached video frame,
    // so zxing fires its callback with the previous barcode before any fresh
    // pixels arrive. Cross-session window catches that.
    const lastAccepted = lastAcceptedBarcodeRef.current
    if (lastAccepted?.code === code && Date.now() - lastAccepted.at < 5000) return false
    lastAcceptedBarcodeRef.current = { code, at: Date.now() }
    return true
  }

  async function startCamera() {
    setBarcodeErr('')
    stopCamera()
    const sessionId = scanSessionRef.current + 1
    scanSessionRef.current = sessionId
    setCameraKey(key => key + 1)
    setCameraOpen(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
      })
      cameraStreamRef.current = stream
      if (videoRef.current) {
        videoRef.current.pause()
        videoRef.current.srcObject = null
        videoRef.current.srcObject = stream
        await videoRef.current.play()
        await waitForFreshVideoFrame(videoRef.current)
      }
      scanningRef.current = true
      scanStartedAtRef.current = Date.now()

      // @ts-expect-error BarcodeDetector not in TS lib
      if (typeof BarcodeDetector !== 'undefined') {
        // Native — Android Chrome / desktop
        scanFrame(sessionId)
      } else {
        // Fallback — dynamically load @zxing/browser for iOS Safari + Firefox.
        // The callback's third arg gives us controls without an await race —
        // crucial because the callback can fire synchronously before the
        // decodeFromVideoElement promise resolves, and we need to be able to
        // stop the reader from inside the callback itself.
        try {
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          const reader = new BrowserMultiFormatReader()
          if (videoRef.current) {
            reader.decodeFromVideoElement(videoRef.current, (result, _err, controls) => {
              if (controls) zxingControlsRef.current = controls
              if (result && shouldAcceptBarcode(result.getText(), sessionId)) {
                const code = result.getText()
                stopCamera()
                void lookupBarcode(code)
              }
              // err is normal when no barcode in frame — ignore
            }).catch(() => { /* startup race — stopCamera already ran */ })
          }
        } catch {
          setBarcodeErr('Camera scan unavailable on this browser. Enter the barcode number manually below.')
          stopCamera()
        }
      }
    } catch {
      setBarcodeErr('Camera access denied. Enter the barcode number manually.')
      setCameraOpen(false)
    }
  }

  function stopCamera() {
    scanningRef.current = false
    scanSessionRef.current += 1
    if (zxingControlsRef.current) {
      try { zxingControlsRef.current.stop() } catch { /* ignore */ }
      zxingControlsRef.current = null
    }
    cameraStreamRef.current?.getTracks().forEach(t => t.stop())
    cameraStreamRef.current = null
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.srcObject = null
      videoRef.current.removeAttribute('src')
      try { videoRef.current.load() } catch { /* ignore */ }
    }
    setCameraOpen(false)
  }

  async function scanFrame(sessionId: number) {
    if (!scanningRef.current || scanSessionRef.current !== sessionId || !videoRef.current) return
    try {
      // @ts-expect-error BarcodeDetector is not in TS lib yet
      if (typeof BarcodeDetector !== 'undefined') {
        // @ts-expect-error
        const detector = new BarcodeDetector({ formats: ['ean_13','ean_8','upc_a','upc_e','code_128','code_39','qr_code'] })
        const barcodes = await detector.detect(videoRef.current)
        if (barcodes.length > 0) {
          const code = barcodes[0].rawValue
          if (!shouldAcceptBarcode(code, sessionId)) {
            if (scanningRef.current && scanSessionRef.current === sessionId) setTimeout(() => requestAnimationFrame(() => scanFrame(sessionId)), 400)
            return
          }
          stopCamera()
          await lookupBarcode(code)
          return
        }
      }
    } catch { /* continue scanning */ }
    // 400ms throttle — fast enough to feel instant, not hammering at 60fps
    if (scanningRef.current && scanSessionRef.current === sessionId) setTimeout(() => requestAnimationFrame(() => scanFrame(sessionId)), 400)
  }

  function resetAdd() {
    stopCamera()
    setRecipeOnly(false);setRecipeLimit(5);setSaveError('')
    setAddMode('none'); setSearchQ(''); setSearchResults([]); setSearchError('')
    setBarcodeVal(''); setBarcodeErr('')
    setPhotoCaption(''); setPhotoPreviewUrl(null); setPhotoStorageUrl(null); setPhotoErr('')
    setLastSavedLabel('')
  }

  return (
    <div style={{ paddingBottom:80 }}>
      {/* Date bar */}
      <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:18 }}>
        <input type="date" value={selectedDate} disabled={saving} onChange={e=>{if (e.target.value) setSelectedDate(e.target.value)}}
          style={{ background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:9, padding:'7px 12px', color:t.text, fontSize:13, fontFamily:"'DM Sans',sans-serif" }}/>
        {selectedDate !== today && <button onClick={()=>setSelectedDate(today)} style={{ background:'none', border:`1px solid ${t.border}`, borderRadius:8, padding:'6px 12px', fontSize:12, color:t.textDim, cursor:'pointer' }}>Today</button>}
        {plan && <span style={{ fontSize:12, color:t.teal, marginLeft:'auto' }}>📋 {plan.name}</span>}
      </div>

      {/* Offline / pending-sync banner — mirrors the workout logger's */}
      {(isOffline || queuedFoodCount > 0) && (
        <div style={{ background:isOffline ? alpha(t.orange, 13) : alpha(t.teal, 13), border:`1px solid ${isOffline ? alpha(t.orange, 25) : alpha(t.teal, 25)}`, borderRadius:10, padding:'8px 12px', display:'flex', alignItems:'center', gap:10, fontSize:12, marginBottom:14 }}>
          <span style={{ fontSize:14 }}>{isOffline ? '📡' : '⏳'}</span>
          <span style={{ flex:1, color:isOffline ? t.orange : t.teal, fontWeight:700 }}>
            {isOffline
              ? (queuedFoodCount > 0 ? `Offline · ${queuedFoodCount} food${queuedFoodCount === 1 ? '' : 's'} saved locally` : 'Offline — foods you log will sync when you reconnect')
              : `Syncing ${queuedFoodCount} pending food log${queuedFoodCount === 1 ? '' : 's'}…`}
          </span>
        </div>
      )}

      {loading ? <div style={{ padding:'40px 0', textAlign:'center', color:t.textMuted }}>Loading...</div> : (<>

        {!plan && (
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:14, padding:'16px 18px', marginBottom:16, textAlign:'center' }}>
            <div style={{ fontSize:26, marginBottom:6 }}>🥗</div>
            <p style={{ fontSize:13, fontWeight:700, color:t.textDim }}>No active nutrition plan yet</p>
            <p style={{ fontSize:12, color:t.textMuted, marginTop:4 }}>Your coach will assign your targets. You can still log food below!</p>
          </div>
        )}
        {plan?.notes && (
          <div style={{ background:'#1a1a0a', border:'1px solid #3a3a1a', borderRadius:12, padding:'10px 14px', marginBottom:14, display:'flex', gap:8 }}>
            <span style={{ fontSize:15 }}>📌</span><p style={{ fontSize:13, color:t.orange, lineHeight:1.5 }}>{plan.notes}</p>
          </div>
        )}

        {/* Macro rings — 5 compact cards in one row: cals, P, C, F, fiber.
            (Replaced the old 2x2 grid of larger cards + separate fiber bar.) */}
        {clientRecord?.show_macros !== false && (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(5,1fr)', gap:6, marginBottom:20 }}>
          {macros.map(m => {
            const p = pct(m.val, m.target ?? 0); const r=16, circ=2*Math.PI*r
            return (
              <div key={m.label} style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:12, padding:'10px 4px', textAlign:'center', minWidth:0 }}>
                <svg width="44" height="44" style={{ display:'block', margin:'0 auto 5px' }}>
                  <circle cx="22" cy="22" r={r} fill="none" stroke={t.surfaceHigh} strokeWidth="3.5"/>
                  <circle cx="22" cy="22" r={r} fill="none" stroke={m.color} strokeWidth="3.5" strokeDasharray={circ} strokeDashoffset={circ-circ*p/100} strokeLinecap="round" transform="rotate(-90 22 22)" style={{ transition:'stroke-dashoffset 0.5s ease' }}/>
                  <text x="22" y="26" textAnchor="middle" fontSize="9" fontWeight="700" fill={m.color}>{p}%</text>
                </svg>
                <div style={{ fontSize:13, fontWeight:800 }}>{m.val}<span style={{ fontSize:9, color:t.textMuted, fontWeight:400 }}>{m.unit}</span></div>
                {m.target ? <div style={{ fontSize:9, color:t.textMuted }}>/{m.target}{m.unit}</div> : <div style={{ fontSize:9, color:t.textMuted }}>&mdash;</div>}
                <div style={{ fontSize:9, color:t.textMuted, marginTop:2 }}>{m.label}</div>
              </div>
            )
          })}
        </div>
        )}

        {/* Add food buttons */}
        {recipeId && <p role="status" style={{color:t.teal}}>Opening recipe…</p>}
        {addMode === 'none' && !pendingFood && !recipeId && (
          <div style={{ marginBottom:20 }}>
            <div style={{ fontSize:13, fontWeight:800, color:t.textDim, marginBottom:10 }}>Add food to {selectedDate===today?'Today':selectedDate}</div>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8, marginBottom:8 }}>
              {([
                {mode:'search' as AddMode, icon:'🔍', label:'Search'},
                {mode:'quick'  as AddMode, icon:'➕',  label:'Quick Add'},
                {mode:'saved'  as AddMode, icon:'🕑', label:'Recent'},
              ]).map(({mode,icon,label})=>(
                <button key={mode} onClick={()=>setAddMode(mode)} style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:14, padding:'14px 8px', cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:6 }}>
                  <span style={{ fontSize:22 }}>{icon}</span>
                  <span style={{ fontSize:11, fontWeight:700, color:t.textDim }}>{label}</span>
                </button>
              ))}
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8 }}>
              <button onClick={()=>{setRecipeOnly(true);setRecipeLimit(20);setAddMode('search')}}
                style={{background:t.surface,border:'1px solid '+alpha(t.teal,50),borderRadius:14,padding:'14px 8px',cursor:'pointer',display:'grid',gap:5,justifyItems:'center'}}>
                <span style={{fontSize:22}}>🥗</span>
                <span style={{fontSize:11,fontWeight:700,color:t.teal}}>Recipes</span>
              </button>
              {([
                {mode:'barcode' as AddMode, icon:'🔢', label:'Barcode'},
                {mode:'image'   as AddMode, icon:'📸', label:'Photo'},
              ]).map(({mode,icon,label})=>(
                <button key={mode} onClick={()=>setAddMode(mode)} style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:14, padding:'14px 8px', cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:6 }}>
                  <span style={{ fontSize:22 }}>{icon}</span>
                  <span style={{ fontSize:11, fontWeight:700, color:t.textDim }}>{label}</span>
                </button>
              ))}
            </div>
            {/* One-tap whole-meal copy from the previous day */}
            {Object.keys(prevDayMeals).length > 0 && (
              <div style={{ marginTop:10 }}>
                <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:6 }}>Same as yesterday?</div>
                <div style={{ display:'flex', gap:6, flexWrap:'wrap' as const }}>
                  {MEAL_LABELS.filter(m => prevDayMeals[m.id]?.length).map(m => (
                    <button key={m.id} onClick={()=>{ void copyMeal(m.id) }} disabled={copyingMeal !== null}
                      style={{ background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:999, padding:'6px 12px', fontSize:11, fontWeight:700, color:t.textDim, cursor:copyingMeal?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:copyingMeal && copyingMeal!==m.id ? 0.5 : 1 }}>
                      {copyingMeal === m.id ? 'Copying...' : `${m.icon} ${m.label} (${prevDayMeals[m.id].length})`}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* SEARCH MODE */}
        {addMode==='search' && !pendingFood && (
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:16, padding:16, marginBottom:16 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <span style={{ fontSize:15, fontWeight:800 }}>{recipeOnly?'🥗 Coach recipes':'🔍 Search foods & recipes'}</span>
              <button onClick={resetAdd} style={{ marginLeft:'auto', background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:20 }}>x</button>
            </div>
            <input value={searchQ} onChange={e=>handleSearchInput(e.target.value)} placeholder={recipeOnly?'Search recipes or tags…':'Search foods or coach recipes…'} autoFocus style={{ ...inp, marginBottom:10 }}/>
            {recipeError && <div role="alert" style={{color:t.orange,fontSize:13,paddingBlock:8}}>{recipeError}</div>}
            {recipeLoading && <div style={{color:t.textDim,fontSize:13,paddingBlock:8}}>Loading recipes…</div>}
            {!recipeLoading && !recipeError && recipeOnly && !recipeMatches.length && (
              <div style={{color:t.textDim,fontSize:13,paddingBlock:8}}>{searchQ?'No matching recipes.':'Your coach hasn’t added any recipes yet.'}</div>
            )}
            {recipeMatches.length>0 && !recipeError && <div style={{marginBottom:12}}>
              <div style={{fontSize:12,fontWeight:800,color:t.teal,marginBottom:8}}>Coach recipes · {recipeMatches.length}</div>
              {recipeMatches.slice(0,recipeLimit).map(recipe=>{
                const food=recipeFood(recipe)!
                return <button key={recipe.id} onClick={()=>pickRecipe(recipe)} style={{display:'block',width:'100%',textAlign:'left',cursor:'pointer',borderRadius:10,border:'1px solid '+alpha(t.teal,36),background:alpha(t.teal,7),padding:12,marginBottom:6,color:t.text}}>
                  <strong style={{fontSize:14}}>{recipe.title}</strong>
                  <div style={{fontSize:12,color:t.textDim,lineHeight:1.6,marginTop:4}}>{food.serving_size}{clientRecord?.show_macros!==false && ' · '+recipeSummary(food)}</div>
                </button>
              })}
              {recipeMatches.length>recipeLimit && <button onClick={()=>setRecipeLimit(n=>n+20)} style={{background:'none',border:0,padding:8,color:t.teal,cursor:'pointer'}}>More recipes</button>}
            </div>}
            {!recipeOnly && <>
            {searching && <div style={{ fontSize:12, color:t.textMuted, textAlign:'center' as const, padding:'8px 0' }}>Searching...</div>}
            {searchError && <div style={{ fontSize:12, color:t.orange, marginBottom:8 }}>{searchError}</div>}
            {searchResults.map((food) => {
              if (isFatSecretFood(food)) {
                const { cal, pro, servingLabel } = parseFSDescription(food.food_description || '')
                return (
                  <button key={food.food_id} onClick={async () => {
                    try {
                      const res  = await fetch(`${FS_API}?food_id=${food.food_id}`, { headers: fsHeaders })
                      const data = await res.json()
                      pickFSFood(data?.food || food)
                    } catch { pickFSFood(food) }
                  }} style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, padding:'10px 12px', marginBottom:6, cursor:'pointer', textAlign:'left' as const, fontFamily:"'DM Sans',sans-serif", display:'block' }}>
                    <div style={{ fontSize:13, fontWeight:700, marginBottom:2 }}>{food.food_name}</div>
                    <div style={{ fontSize:11, color:t.textMuted }}>{cal != null ? Math.round(cal)+' kcal' : '—'} · {pro != null ? pro+'g protein' : '—'} · per {servingLabel}</div>
                  </button>
                )
              } else {
                const n = food.foodNutrients || []
                const cal = n.find((x: USDANutrient) => x.nutrientName?.toLowerCase().includes('energy'))?.value
                const pro = n.find((x: USDANutrient) => x.nutrientName?.toLowerCase().includes('protein'))?.value
                const serving = getUSDAServing(food)
                return (
                  <button key={food.fdcId} onClick={()=>pickUSDAFood(food)} style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, padding:'10px 12px', marginBottom:6, cursor:'pointer', textAlign:'left' as const, fontFamily:"'DM Sans',sans-serif", display:'block' }}>
                    <div style={{ fontSize:13, fontWeight:700, marginBottom:2 }}>{food.description}</div>
                    <div style={{ fontSize:11, color:t.textMuted }}>{cal ? Math.round(cal)+' kcal' : '—'} · {pro ? Math.round(pro)+'g protein' : '—'} · {serving ? `per ${serving.label}` : 'tap to check serving'}</div>
                  </button>
                )
              }
            })}
            {!recipeLoading && !searching && searchQ.length>1 && searchResults.length===0 && !recipeMatches.length && <div style={{ fontSize:12, color:t.textMuted, textAlign:'center', padding:'8px 0' }}>No results — try Quick Add</div>}
            </>}
          </div>
        )}

        {/* QUICK ADD MODE */}
        {addMode==='quick' && !pendingFood && (
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:16, padding:16, marginBottom:16 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <span style={{ fontSize:15, fontWeight:800 }}>➕ Quick Add</span>
              <button onClick={resetAdd} style={{ marginLeft:'auto', background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:20 }}>x</button>
            </div>
            <input value={quick.food_name} onChange={e=>setQuick(p=>({...p,food_name:e.target.value}))} placeholder="Food name..." autoFocus style={{ ...inp, marginBottom:8 }}/>
            <div style={{ ...macroRow, marginBottom:8 }}>
              {([{f:'calories',p:'kcal',l:'Calories'},{f:'protein_g',p:'g',l:'Protein'},{f:'carbs_g',p:'g',l:'Carbs'},{f:'fat_g',p:'g',l:'Fat'},{f:'fiber_g',p:'g',l:'Fiber'}] as const).map(field=>(
                <div key={field.f}>
                  <div style={{ fontSize:10, color:t.textMuted, marginBottom:3 }}>{field.l}</div>
                  <input type="number" inputMode="decimal" enterKeyHint="done" placeholder={field.p} value={quick[field.f]} onChange={e=>setQuick(p=>({...p,[field.f]:e.target.value}))} style={{ ...inp, padding:'8px', textAlign:'center', fontSize:14 }}/>
                </div>
              ))}
            </div>
            <input value={quick.serving_size} onChange={e=>setQuick(p=>({...p,serving_size:e.target.value}))} placeholder="Serving size (e.g. 1 cup, 100g)" style={{ ...inp, marginBottom:10 }}/>
            <button onClick={()=>{ if(!quick.food_name) return; setPendingFood({ food_name:quick.food_name, calories:parseFloat(quick.calories)||null, protein_g:parseFloat(quick.protein_g)||null, carbs_g:parseFloat(quick.carbs_g)||null, fat_g:parseFloat(quick.fat_g)||null, fiber_g:parseFloat(quick.fiber_g)||null, serving_size:quick.serving_size }) }}
              disabled={!quick.food_name} style={{ width:'100%', background:t.teal, border:'none', borderRadius:10, padding:'11px', fontSize:14, fontWeight:800, color:'#0f0f0f', cursor:'pointer', opacity:quick.food_name?1:0.5 }}>
              Next: Choose Meal →
            </button>
          </div>
        )}

        {/* BARCODE MODE */}
        {addMode==='barcode' && !pendingFood && (
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:16, padding:16, marginBottom:16 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <span style={{ fontSize:15, fontWeight:800 }}>🔢 Barcode Scanner</span>
              <button onClick={()=>{ stopCamera(); resetAdd(); setBarcodeVal(''); setBarcodeErr('') }} style={{ marginLeft:'auto', background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:20 }}>✕</button>
            </div>

            {/* Camera viewfinder */}
            {cameraOpen && (
              <div style={{ position:'relative', marginBottom:12, borderRadius:12, overflow:'hidden', background:'#000', aspectRatio:'16/9' }}>
                <video key={cameraKey} ref={videoRef} autoPlay playsInline muted
                  style={{ width:'100%', height:'100%', objectFit:'cover', display:'block' }} />
                {/* Scan line overlay */}
                <div style={{ position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', pointerEvents:'none' }}>
                  <div style={{ width:'70%', height:2, background:t.teal, boxShadow:`0 0 8px ${t.teal}`, borderRadius:2, opacity:0.8 }} />
                </div>
                <div style={{ position:'absolute', bottom:10, left:0, right:0, textAlign:'center', fontSize:11, color:'rgba(255,255,255,0.7)', fontWeight:600 }}>
                  Point camera at barcode
                </div>
                <button onClick={stopCamera}
                  style={{ position:'absolute', top:10, right:10, background:'rgba(0,0,0,0.6)', border:'1px solid rgba(255,255,255,0.2)', borderRadius:8, padding:'5px 12px', fontSize:12, fontWeight:700, color:'#fff', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                  Cancel
                </button>
              </div>
            )}

            {/* Scan button + manual entry */}
            {!cameraOpen && (
              <button onClick={startCamera}
                style={{ width:'100%', background:t.teal, border:'none', borderRadius:10, padding:'12px', fontSize:14, fontWeight:800, color:'#0f0f0f', cursor:'pointer', fontFamily:"'DM Sans',sans-serif", marginBottom:12 }}>
                📷 Scan Barcode
              </button>
            )}

            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
              <div style={{ flex:1, height:1, background:t.border }} />
              <span style={{ fontSize:11, color:t.textMuted, fontWeight:600 }}>or enter manually</span>
              <div style={{ flex:1, height:1, background:t.border }} />
            </div>

            <div style={{ display:'flex', gap:8 }}>
              <input value={barcodeVal} onChange={e=>setBarcodeVal(e.target.value.replace(/\D/g,''))}
                placeholder="Enter barcode number..." inputMode="numeric"
                onKeyDown={e=>{ if(e.key==='Enter' && barcodeVal.length>5) lookupBarcode(barcodeVal) }}
                style={{ ...inp, flex:1 }}/>
              <button onClick={()=>{ if(barcodeVal.length>5) lookupBarcode(barcodeVal) }}
                disabled={barcodeVal.length<6||barcodeLoading}
                style={{ background:t.teal, border:'none', borderRadius:9, padding:'9px 16px', fontSize:13, fontWeight:700, color:'#0f0f0f', cursor:'pointer', whiteSpace:'nowrap' as const, opacity:barcodeVal.length<6?0.5:1 }}>
                {barcodeLoading ? '...' : 'Look Up'}
              </button>
            </div>

            {barcodeErr && (
              <div style={{ marginTop:8 }}>
                <div style={{ fontSize:12, color:t.orange, marginBottom:6 }}>{barcodeErr}</div>
                <button onClick={()=>{ setBarcodeErr(''); setAddMode('quick') }}
                  style={{ fontSize:12, fontWeight:700, color:t.teal, background:'#00c9b115', border:'1px solid '+t.teal+'40', borderRadius:8, padding:'6px 14px', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                  → Try Quick Add
                </button>
              </div>
            )}
            {barcodeLoading && <div style={{ fontSize:12, color:t.textMuted, textAlign:'center' as const, padding:'10px 0' }}>Looking up product...</div>}
          </div>
        )}

        {/* PHOTO LOG MODE — upload photo, optional caption, then meal picker */}
        {addMode==='image' && !pendingFood && (
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:16, padding:16, marginBottom:16 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <span style={{ fontSize:15, fontWeight:800 }}>📸 Photo Log</span>
              <button onClick={resetAdd} style={{ marginLeft:'auto', background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:20 }}>x</button>
            </div>
            {/* Two hidden file inputs — one for camera, one for gallery */}
            <input ref={imageInputRef} type="file" accept="image/*" capture="environment" style={{ display:'none' }}
              onChange={e=>{ const f = e.target.files?.[0]; if(f) handlePhotoFile(f) }}/>
            <input ref={imageGalleryRef} type="file" accept="image/*" style={{ display:'none' }}
              onChange={e=>{ const f = e.target.files?.[0]; if(f) handlePhotoFile(f) }}/>

            {/* No photo yet — show camera + gallery buttons */}
            {!photoPreviewUrl && !photoUploading && (
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:8 }}>
                <button onClick={()=>imageInputRef.current?.click()}
                  style={{ background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:12, padding:'18px 8px', fontSize:13, fontWeight:700, color:t.text, cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:6 }}>
                  <span style={{ fontSize:24 }}>📷</span>
                  <span style={{ fontSize:11, color:t.textDim }}>Take Photo</span>
                </button>
                <button onClick={()=>imageGalleryRef.current?.click()}
                  style={{ background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:12, padding:'18px 8px', fontSize:13, fontWeight:700, color:t.text, cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:6 }}>
                  <span style={{ fontSize:24 }}>🖼️</span>
                  <span style={{ fontSize:11, color:t.textDim }}>Choose Photo</span>
                </button>
              </div>
            )}

            {/* Uploading -- indeterminate progress so a slow connection doesn't look frozen */}
            {photoUploading && (
              <div style={{ textAlign:'center', padding:'18px 0' }}>
                <div style={{ color:t.textMuted, fontSize:13, marginBottom:10 }}>Uploading photo...</div>
                <div style={{ width:'100%', height:4, background:t.surfaceHigh, borderRadius:2, overflow:'hidden', position:'relative' as const }}>
                  <div style={{ position:'absolute' as const, top:0, left:0, height:'100%', width:'40%', background:t.teal, borderRadius:2, animation:'srgUploadSlide 1.2s ease-in-out infinite' }} />
                </div>
                <style>{`@keyframes srgUploadSlide{0%{transform:translateX(-100%)}50%{transform:translateX(150%)}100%{transform:translateX(-100%)}}`}</style>
              </div>
            )}

            {/* Photo preview + caption + confirm */}
            {photoPreviewUrl && !photoUploading && (
              <>
                <img src={photoPreviewUrl} alt="Food photo preview"
                  style={{ width:'100%', borderRadius:10, marginBottom:12, maxHeight:260, objectFit:'cover', display:'block' }}/>
                <input value={photoCaption} onChange={e=>setPhotoCaption(e.target.value)}
                  placeholder="What did you eat? (optional caption)"
                  style={{ ...inp, marginBottom:10 }}/>
                {photoErr && <div style={{ fontSize:12, color:t.orange, marginBottom:8 }}>{photoErr}</div>}
                <div style={{ display:'flex', gap:8 }}>
                  <button onClick={()=>{ setPhotoPreviewUrl(null); setPhotoStorageUrl(null); setPhotoCaption(''); setPhotoErr('') }}
                    style={{ flex:1, background:'none', border:`1px solid ${t.border}`, borderRadius:10, padding:'10px', fontSize:13, color:t.textMuted, cursor:'pointer' }}>
                    Retake
                  </button>
                  <button onClick={()=>{ if(photoStorageUrl) confirmPhoto(photoStorageUrl) }} disabled={!photoStorageUrl}
                    style={{ flex:2, background:photoStorageUrl?t.teal:'#333', border:'none', borderRadius:10, padding:'10px', fontSize:13, fontWeight:800, color:'#0f0f0f', cursor:photoStorageUrl?'pointer':'not-allowed' }}>
                    {photoStorageUrl ? 'Next: Choose Meal →' : 'Uploading...'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* CONFIRMED STATE — logged successfully, Add More or Done */}
        {addMode==='confirmed' && !pendingFood && (
          <div style={{ background:t.surface, border:`1px solid ${t.teal}40`, borderRadius:16, padding:16, marginBottom:16 }}>
            <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:16 }}>
              <div style={{ width:32, height:32, borderRadius:'50%', background:t.teal+'20', border:`1px solid ${t.teal}40`, display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, flexShrink:0 }}>✓</div>
              <div>
                <div style={{ fontSize:13, fontWeight:800, color:t.teal }}>{savedOffline?'Saved offline · Sync pending':'Logged!'}</div>
                <div style={{ fontSize:12, color:t.textMuted }}>{lastSavedLabel}</div>
              </div>
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button
                onClick={()=>{
                  // Clear per-mode state before reopening so we don't
                  // show stale values (barcode input prefilled with the
                  // last scanned code, an old search query, etc.).
                  setBarcodeVal(''); setBarcodeErr('')
                  setSearchQ(''); setSearchResults([]); setSearchError('')
                  setAddMode(returnMode)
                }}
                style={{ flex:1, background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:10, padding:'11px', fontSize:13, fontWeight:700, color:t.text, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                + Add More
              </button>
              <button
                onClick={resetAdd}
                style={{ flex:1, background:`linear-gradient(135deg,${t.teal},${alpha(t.teal,80)})`, border:'none', borderRadius:10, padding:'11px', fontSize:13, fontWeight:800, color:'#0f0f0f', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                Done
              </button>
            </div>
          </div>
        )}

        {/* SAVED FOODS MODE */}
        {addMode==='saved' && !pendingFood && (
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:16, padding:16, marginBottom:16 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <span style={{ fontSize:15, fontWeight:800 }}>🕑 Recent Foods</span>
              <button onClick={resetAdd} style={{ marginLeft:'auto', background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:20 }}>x</button>
            </div>
            {savedFoods.length === 0 && <div style={{ fontSize:13, color:t.textMuted, textAlign:'center', padding:'20px 0' }}>Foods you log will appear here for quick re-adding.</div>}
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8 }}>
              {savedFoods.map((f) => (
                <button key={f.food_name} onClick={()=>{ setPendingServings(1); setPendingFood({ food_name:f.food_name, calories:f.calories, protein_g:f.protein_g, carbs_g:f.carbs_g, fat_g:f.fat_g, fiber_g:f.fiber_g, serving_size:f.serving_size }) }}
                  style={{ background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:10, padding:'10px 8px', cursor:'pointer', textAlign:'center' as const }}>
                  <div style={{ fontSize:12, fontWeight:700, color:t.text, marginBottom:3, lineHeight:1.3 }}>{f.food_name.length>18?f.food_name.slice(0,16)+'…':f.food_name}</div>
                  {f.calories != null && <div style={{ fontSize:10, color:t.orange }}>{Math.round(f.calories)} kcal</div>}
                  {f.protein_g != null && <div style={{ fontSize:10, color:'#60a5fa' }}>{f.protein_g}g P</div>}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* PENDING FOOD — meal picker (shared by all modes) */}
        {pendingFood && (
          <div style={{ background:t.surface, border:`1px solid ${t.teal}40`, borderRadius:16, padding:16, marginBottom:16 }}>
            {/* Photo preview in meal picker — use the local object URL
                (still alive in state); pendingFood.photo_url is a raw
                storage path, not a displayable URL. */}
            {pendingFood.source === 'photo' && photoPreviewUrl && (
              <img src={photoPreviewUrl} alt="Food"
                style={{ width:'100%', borderRadius:10, marginBottom:12, maxHeight:200, objectFit:'cover', display:'block' }}/>
            )}
            <div style={{ fontSize:13, fontWeight:800, marginBottom:12 }}>
              {pendingFood.source === 'photo' ? (pendingFood.food_name === 'Photo Log' ? '📸 Photo Log' : `📸 ${pendingFood.food_name}`) : `Adding: ${pendingFood.food_name}`}
            </div>

            {/* Servings adjuster — only for non-photo entries */}
            {pendingFood.source !== 'photo' && (
              <div style={{ display:'flex', alignItems:'center', gap:12, background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:10, padding:'10px 14px', marginBottom:12 }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:10, color:t.textMuted, marginBottom:2 }}>SERVINGS</div>
                  {clientRecord?.show_macros!==false && <div style={{fontSize:13,fontWeight:700,color:t.teal,lineHeight:1.5}}>
                    {pendingFood.source==='template' && pendingFood.calories!=null && pendingFood.protein_g!=null && pendingFood.carbs_g!=null && pendingFood.fat_g!=null
                      ? recipeSummary({calories:pendingFood.calories,protein_g:pendingFood.protein_g,carbs_g:pendingFood.carbs_g,fat_g:pendingFood.fat_g,fiber_g:pendingFood.fiber_g??null},pendingServings)
                      : <>{pendingFood.calories!=null ? Math.round(pendingFood.calories*pendingServings)+' kcal' : '—'}
                        {pendingFood.protein_g!=null ? ' · '+Math.round(pendingFood.protein_g*pendingServings*10)/10+'g P' : ''}</>}
                  </div>}
                  <div style={{ fontSize:11, color:t.textMuted }}>{pendingServings}x {pendingFood.serving_size}</div>
                </div>
                <div style={{ display:'flex', alignItems:'center', background:t.surface, border:`1px solid ${t.border}`, borderRadius:10, overflow:'hidden' }}>
                  <button onClick={()=>setPendingServings(s=>Math.max(0.25, Math.round((s-0.25)*100)/100))}
                    style={{ background:'none', border:'none', color:t.text, cursor:'pointer', fontSize:18, fontWeight:700, padding:'8px 14px', lineHeight:1 }}>−</button>
                  <input value={pendingServingsStr} inputMode="decimal" aria-label="Servings"
                    onChange={e=>{ const raw=e.target.value; setPendingServingsStr(raw); const v=parseFloat(raw); if(Number.isFinite(v)&&v>=0.01 && /^\d*(?:\.\d{1,2})?$/.test(raw)) setPendingServings(v) }}
                    onBlur={()=>{ if (validPortion) setPendingServingsStr(String(pendingServings)) }}
                    style={{ width:52, background:'none', border:'none', outline:'none', fontSize:14, fontWeight:800, color:t.teal, textAlign:'center' as const, fontFamily:'inherit', padding:0 }} />
                  <button onClick={()=>setPendingServings(s=>Math.round((s+0.25)*100)/100)}
                    style={{ background:'none', border:'none', color:t.text, cursor:'pointer', fontSize:18, fontWeight:700, padding:'8px 14px', lineHeight:1 }}>+</button>
                </div>
              </div>
            )}

            {pendingFood.source!=='photo' && !validPortion && <p style={{fontSize:13,color:t.orange,marginBottom:8}}>Enter a positive serving amount with up to two decimal places.</p>}
            {saveError && <div role="alert" style={{color:t.orange,marginBottom:12,fontSize:13}}>{saveError}</div>}
            <div style={{ fontSize:12, fontWeight:700, color:t.textDim, marginBottom:10 }}>Which meal is this?</div>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8, marginBottom:12 }}>
              {MEAL_LABELS.map(m=>(
                <button key={m.id} onClick={()=>commitEntry(m.id)} disabled={saving || (pendingFood.source!=='photo' && !validPortion)}
                  style={{ background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:12, padding:'12px 8px', cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:4, opacity:saving?0.6:1 }}>
                  <span style={{ fontSize:20 }}>{m.icon}</span>
                  <span style={{ fontSize:11, fontWeight:700, color:t.textDim }}>{m.label}</span>
                </button>
              ))}
            </div>
            <button disabled={saving} onClick={()=>{ setSaveError('');setPendingFood(null); setPendingServings(1) }}
              style={{ background:'none', border:`1px solid ${t.border}`, borderRadius:9, padding:'8px 16px', fontSize:12, color:t.textMuted, cursor:'pointer' }}>← Back</button>
          </div>
        )}

        {/* FOOD LOG */}
        <div style={{ marginBottom:8 }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
            <div style={{ fontSize:12, fontWeight:800, color:t.textDim, textTransform:'uppercase', letterSpacing:'0.06em' }}>Food Log</div>
            <div style={{ fontSize:12, color:t.textMuted }}>{entries.length} item{entries.length!==1?'s':''}</div>
          </div>
          {entries.length===0 && (
            <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:14, padding:'32px 16px', textAlign:'center', color:t.textMuted, fontSize:13 }}>Nothing logged yet — tap Add above.</div>
          )}
          {usedMeals.map(mealId=>{
            const meal = MEAL_LABELS.find(m=>m.id===mealId)||{ label:mealId, icon:'🍴' }
            const mealEntries = byMeal[mealId]||[]
            const mealCals = mealEntries.reduce((a,e)=>a+(e.calories||0),0)
            return (
              <div key={mealId} style={{ marginBottom:14 }}>
                <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:6 }}>
                  <span style={{ fontSize:15 }}>{meal.icon}</span>
                  <span style={{ fontSize:13, fontWeight:800 }}>{meal.label}</span>
                  <span style={{ fontSize:11, color:t.orange, marginLeft:'auto', fontWeight:700 }}>{Math.round(mealCals)} kcal</span>
                </div>
                {mealEntries.map((e:FoodEntry)=>{
                  const isPhoto = e.source === 'photo'
                  return (
                    <div key={e.id} style={{ background:t.surface, border:`1px solid ${editingEntry===e.id?t.teal+'60':t.border}`, borderRadius:10, marginBottom:5, overflow:'hidden' }}>
                      {/* Photo entry — show image then name + delete */}
                      {isPhoto && e.photo_url ? (
                        <div>
                          <img src={e.photo_url} alt={e.food_name}
                            style={{ width:'100%', maxHeight:180, objectFit:'cover', display:'block' }}/>
                          <div style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 12px' }}>
                            <div style={{ flex:1 }}>
                              <div style={{ fontSize:12, fontWeight:700 }}>{e.food_name === 'Photo Log' ? '📸 Photo Log' : `📸 ${e.food_name}`}</div>
                              <div style={{ fontSize:11, color:t.textMuted }}>Visual log only</div>
                            </div>
                            <button onClick={()=>removeEntry(e.id)} style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:18, padding:'2px 4px', lineHeight:1 }}>x</button>
                          </div>
                        </div>
                      ) : (
                        /* Standard entry — name, macros, optional servings editor */
                        <div style={{ padding:'10px 12px' }}>
                          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                            {/* Pending entries: no servings editor — the queued payload is
                                final until it syncs. Delete still works (removes from queue). */}
                            <div style={{ flex:1, cursor:e.pending?'default':'pointer' }} onClick={()=>{ if (e.pending) return; setEditingEntry(editingEntry===e.id?null:e.id); setEditServings(e.serving_qty||1) }}>
                              <div style={{ fontSize:13, fontWeight:600 }}>{e.food_name}</div>
                              <div style={{ fontSize:11, color:t.textMuted }}>
                                {e.serving_size}{e.calories?` · ${Math.round(e.calories)} kcal`:''}{e.protein_g?` · ${e.protein_g}g P`:''}{e.carbs_g?` · ${e.carbs_g}g C`:''}{e.fat_g?` · ${e.fat_g}g F`:''}{e.fiber_g?` · ${e.fiber_g}g fiber`:''}{e.pending?' · ⏳ syncs when online':''}
                              </div>
                            </div>
                            <button onClick={()=>removeEntry(e.id)} style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:18, padding:'2px 4px', lineHeight:1 }}>x</button>
                          </div>
                          {editingEntry === e.id && (
                            <div style={{ marginTop:10, paddingTop:10, borderTop:`1px solid ${t.border}`, display:'flex', alignItems:'center', gap:10 }}>
                              <div style={{ fontSize:11, color:t.textMuted, flex:1 }}>Adjust servings:</div>
                              <div style={{ display:'flex', alignItems:'center', background:t.surfaceHigh, border:`1px solid ${t.border}`, borderRadius:10, overflow:'hidden' }}>
                                <button onClick={()=>setEditServings(s=>Math.max(0.25, Math.round((s-0.25)*100)/100))}
                                  style={{ background:'none', border:'none', color:t.text, cursor:'pointer', fontSize:18, fontWeight:700, padding:'6px 12px', lineHeight:1 }}>−</button>
                                <input value={editServingsStr} inputMode="decimal" aria-label="Servings"
                                  onChange={ev=>{ const raw=ev.target.value; setEditServingsStr(raw); const v=parseFloat(raw); if(Number.isFinite(v)&&v>0) setEditServings(Math.round(v*100)/100) }}
                                  onBlur={()=>{ const v=parseFloat(editServingsStr); if(!Number.isFinite(v)||v<=0) setEditServingsStr(String(editServings)) }}
                                  style={{ width:44, background:'none', border:'none', outline:'none', fontSize:14, fontWeight:800, color:t.teal, textAlign:'center' as const, fontFamily:'inherit', padding:0 }} />
                                <button onClick={()=>setEditServings(s=>Math.round((s+0.25)*100)/100)}
                                  style={{ background:'none', border:'none', color:t.text, cursor:'pointer', fontSize:18, fontWeight:700, padding:'6px 12px', lineHeight:1 }}>+</button>
                              </div>
                              <button onClick={()=>updateEntryServings(e, editServings)}
                                style={{ background:t.teal, border:'none', borderRadius:8, padding:'7px 14px', fontSize:12, fontWeight:700, color:'#0f0f0f', cursor:'pointer' }}>
                                Save
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>

        {/* Sample meal plan — coach's reference, moved to bottom so it stays out of the way of logging */}
        {plan?.meal_plan && Array.isArray(plan.meal_plan) && plan.meal_plan.length > 0 && (
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:14, padding:14, marginTop:20, marginBottom:16 }}>
            <div style={{ fontSize:12, fontWeight:800, color:t.textDim, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:10 }}>
              🍽️ Sample Meal Plan
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              {plan.meal_plan.map((meal, mi) => (
                <div key={mi} style={{ background:t.surfaceHigh, borderRadius:10, padding:'10px 12px' }}>
                  <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:4 }}>
                    <div style={{ fontSize:13, fontWeight:800, color:t.text }}>{meal.name}</div>
                    {meal.time && <div style={{ fontSize:11, color:t.textMuted }}>· {meal.time}</div>}
                    {meal.calories != null && (
                      <div style={{ marginLeft:'auto', fontSize:11, fontWeight:700, color:t.orange }}>
                        {meal.calories}kcal{meal.protein_g != null ? ` · ${meal.protein_g}g P` : ''}
                      </div>
                    )}
                  </div>
                  {Array.isArray(meal.items) && meal.items.map((item, ii) => (
                    <div key={ii} style={{ fontSize:12, color:t.textDim, marginLeft:2, lineHeight:1.5 }}>
                      · {item.food}{item.qty ? ` — ${item.qty}` : ''}
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {plan.meal_plan_notes && (
              <div style={{ background:'#0f1a1a', border:'1px solid '+t.teal+'25', borderRadius:9, padding:'9px 12px', fontSize:12, color:t.teal, lineHeight:1.5, marginTop:10 }}>
                💬 {plan.meal_plan_notes}
              </div>
            )}
            <div style={{ fontSize:10, color:t.textMuted, marginTop:8, textAlign:'center' as const }}>
              Reference only — log what you actually eat above
            </div>
          </div>
        )}

      </>)}
    </div>
  )
}
