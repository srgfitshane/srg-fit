export type LibraryExercise = {
  id:string; name:string; muscles:string[]; equipment?:string; equipment_list?:string[]
  movement_pattern?:string; video_url?:string; video_url_female?:string; image_url?:string
  is_timed?:boolean; default_duration_seconds?:number
}
export type Lift = {
  id:string; exercise_id:string|null; exercise?:Partial<LibraryExercise>|null
  sets:number; reps:string; target_weight?:string; weight_unit?:string; rest_seconds:number|null
  tracking_type?:string; duration_seconds?:number|null; exercise_role:string
  superset_group?:string|null; tempo?:string; rpe?:string; tut?:string; progression_note?:string; notes?:string
  is_open_slot?:boolean; slot_filter_type?:string|null; slot_filter_value?:string|null; slot_constraint?:string|null
  order_index:number
}
export type Day = {
  id:string; name:string; day_label?:string; day_of_week?:string|null
  group_types:Record<string,string>; block_exercises:Lift[]; order_index:number; week_number:number
  description?:string|null; block_label?:string; workout_type?:string; difficulty?:string; estimated_duration_mins?:number
}

export const libraryColumns = 'id,name,muscles,equipment,equipment_list,movement_pattern,difficulty,video_url,video_url_female,image_url,is_timed,default_duration_seconds'

export function equipmentOf(ex:LibraryExercise) {
  const items = ex.equipment_list?.length ? ex.equipment_list : [ex.equipment || '']
  return items.map(s=>s?.trim().toLowerCase()).filter(Boolean)
}

export function newLift(ex:LibraryExercise, role = 'main'):Lift {
  return { id:crypto.randomUUID(), exercise_id:ex.id, exercise:{name:ex.name,muscles:ex.muscles,movement_pattern:ex.movement_pattern},
    sets:3, reps:ex.is_timed ? '' : '8-10', rest_seconds:90, exercise_role:role,
    tracking_type:ex.is_timed?'time':'reps', duration_seconds:ex.is_timed ? ex.default_duration_seconds || 30 : null,
    order_index:0 }
}

export function titleOf(row:Lift) {
  return row.is_open_slot ? row.slot_constraint || 'Client’s choice' : row.exercise?.name || 'Exercise'
}

export function fromTemplate(e:any,library:LibraryExercise[]):Lift {
  const ex = library.find(x=>x.id===e.exercise_id)
  return { id:e.id || crypto.randomUUID(), exercise_id:e.exercise_id, exercise:{name:ex?.name || e.exercise_name,muscles:ex?.muscles,movement_pattern:e.exercise_type},
    sets:e.sets_prescribed ?? 3, reps:e.reps_prescribed ?? '', target_weight:e.weight_prescribed,
    rest_seconds:e.rest_seconds, tracking_type:e.tracking_type || 'reps', duration_seconds:e.duration_seconds,
    exercise_role:e.exercise_role || 'main', superset_group:e.superset_group, tempo:e.tempo, rpe:e.rpe,
    tut:e.tut, notes:e.notes, progression_note:e.progression_note, is_open_slot:!!e.is_open_slot,
    slot_filter_type:e.slot_filter_type, slot_filter_value:e.slot_filter_value, slot_constraint:e.slot_constraint,
    order_index:e.order_index }
}

export function templateRows(day:Day) {
  return day.block_exercises.map((row,i)=>({
    exercise_id:row.exercise_id, exercise_name:titleOf(row), exercise_type:row.exercise?.movement_pattern || 'strength',
    sets_prescribed:row.sets, reps_prescribed:row.reps, weight_prescribed:row.target_weight || null,
    rest_seconds:row.rest_seconds, tracking_type:row.tracking_type || 'reps',
    duration_seconds:row.tracking_type==='time'?row.duration_seconds:null,
    exercise_role:row.exercise_role || 'main', superset_group:row.superset_group || null,
    group_type:row.superset_group ? day.group_types?.[row.superset_group] || 'straight' : null,
    rpe:row.rpe || null, tut:row.tut || null, tempo:row.tempo || null, progression_note:row.progression_note || null,
    notes:row.notes || null, is_open_slot:!!row.is_open_slot, slot_constraint:row.slot_constraint || null,
    slot_filter_type:row.slot_filter_type || null, slot_filter_value:row.slot_filter_value || null, order_index:i,
  }))
}

