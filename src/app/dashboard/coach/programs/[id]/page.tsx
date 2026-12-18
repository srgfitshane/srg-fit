'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { useRouter, useParams } from 'next/navigation'
import { localDateStr } from '@/lib/date'
import WorkoutBuilder from '@/components/coach/WorkoutBuilder'
import {
  addWorkoutDays, copyDay, libraryColumns, loadLibrary, newLift, nextLetter, planChanges, progressLoads, trainingWeekdays,
  rowError, templateDay, templateRows, withRows, type Day, type LibraryExercise, type Lift,
} from '@/lib/workout-builder'

const t = {
  bg:"#080810", surface:"#0f0f1a", surfaceUp:"#161624", surfaceHigh:"#1d1d2e", border:"#252538",
  teal:"#00c9b1", tealDim:"#00c9b115", orange:"#f5a623", orangeDim:"#f5a62315",
  purple:"#8b5cf6", purpleDim:"#8b5cf615", red:"#ef4444", redDim:"#ef444415",
  yellow:"#eab308", yellowDim:"#eab30815", green:"#22c55e", greenDim:"#22c55e15",
  blue:"#38bdf8", blueDim:"#38bdf815", pink:"#f472b6", pinkDim:"#f472b615",
  text:"#eeeef8", textMuted:"#5a5a78", textDim:"#8888a8",
}

const WEEK_COLORS = [t.teal, t.orange, t.purple, t.green, t.yellow, t.pink, t.blue, t.red]
const GROUP_COLORS = [t.teal, t.orange, t.purple, t.green, t.yellow, t.pink, t.blue, t.red]

const ROLE_OPTIONS = ['main','secondary','accessory','variation','warmup','cooldown','finisher']
const ROLE_COLORS: Record<string,string> = {
  main: t.orange, secondary: t.teal, accessory: t.purple,
  variation: t.yellow, warmup: t.blue, cooldown: t.pink, finisher: t.red,
}
const ROLE_LABELS: Record<string,string> = {
  main:'Main', secondary:'Secondary', accessory:'Accessory',
  variation:'Variation', warmup:'Warm-up', cooldown:'Cool-down', finisher:'Finisher',
}

const GROUP_TYPES = [
  { value:'straight',  label:'Straight Sets',  icon:'▶' },
  { value:'superset',  label:'Superset',        icon:'⚡' },
  { value:'triset',    label:'Tri-Set',         icon:'🔺' },
  { value:'circuit',   label:'Circuit',         icon:'🔄' },
  { value:'amrap',     label:'AMRAP',           icon:'🔥' },
  { value:'emom',      label:'EMOM',            icon:'⏱' },
  { value:'cluster',   label:'Cluster Sets',    icon:'💥' },
  { value:'dropset',   label:'Drop Set',        icon:'📉' },
  { value:'contrast',  label:'Contrast/PAP',    icon:'⚖' },
]
const GROUP_TYPE_MAP: Record<string,{label:string,icon:string}> = Object.fromEntries(GROUP_TYPES.map(g=>[g.value,g]))

function WorkoutDayPicker({source,activeWeek,weeks,blocks,coachId,library,onAdd,onClose}:{
  source:Day|null; activeWeek:number; weeks:number[]; blocks:Day[]; coachId:string
  library:LibraryExercise[]; onAdd:(day:Day,week:number,days:string[])=>void; onClose:()=>void
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [workout,setWorkout]=useState(source)
  const [week,setWeek]=useState(activeWeek)
  const [selected,setSelected]=useState<string[]>([])
  const [templates,setTemplates]=useState<any[]|null>(null)
  const [search,setSearch]=useState('')
  const [failure,setFailure]=useState(false)
  const [attempt,retry]=useState(0)
  const byDay=blocks.filter(d=>d.week_number===week)
  const original=source?.week_number===week ? source.day_of_week : null
  const populated=byDay.filter(d=>d.day_of_week && d.block_exercises.length)
  const overlaps=populated.filter(d=>selected.includes(d.day_of_week!))
  const matches=templates?.filter(t=>t.title.toLowerCase().includes(search.trim().toLowerCase()))

  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    if(source)return
    let ignore=false
    async function loadTemplates() {
      setFailure(false)
      try {
        const {data,error}=await createClient().from('workout_templates')
          .select('*, workout_template_exercises(*)').eq('coach_id',coachId)
          .order('created_at',{ascending:false})
        if(error)throw error
        if(!ignore)setTemplates(data || [])
      }catch { if(!ignore)setFailure(true) }
    }
    loadTemplates()
    return ()=>{ignore=true}
  },[source,coachId,attempt])

  function toggle(day:string) {
    setSelected(prev=>prev.includes(day)?prev.filter(d=>d!==day):[...prev,day])
  }
  return <dialog ref={dialog} aria-labelledby="wb-picker-title" className="wb-place"
    onCancel={onClose} onClick={e=>{if(e.target===dialog.current)onClose()}}>
    <div className="wb-place-inner">
      <header>
        <h2 id="wb-picker-title">{source?'Copy to days':workout?'Choose days':'Add a day · Week '+activeWeek}</h2>
        <button aria-label="Close" onClick={onClose}>✕</button>
      </header>
      {!workout ? <>
        <button className="wb-blank" onClick={()=>onAdd(templateDay({title:'Day '+(byDay.length+1)},library),week,[])}>
          ➕ Blank day
        </button>
        <h3>Workout library</h3>
        <input type="search" aria-label="Search saved workouts" placeholder="Search saved workouts…" value={search}
          onChange={e=>setSearch(e.target.value)}/>
        <div className="wb-template-list">
          {failure ? <p role="alert">Couldn’t load workouts. <button onClick={()=>retry(n=>n+1)}>Retry</button></p> :
            !matches ? <p>Loading workouts…</p> : !matches.length ?
              <p>{templates?.length?'No matching workouts.':'Save a workout in 💪 Workouts to use it here.'}</p> :
              matches.map(tmpl=>{
                const rows=[...(tmpl.workout_template_exercises || [])].sort((a,b)=>a.order_index-b.order_index)
                return <button key={tmpl.id} className="wb-template" onClick={()=>setWorkout(templateDay(tmpl,library))}>
                  <strong>{tmpl.title}</strong>
                  <span>{[rows.length+(rows.length===1?' exercise':' exercises'),tmpl.category,tmpl.difficulty,
                    tmpl.estimated_minutes && '⏱ '+tmpl.estimated_minutes+' min'].filter(Boolean).join(' · ')}</span>
                  <span>{rows.slice(0,4).map(r=>r.exercise_name+' '+r.sets_prescribed+'×'+
                    (r.tracking_type==='time'?r.duration_seconds+'s':r.reps_prescribed)).join(' · ')}
                    {rows.length>4?' +'+(rows.length-4)+' more':''}</span>
                </button>
              })}
        </div>
      </> : <>
        <div className="wb-source">
          <strong>{workout.day_label || workout.name || 'Untitled day'}</strong>
          <p>{workout.block_exercises.length} {workout.block_exercises.length===1?'exercise':'exercises'} · Each copy can be edited separately.</p>
        </div>
        <div className="wb-place-week">
          <h3>Choose one or more days</h3>
          {weeks.length>1 ? <select aria-label="Destination week" value={week} onChange={e=>{
            setWeek(Number(e.target.value));setSelected([])
          }}>{weeks.map(w=><option key={w} value={w}>Week {w}</option>)}</select> : <span>Week {week}</span>}
        </div>
        <div className="wb-weekdays" role="group" aria-label="Weekdays">
          {trainingWeekdays.map(day=>{
            const occupied=populated.some(d=>d.day_of_week===day)
            return <button key={day} disabled={original===day} aria-pressed={selected.includes(day)}
              aria-label={day} title={original===day?'Original workout':occupied?'Already has a workout':day}
              onClick={()=>toggle(day)}>
              {day}<span aria-hidden="true">{original===day?'—':selected.includes(day)?'✓':occupied?'●':'+'}</span>
            </button>
          })}
        </div>
        {original && <p>{original} is the original workout.</p>}
        {overlaps.length>0 ? <p className="wb-overlap" role="status">
          Already planned on {overlaps.map(d=>d.day_of_week+' ('+(d.day_label || d.name)+')').join(', ')}.
          {' '}Existing workouts stay in place. Each copy adds a separate workout.
        </p> : populated.some(d=>d.day_of_week!==original) && <p>● Already planned. Existing workouts stay in place.</p>}
        <footer>
          {source ? <button onClick={onClose}>Cancel</button> :
            <button onClick={()=>{setWorkout(null);setSelected([]);setWeek(activeWeek)}}>← Library</button>}
          {!selected.length && (!source || week!==activeWeek) &&
            <button onClick={()=>onAdd(workout,week,[])}>Add unscheduled</button>}
          <button className="wb-place-submit" disabled={!selected.length} onClick={()=>onAdd(workout,week,selected)}>
            {selected.length?'Add to '+selected.length+(selected.length===1?' day':' days'):'Add to days'}
          </button>
        </footer>
      </>}
    </div>
  </dialog>
}

