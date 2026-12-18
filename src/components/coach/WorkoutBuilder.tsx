'use client'

import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { resolveSignedMediaUrl } from '@/lib/media'
import {
  equipmentOf, moveLift, newLift, nextLetter, previousEfforts, summarizeDay, titleOf, withRows,
  type Day, type LibraryExercise, type Lift,
} from '@/lib/workout-builder'
import './workout-builder.css'

const roles = { main:'💪 Main', secondary:'Secondary', accessory:'Accessory', variation:'Variation', warmup:'🔥 Warm-up', cooldown:'🧘 Cool-down', finisher:'🔴 Finisher' }
const formats = { straight:'Straight sets', superset:'⚡ Superset', triset:'🔺 Tri-set', circuit:'🔄 Circuit', amrap:'🔥 AMRAP', emom:'⏱ EMOM', cluster:'💥 Cluster sets', dropset:'📉 Drop set', contrast:'Contrast / PAP', giant:'Giant set' }
const daysOfWeek = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']

type Drag = {exercise:LibraryExercise} | {day:string;row:string}
type Props = {
  days:Day[]; selected:string; clientId?:string; coachId:string; library:LibraryExercise[]
  onSelect:(id:string)=>void; onChange:(days:Day[])=>void; onSwap:(id:string,index:number)=>void
  onSlot:(id:string)=>void; onAdd?:(id:string,role:string)=>void; onAddDay?:()=>void
  tools?:(day:Day)=>ReactNode; children?:ReactNode; disabled?:boolean
  onEstimate?:(minutes:number)=>void
}