export function templateDay(template:any, library:LibraryExercise[], week=1, index=0):Day {
  const rows = [...(template.workout_template_exercises || [])].sort((a,b)=>a.order_index-b.order_index)
  return {
    id:crypto.randomUUID(),name:template.title,day_label:template.title,week_number:week,order_index:index,
    group_types:Object.fromEntries(rows.filter(e=>e.superset_group).map(e=>[e.superset_group,e.group_type || 'straight'])),
    block_exercises:rows.map(e=>({...fromTemplate(e,library),id:crypto.randomUUID()})),
  }
}

export function copyDay(day:Day,week:number,index:number):Day {
  const copy=structuredClone(day)
  copy.id=crypto.randomUUID()
  copy.week_number=week
  copy.order_index=index
  for(const row of copy.block_exercises){
    row.id=crypto.randomUUID()
    if('block_id' in row)row.block_id=copy.id
  }
  return copy
}

export const trainingWeekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']

// Append independent workouts without changing any existing day or its order.
export function addWorkoutDays(plan:Day[], source:Day, week:number, weekdays:string[]) {
  const existing=plan.filter(day=>day.week_number===week)
  const start=Math.max(-1,...existing.map(day=>day.order_index))+1
  const original=existing.find(day=>day.id===source.id)
  const targets=weekdays.length
    ? trainingWeekdays.filter(day=>weekdays.includes(day) && day!==original?.day_of_week)
    : [null]
  return targets.map((weekday,index)=>{
    const day=copyDay(source,week,start+index)
    day.description=existing[0]?.description
    day.day_of_week=weekday
    return day
  })
}

export function rowError(day:Day) {
  const invalid = day.block_exercises.find(e=>!(Number.isInteger(e.sets) && e.sets>0)
    || (e.rest_seconds!=null && (!Number.isInteger(e.rest_seconds) || e.rest_seconds<0))
    || (e.tracking_type==='time' && !(Number.isInteger(e.duration_seconds) && Number(e.duration_seconds)>0)))
  return invalid ? 'Check sets, duration and rest for '+titleOf(invalid)+'.' : ''
}

function payload(d:Day,original:boolean) {
  const {id,name,day_label,day_of_week,week_number,order_index,description,block_label,workout_type,difficulty,estimated_duration_mins,group_types}=d
  return {id,name,day_label,day_of_week,week_number,order_index,description,block_label,workout_type,difficulty,estimated_duration_mins,group_types,
    block_exercises:d.block_exercises.map(({exercise,...row},i)=>original ? row : {...row,order_index:i})}
}

export function planChanges(original:Day[], edited:Day[]) {
  const oldDays = new Map(original.map(d=>[d.id,d]))
  const newDays = new Map(edited.map(d=>[d.id,d]))
  const changed = (a:Day,b?:Day)=> !b || (a!==b && JSON.stringify(a)!==JSON.stringify(b))
  return {
    p_before:original.filter(d=>changed(d,newDays.get(d.id))).map(d=>payload(d,true)),
    p_after:edited.filter(d=>changed(d,oldDays.get(d.id))).map(d=>payload(d,false)),
  }
}

export function nextLetter(day:Day) {
  const used = new Set(day.block_exercises.map(row=>row.superset_group))
  for(let i=0;i<26;i++) if(!used.has(String.fromCharCode(65+i)))return String.fromCharCode(65+i)
  let i=27
  while(used.has('G'+i))i++
  return 'G'+i
}