export default function ProgramBuilder() {
  const [program,    setProgram]    = useState<any>(null)
  // Inline rename for the program/template name in the top bar.
  // Click the name to edit, Enter or blur to save, Escape to cancel.
  // Especially helpful for AI-imported templates whose parsed names
  // need a quick cleanup before assigning to clients.
  const [renamingProgram,   setRenamingProgram]   = useState(false)
  const [programNameDraft,  setProgramNameDraft]  = useState('')
  const [renamingProgSaving, setRenamingProgSaving] = useState(false)
  const [blocks,     setBlocks]     = useState<any[]>([])
  const [exercises,  setExercises]  = useState<any[]>([])
  const [loading,    setLoading]    = useState(true)
  const [view,       setView]       = useState<'builder'|'calendar'>('builder')
  const [activeWeek, setActiveWeek] = useState(1)
  const [openSlotModal, setOpenSlotModal] = useState<{blockId:string}|null>(null)
  const [slotConstraint,   setSlotConstraint]   = useState('')
  const [slotRole,         setSlotRole]         = useState('main')
  const [slotTracking,     setSlotTracking]     = useState<'reps'|'time'>('reps')
  const [slotSets,         setSlotSets]         = useState('3')
  const [slotReps,         setSlotReps]         = useState('8-10')
  const [slotDuration,     setSlotDuration]     = useState('20')
  const [slotFilterType,   setSlotFilterType]   = useState<'muscle'|'movement'|'equipment'|'none'>('none')
  const [slotFilterValue,  setSlotFilterValue]  = useState('')
  const [showAddEx,  setShowAddEx]  = useState<string|null>(null) // blockId
  const [swapExId,   setSwapExId]   = useState<string|null>(null) // block_exercise id being swapped
  const [pendingRole, setPendingRole] = useState<string>('main')
  const [pendingGroup, setPendingGroup] = useState<string>('')
  const [pendingGroupType, setPendingGroupType] = useState<string>('straight')
  const [savedFlash, setSavedFlash] = useState(false)
  const [addExTab,   setAddExTab]   = useState<'exercise'|'template'|'create'>('exercise')
  // Quick-create form state for the Create New tab. Pre-fills name from
  // the current search box so 'searched but missing' becomes 'create it'
  // in one tap with the name already there.
  const [newExName,      setNewExName]      = useState('')
  const [newExEquipment, setNewExEquipment] = useState('')
  const [newExMuscle,    setNewExMuscle]    = useState('')
  const [newExMovement,  setNewExMovement]  = useState('')
  const [newExImageFile, setNewExImageFile] = useState<File|null>(null)
  const [newExSaving,    setNewExSaving]    = useState(false)
  const [exSearch,    setExSearch]    = useState('')
  const [exGroup,     setExGroup]     = useState('all')
  const [exMovement,  setExMovement]  = useState('all')
  const [exEquipment, setExEquipment] = useState('all')
  const [templates,  setTemplates]  = useState<any[]>([])
  const [tmplLoading,setTmplLoading]= useState(false)
  const [saving,setSaving] = useState(false)
  const router   = useRouter()
  const params   = useParams()
  const supabase = createClient()
  const programId = params.id as string

  const [baseline,setBaseline] = useState<Day[]>([])
  const [selectedDay,selectDay] = useState('')
  const [dirty,setDirty] = useState(false)
  const [picker,setPicker]=useState<{source:Day|null}|null>(null)
  const [lastDayChange,setLastDayChange]=useState<{
    blocks:Day[]; week:number; selected:string; dirty:boolean; message:string
  }|null>(null)
  const [error,setError] = useState('')
  const [refreshRequired,setRefreshRequired]=useState(false)
  const [draftIssue,setDraftIssue] = useState(false)
  const draftKey = 'workout-plan:'+program?.coach_id+':'+programId

  async function queryBlocks() {
    const { data,error } = await supabase.from('workout_blocks')
      .select('*, block_exercises(*, exercise:exercises(name, muscles, movement_pattern))')
      .eq('program_id',programId).order('week_number').order('order_index').order('id')
    if(error) throw error
    return (data || []).map((d:any)=>({...d,block_exercises:[...d.block_exercises].sort((a,b)=>a.order_index-b.order_index)}))
  }

  useEffect(()=>{
    let cancelled=false
    setLoading(true)
    setPicker(null)
    setLastDayChange(null)
    setDirty(false)
    setProgram(null)
    setError('')
    async function load() {
      try {
        const [result,days,library] = await Promise.all([
          supabase.from('programs').select('*, client:clients(*, profile:profiles!clients_profile_id_fkey(full_name))').eq('id',programId).single(),
          queryBlocks(), loadLibrary(supabase),
        ])
        if(cancelled)return
        if(result.error || !result.data)throw result.error || new Error('Program unavailable.')
        setProgram(result.data)
        setExercises(library)
        setBlocks(days)
        setBaseline(days)
        setActiveWeek(days[0]?.week_number || 1)
        try {
          const draft=JSON.parse(sessionStorage.getItem('workout-plan:'+result.data.coach_id+':'+programId) || 'null')
          if(Array.isArray(draft?.original) && Array.isArray(draft?.edited)){
            setBaseline(draft.original)
            setBlocks(draft.edited)
            setActiveWeek(draft.week || 1)
            selectDay(draft.selected || '')
            setDirty(true)
          }
        } catch { setDraftIssue(true) }
      }catch(err:any){ if(!cancelled)setError(err.message || 'Could not load this program.') }
      finally { if(!cancelled)setLoading(false) }
    }
    load()
    return ()=>{cancelled=true}
  },[programId])

  useEffect(()=>{
    if(!program || program.id!==programId || !dirty)return
    try {
      sessionStorage.setItem(draftKey,JSON.stringify({original:baseline,edited:blocks,week:activeWeek,selected:selectedDay}))
      setDraftIssue(false)
    }catch { setDraftIssue(true) }
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[program,programId,draftKey,dirty,baseline,blocks,activeWeek,selectedDay])

  function edit(next:Day[]) {
    setLastDayChange(null)
    setSavedFlash(false)
    setBlocks(next)
    setDirty(true)
    setError('')
  }
  function clearDraft() {
    setLastDayChange(null)
    try { sessionStorage.removeItem(draftKey) } catch {}
    setDirty(false)
  }
  async function reloadDays() {
    const latest=await queryBlocks()
    setBaseline(latest)
    setBlocks(latest)
    if(!latest.some((d:Day)=>d.week_number===activeWeek))setActiveWeek(latest[0]?.week_number || 1)
  }
  async function discard() {
    if(!confirm('Discard all pending changes and reload the saved program?'))return
    setSaving(true)
    try { await reloadDays();clearDraft();setError('') }
    catch(err:any) {setError(err.message || 'Could not reload the program.')}
    finally {setSaving(false)}
  }
  async function savePlan() {
    if(saving || !dirty)return
    const delta=planChanges(baseline,blocks)
    for(const d of delta.p_after){
      const issue=!d.name?.trim() ? 'Enter a name for the workout day.' : rowError(d)
      if(issue){setError(issue);setActiveWeek(d.week_number);selectDay(d.id);setView('builder');return}
    }
    setSaving(true)
    setError('')
    try {
      const result=await supabase.rpc('save_builder_days',{p_program:programId,...delta})
      if(result.error || result.data!==delta.p_after.length)throw result.error || new Error('The save could not be confirmed.')
      clearDraft()
      try {await reloadDays()} catch {setRefreshRequired(true);setError('Saved. Refresh the page to load the latest version before editing again.');return}
      setSavedFlash(true)
      setTimeout(()=>setSavedFlash(false),2500)
    }catch(err:any){setError(err.message || 'Save failed. Your edits are still here.')}
    finally {setSaving(false)}
  }

  const weeks = [...new Set(blocks.map(b => b.week_number))].sort((a,b)=>a-b)
  const totalWeeks = weeks.length || 1
  const blocksForWeek = (w:number)=>blocks.filter(b=>b.week_number===w).sort((a,b)=>a.order_index-b.order_index)
  function moveWeek(week:number,dir:-1|1) {
    const other=week+dir
    if(!weeks.includes(other))return
    edit(blocks.map(d=>d.week_number===week ? {...d,week_number:other} : d.week_number===other ? {...d,week_number:week} : d))
    setActiveWeek(other)
  }

  // ── Bulk progression ─────────────────────────────────────────────────
  // Walks weeks 2..N and increments target_weight on matching exercises
  // based on the previous week's value. Skips empty/non-numeric loads
  // (RPE-anchored, % 1RM strings, etc.) so the rule only touches sets
  // the coach actually prescribed in lbs/kg.
  const [showBulkProg, setShowBulkProg] = useState(false)
  const [bulkRole,     setBulkRole]     = useState<'main'|'all'|'main_secondary'>('main')
  const [bulkAmount,   setBulkAmount]   = useState('5')
  const [bulkUnit,     setBulkUnit]     = useState<'lbs'|'%'>('lbs')
  const [bulkResult,   setBulkResult]   = useState<string|null>(null)

  function applyBulkProgression() {
    const amount=Number(bulkAmount)
    if(!amount || !Number.isFinite(amount)){setBulkResult('Enter a nonzero increment.');return}
    const {next,touched}=progressLoads(blocks,amount,bulkUnit,bulkRole)
    if(touched) edit(next)
    setBulkResult(touched ? 'Updated '+touched+' loads in the draft. Compare weeks before saving.' : 'No matching loads changed.')
  }

  // ── Visual diff between two weeks ────────────────────────────────────
  const [showDiff,    setShowDiff]    = useState(false)
  const [diffWeekA,   setDiffWeekA]   = useState<number>(1)
  const [diffWeekB,   setDiffWeekB]   = useState<number>(1)

  function deleteWeek(week:number) {
    if(totalWeeks<=1)return
    edit(blocks.filter(b=>b.week_number!==week).map(d=>d.week_number>week?{...d,week_number:d.week_number-1}:d))
    setActiveWeek(Math.max(1,week-1))
  }
  function addWeek(source:number|null) {
    const week=Math.max(0,...weeks)+1
    const added=source ? blocksForWeek(source).map(d=>copyDay(d,week,d.order_index)) :
      ['Day A','Day B','Day C'].map((title,i)=>templateDay({title},exercises,week,i))
    edit([...blocks,...added])
    setActiveWeek(week)
    selectDay(added[0]?.id || '')
    setShowAddWeekMenu(false)
    setView('builder')
  }
  const duplicateWeek=(week:number)=>addWeek(week)
  function rememberDays(message:string) {
    setLastDayChange({blocks,week:activeWeek,selected:selectedDay,dirty,message})
  }
  function undoDayChange() {
    if(!lastDayChange)return
    edit(lastDayChange.blocks)
    setActiveWeek(lastDayChange.week)
    selectDay(lastDayChange.selected)
    if(!lastDayChange.dirty)clearDraft()
  }
  function addDays(source:Day,week:number,days:string[]) {
    const added=addWorkoutDays(blocks,source,week,days)
    if(!added.length)return
    edit([...blocks,...added])
    setActiveWeek(week)
    selectDay(added[0].id)
    setPicker(null)
    rememberDays(days.length ? 'Added '+source.name+' to '+added.map(d=>d.day_of_week).join(', ')+' in week '+week+'.'
      : 'Added '+source.name+' to week '+week+'. Choose a weekday to schedule it.')
  }
  function duplicateDay(day:Day) {
    const label=day.day_label || day.name || 'Workout'
    const taken=new Set(blocksForWeek(activeWeek).map(d=>d.day_label || d.name))
    let name=label+' (copy)'
    for(let i=2;taken.has(name);i++)name=label+' (copy '+i+')'
    addDays({...day,name,day_label:name},activeWeek,[])
  }
  function deleteDay(day:Day) {
    const week=day.week_number
    const siblings=blocksForWeek(week)
    const removeWeek=siblings.length===1 && totalWeeks>1
    const label=day.day_label || day.name || 'Untitled day'
    const impact=removeWeek ? ' This is the only day in week '+week+'. This will also remove that week.'+
      (week<Math.max(...weeks)?' Later weeks will move one week earlier.':'') : ''
    if(!confirm('Delete “'+label+'” from week '+week+'?'+impact+' Already assigned sessions will stay on the client’s calendar.'))return
    if(removeWeek)deleteWeek(week)
    else {
      const index=siblings.findIndex(d=>d.id===day.id)
      edit(blocks.filter(b=>b.id!==day.id))
      selectDay(siblings[index+1]?.id || siblings[index-1]?.id || '')
    }
    rememberDays('Removed '+label+' from the draft.')
  }
  function addExercise(blockId:string,exerciseId:string,created?:any) {
    const ex=created || exercises.find(e=>e.id===exerciseId)
    if(!ex)return
    const row={...newLift(ex,pendingRole),superset_group:pendingGroup || null}
    edit(blocks.map(d=>d.id!==blockId?d:withRows(d,[...d.block_exercises,row],{
      ...d.group_types,[pendingGroup]:pendingGroupType,
    })))
    setShowAddEx(null)
  }
  function swapExercise(rowId:string,exerciseId:string,created?:any) {
    const ex=created || exercises.find(e=>e.id===exerciseId)
    if(!ex)return
    edit(blocks.map(d=>d.id!==showAddEx?d:withRows(d,d.block_exercises.map((r:Lift)=>r.id!==rowId?r:{
      ...r,exercise_id:ex.id,exercise:{name:ex.name,muscles:ex.muscles,movement_pattern:ex.movement_pattern},
    }))))
    setSwapExId(null)
    setShowAddEx(null)
  }
  function addOpenSlot(blockId:string,constraint:string,role:string) {
    const row={
      id:crypto.randomUUID(),exercise_id:null,is_open_slot:true,slot_constraint:constraint.trim() || 'Your Choice',
      slot_filter_type:slotFilterType!=='none'?slotFilterType:null,slot_filter_value:slotFilterType!=='none'?slotFilterValue:null,
      exercise_role:role,sets:parseInt(slotSets)||3,reps:slotTracking==='reps'?slotReps:'',
      tracking_type:slotTracking,duration_seconds:slotTracking==='time'?parseInt(slotDuration)*60:null,
      rest_seconds:90,order_index:0,
    }
    edit(blocks.map(d=>d.id!==blockId?d:withRows(d,[...d.block_exercises,row])))
    setOpenSlotModal(null)
  }

  const openAddEx = async (blockId: string, role = 'main') => {
    setPendingRole(role)
    setPendingGroup('')
    setPendingGroupType('straight')
    setShowAddEx(blockId)
    setExSearch('')
    setExGroup('all')
    setExMovement('all')
    setExEquipment('all')
    setAddExTab('exercise')
    setTmplLoading(true)
    const { data: { user } } = await supabase.auth.getUser()
    const { data: tmpl } = await supabase
      .from('workout_templates')
      .select(`*, workout_template_exercises(*)`)
      .eq('coach_id', user!.id)
      .order('created_at', { ascending: false })
    setTemplates(tmpl || [])
    setTmplLoading(false)
  }

  // Save a day/block as a reusable workout template
  async function saveBlockAsTemplate(day:Day) {
    const issue=rowError(day)
    if(!day.block_exercises.length || issue){setError(issue || 'Add an exercise first.');return}
    const title=prompt('Name this saved workout',day.day_label || day.name)?.trim()
    if(!title)return
    setSaving(true)
    try {
      const {error,data}=await supabase.rpc('save_builder_template',{p_id:null,
        p_template:{title,category:'strength',difficulty:'intermediate',tags:[]},p_rows:templateRows(day)})
      if(error || !data)throw error || new Error('Could not confirm this save.')
      alert('Saved to your workout library.')
    }catch(err:any){setError(err.message || 'Could not save this workout.')}
    finally {setSaving(false)}
  }
  function importTemplateIntoBlock(blockId:string,template:any) {
    const imported=templateDay(template,exercises)
    edit(blocks.map(d=>{
      if(d.id!==blockId)return d
      const formats={...d.group_types}
      const assigned=new Map<string,string>()
      const rows=[...d.block_exercises]
      for(const row of imported.block_exercises){
        const key=row.superset_group
        if(key){
          if(!assigned.has(key))assigned.set(key,nextLetter({...d,block_exercises:rows}))
          row.superset_group=assigned.get(key)!
          formats[row.superset_group]=imported.group_types[key]
        }
        rows.push(row)
      }
      return withRows(d,rows,formats)
    }))
    setShowAddEx(null)
  }


  // Top-bar +Week now opens a small picker so coach can choose which
  // week to copy from (defaults to active week) or start blank. Open
  // state lives here.
  const [showAddWeekMenu, setShowAddWeekMenu] = useState(false)

  // ── Send to Client ────────────────────────────────────────────────────
  const [showSend, setShowSend] = useState(false)
  const [sendStartDate, setSendStartDate] = useState(() => localDateStr())
  const [sendMode, setSendMode] = useState<'add'|'replace'>('add')
  const [sending, setSendingSessions] = useState(false)
  const [sendDone, setSendDone] = useState(false)
  const [sendError, setSendError] = useState('')
  const [sentCount,setSentCount]=useState(0)

  const preview=blocks.filter(d=>d.block_exercises.length && trainingWeekdays.includes(d.day_of_week)).map(day=>{
    const date=new Date(sendStartDate+'T12:00:00')
    date.setDate(date.getDate()-(date.getDay()+6)%7+7*(day.week_number-1)+trainingWeekdays.indexOf(day.day_of_week))
    return {id:day.id,name:day.day_label||day.name,date:localDateStr(date)}
  }).sort((a,b)=>a.date.localeCompare(b.date))
  async function sendToClient() {
    if(!sendStartDate || dirty || sending || !preview.length)return
    setSendingSessions(true)
    setSendError('')
    try {
      const {error,data}=await supabase.rpc('schedule_builder_program',{
        p_program:programId,p_start:sendStartDate,p_replace:sendMode==='replace',
      })
      if(error || !data)throw error || new Error('Could not confirm the schedule. Check the calendar before trying again.')
      setSentCount(data)
      setSendDone(true)
    }catch(err:any){setSendError(err.message || 'Check the calendar before retrying.')}
    finally {setSendingSessions(false)}
  }

  const muscleGroups    = [...new Set(exercises.flatMap((e:any) => Array.isArray(e.muscles) ? e.muscles.map((m:string)=>m.trim()) : []).filter(Boolean))].sort() as string[]
  const movementPatterns = [...new Set(exercises.map((e:any) => e.movement_pattern).filter(Boolean))].sort() as string[]
  const equipmentList   = [...new Set(exercises.map((e:any) => e.equipment).filter(Boolean))].sort() as string[]
  const filteredExercises = exercises.filter((e:any) => {
    const matchSearch   = !exSearch    || e.name.toLowerCase().includes(exSearch.toLowerCase())
    const exMuscles     = Array.isArray(e.muscles) ? e.muscles.map((m:string)=>m.trim()) : []
    const matchMuscle   = exGroup     === 'all' || exMuscles.includes(exGroup)
    const matchMovement = exMovement  === 'all' || e.movement_pattern === exMovement
    const matchEquip    = exEquipment === 'all' || e.equipment === exEquipment
    return matchSearch && matchMuscle && matchMovement && matchEquip
  })

  if(refreshRequired)return <div role="alert" style={{padding:20}}>{error} <button onClick={()=>window.location.reload()}>Refresh</button></div>
  if (!loading && !program) return <div role="alert" style={{padding:24}}>{error || 'Program unavailable.'}</div>

  if (loading) return <div style={{ background:t.bg, minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', fontFamily:"'DM Sans',sans-serif", color:t.teal, fontSize:14, fontWeight:700 }}>Loading program...</div>

  return (
    <>      <style>{`*{box-sizing:border-box;margin:0;padding:0;}body{background:${t.bg};}input,textarea,select{color-scheme:dark;}
        .role-pill{display:inline-flex;align-items:center;padding:2px 7px;border-radius:5px;font-size:9px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;}
      `}</style>
      <div style={{ background:t.bg, minHeight:'100vh', fontFamily:"'DM Sans',sans-serif", color:t.text }}>

        {/* Top bar */}
        <fieldset disabled={saving} style={{minWidth:0,border:0}}>
        <div className="wb-toolbar" style={{ background:t.surface, borderBottom:'1px solid '+t.border, display:'flex', alignItems:'center', gap:12 }}>
          <button onClick={()=>{ if(!dirty || confirm('Leave without saving? Your edits are only available in this tab.'))router.push('/dashboard/coach/programs') }} style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:13, fontWeight:600, fontFamily:"'DM Sans',sans-serif" }}>← Back</button>
          <div style={{ width:1, height:28, background:t.border }} />
          <div>
            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
              {renamingProgram ? (
                <input
                  autoFocus
                  value={programNameDraft}
                  onChange={e => setProgramNameDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                    if (e.key === 'Escape') { setRenamingProgram(false); setProgramNameDraft('') }
                  }}
                  onBlur={async () => {
                    const next = programNameDraft.trim()
                    // Empty or unchanged → just exit edit mode
                    if (!next || next === program?.name) { setRenamingProgram(false); return }
                    setRenamingProgSaving(true)
                    const { error } = await supabase.from('programs').update({ name: next }).eq('id', programId)
                    setRenamingProgSaving(false)
                    if (error) {
                      alert('Could not rename: ' + error.message)
                      setRenamingProgram(false)
                      return
                    }
                    setProgram((p: any) => p ? { ...p, name: next } : p)
                    setRenamingProgram(false)
                  }}
                  disabled={renamingProgSaving}
                  style={{ background:t.surfaceUp, border:'1px solid '+t.teal, borderRadius:6, padding:'4px 8px', fontSize:14, fontWeight:800, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", minWidth:200 }}
                />
              ) : (
                <div
                  onClick={() => { setProgramNameDraft(program?.name || ''); setRenamingProgram(true) }}
                  title="Click to rename"
                  style={{ fontSize:14, fontWeight:800, cursor:'pointer', borderBottom:'1px dashed transparent' }}
                  onMouseEnter={e => (e.currentTarget.style.borderBottomColor = t.textMuted)}
                  onMouseLeave={e => (e.currentTarget.style.borderBottomColor = 'transparent')}>
                  {program?.name || 'Program'}
                </div>
              )}
              {program?.is_template
                ? <span style={{ background:t.orange+'18', border:'1px solid '+t.orange+'40', borderRadius:5, padding:'2px 8px', fontSize:9, fontWeight:900, color:t.orange, letterSpacing:'0.08em' }}>TEMPLATE</span>
                : <span style={{ background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:5, padding:'2px 8px', fontSize:9, fontWeight:900, color:t.teal, letterSpacing:'0.08em' }}>CLIENT</span>
              }
            </div>
            {program?.client?.profile?.full_name && <div style={{ fontSize:11, color:t.textMuted }}>{program.client.profile.full_name}</div>}
          </div>
          <div style={{ flex:1 }} />
          <div style={{ display:'flex', background:t.surfaceHigh, borderRadius:10, padding:3, gap:2 }}>
            {(['builder','calendar'] as const).map(v => (
              <button key={v} onClick={()=>setView(v)}
                style={{ padding:'6px 14px', borderRadius:8, border:'none', background:view===v?t.teal:'transparent', color:view===v?'#000':t.textMuted, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", transition:'all 0.15s ease' }}>
                {v==='builder'?'🔧 Builder':'📅 Calendar'}
              </button>
            ))}
          </div>
          <div style={{ position:'relative' }}>
            <button onClick={()=>setShowAddWeekMenu(v=>!v)}
              style={{ background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:9, padding:'7px 16px', fontSize:12, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
              + Week ▾
            </button>
            {showAddWeekMenu && (
              <>
                <div onClick={()=>setShowAddWeekMenu(false)}
                  style={{ position:'fixed', inset:0, zIndex:50 }} />
                <div style={{ position:'absolute', top:'calc(100% + 6px)', right:0, zIndex:51, minWidth:220, background:t.surface, border:'1px solid '+t.border, borderRadius:10, boxShadow:'0 12px 32px rgba(0,0,0,0.5)', padding:6 }}>
                  <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.06em', padding:'8px 10px 4px' }}>
                    Copy from
                  </div>
                  {weeks.length > 0 && (
                    <button onClick={()=>addWeek(activeWeek)}
                      style={{ display:'block', width:'100%', textAlign:'left', background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:7, padding:'8px 10px', fontSize:12, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", marginBottom:4 }}>
                      📋 Active week (W{activeWeek}) ← default
                    </button>
                  )}
                  {weeks.filter(w=>w!==activeWeek).map(w => (
                    <button key={w} onClick={()=>addWeek(w)}
                      style={{ display:'block', width:'100%', textAlign:'left', background:'transparent', border:'1px solid '+t.border, borderRadius:7, padding:'8px 10px', fontSize:12, fontWeight:600, color:t.textDim, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", marginBottom:4 }}>
                      Week {w}
                    </button>
                  ))}
                  <button onClick={()=>addWeek(null)}
                    style={{ display:'block', width:'100%', textAlign:'left', background:'transparent', border:'1px dashed '+t.border, borderRadius:7, padding:'8px 10px', fontSize:12, fontWeight:600, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", marginTop:6 }}>
                    + Empty week (3 blank days)
                  </button>
                </div>
              </>
            )}
          </div>
          <button onClick={savePlan} disabled={!dirty || saving}
            style={{ background: savedFlash ? t.green+'18' : t.tealDim, border:'1px solid '+(savedFlash?t.green:t.teal)+'40', borderRadius:9, padding:'7px 16px', fontSize:12, fontWeight:800, color: savedFlash?t.green:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", transition:'all 0.2s' }}>
            {saving ? 'Saving…' : dirty ? '✓ Save changes' : savedFlash ? '✓ Saved!' : '✓ Saved'}
          </button>
          {program?.client_id && (
            <button disabled={dirty || saving} title={dirty?"Save changes before scheduling":"Schedule workouts"} onClick={()=>{ setShowSend(true); setSendDone(false); setSendError('') }}
              style={{ background:'linear-gradient(135deg,'+t.orange+','+t.orange+'cc)', border:'none', borderRadius:9, padding:'7px 16px', fontSize:12, fontWeight:800, color:'#000', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
              📤 Send to Client
            </button>
          )}
        </div>

        {(dirty || error) && <div className="wb-actions" role="status">
          {error && <span role="alert">{error}</span>}
          {dirty && <>
            {lastDayChange && <>
              <span>{lastDayChange.message}</span>
              <button onClick={undoDayChange}>Undo</button>
            </>}
            <span>{draftIssue?'Draft storage unavailable. Save before leaving.':'Unsaved changes in this tab.'} Save before scheduling.</span>
            <button onClick={discard}>Discard changes</button>
          </>}
        </div>}
        {view==='builder' && <>
        <div style={{ background:t.surface, borderBottom:'1px solid '+t.border }}>
          <div style={{ padding:'0 24px', display:'flex', alignItems:'center', gap:6, overflowX:'auto', height:48 }}>
            {weeks.map((w,i) => {
              const isActive = activeWeek === w
              const color = WEEK_COLORS[i%8]
              return (
                <button key={w} onClick={()=>setActiveWeek(w)}
                  style={{ flexShrink:0, padding:'6px 16px', borderRadius:20, border:'1px solid '+(isActive?color+'60':t.border), background:isActive?color+'18':'transparent', color:isActive?color:t.textMuted, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", whiteSpace:'nowrap', transition:'all 0.15s ease' }}>
                  Week {w}
                </button>
              )
            })}
            {weeks.length === 0 && (
              <button onClick={()=>addWeek(null)} style={{ padding:'6px 16px', borderRadius:20, border:'1px solid '+t.teal+'40', background:t.tealDim, color:t.teal, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>+ Add First Week</button>
            )}
          </div>
          {/* Week actions — shown below tabs, no overflow clipping */}
          {weeks.length > 0 && (
            <div style={{ padding:'0 24px 8px', display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
              <span style={{ fontSize:11, color:t.textMuted, marginRight:4 }}>Week {activeWeek}:</span>
              {/* Phase / focus label — single source of truth via blocks.description.
                  Free text so coach can write "Accumulation", "Deload", "Block 2 –
                  Intensification", whatever. Stored on every block in the week. */}
              <input
                  value={blocksForWeek(activeWeek)[0]?.description || ''}
                  placeholder="Phase / focus (e.g. Accumulation, Deload, Heavy)"
                  onChange={e=>edit(blocks.map(d=>d.week_number===activeWeek ? {...d,description:e.target.value} : d))}
                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                style={{ flex:'1 1 200px', minWidth:160, maxWidth:320, background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:8, padding:'4px 10px', fontSize:11, fontWeight:600, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif" }}
              />
              <button onClick={()=>moveWeek(activeWeek, -1)} disabled={activeWeek <= 1}
                title="Move this week earlier"
                style={{ padding:'3px 8px', borderRadius:8, border:'1px solid '+t.border, background:'transparent', color: activeWeek <= 1 ? t.textMuted : t.textDim, fontSize:11, fontWeight:700, cursor: activeWeek <= 1 ? 'not-allowed' : 'pointer', opacity: activeWeek <= 1 ? 0.4 : 1, fontFamily:"'DM Sans',sans-serif" }}>
                ◀
              </button>
              <button onClick={()=>moveWeek(activeWeek, 1)} disabled={activeWeek >= totalWeeks}
                title="Move this week later"
                style={{ padding:'3px 8px', borderRadius:8, border:'1px solid '+t.border, background:'transparent', color: activeWeek >= totalWeeks ? t.textMuted : t.textDim, fontSize:11, fontWeight:700, cursor: activeWeek >= totalWeeks ? 'not-allowed' : 'pointer', opacity: activeWeek >= totalWeeks ? 0.4 : 1, fontFamily:"'DM Sans',sans-serif" }}>
                ▶
              </button>
              <button onClick={()=>duplicateWeek(activeWeek)}
                style={{ padding:'3px 10px', borderRadius:8, border:'1px solid '+t.teal+'40', background:t.tealDim, color:t.teal, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", display:'flex', alignItems:'center', gap:4 }}>
                📋 Duplicate
              </button>
              {totalWeeks >= 2 && (
                <>
                  <button onClick={()=>{ setShowBulkProg(true); setBulkResult(null) }}
                    title="Apply a load progression rule across all weeks"
                    style={{ padding:'3px 10px', borderRadius:8, border:'1px solid '+t.orange+'40', background:t.orangeDim, color:t.orange, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    ✨ Bulk progress
                  </button>
                  <button onClick={()=>{
                      setDiffWeekA(activeWeek)
                      setDiffWeekB(weeks.find(w => w !== activeWeek) || activeWeek)
                      setShowDiff(true)
                    }}
                    title="Compare two weeks side-by-side"
                    style={{ padding:'3px 10px', borderRadius:8, border:'1px solid '+t.purple+'40', background:t.purpleDim, color:t.purple, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    🔍 Compare
                  </button>
                </>
              )}
              {totalWeeks > 1 && (
                <button onClick={()=>{ if (confirm(`Delete Week ${activeWeek} and all its exercises?`)) deleteWeek(activeWeek) }}
                  style={{ padding:'3px 10px', borderRadius:8, border:'1px solid '+t.red+'40', background:t.redDim, color:t.red, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", display:'flex', alignItems:'center', gap:4 }}>
                  🗑 Delete
                </button>
              )}
            </div>
          )}
        </div>

          <WorkoutBuilder
            key={activeWeek}
            days={blocksForWeek(activeWeek)} selected={selectedDay} onSelect={selectDay}
            onChange={next=>edit(blocks.map(b=>next.find(d=>d.id===b.id) || b))}
            coachId={program.coach_id} clientId={program.client_id} library={exercises} disabled={saving}
            onAddDay={()=>setPicker({source:null})}
            onAdd={(id,role)=>{setSwapExId(null);openAddEx(id,role)}}
            onSlot={blockId=>{
              setOpenSlotModal({blockId}); setSlotConstraint(''); setSlotRole('main'); setSlotTracking('reps')
              setSlotSets('3'); setSlotReps('8-10'); setSlotDuration('20'); setSlotFilterType('none'); setSlotFilterValue('')
            }}
            onSwap={(id,i)=>{
              setSwapExId(blocks.find(b=>b.id===id).block_exercises[i].id)
              setShowAddEx(id);setExSearch('');setExGroup('all');setExEquipment('all');setExMovement('all');setAddExTab('exercise')
            }}
            tools={day=><>
              <button className="wb-save-day" onClick={()=>saveBlockAsTemplate(day)}>💾 Save to library</button>
              <div className="wb-day-actions" role="group" aria-label="Day actions">
                <button onClick={()=>duplicateDay(day)} title="Make a separate, unscheduled copy">📋 Duplicate day</button>
                <button className="wb-copy-days" onClick={()=>setPicker({source:day})}>Copy to days…</button>
                <button className="wb-delete-day" onClick={()=>deleteDay(day)}>🗑 Delete day</button>
              </div>
            </>}
          />
        </>}

        {/* CALENDAR VIEW */}
        {view === 'calendar' && (
          <CalendarView
            blocks={blocks}
            weeks={weeks}
            activeWeek={activeWeek} setActiveWeek={setActiveWeek}
            onBlocksChange={edit}
            onEditWeek={(w) => { setActiveWeek(w); setView('builder') }}
          />
        )}
        </fieldset>

        {/* Add / Swap Exercise Modal */}
        {showAddEx && (
          <div onClick={()=>{ setShowAddEx(null); setSwapExId(null) }} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', backdropFilter:'blur(10px)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, width:'100%', maxWidth:520, padding:24, maxHeight:'85vh', display:'flex', flexDirection:'column' as any }}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
                <div>
                  <div style={{ fontSize:15, fontWeight:800 }}>{swapExId ? '🔄 Swap Exercise' : 'Add Exercise'}</div>
                  {!swapExId && <div style={{ fontSize:11, fontWeight:700, marginTop:2,
                    color: pendingRole==='warmup' ? t.teal : pendingRole==='cooldown' ? t.purple : t.orange }}>
                    {pendingRole==='warmup' ? '🔥 Warm-Up' : pendingRole==='cooldown' ? '🧘 Cool-Down' : '💪 Main Workout'}
                  </div>}
                  {swapExId && <div style={{ fontSize:11, color:t.textMuted, marginTop:2 }}>Pick a replacement — all sets and settings are kept</div>}
                </div>
                <span onClick={()=>{ setShowAddEx(null); setSwapExId(null) }} style={{ cursor:'pointer', color:t.textMuted, fontSize:22 }}>×</span>
              </div>

              {!swapExId && (() => {
                const addBlock = blocks.find(b => b.id === showAddEx)
                const addUsed = [...new Set((addBlock?.block_exercises||[]).map((e:any)=>e.superset_group).filter(Boolean))].sort() as string[]
                const addNext = addBlock ? nextLetter(addBlock) : 'A'
                return (
                  <div style={{ display:'flex', gap:8, marginBottom:14, flexWrap:'wrap' as const }}>
                    <div style={{ flex:1, minWidth:110 }}>
                      <div style={{ fontSize:9, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:4 }}>Role</div>
                      <select value={pendingRole} onChange={e=>setPendingRole(e.target.value)} style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'7px 8px', fontSize:12, fontWeight:700, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", cursor:'pointer' }}>
                        {ROLE_OPTIONS.map(r=><option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    </div>
                    <div style={{ flex:1, minWidth:110 }}>
                      <div style={{ fontSize:9, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:4 }}>Group</div>
                      <select value={pendingGroup} style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'7px 8px', fontSize:12, fontWeight:700, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", cursor:'pointer' }}
                        onChange={e=>{ const v=e.target.value; if(v==='__new__'){ setPendingGroup(addNext); setPendingGroupType('superset') } else { setPendingGroup(v); if(v) setPendingGroupType((addBlock?.group_types||{})[v]||'straight') } }}>
                        <option value="">None (straight)</option>
                        {addUsed.map(l=><option key={l} value={l}>Group {l}</option>)}
                        <option value={pendingGroup===addNext ? addNext : "__new__"}>+ New group ({addNext})</option>
                      </select>
                    </div>
                    {pendingGroup && (
                      <div style={{ flex:1, minWidth:110 }}>
                        <div style={{ fontSize:9, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:4 }}>Type</div>
                        <select value={pendingGroupType} onChange={e=>setPendingGroupType(e.target.value)} style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'7px 8px', fontSize:12, fontWeight:700, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", cursor:'pointer' }}>
                          {GROUP_TYPES.map(gt=><option key={gt.value} value={gt.value}>{gt.icon} {gt.label}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                )
              })()}

              {/* Tab switcher */}
              <div style={{ display:'flex', background:t.surfaceHigh, borderRadius:10, padding:3, gap:2, marginBottom:16 }}>
                {([['exercise','🏋️ Exercise Library'],['template','💪 From Workout Library'],['create','✏️ Create New']] as const).filter(([tab])=>!swapExId || tab!=='template').map(([id,label])=>(
                  <button key={id} onClick={()=>{ setAddExTab(id); if(id==='create') { setNewExName(exSearch); setNewExImageFile(null) } }}
                    style={{ flex:1, padding:'7px', borderRadius:8, border:'none', background:addExTab===id?t.teal:'transparent', color:addExTab===id?'#000':t.textMuted, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {label}
                  </button>
                ))}
              </div>

              {/* Exercise Library tab */}
              {addExTab === 'exercise' && (
                <>
                  <input value={exSearch} onChange={e=>setExSearch(e.target.value)} placeholder="Search exercises..." autoFocus
                    style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", marginBottom:6 }} />
                  {/* Filters — 3 scrollable rows in a compact block */}
                  <div style={{marginBottom:8,display:'flex',flexDirection:'column' as const,gap:3}}>
                    <div className="ex-chips" style={{display:'flex',gap:4,overflowX:'auto',flexWrap:'nowrap',msOverflowStyle:'none',scrollbarWidth:'none'}}>
                      <span style={{fontSize:9,fontWeight:800,color:t.teal,textTransform:'uppercase' as const,letterSpacing:'0.06em',alignSelf:'center',flexShrink:0,minWidth:28}}>MUS</span>
                      <button onClick={()=>setExGroup('all')} style={{padding:'2px 8px',borderRadius:20,border:`1px solid ${exGroup==='all'?t.teal:t.border}`,background:exGroup==='all'?t.tealDim:'transparent',color:exGroup==='all'?t.teal:t.textDim,cursor:'pointer',fontSize:10,fontWeight:700,whiteSpace:'nowrap',fontFamily:"'DM Sans',sans-serif"}}>All</button>
                      {muscleGroups.map(g=>(<button key={g} onClick={()=>setExGroup(g)} style={{padding:'2px 8px',borderRadius:20,border:`1px solid ${exGroup===g?t.teal:t.border}`,background:exGroup===g?t.tealDim:'transparent',color:exGroup===g?t.teal:t.textDim,cursor:'pointer',fontSize:10,fontWeight:700,whiteSpace:'nowrap',fontFamily:"'DM Sans',sans-serif"}}>{g}</button>))}
                    </div>
                    <div className="ex-chips" style={{display:'flex',gap:4,overflowX:'auto',flexWrap:'nowrap',msOverflowStyle:'none',scrollbarWidth:'none'}}>
                      <span style={{fontSize:9,fontWeight:800,color:t.orange,textTransform:'uppercase' as const,letterSpacing:'0.06em',alignSelf:'center',flexShrink:0,minWidth:28}}>MOV</span>
                      <button onClick={()=>setExMovement('all')} style={{padding:'2px 8px',borderRadius:20,border:`1px solid ${exMovement==='all'?t.orange:t.border}`,background:exMovement==='all'?t.orangeDim:'transparent',color:exMovement==='all'?t.orange:t.textDim,cursor:'pointer',fontSize:10,fontWeight:700,whiteSpace:'nowrap',fontFamily:"'DM Sans',sans-serif"}}>All</button>
                      {movementPatterns.map(m=>(<button key={m} onClick={()=>setExMovement(m)} style={{padding:'2px 8px',borderRadius:20,border:`1px solid ${exMovement===m?t.orange:t.border}`,background:exMovement===m?t.orangeDim:'transparent',color:exMovement===m?t.orange:t.textDim,cursor:'pointer',fontSize:10,fontWeight:700,whiteSpace:'nowrap',fontFamily:"'DM Sans',sans-serif",textTransform:'capitalize' as const}}>{m}</button>))}
                    </div>
                    <div className="ex-chips" style={{display:'flex',gap:4,overflowX:'auto',flexWrap:'nowrap',msOverflowStyle:'none',scrollbarWidth:'none'}}>
                      <span style={{fontSize:9,fontWeight:800,color:t.purple,textTransform:'uppercase' as const,letterSpacing:'0.06em',alignSelf:'center',flexShrink:0,minWidth:28}}>EQP</span>
                      <button onClick={()=>setExEquipment('all')} style={{padding:'2px 8px',borderRadius:20,border:`1px solid ${exEquipment==='all'?t.purple:t.border}`,background:exEquipment==='all'?t.purple+'20':'transparent',color:exEquipment==='all'?t.purple:t.textDim,cursor:'pointer',fontSize:10,fontWeight:700,whiteSpace:'nowrap',fontFamily:"'DM Sans',sans-serif"}}>All</button>
                      {equipmentList.map(eq=>(<button key={eq} onClick={()=>setExEquipment(eq)} style={{padding:'2px 8px',borderRadius:20,border:`1px solid ${exEquipment===eq?t.purple:t.border}`,background:exEquipment===eq?t.purple+'20':'transparent',color:exEquipment===eq?t.purple:t.textDim,cursor:'pointer',fontSize:10,fontWeight:700,whiteSpace:'nowrap',fontFamily:"'DM Sans',sans-serif",textTransform:'capitalize' as const}}>{eq}</button>))}
                    </div>
                  </div>
                  <div style={{ overflowY:'auto', flex:1 }}>
                    {filteredExercises.length === 0 && <div style={{ textAlign:'center', padding:'24px', color:t.textMuted, fontSize:13 }}>No exercises found. Visit 🏋️ Exercises to add some.</div>}
                    {filteredExercises.map(ex => (
                      <div key={ex.id} onClick={()=> swapExId ? swapExercise(swapExId, ex.id) : addExercise(showAddEx, ex.id)}
                        style={{ padding:'10px 12px', borderRadius:10, cursor:'pointer', marginBottom:4, display:'flex', alignItems:'center', gap:10 }}
                        onMouseEnter={e=>(e.currentTarget.style.background=t.surfaceUp)}
                        onMouseLeave={e=>(e.currentTarget.style.background='transparent')}>
                        <div style={{ flex:1 }}>
                          <div style={{ fontSize:13, fontWeight:700 }}>{ex.name}</div>
                          {ex.muscles?.length > 0 && <div style={{ fontSize:11, color:t.textMuted }}>{ex.muscles.join(', ')}</div>}
                        </div>
                        <div style={{ fontSize:11, color: swapExId ? t.orange : t.teal, fontWeight:700 }}>{swapExId ? '⇄ Swap' : '+ Add'}</div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* Create New Exercise tab */}
              {addExTab === 'create' && (
                <div style={{ display:'flex', flexDirection:'column' as const, gap:14, overflowY:'auto', flex:1 }}>
                  <div style={{ fontSize:12, color:t.textMuted, lineHeight:1.5 }}>
                    Name is required. Fill in the rest later from the exercise library.
                  </div>
                  <div>
                    <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', display:'block', marginBottom:5 }}>Name *</label>
                    <input value={newExName} onChange={e=>setNewExName(e.target.value)}
                      placeholder="e.g. Half Kneeling Pallof Press" autoFocus
                      style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif" }} />
                  </div>
                  <div>
                    <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', display:'block', marginBottom:5 }}>Equipment</label>
                    <select value={newExEquipment} onChange={e=>setNewExEquipment(e.target.value)}
                      style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", cursor:'pointer' }}>
                      <option value="">none / unspecified</option>
                      {['barbell','bodyweight','cable','dumbbell','ez bar','kettlebell','machine','mat','pull-up bar','resistance band','smith machine','trap bar'].map(eq=>(
                        <option key={eq} value={eq}>{eq.charAt(0).toUpperCase()+eq.slice(1)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', display:'block', marginBottom:5 }}>Primary Muscle</label>
                    <select value={newExMuscle} onChange={e=>setNewExMuscle(e.target.value)}
                      style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", cursor:'pointer' }}>
                      <option value="">select</option>
                      {muscleGroups.map(g=>(<option key={g} value={g}>{g}</option>))}
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', display:'block', marginBottom:5 }}>Movement Pattern</label>
                    <select value={newExMovement} onChange={e=>setNewExMovement(e.target.value)}
                      style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", cursor:'pointer' }}>
                      <option value="">select</option>
                      {movementPatterns.map(m=>(<option key={m} value={m} style={{textTransform:'capitalize'}}>{m}</option>))}
                    </select>
                  </div>
                  {/* Optional demo image / GIF — used when no video exists */}
                  <div>
                    <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', display:'block', marginBottom:5 }}>
                      Demo Image / GIF (optional)
                    </label>
                    <label style={{ display:'block', cursor:'pointer' }}>
                      <input type="file" accept="image/*,image/gif" style={{ display:'none' }}
                        onChange={e => setNewExImageFile(e.target.files?.[0] || null)} />
                      <div style={{
                        background:t.surfaceUp, border:'1px dashed '+t.border, borderRadius:10,
                        padding:'10px 13px', fontSize:13, color: newExImageFile ? t.text : t.textMuted,
                        textAlign:'center' as const,
                      }}>
                        {newExImageFile ? `✓ ${newExImageFile.name}` : '🖼️ Choose image or GIF'}
                      </div>
                    </label>
                    {newExImageFile && (
                      <button onClick={()=>setNewExImageFile(null)}
                        style={{ marginTop:5, background:'none', border:'none', color:t.textMuted, fontSize:11, cursor:'pointer', textDecoration:'underline' }}>
                        remove
                      </button>
                    )}
                  </div>
                  <button
                    disabled={!newExName.trim() || newExSaving}
                    onClick={async () => {
                      if (!newExName.trim()) return
                      setNewExSaving(true)
                      const { data: created, error } = await supabase.from('exercises').insert({
                        coach_id: program?.coach_id,
                        name: newExName.trim(),
                        muscles: newExMuscle ? [newExMuscle] : [],
                        ...(newExEquipment && { equipment: newExEquipment }),
                        ...(newExMovement  && { movement_pattern: newExMovement }),
                      }).select(libraryColumns).single()
                      if (error) { alert('Could not create: ' + error.message); setNewExSaving(false); return }
                      // Optional image/GIF upload — stored in same bucket as videos under <id>/image.<ext>
                      if (created && newExImageFile) {
                        const ext = newExImageFile.name.split('.').pop()
                        const path = `${created.id}/image.${ext}`
                        const { error: upErr } = await supabase.storage.from('exercise-videos')
                          .upload(path, newExImageFile, { upsert: true, contentType: newExImageFile.type })
                        if (!upErr) {
                          const { data: { publicUrl } } = supabase.storage.from('exercise-videos').getPublicUrl(path)
                          await supabase.from('exercises').update({ image_url: publicUrl }).eq('id', created.id)
                          created.image_url=publicUrl
                        }
                      }
                      if(created)setExercises(prev=>[created,...prev])
                      setNewExName(''); setNewExEquipment(''); setNewExMuscle(''); setNewExMovement('')
                      setNewExImageFile(null)
                      setNewExSaving(false)
                      // Add the new exercise straight into the block with the
                      // Role/Group chosen at the top of the modal (same as the
                      // Exercise Library tab), instead of making the coach re-find it.
                      if (created && swapExId) swapExercise(swapExId,created.id,created)
                      else if (created) addExercise(showAddEx!,created.id,created)
                      else setAddExTab('exercise')
                    }}
                    style={{ width:'100%', padding:'12px', borderRadius:11, border:'none',
                      background: newExName.trim() ? 'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)' : t.surfaceHigh,
                      color: newExName.trim() ? '#000' : t.textMuted,
                      fontSize:14, fontWeight:800, cursor: newExName.trim() ? 'pointer' : 'not-allowed',
                      fontFamily:"'DM Sans',sans-serif" }}>
                    {newExSaving ? 'Creating...' : '+ Create Exercise'}
                  </button>
                </div>
              )}

              {/* Workout Library tab */}
              {addExTab === 'template' && (
                <div style={{ overflowY:'auto', flex:1 }}>
                  {tmplLoading ? (
                    <div style={{ textAlign:'center', padding:32, color:t.textMuted, fontSize:13 }}>Loading workout library...</div>
                  ) : templates.length === 0 ? (
                    <div style={{ textAlign:'center', padding:32, color:t.textMuted, fontSize:13 }}>
                      No workouts in your library yet.<br/>
                      <span style={{ color:t.teal }}>Build some in 💪 Workouts first.</span>
                    </div>
                  ) : templates.map(tmpl => {
                    const exCount = tmpl.workout_template_exercises?.length || 0
                    const preview = (tmpl.workout_template_exercises || [])
                      .sort((a:any,b:any)=>a.order_index-b.order_index).slice(0,3)
                    return (
                      <div key={tmpl.id} onClick={()=>importTemplateIntoBlock(showAddEx!, tmpl)}
                        style={{ background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:12, padding:'12px 14px', marginBottom:8, cursor:'pointer', transition:'border-color 0.15s' }}
                        onMouseEnter={e=>(e.currentTarget.style.borderColor=t.teal+'60')}
                        onMouseLeave={e=>(e.currentTarget.style.borderColor=t.border)}>
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:6 }}>
                          <div style={{ fontWeight:700, fontSize:13 }}>{tmpl.title}</div>
                          <span style={{ fontSize:10, fontWeight:700, color:t.teal, background:t.tealDim, border:'1px solid '+t.teal+'30', borderRadius:20, padding:'2px 8px', flexShrink:0 }}>
                            Import {exCount} exercise{exCount!==1?'s':''}
                          </span>
                        </div>
                        <div style={{ display:'flex', gap:4, flexWrap:'wrap' as const, marginBottom:6 }}>
                          <span style={{ fontSize:10, padding:'1px 7px', borderRadius:20, background:t.surfaceHigh, color:t.textMuted }}>{tmpl.category}</span>
                          <span style={{ fontSize:10, padding:'1px 7px', borderRadius:20, background:t.surfaceHigh, color:t.textMuted }}>{tmpl.difficulty}</span>
                          {tmpl.estimated_minutes && <span style={{ fontSize:10, padding:'1px 7px', borderRadius:20, background:t.surfaceHigh, color:t.textMuted }}>⏱ {tmpl.estimated_minutes}m</span>}
                        </div>
                        {preview.map((ex:any,i:number) => (
                          <div key={i} style={{ fontSize:11, color:t.textDim, display:'flex', gap:6, marginBottom:2 }}>
                            <span style={{ color:t.teal, fontWeight:700, minWidth:14 }}>{i+1}.</span>
                            <span>{ex.exercise_name}</span>
                            <span style={{ color:t.textMuted }}>{ex.sets_prescribed}×{ex.reps_prescribed}</span>
                          </div>
                        ))}
                        {exCount > 3 && <div style={{ fontSize:10, color:t.textMuted, marginTop:2 }}>+{exCount-3} more exercises</div>}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Send to Client Modal */}
        {showSend && (
          <div onClick={()=>!sending && setShowSend(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', backdropFilter:'blur(10px)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, width:'100%', maxHeight:"90dvh",overflowY:"auto",maxWidth:440, padding:28 }}>
              <div style={{ fontSize:18, fontWeight:800, marginBottom:4 }}>📤 Send to Client</div>
              <div style={{ fontSize:13, color:t.textMuted, marginBottom:20, lineHeight:1.6 }}>
                Creates a <strong style={{ color:t.text }}>workout session</strong> for each scheduled day in the program calendar.
                {program?.client?.profile?.full_name && <> Sending to <strong style={{ color:t.teal }}>{program.client.profile.full_name}</strong>.</>}
              </div>

              <div style={{ marginBottom:16 }}>
                <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.08em', display:'block', marginBottom:6 }}>
                  Program Start Date
                </label>
                <input type="date" disabled={sending||sendDone} value={sendStartDate} onChange={e=>setSendStartDate(e.target.value)}
                  style={{ width:'100%', background:'#161624', border:'1px solid '+t.border, borderRadius:10, padding:'11px 14px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const }} />
                <div style={{ fontSize:11, color:t.textMuted, marginTop:6 }}>Week 1 starts on the Monday of this date's week.</div>
                <div style={{marginTop:12,fontSize:13,lineHeight:1.7}}>
                  <strong>{preview.length} workouts · {blocks.length-preview.length} empty or unscheduled days skipped</strong>
                  {sendStartDate && <div style={{maxHeight:145,overflowY:'auto'}}>
                    {preview.map(d=><div key={d.id}>{d.date} · {d.name}</div>)}
                  </div>}
                  {!preview.length && <p>Choose a weekday on a day with at least one exercise.</p>}
                </div>
              </div>

              <div style={{ marginBottom:20 }}>
                <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.08em', display:'block', marginBottom:8 }}>
                  If sessions already exist
                </label>
                <div style={{ display:'flex', gap:8 }}>
                  {([['add','➕ Add on top','Keep existing sessions and add these'],['replace','🔄 Replace assigned','Replace unstarted assignments from this program only']] as const).map(([val,label,desc])=>(
                    <div key={val} onClick={()=>!sending && !sendDone && setSendMode(val)}
                      style={{ flex:1, padding:'12px', borderRadius:12, border:'1px solid '+(sendMode===val?t.teal:t.border), background:sendMode===val?t.tealDim:'transparent', cursor:'pointer', transition:'all .15s' }}>
                      <div style={{ fontSize:12, fontWeight:700, color:sendMode===val?t.teal:t.text, marginBottom:3 }}>{label}</div>
                      <div style={{ fontSize:10, color:t.textMuted, lineHeight:1.4 }}>{desc}</div>
                    </div>
                  ))}
                </div>
              </div>

              {sendError && (
                <div style={{ background:'#ef444415', border:'1px solid #ef444430', borderRadius:10, padding:'10px 14px', fontSize:12, color:'#ef4444', marginBottom:14 }}>{sendError}</div>
              )}

              <div style={{ display:'flex', gap:10 }}>
                <button disabled={sending} onClick={()=>setShowSend(false)} style={{ flex:1, background:'transparent', border:'1px solid '+t.border, borderRadius:11, padding:'11px', fontSize:13, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                  {sendDone?'Close':'Cancel'}
                </button>
                <button onClick={sendToClient} disabled={sending||sendDone||!sendStartDate||!preview.length}
                  style={{ flex:2, background:sendDone?t.green:'linear-gradient(135deg,'+t.orange+','+t.orange+'cc)', border:'none', borderRadius:11, padding:'11px', fontSize:13, fontWeight:800, color:'#000', cursor:sending||sendDone?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:sending?0.7:1, transition:'background .3s' }}>
                  {sendDone ? '✓ Scheduled '+sentCount+' workouts' : sending ? 'Sending...' : '📤 Send Workouts'}
                </button>
              </div>
            </div>
          </div>
        )}

        {picker && <WorkoutDayPicker source={picker.source} activeWeek={activeWeek} weeks={weeks}
          blocks={blocks} coachId={program.coach_id} library={exercises}
          onAdd={addDays} onClose={()=>setPicker(null)}/>}

      </div>

      {saving && (
        <div style={{ position:'fixed', bottom:20, right:20, background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:10, padding:'8px 16px', fontSize:12, fontWeight:700, color:t.teal, zIndex:100 }}>
          Saving...
        </div>
      )}

      {/* ── Bulk progression modal ──────────────────────────────────── */}
      {showBulkProg && (
        <>
          <div onClick={()=>{ setShowBulkProg(false); setBulkResult(null) }}
            style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.8)', zIndex:300 }}/>
          <div style={{ position:'fixed', top:'50%', left:'50%', transform:'translate(-50%,-50%)', background:t.surface, border:'1px solid '+t.border, borderRadius:20, padding:24, width:'92%', maxWidth:520, zIndex:301, fontFamily:"'DM Sans',sans-serif", maxHeight:'90vh', overflowY:'auto' as const }}>
            <div style={{ fontSize:16, fontWeight:800, marginBottom:6 }}>✨ Bulk progression</div>
            <div style={{ fontSize:12, color:t.textMuted, marginBottom:18, lineHeight:1.5 }}>
              Adjust matching lifts from the previous week. Only numeric weights change.
              Pound increments skip kg. Review the draft before saving.
            </div>

            <div style={{ marginBottom:14 }}>
              <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:6, textTransform:'uppercase', letterSpacing:'0.06em' }}>Apply to</div>
              <div style={{ display:'flex', gap:6 }}>
                {([['main','Main lifts only'],['main_secondary','Main + Secondary'],['all','All exercises']] as const).map(([v,lbl]) => (
                  <button key={v} onClick={()=>setBulkRole(v)}
                    style={{ flex:1, padding:'8px', borderRadius:8, border:'1px solid '+(bulkRole===v?t.teal:t.border), background:bulkRole===v?t.tealDim:'transparent', fontSize:11, fontWeight:700, color:bulkRole===v?t.teal:t.textDim, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginBottom:14 }}>
              <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:6, textTransform:'uppercase', letterSpacing:'0.06em' }}>Increment per week</div>
              <div style={{ display:'flex', gap:8 }}>
                <input type="number" value={bulkAmount} onChange={e=>setBulkAmount(e.target.value)}
                  style={{ flex:1, background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:8, padding:'8px 10px', fontSize:14, fontWeight:700, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif" }}/>
                <div style={{ display:'flex', background:t.surfaceUp, borderRadius:8, padding:3 }}>
                  {(['lbs','%'] as const).map(u => (
                    <button key={u} onClick={()=>setBulkUnit(u)}
                      style={{ padding:'5px 14px', borderRadius:6, border:'none', background:bulkUnit===u?t.teal:'transparent', color:bulkUnit===u?'#000':t.textDim, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                      {u}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {bulkResult && (
              <div style={{ background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:8, padding:'10px 12px', fontSize:12, color:t.teal, marginBottom:14 }}>
                ✓ {bulkResult}
              </div>
            )}

            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button onClick={()=>{ setShowBulkProg(false); setBulkResult(null) }}
                style={{ padding:'9px 16px', borderRadius:9, border:'1px solid '+t.border, background:'transparent', color:t.textDim, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                {bulkResult ? 'Close' : 'Cancel'}
              </button>
              {!bulkResult && (
                <button onClick={applyBulkProgression}
                  style={{ padding:'9px 16px', borderRadius:9, border:'none', background: 'linear-gradient(135deg,'+t.orange+','+t.orange+'cc)', color:'#000', fontSize:12, fontWeight:800, cursor: 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                  Apply to draft
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Visual diff modal ──────────────────────────────────────── */}
      {showDiff && (() => {
        const blocksA = blocksForWeek(diffWeekA)
        const blocksB = blocksForWeek(diffWeekB)
        // Pair A's blocks with B's by day_of_week (fall back to order_index)
        const pairs: Array<{ a: any|null; b: any|null }> = []
        const usedB = new Set<string>()
        for (const a of blocksA) {
          const match = blocksB.find(b =>
            !usedB.has(b.id) && (
              (a.day_of_week && b.day_of_week === a.day_of_week) ||
              b.order_index === a.order_index
            )
          )
          if (match) usedB.add(match.id)
          pairs.push({ a, b: match || null })
        }
        for (const b of blocksB) if (!usedB.has(b.id)) pairs.push({ a: null, b })

        const fmtEx = (ex: any) => ex ? `${ex.sets}×${ex.reps}${ex.target_weight ? ' @ '+ex.target_weight : ''}${ex.rpe ? ' RPE '+ex.rpe : ''}` : '—'

        return (
          <>
            <div onClick={()=>setShowDiff(false)}
              style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.8)', zIndex:300 }}/>
            <div style={{ position:'fixed', top:'50%', left:'50%', transform:'translate(-50%,-50%)', background:t.surface, border:'1px solid '+t.border, borderRadius:20, padding:20, width:'95%', maxWidth:1100, zIndex:301, fontFamily:"'DM Sans',sans-serif", maxHeight:'92vh', overflowY:'auto' as const }}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
                <div style={{ fontSize:16, fontWeight:800 }}>🔍 Compare weeks</div>
                <button onClick={()=>setShowDiff(false)}
                  style={{ background:'none', border:'none', color:t.textMuted, fontSize:20, cursor:'pointer' }}>✕</button>
              </div>

              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:14, marginBottom:14 }}>
                <select value={diffWeekA} onChange={e=>setDiffWeekA(Number(e.target.value))}
                  style={{ background:t.surfaceUp, border:'1px solid '+t.purple+'40', borderRadius:8, padding:'8px 12px', fontSize:13, fontWeight:700, color:t.purple, fontFamily:"'DM Sans',sans-serif" }}>
                  {weeks.map(w => <option key={w} value={w}>Week {w}</option>)}
                </select>
                <select value={diffWeekB} onChange={e=>setDiffWeekB(Number(e.target.value))}
                  style={{ background:t.surfaceUp, border:'1px solid '+t.teal+'40', borderRadius:8, padding:'8px 12px', fontSize:13, fontWeight:700, color:t.teal, fontFamily:"'DM Sans',sans-serif" }}>
                  {weeks.map(w => <option key={w} value={w}>Week {w}</option>)}
                </select>
              </div>

              {pairs.map((pair, idx) => {
                const aExs = (pair.a?.block_exercises || []).slice().sort((x:any,y:any)=>x.order_index-y.order_index)
                const bExs = (pair.b?.block_exercises || []).slice().sort((x:any,y:any)=>x.order_index-y.order_index)
                const maxRows = Math.max(aExs.length, bExs.length)
                return (
                  <div key={idx} style={{ marginBottom:14, background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:12, overflow:'hidden' }}>
                    <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:0, background:t.surfaceHigh }}>
                      <div style={{ padding:'8px 12px', fontSize:12, fontWeight:800, color:t.purple, borderRight:'1px solid '+t.border }}>
                        {pair.a ? (pair.a.day_label || pair.a.name || `Day ${pair.a.order_index+1}`) : <span style={{ color:t.textMuted, fontStyle:'italic' }}>(no match)</span>}
                      </div>
                      <div style={{ padding:'8px 12px', fontSize:12, fontWeight:800, color:t.teal }}>
                        {pair.b ? (pair.b.day_label || pair.b.name || `Day ${pair.b.order_index+1}`) : <span style={{ color:t.textMuted, fontStyle:'italic' }}>(no match)</span>}
                      </div>
                    </div>
                    {Array.from({ length: maxRows }).map((_, r) => {
                      const aEx = aExs[r], bEx = bExs[r]
                      const aLine = fmtEx(aEx)
                      const bLine = fmtEx(bEx)
                      const changed = aEx && bEx && aLine !== bLine
                      const onlyA = aEx && !bEx
                      const onlyB = !aEx && bEx
                      return (
                        <div key={r} style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:0, borderTop:'1px solid '+t.border }}>
                          <div style={{ padding:'8px 12px', borderRight:'1px solid '+t.border, background: onlyA ? t.redDim : changed ? t.yellowDim : 'transparent' }}>
                            {aEx ? (
                              <>
                                <div style={{ fontSize:12, fontWeight:700, color:t.text }}>{aEx.exercise?.name || aEx.slot_constraint || 'Exercise'}</div>
                                <div style={{ fontSize:11, color:t.textDim, marginTop:2 }}>{aLine}</div>
                              </>
                            ) : <div style={{ fontSize:11, color:t.textMuted, fontStyle:'italic' }}>—</div>}
                          </div>
                          <div style={{ padding:'8px 12px', background: onlyB ? t.greenDim : changed ? t.yellowDim : 'transparent' }}>
                            {bEx ? (
                              <>
                                <div style={{ fontSize:12, fontWeight:700, color:t.text }}>{bEx.exercise?.name || bEx.slot_constraint || 'Exercise'}</div>
                                <div style={{ fontSize:11, color:changed ? t.yellow : t.textDim, marginTop:2 }}>{bLine}</div>
                              </>
                            ) : <div style={{ fontSize:11, color:t.textMuted, fontStyle:'italic' }}>—</div>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              })}

              <div style={{ display:'flex', gap:14, fontSize:11, color:t.textMuted, padding:'8px 4px' }}>
                <span>🟡 changed</span>
                <span style={{ color:t.red }}>🔴 only in W{diffWeekA}</span>
                <span style={{ color:t.green }}>🟢 only in W{diffWeekB}</span>
              </div>
            </div>
          </>
        )
      })()}

      {/* Open Slot Modal */}
      {openSlotModal && (
        <>
          <div onClick={()=>{ setOpenSlotModal(null); setSlotConstraint(''); setSlotFilterType('none'); setSlotFilterValue('') }} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.8)', zIndex:300 }}/>
          <div style={{ position:'fixed', top:'50%', left:'50%', transform:'translate(-50%,-50%)', background:t.surface, border:'1px solid '+t.border, borderRadius:20, padding:24, width:'92%', maxWidth:420, zIndex:301, fontFamily:"'DM Sans',sans-serif", maxHeight:'90vh', overflowY:'auto' as const }}>
            <div style={{ fontSize:16, fontWeight:800, marginBottom:16 }}>🎲 Add Open Slot</div>

            {/* Label */}
            <div style={{ marginBottom:14 }}>
              <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Label (what client sees)</div>
              <input autoFocus value={slotConstraint} onChange={e=>setSlotConstraint(e.target.value)}
                placeholder="e.g. Chest Exercise, Cardio of Choice, Pull Movement..."
                style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", boxSizing:'border-box' as const, colorScheme:'dark' }}/>
            </div>

            {/* Filter type */}
            <div style={{ marginBottom:12 }}>
              <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Filter Library By</div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr 1fr', gap:5 }}>
                {([['none','🎯 All'],['muscle','💪 Muscle'],['movement','🔄 Movement'],['equipment','🏋️ Equipment']] as const).map(([type, label]) => (
                  <button key={type} onClick={()=>{ setSlotFilterType(type as any); setSlotFilterValue('') }}
                    style={{ padding:'7px 4px', borderRadius:8, border:`1px solid ${slotFilterType===type?t.teal:t.border}`, background:slotFilterType===type?t.tealDim:'transparent', color:slotFilterType===type?t.teal:t.textMuted, fontSize:10, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", textAlign:'center' as const }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Filter value picker */}
            {slotFilterType !== 'none' && (
              <div style={{ marginBottom:14 }}>
                <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>
                  {slotFilterType === 'muscle' ? 'Muscle Group' : slotFilterType === 'movement' ? 'Movement Pattern' : 'Equipment'}
                </div>
                <select value={slotFilterValue} onChange={e=>setSlotFilterValue(e.target.value)}
                  style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.teal+'60', borderRadius:9, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const }}>
                  <option value="">-- Pick one --</option>
                  {slotFilterType === 'muscle' && (<>
                    <option key="Abductors" value="Abductors">Abductors</option>
                    <option key="Adductors" value="Adductors">Adductors</option>
                    <option key="Biceps" value="Biceps">Biceps</option>
                    <option key="Calves" value="Calves">Calves</option>
                    <option key="Cardio" value="Cardio">Cardio</option>
                    <option key="Chest" value="Chest">Chest</option>
                    <option key="Core" value="Core">Core</option>
                    <option key="Forearms" value="Forearms">Forearms</option>
                    <option key="Full Body" value="Full Body">Full Body</option>
                    <option key="Glutes" value="Glutes">Glutes</option>
                    <option key="Hamstrings" value="Hamstrings">Hamstrings</option>
                    <option key="Hip Flexors" value="Hip Flexors">Hip Flexors</option>
                    <option key="Lats" value="Lats">Lats</option>
                    <option key="Lower Back" value="Lower Back">Lower Back</option>
                    <option key="Obliques" value="Obliques">Obliques</option>
                    <option key="Quads" value="Quads">Quads</option>
                    <option key="Rear Delts" value="Rear Delts">Rear Delts</option>
                    <option key="Shoulders" value="Shoulders">Shoulders</option>
                    <option key="Traps" value="Traps">Traps</option>
                    <option key="Triceps" value="Triceps">Triceps</option>
                  </>)}
                  {slotFilterType === 'movement' && (<>
                    <option key="carry" value="carry">Carry</option>
                    <option key="core" value="core">Core</option>
                    <option key="hinge" value="hinge">Hinge</option>
                    <option key="isolation" value="isolation">Isolation</option>
                    <option key="pull" value="pull">Pull</option>
                    <option key="push" value="push">Push</option>
                    <option key="squat" value="squat">Squat</option>
                    <option key="stretch" value="stretch">Stretch</option>
                    <option key="yoga" value="yoga">Yoga</option>
                    <option key="general" value="general">General</option>
                  </>)}
                  {slotFilterType === 'equipment' && (<>
                    <option key="barbell" value="barbell">Barbell</option>
                    <option key="bodyweight" value="bodyweight">Bodyweight</option>
                    <option key="cable" value="cable">Cable</option>
                    <option key="dumbbell" value="dumbbell">Dumbbell</option>
                    <option key="ez bar" value="ez bar">Ez Bar</option>
                    <option key="kettlebell" value="kettlebell">Kettlebell</option>
                    <option key="machine" value="machine">Machine</option>
                    <option key="mat" value="mat">Mat</option>
                    <option key="pull-up bar" value="pull-up bar">Pull-Up Bar</option>
                    <option key="resistance band" value="resistance band">Resistance Band</option>
                    <option key="smith machine" value="smith machine">Smith Machine</option>
                    <option key="trap bar" value="trap bar">Trap Bar</option>
                  </>)}
                </select>
              </div>
            )}

            {/* Format */}
            <div style={{ marginBottom:12 }}>
              <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Format</div>
              <div style={{ display:'flex', gap:6, marginBottom:8 }}>
                {(['reps','time'] as const).map(type => (
                  <button key={type} onClick={()=>setSlotTracking(type)}
                    style={{ flex:1, padding:'7px', borderRadius:8, border:`1px solid ${slotTracking===type?t.teal+'60':t.border}`, background:slotTracking===type?t.tealDim:'transparent', color:slotTracking===type?t.teal:t.textMuted, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {type === 'reps' ? '🔢 Sets & Reps' : '⏱ Sets & Time'}
                  </button>
                ))}
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
                <div>
                  <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, marginBottom:4 }}>Sets</div>
                  <input type="number" value={slotSets} onChange={e=>setSlotSets(e.target.value)} min="1" max="10"
                    style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'8px 10px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const }}/>
                </div>
                {slotTracking === 'reps' ? (
                  <div>
                    <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, marginBottom:4 }}>Reps</div>
                    <input value={slotReps} onChange={e=>setSlotReps(e.target.value)} placeholder="e.g. 8-10"
                      style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'8px 10px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const }}/>
                  </div>
                ) : (
                  <div>
                    <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, marginBottom:4 }}>Duration (min)</div>
                    <input type="number" value={slotDuration} onChange={e=>setSlotDuration(e.target.value)} min="1"
                      style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'8px 10px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const }}/>
                  </div>
                )}
              </div>
            </div>

            {/* Role */}
            <div style={{ marginBottom:18 }}>
              <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Role</div>
              <div style={{ display:'flex', gap:5, flexWrap:'wrap' as const }}>
                {([['warmup','🔥 Warm-Up',t.teal],['main','💪 Main',t.orange],['cooldown','🧘 Cool-Down',t.purple],['finisher','🔴 Finisher',t.red]] as const).map(([role,label,color])=>(
                  <button key={role} onClick={()=>setSlotRole(role as string)}
                    style={{ padding:'6px 11px', borderRadius:8, border:`1px solid ${slotRole===role?color:t.border}`, background:slotRole===role?color+'18':'transparent', color:slotRole===role?color:t.textMuted, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display:'flex', gap:8 }}>
              <button onClick={()=>{ setOpenSlotModal(null); setSlotConstraint(''); setSlotFilterType('none'); setSlotFilterValue('') }}
                style={{ flex:1, background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, padding:'11px', fontSize:13, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                Cancel
              </button>
              <button
                onClick={()=>addOpenSlot(openSlotModal.blockId, slotConstraint, slotRole)}
                disabled={slotFilterType !== 'none' && !slotFilterValue}
                style={{ flex:2, background:slotFilterType !== 'none' && !slotFilterValue ? t.surfaceHigh : `linear-gradient(135deg,${t.yellow},${t.yellow}cc)`, border:'none', borderRadius:10, padding:'11px', fontSize:13, fontWeight:800, color:slotFilterType !== 'none' && !slotFilterValue ? t.textMuted : '#000', cursor:slotFilterType !== 'none' && !slotFilterValue ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                🎲 Add Open Slot
              </button>
            </div>
          </div>
        </>
      )}

    </>
  )
}


// ── CalendarView ─────────────────────────────────────────────────────────
const DAYS = trainingWeekdays

function CalendarView({ blocks, weeks, activeWeek, setActiveWeek, onBlocksChange, onEditWeek }: {
  blocks:any[], weeks:number[], activeWeek:number, setActiveWeek:(week:number)=>void,
  onBlocksChange:(b:any[])=>void, onEditWeek:(w:number)=>void
}) {
  const [assigning,setAssigning]=useState<string|null>(null)

  const weekBlocks = blocks.filter(b => b.week_number === activeWeek)
  const scheduled = weekBlocks.filter(b => b.day_of_week)
  const unscheduled = weekBlocks.filter(b => !b.day_of_week)
  const blocksForDay = (day: string) => scheduled.filter(b => b.day_of_week === day).sort((a,b) => a.order_index - b.order_index)
  const exCount = (block: any) => (block.block_exercises || []).length

  const [dragging, setDragging] = useState<string|null>(null)
  const [hoverDay, setHoverDay] = useState('')
  function assignDay(id:string,day:string|null){
    const block=weekBlocks.find(b=>b.id===id)
    if(!block || block.day_of_week===day)return
    setAssigning(null)
    onBlocksChange(blocks.map(b=>b.id===id?{...b,day_of_week:day}:b))
  }
  const dragProps = (id:string) => ({
    draggable:true,
    onDragStart:(e:React.DragEvent) => {
      e.dataTransfer.effectAllowed='move'
      e.dataTransfer.setData('text/plain',id)
      setDragging(id)
      setAssigning(null)
    },
    onDragEnd:()=>{setDragging(null);setHoverDay('')},
  })

  return (
    <div style={{ maxWidth:1200, margin:'0 auto', padding:24, fontFamily:"'DM Sans',sans-serif" }}>

      {/* Week selector */}
      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:20, flexWrap:'wrap' as const }}>
        <span style={{ fontSize:12, fontWeight:700, color:t.textMuted }}>Week:</span>
        {weeks.map((w,i) => (
          <button key={w} onClick={()=>{setAssigning(null);setActiveWeek(w)}}
            style={{ padding:'5px 14px', borderRadius:20, border:'1px solid '+(activeWeek===w?WEEK_COLORS[i%8]+'60':t.border), background:activeWeek===w?WEEK_COLORS[i%8]+'18':'transparent', color:activeWeek===w?WEEK_COLORS[i%8]:t.textMuted, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", transition:'all 0.15s' }}>
            Week {w}
          </button>
        ))}
        <button onClick={()=>onEditWeek(activeWeek)}
          style={{ marginLeft:'auto', padding:'5px 14px', borderRadius:20, border:'1px solid '+t.border, background:'transparent', color:t.textDim, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
          ✏️ Edit in Builder
        </button>
      </div>

      <div style={{color:t.textDim,fontSize:13,paddingBottom:14}}>Drag a workout onto a day or choose a workout and a day. Save changes to update the plan.</div>
      <div style={{overflowX:'auto',marginBottom:16}}>
      <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:8,minWidth:810}}>
        {DAYS.map(day => (
          <div key={day} style={{ textAlign:'center', padding:'8px 4px', fontSize:12, fontWeight:800, color:t.textMuted, background:t.surface, border:'1px solid '+t.border, borderRadius:10 }}>
            {day}
          </div>
        ))}
        {DAYS.map(day => {
          const dayBlocks = blocksForDay(day)
          const isTarget = !!assigning || hoverDay===day
          return (
            <div key={day}
              onDragOver={e=>{if (dragging) { e.preventDefault(); setHoverDay(day) }}}
              onDrop={e=>{e.preventDefault(); if (dragging) assignDay(dragging,day); setHoverDay(''); setDragging(null)}}
              onClick={() => { if (assigning) assignDay(assigning, day) }}
              style={{ minHeight:120, background: isTarget ? t.tealDim : t.surface, border:'1px solid '+(isTarget?t.teal+'60':t.border), borderRadius:10, padding:'8px', cursor:isTarget?'pointer':'default', transition:'all 0.15s' }}>
              {dayBlocks.length === 0 && isTarget && (
                <div style={{ height:'100%', minHeight:80, display:'flex', alignItems:'center', justifyContent:'center', fontSize:11, color:t.teal, fontWeight:700 }}>
                  + Drop here
                </div>
              )}
              {dayBlocks.map(block => (
                <div key={block.id} {...dragProps(block.id)} style={{ cursor:'grab', background:t.surfaceHigh, border:'1px solid '+(assigning===block.id?t.teal:t.border), borderRadius:8, padding:'8px 10px', marginBottom:6, position:'relative' as const }}>
                  <button onClick={e=>{e.stopPropagation();setAssigning(assigning===block.id?null:block.id)}}
                    style={{ background:'none', padding:0, marginBottom:6, color:t.textDim, border:0, fontSize:11, cursor:'pointer' }}>⠿ Move</button>
                  <div style={{ fontSize:11, fontWeight:800, color:t.teal, marginBottom:3, paddingRight:16 }}>{block.day_label || block.name}</div>
                  <div style={{ fontSize:10, color:t.textMuted, marginBottom:4 }}>{exCount(block)} exercise{exCount(block)!==1?'s':''}</div>
                  {(block.block_exercises||[]).slice(0,3).map((ex:any,i:number) => (
                    <div key={i} style={{ fontSize:10, color:t.textDim, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', marginBottom:1 }}>
                      {i+1}. {ex.exercise?.name}
                    </div>
                  ))}
                  {exCount(block) > 3 && <div style={{ fontSize:9, color:t.textMuted, marginTop:2 }}>+{exCount(block)-3} more</div>}
                  <button onClick={e=>{ e.stopPropagation(); assignDay(block.id, null) }}
                    style={{ position:'absolute', top:5, right:6, background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:11, lineHeight:1, padding:2 }} title="Remove">✕</button>
                </div>
              ))}
            </div>
          )
        })}
      </div>

      </div>
      {/* Assign prompt banner */}
      {assigning && (
        <div style={{ background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:12, padding:'12px 16px', marginBottom:16, display:'flex', alignItems:'center', gap:10 }}>
          <span style={{ fontSize:13, fontWeight:700, color:t.teal, flex:1 }}>
            📅 Click a day above to schedule "{blocks.find(b=>b.id===assigning)?.day_label || 'workout'}"
          </span>
          <button onClick={()=>setAssigning(null)} style={{ background:'none', border:'1px solid '+t.teal+'40', borderRadius:8, padding:'4px 12px', color:t.teal, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
            Cancel
          </button>
        </div>
      )}

      {/* Unscheduled tray */}
      <div>
        <div style={{ fontSize:12, fontWeight:800, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:10 }}>
          Unscheduled — Week {activeWeek} ({unscheduled.length})
        </div>
        {unscheduled.length === 0 ? (
          <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:12, padding:'20px', textAlign:'center' }}>
            <div style={{ fontSize:20, marginBottom:6 }}>✅</div>
            <div style={{ fontSize:13, color:t.textMuted }}>All workouts scheduled for Week {activeWeek}!</div>
          </div>
        ) : (
          <div style={{ display:'flex', gap:10, flexWrap:'wrap' as const }}>
            {unscheduled.map(block => (
              <div key={block.id} {...dragProps(block.id)}
                onClick={() => { setAssigning(assigning===block.id ? null : block.id) }}
                style={{ background:assigning===block.id?t.tealDim:t.surface, border:'1px solid '+(assigning===block.id?t.teal:t.border), borderRadius:12, padding:'12px 16px', cursor:'pointer', minWidth:160, transition:'all 0.15s' }}>
                <div style={{ fontSize:13, fontWeight:800, color:assigning===block.id?t.teal:t.text, marginBottom:3 }}>{block.day_label || block.name}</div>
                <div style={{ fontSize:11, color:t.textMuted, marginBottom:6 }}>{exCount(block)} exercise{exCount(block)!==1?'s':''}</div>
                <div style={{ fontSize:11, fontWeight:700, color:assigning===block.id?t.teal:t.textDim }}>
                  {assigning===block.id ? '↑ Click a day above' : '📅 Schedule'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

    </div>
  )
}