function Demo({exercise,close}:{exercise:LibraryExercise;close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [url,setUrl]=useState<string|null>(null)
  const [error,setError]=useState(false)
  const video=exercise.video_url || exercise.video_url_female
  useEffect(()=>{
    let ignore=false
    dialog.current?.showModal()
    resolveSignedMediaUrl(createClient(),'exercise-videos',video || exercise.image_url)
      .then(src=>{ if (!ignore) { setUrl(src); setError(!src) } })
      .catch(()=>{ if (!ignore) setError(true) })
    return ()=>{ignore=true}
  },[exercise,video])
  return <dialog ref={dialog} className="wb-demo" aria-label={exercise.name+' demonstration'} onClose={close} onClick={e=>{if(e.target===dialog.current)close()}}>
    <header><strong>{exercise.name}</strong><button autoFocus onClick={close} aria-label="Close demonstration">✕</button></header>
    {error ? <p role="alert">Demo unavailable.</p> : !url ? <p>Loading…</p> : video ?
      <video controls playsInline preload="metadata" src={url} onError={()=>setError(true)}/> :
      <img alt={exercise.name} src={url} onError={()=>setError(true)}/>}
  </dialog>
}

function Picker({library,coachId,add,start,end,disabled}:{
  library:LibraryExercise[];coachId:string;add:(ex:LibraryExercise)=>void
  start:(ev:DragEvent,item:Drag)=>void;end:()=>void;disabled:boolean
}) {
  const [query,search]=useState('')
  const [muscle,setMuscle]=useState('')
  const [equipment,setEquipment]=useState('')
  const [pattern,setPattern]=useState('')
  const [favoritesOnly,setFavoritesOnly]=useState(false)
  const [limit,setLimit]=useState(40)
  const [demo,setDemo]=useState<LibraryExercise|null>(null)
  const key='builder-favorites:'+coachId
  const [favorites,setFavorites]=useState<string[]>(()=>{
    try {
      const ids=JSON.parse(localStorage.getItem(key) || '[]')
      return Array.isArray(ids) ? ids : []
    } catch { return [] }
  })
  const [storageError,setStorageError]=useState(false)
  const toggle=(id:string)=>{
    const updated=favorites.includes(id) ? favorites.filter(x=>x!==id) : [...favorites,id]
    setFavorites(updated)
    try {localStorage.setItem(key,JSON.stringify(updated));setStorageError(false)} catch {setStorageError(true)}
  }
  const options=useMemo(()=>{
    const unique=(tags:string[])=>[...new Set(tags.filter(Boolean))].sort()
    return {muscles:unique(library.flatMap(e=>e.muscles || [])), equipment:unique(library.flatMap(equipmentOf)),
      patterns:unique(library.map(e=>e.movement_pattern || ''))}
  },[library])
  const matches=useMemo(()=>{
    const words=query.trim().toLowerCase().split(/\s+/)
    return library.filter(e=>(!favoritesOnly || favorites.includes(e.id)) &&
      (!muscle || e.muscles?.includes(muscle)) && (!equipment || equipmentOf(e).includes(equipment)) &&
      (!pattern || e.movement_pattern===pattern) && words.every(w=>e.name.toLowerCase().includes(w)))
  },[library,query,muscle,equipment,pattern,favorites,favoritesOnly])
  const list=useRef<HTMLDivElement>(null)
  useEffect(()=>{setLimit(40);list.current?.scrollTo(0,0)},[query,muscle,equipment,pattern,favoritesOnly])
  const filter=(label:string,items:string[],value:string,onChange:(v:string)=>void)=>
    <select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>
      <option value="">{label}</option>
      {items.map(i=><option value={i} key={i}>{i.replace(/_/g,' ')}</option>)}
    </select>
  return <aside className="wb-picker wb-panel">
    <header><h2>🏋️ Exercise library</h2><span className="wb-counter">{matches.length}</span></header>
    <input className="wb-search" type="search" value={query} onChange={e=>search(e.target.value)} aria-label="Search exercises" placeholder="Search exercises…"/>
    <div className="wb-filters">
      {filter('All muscles',options.muscles,muscle,setMuscle)}
      {filter('Equipment',options.equipment,equipment,setEquipment)}
      {filter('Movement',options.patterns,pattern,setPattern)}
      <button aria-pressed={favoritesOnly} onClick={()=>setFavoritesOnly(!favoritesOnly)}>★ Favorites</button>
    </div>
    {storageError && <span role="alert">Favorites can’t be stored on this device.</span>}
    <div ref={list} className="wb-results">
      {matches.slice(0,limit).map(ex=>{
        const favorite=favorites.includes(ex.id)
        return <div className="wb-result" key={ex.id} draggable={!disabled}
          onDragStart={e=>start(e,{exercise:ex})} onDragEnd={end}>
          <button className="wb-star" title="Favorite" aria-label={'Favorite '+ex.name} aria-pressed={favorite}
            onClick={()=>toggle(ex.id)}>{favorite?'★':'☆'}</button>
          <button className="wb-name" disabled={disabled} aria-label={'Add '+ex.name} onClick={()=>add(ex)}>
            <strong>{ex.name}</strong><small>{[ex.muscles?.[0],...equipmentOf(ex)].filter(Boolean).join(' · ')}</small>
          </button>
          {(ex.video_url || ex.video_url_female || ex.image_url) && <button className="wb-play" title="Preview demo"
            aria-label={'Preview '+ex.name} onClick={()=>setDemo(ex)}>▶</button>}
          <button className="wb-plus" title={'Add '+ex.name} aria-label={'Insert '+ex.name} disabled={disabled} onClick={()=>add(ex)}>+</button>
        </div>
      })}
      {!matches.length && <div className="wb-empty">No matches. <button onClick={()=>{search('');setEquipment('');setMuscle('');setPattern('');setFavoritesOnly(false)}}>Reset filters</button></div>}
      {matches.length>limit && <button className="wb-more" onClick={()=>setLimit(n=>n+40)}>Show more ↓</button>}
    </div>
    {demo && <Demo exercise={demo} close={()=>setDemo(null)}/>}
  </aside>
}

function Summary({day,library,clientId,onEstimate}:{day:Day;library:LibraryExercise[];clientId?:string;onEstimate?:Props['onEstimate']}) {
  const lookup=useMemo(()=>new Map(library.map(e=>[e.id,e])),[library])
  const summary=summarizeDay(day,lookup)
  const [history,setHistory]=useState<ReturnType<typeof previousEfforts>|null>(null)
  const [error,setError]=useState(false)
  useEffect(()=>{
    setHistory(null);setError(false)
    if(!clientId)return
    let ignore=false
    createClient().from('workout_sessions')
      .select('completed_at, session_exercises(exercise_id, skipped, exercise_sets(set_number, weight_value, weight_unit, reps_completed, duration_seconds, skipped, is_warmup))')
      .eq('client_id',clientId).not('program_id','is',null).eq('status','completed')
      .not('completed_at','is',null).order('completed_at',{ascending:false}).limit(50)
      .then(({data,error})=>{
        if(ignore)return
        if(error)setError(true)
        else setHistory(previousEfforts(data || []))
      })
    return ()=>{ignore=true}
  },[clientId])
  const lifts=[...new Map(day.block_exercises.filter(e=>e.exercise_id && history?.has(e.exercise_id)).map(e=>[e.exercise_id!,e])).values()]
  return <aside className="wb-summary wb-panel">
    <header><h2>📋 Workout summary</h2></header>
    <div className="wb-totals">
      <div><strong>{day.block_exercises.length}</strong><small>Exercises</small></div>
      <div><strong>{summary.sets}</strong><small>Sets</small></div>
      <div><strong>{summary.minutes}</strong><small>Est. min</small></div>
    </div>
    <details>
      <summary>How time is estimated</summary>
      <p>Timed intervals or reps at the prescribed tempo (typically 3 seconds per rep). Includes rest between sets or rounds, plus 45 seconds between exercises. Actual time varies.</p>
    </details>
    {onEstimate && summary.minutes>0 && <button className="wb-apply" onClick={()=>onEstimate(summary.minutes)}>Use {summary.minutes} min in details</button>}
    <h3>💪 Sets by muscle</h3>
    {!summary.muscles.length && <p>Add exercises to see the breakdown.</p>}
    {summary.muscles.map(([tag,count])=><div key={tag} className="wb-muscle">
      <div><span>{tag}</span><strong>{count}</strong></div>
      <div className="wb-track"><div style={{width:(summary.sets ? 100*count/summary.sets : 0)+'%'}}/></div>
    </div>)}
    {summary.muscles.length>0 && <p>Each set counts toward every tagged muscle.</p>}
    <h3>📈 Previous performance</h3>
    {!clientId ? <p>Open a client’s program to see their last logged working sets.</p> : error ?
      <p role="alert">Couldn’t load workout history.</p> : !history ? <p>Loading history…</p> : !lifts.length ?
      <p>No matching sets in the last 50 completed workouts.</p> :
      lifts.map(l=>{
        const item=history.get(l.exercise_id!)!
        return <div key={l.id} className="wb-history">
          <small>{new Date(item.date).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</small>
          <strong>{titleOf(l)}</strong><p>{item.sets.join(' · ')}</p>
        </div>
      })}
  </aside>
}

export default function WorkoutBuilder({days,selected,library,coachId,clientId,onChange,onSelect,onAddDay,onSlot,onSwap,onAdd,tools,children,disabled=false,onEstimate}:Props) {
  const [drag,setDrag]=useState<Drag|null>(null)
  const [hover,setHover]=useState('')
  const [expanded,expand]=useState('')
  const [role,setRole]=useState('main')
  const [notice,setNotice]=useState('')
  const [mobileLibrary,toggleLibrary]=useState(false)
  const day=days.find(d=>d.id===selected) || days[0]
  useEffect(()=>{setNotice('');expand('')},[day?.id])
  if(!day) return <div className="wb-empty">
    <strong>Start your first week</strong>
    <span>Add three blank days above or start with one workout.</span>
    <button onClick={onAddDay}>＋ Add a day</button>
  </div>
  const rows=day.block_exercises
  const letters=[...new Set(rows.map(e=>e.superset_group).filter(Boolean))] as string[]
  const change=(next:Day)=>onChange(days.map(d=>d.id===next.id ? next : d))
  const edit=(id:string,patch:Partial<Lift>)=>change(withRows(day,rows.map(e=>e.id===id?{...e,...patch}:e)))
  const group=(id:string,key:string)=>{
    const formats={...day.group_types}
    if (key && !letters.includes(key)) formats[key]='superset'
    change(withRows(day,rows.map(e=>e.id===id ? {...e,superset_group:key || null} : e),formats))
  }
  const start=(ev:DragEvent,item:Drag)=>{
    ev.dataTransfer.effectAllowed='exercise' in item ? 'copy':'move'
    ev.dataTransfer.setData('text/plain','exercise' in item?item.exercise.name:item.row)
    setDrag(item)
  }
  const end=()=>{setHover('');setDrag(null)}
  const add=(ex:LibraryExercise, into:Day, before?:string)=>{
    const updated=[...into.block_exercises]
    const row=newLift(ex,role)
    const target=updated.find(e=>e.id===before)
    const at=target?.superset_group ? updated.findIndex(e=>e.superset_group===target.superset_group) : target ? updated.indexOf(target) : updated.length
    updated.splice(at,0,row)
    change(withRows(into,updated))
    setNotice(ex.name+(onAddDay ? ' added to '+(into.day_label || into.name) : ' added.'))
    toggleLibrary(false)
  }
  const move=(id:string,into:Day,before?:string)=>{
    if(disabled)return
    onChange(moveLift(days,day.id,id,into.id,before))
    setNotice(into===day ? 'Order updated.' : 'Moved to '+(into.day_label || into.name))
  }
  const dropTarget=(into:Day,before?:string)=>{
    const id=before || into.id
    return {
      'data-over':hover===id || undefined,
      'data-after':before && drag && 'row' in drag && rows.findIndex(r=>r.id===drag.row)>-1 && rows.findIndex(r=>r.id===drag.row)<rows.findIndex(r=>r.id===before) || undefined,
      onDragOver:(e:DragEvent)=>{
        if(!drag || disabled)return
        e.preventDefault(); e.stopPropagation()
        e.dataTransfer.dropEffect='exercise' in drag?'copy':'move'
        setHover(id)
      },
      onDragLeave:(e:DragEvent)=>{ if(!e.currentTarget.contains(e.relatedTarget as Node|null))setHover(h=>h===id?'':h) },
      onDrop:(e:DragEvent)=>{
        e.preventDefault();e.stopPropagation()
        if(drag && !disabled) {
          if('exercise' in drag) add(drag.exercise,into,before)
          else if(day.id===drag.day) move(drag.row,into,before)
        }
        end()
      },
    }
  }
  const step=(index:number,direction:1|-1)=>{
    const row=rows[index],next=rows[index+direction]
    if(!next)return
    if(direction===-1)move(row.id,day,next.id)
    else move(next.id,day,row.id)
  }
  return <div className={'wb-root'+(mobileLibrary?' wb-open':'')} aria-busy={disabled}>
    <button className="wb-mobile" onClick={()=>toggleLibrary(!mobileLibrary)} aria-expanded={mobileLibrary}>
      {mobileLibrary?'Close library':'＋ Browse exercise library'}</button>
    <Picker key={coachId} coachId={coachId} library={library} disabled={disabled} add={e=>add(e,day)} start={start} end={end}/>
    <div className="wb-center">
      {children}
      {onAddDay && <div className="wb-days" aria-label="Training days">
        {days.map((d,i)=><button key={d.id} {...dropTarget(d)} aria-current={d===day?'step':undefined}
          onClick={()=>onSelect(d.id)}>
          <small>{d.day_of_week || 'Day '+(i+1)} · {d.block_exercises.length} {d.block_exercises.length===1?'exercise':'exercises'}</small>
          <strong>{d.day_label || d.name || 'Untitled day'}</strong>
        </button>)}
        <button className="wb-new" onClick={onAddDay}>＋ Day</button>
      </div>}
      <div className="wb-panel wb-editor">
        {onAddDay && <div className="wb-day-title">
          <input aria-label="Workout day name" value={day.day_label ?? day.name} onChange={e=>change({...day,name:e.target.value,day_label:e.target.value})}/>
          <select aria-label="Schedule weekday" value={day.day_of_week || ''} onChange={e=>change({...day,day_of_week:e.target.value || null})}>
            <option value="">Unscheduled</option>{daysOfWeek.map(d=><option key={d}>{d}</option>)}
          </select>
          {tools?.(day)}
        </div>}
        <div className="wb-config">
          <label>Add as <select value={role} onChange={e=>setRole(e.target.value)}>
            {Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select></label>
          <button onClick={()=>onSlot(day.id)}>🎲 Open slot</button>
          {onAdd && <button onClick={()=>onAdd(day.id,role)}>＋ More options</button>}
        </div>
        <p className="wb-tip" role="status">{notice || <>
          <span className="wb-desktop-tip">{days.length>1 ? 'Drag from the library. Drop a lift on a day above to move it with its group.' : 'Drag from the library or select an exercise to add it.'}</span>
          <span className="wb-touch-tip">Use Browse to add a lift. Open Details to change the order{days.length>1?' or move to another day':''}.</span>
        </>}</p>
        <div className="wb-rows">
          {rows.map((row,i)=>{
            const label=titleOf(row)
            const groupKey=row.superset_group
            const open=expanded===row.id
            const field=(key:keyof Lift,title:string,numeric=false,hint='')=>
              <label>{title}<input aria-label={label+' '+title} value={String(row[key] ?? '')} placeholder={hint}
                type={numeric?'number':'text'} min={numeric?(key==='rest_seconds'?0:1):undefined}
                onChange={e=>edit(row.id,{[key]:numeric ? (e.target.value==='' ? null : Number(e.target.value)) : e.target.value})}/></label>
            return <div key={row.id} className="wb-row-wrap" {...dropTarget(day,row.id)}>
              {groupKey && groupKey!==rows[i-1]?.superset_group && <div className="wb-format">
                <strong>Group {groupKey}</strong>
                <select value={day.group_types?.[groupKey] || 'straight'} aria-label={'Group '+groupKey+' format'}
                  onChange={e=>change({...day,group_types:{...day.group_types,[groupKey]:e.target.value}})}>
                  {Object.entries(formats).map(([k,v])=><option key={k} value={k}>{v}</option>)}
                </select>
                {rows.filter(e=>e.superset_group===groupKey).length===1 && <small>Choose the same group on another lift to pair.</small>}
              </div>}
              <section className={'wb-lift'+(groupKey?' wb-linked':'')} aria-label={label}>
                <div className="wb-row-title">
                  <span className="wb-grip" draggable={!disabled} title={'Drag '+label} onDragStart={e=>start(e,{day:day.id,row:row.id})} onDragEnd={end}>⠿</span>
                  <span className="wb-index">{String(i+1).padStart(2,'0')}</span>
                  <strong>{row.is_open_slot && '🎲 '}{label}</strong>
                  <select aria-label={label+' group'} value={groupKey || ''} onChange={e=>group(row.id,e.target.value)}>
                    <option value="">{groupKey?'Ungroup':'+ Group'}</option>
                    {letters.map(k=><option key={k} value={k}>Group {k}</option>)}
                    <option value={nextLetter(day)}>New group {nextLetter(day)}</option>
                  </select>
                  <button aria-expanded={open} onClick={()=>expand(open?'':row.id)}>{open?'Less':'Details'}</button>
                  <button aria-label={'Remove '+label} onClick={()=>change(withRows(day,rows.filter(e=>e.id!==row.id)))}>✕</button>
                </div>
                <div className="wb-fields">
                  {field('sets','Sets',true)}
                  {row.tracking_type==='time'?field('duration_seconds','Seconds',true):field('reps','Reps')}
                  {field('target_weight','Weight',false,'lb / kg')}
                  {field('rpe','RPE',false,'–')}
                  {field('tempo','Tempo',false,'3-1-1-0')}
                  {field('rest_seconds','Rest (s)',true)}
                </div>
                {open && <div className="wb-advanced">
                  <div className="wb-options">
                    <label>Role<select value={row.exercise_role || 'main'} onChange={e=>edit(row.id,{exercise_role:e.target.value})}>
                      {Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}
                    </select></label>
                    <label>Tracking<select value={row.tracking_type || 'reps'} onChange={e=>edit(row.id,{tracking_type:e.target.value,duration_seconds:row.duration_seconds || 30})}>
                      <option value="reps">🔢 Reps</option><option value="time">⏱ Time</option>
                    </select></label>
                    {field('tut','Time under tension')}
                  </div>
                  {field('progression_note','Progression note',false,'When all sets feel solid, add a rep.')}
                  {field('notes','📝 Coach notes',false,'Cues and technique reminders')}
                  <div className="wb-move">
                    <button disabled={i===0} onClick={()=>step(i,-1)}>↑ Up</button>
                    <button disabled={i===rows.length-1} onClick={()=>step(i,1)}>↓ Down</button>
                    {!row.is_open_slot && <button onClick={()=>onSwap(day.id,i)}>🔄 Swap</button>}
                    {days.length>1 && <select aria-label={'Move '+label+' to day'} value="" onChange={e=>{
                      const target=days.find(d=>d.id===e.target.value)
                      if(target)move(row.id,target)
                    }}><option value="">{groupKey?'Move group to…':'Move to…'}</option>{days.filter(d=>d!==day).map(d=><option key={d.id} value={d.id}>{d.day_label || d.name}</option>)}</select>}
                  </div>
                </div>}
                {!open && (row.exercise_role!=='main' || row.notes || row.progression_note || row.tut) && <div className="wb-extras">
                  {[row.exercise_role!=='main' && roles[row.exercise_role as keyof typeof roles],row.tut && 'TUT '+row.tut,row.notes,row.progression_note].filter(Boolean).join(' · ')}
                </div>}
              </section>
            </div>
          })}
          <div className={'wb-drop'+(!rows.length?' wb-first':'')} {...dropTarget(day)}>
            {!rows.length && <strong>Start this workout</strong>}
            <span>{rows.length?'Drop here to append':'Drag an exercise here or use the library’s + button.'}</span>
          </div>
        </div>
      </div>
    </div>
    <Summary day={day} library={library} clientId={clientId} onEstimate={onEstimate}/>
  </div>
}