// A chain is one unit when moved to another day. Its letter is local to the day.
export function moveLift(days:Day[], source:string, rowId:string, destination:string, insertBefore?:string):Day[] {
  const from = days.find(d=>d.id===source), to = days.find(d=>d.id===destination)
  const row = from?.block_exercises.find(e=>e.id===rowId)
  if (!from || !to || !row || rowId===insertBefore) return days
  const group = row.superset_group
  const anchor = to.block_exercises.find(e=>e.id===insertBefore)
  const inGroup = from===to && group && group===anchor?.superset_group
  const moving = from.block_exercises.filter(e=>e===row || (group && !inGroup && e.superset_group===group))
  const remaining = from.block_exercises.filter(e=>!moving.includes(e))
  const target = from===to ? remaining : [...to.block_exercises]
  let offset = !anchor ? target.length : anchor.superset_group && !inGroup
    ? target.findIndex(e=>e.superset_group===anchor.superset_group) : target.indexOf(anchor)
  if(anchor && from===to && from.block_exercises.indexOf(row)<from.block_exercises.indexOf(anchor)){
    offset+=anchor.superset_group && !inGroup ? target.filter(r=>r.superset_group===anchor.superset_group).length : 1
  }
  const formats = {...to.group_types}
  let incoming = moving
  if (from!==to && group) {
    const letter = target.some(e=>e.superset_group===group) ? nextLetter(to) : group
    formats[letter] = from.group_types?.[group] || 'straight'
    incoming = moving.map(e=>({...e,superset_group:letter}))
  }
  target.splice(offset<0?target.length:offset,0,...incoming)
  return days.map(d=>d===to ? withRows(d,target,formats) : d===from ? withRows(d,remaining) : d)
}

// Keep each named group contiguous without collecting all straight sets into one section.
export function withRows(day:Day, rows:Lift[], formats=day.group_types):Day {
  const placed = new Set<string>()
  const ordered:Lift[]=[]
  for(const e of rows) {
    const key=e.superset_group
    if(!key) ordered.push(e)
    else if(!placed.has(key)) {
      ordered.push(...rows.filter(x=>x.superset_group===key))
      placed.add(key)
    }
  }
  return {...day,group_types:Object.fromEntries([...placed].map(k=>[k,formats?.[k] || 'straight'])),
    block_exercises:ordered.map((e,i)=>({...e,order_index:i}))}
}

export function summarizeDay(day:Day, library:Map<string,LibraryExercise>) {
  const muscles = new Map<string,number>()
  const rest = new Map<string,{rounds:number,seconds:number}>()
  let sets=0, seconds=0
  for(const row of day.block_exercises) {
    const n=Math.max(0,row.sets || 0)
    sets+=n
    const tags=library.get(row.exercise_id || '')?.muscles || row.exercise?.muscles || []
    for(const tag of new Set(tags.length ? tags : [row.is_open_slot?'Client choice':'Unspecified'])) {
      muscles.set(tag,(muscles.get(tag)||0)+n)
    }
    const reps=String(row.reps || '').trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/)
    const time = row.tempo?.trim().match(/^(\d)[- ]?(\d)[- ]?(\d)[- ]?(\d)$/)
    const perRep = time ? time.slice(1).reduce((a,b)=>a+Number(b),0) : 3
    seconds+=n*(row.tracking_type==='time' ? Number(row.duration_seconds || 0)
      : reps ? (Number(reps[1])+Number(reps[2] || reps[1]))/2*perRep : 30)
    const group=row.superset_group
    const key=group && ['superset','triset','circuit','contrast','giant'].includes(day.group_types?.[group]) ? 'chain:'+group : row.id
    const prev=rest.get(key)
    rest.set(key,{rounds:Math.max(n,prev?.rounds || 0),seconds:Math.max(row.rest_seconds ?? 0,prev?.seconds || 0)})
  }
  for(const item of rest.values())seconds+=Math.max(0,item.rounds-1)*item.seconds
  seconds+=Math.max(0,day.block_exercises.length-1)*45
  return { sets, minutes:Math.ceil(seconds/60), muscles:[...muscles.entries()].sort((a,b)=>b[1]-a[1]) }
}

export function previousEfforts(sessions:any[]) {
  const results = new Map<string,{date:string;sets:string[]}>()
  for(const session of sessions) for(const row of session.session_exercises || []) {
    if(!row.exercise_id || results.has(row.exercise_id) || row.skipped)continue
    const sets=(row.exercise_sets || []).filter((s:any)=>!s.skipped && !s.is_warmup && (s.reps_completed>0 || s.duration_seconds>0))
      .sort((a:any,b:any)=>a.set_number-b.set_number)
      .map((s:any)=>[s.weight_value>0 ? s.weight_value+' '+(s.weight_unit || '') : '',s.reps_completed>0 ? s.reps_completed+' reps' : s.duration_seconds+'s'].filter(Boolean).join(' × '))
    if(sets.length)results.set(row.exercise_id,{date:session.completed_at,sets})
  }
  return results
}

export async function loadLibrary(db:ReturnType<typeof import('./supabase-browser').createClient>) {
  const library:LibraryExercise[]=[]
  for(let i=0;;i+=1000){
    const {data,error}=await db.from('exercises').select(libraryColumns).order('name').order('id').range(i,i+999)
    if(error)throw error
    library.push(...(data || []))
    if(!data || data.length<1000)return library
  }
}

// Match repeated exercises by occurrence within the same day, not just name.
export function progressLoads(days:Day[],amount:number,unit:'lbs'|'%',roles:'main'|'all'|'main_secondary') {
  let touched=0
  const updated=new Map<string,Day>()
  const bySlot=new Map<string,Day>()
  const weight=(value?:string)=>String(value || '').trim().match(/^(\d+(?:\.\d+)?)\s*(lbs?|kgs?)?$/i)
  const keys=days.map(d=>d.week_number+'/'+d.order_index)
  if(new Set(keys).size!==keys.length)return {next:days,touched:0}
  const ordered=[...days].sort((a,b)=>a.week_number-b.week_number)
  for(const day of ordered) {
    const previous=bySlot.get((day.week_number-1)+'/'+day.order_index)
    const rows=day.block_exercises.map((row,i)=>{
      if(!previous || !row.exercise_id || row.is_open_slot || (roles!=='all' && row.exercise_role!=='main'
        && !(roles==='main_secondary' && row.exercise_role==='secondary')))return row
      const same=(r:Lift)=>r.exercise_id===row.exercise_id && r.exercise_role===row.exercise_role
      const index=day.block_exercises.slice(0,i).filter(same).length
      const source=previous.block_exercises.filter(same)[index]
      const base=weight(source?.target_weight)
      const target=weight(row.target_weight)
      if(!base || !target)return row
      const kg=(v:string)=>/^kg/i.test(v || '')
      const sourceKg=kg(base[2] || source.weight_unit || '')
      const targetKg=kg(target[2] || row.weight_unit || '')
      if(sourceKg!==targetKg || (unit==='lbs' && sourceKg))return row
      const value=Number(base[1])*(unit==='%'?1+amount/100:1)+(unit==='lbs'?amount:0)
      if(!Number.isFinite(value) || value<=0)return row
      const next=String(Math.round(value*10)/10)+(target[2]?' '+target[2]:'')
      if(next===row.target_weight)return row
      touched++
      return {...row,target_weight:next}
    })
    const result={...day,block_exercises:rows}
    bySlot.set(day.week_number+'/'+day.order_index,result)
    updated.set(day.id,result)
  }
  const next=days.map(day=>updated.get(day.id)!)
  return {next,touched}
}

export async function copyProgramDays(db:ReturnType<typeof import('./supabase-browser').createClient>,source:string,destination:string) {
  const {data,error}=await db.from('workout_blocks').select('*,block_exercises(*)').eq('program_id',source)
    .order('week_number').order('order_index')
  if(error)throw error
  if(!data?.length)return
  const days=data.map((block:any)=>copyDay({
    ...block,block_exercises:[...block.block_exercises].sort((a,b)=>a.order_index-b.order_index),
  },block.week_number,block.order_index))
  const result=await db.rpc('save_builder_days',{p_program:destination,...planChanges([],days)})
  if(result.error || result.data!==days.length)throw result.error || new Error('Could not copy workout days.')
}
