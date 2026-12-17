'use client'
import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { useRouter } from 'next/navigation'
import { localDateStr } from '@/lib/date'
import WorkoutBuilder from '@/components/coach/WorkoutBuilder'
import { loadLibrary, planChanges, rowError, templateDay, templateRows, withRows, type Day } from '@/lib/workout-builder'

const t = {
  bg:'#080810', surface:'#0f0f1a', surfaceUp:'#161624', surfaceHigh:'#1d1d2e',
  border:'#252538', teal:'#00c9b1', tealDim:'#00c9b115', orange:'#f5a623',
  orangeDim:'#f5a62315', accent:'#c8f545', accentDim:'#c8f54515',
  purple:'#8b5cf6', purpleDim:'#8b5cf615', green:'#22c55e', greenDim:'#22c55e15',
  red:'#ef4444', redDim:'#ef444415', pink:'#f472b6',
  yellow:'#eab308', yellowDim:'#eab30815',
  text:'#eeeef8', textDim:'#8888a8', textMuted:'#5a5a78',
}

const CATEGORIES = [
  { value:'strength',     label:'Strength',     icon:'🏋️', color:t.orange },
  { value:'hypertrophy',  label:'Hypertrophy',  icon:'💪', color:t.purple },
  { value:'conditioning', label:'Conditioning', icon:'🔥', color:t.red },
  { value:'mobility',     label:'Mobility',     icon:'🧘', color:t.teal },
  { value:'powerlifting', label:'Powerlifting', icon:'⚡', color:t.accent },
  { value:'general',      label:'General',      icon:'🎯', color:t.green },
]
const catMeta = (c: string) => CATEGORIES.find(x => x.value === c) || CATEGORIES[5]


type View = 'list' | 'build'

export default function CoachWorkoutsPage() {
  const supabase = createClient()
  const router   = useRouter()
  const [coachId,    setCoachId]    = useState('')
  const [templates,  setTemplates]  = useState<any[]>([])
  const [exercises,  setExercises]  = useState<any[]>([])
  const [clients,    setClients]    = useState<any[]>([])
  const [programs,   setPrograms]   = useState<any[]>([])
  const [loading,    setLoading]    = useState(true)
  const [view,       setView]       = useState<View>('list')
  const [editing,    setEditing]    = useState<any>(null) // template being edited/created
  // Auto-assign params — set when arriving from ScheduleTab "Build New"
  const [autoAssignClient, setAutoAssignClient] = useState<string|null>(null)
  const [autoAssignDate,   setAutoAssignDate]   = useState<string|null>(null)
  const [autoAssignReturn, setAutoAssignReturn] = useState<string|null>(null)
  const [saving,     setSaving]     = useState(false)
  const [showExPicker, setShowExPicker] = useState(false)
  const [showSlotPicker, setShowSlotPicker] = useState(false)
  const [slotConstraint, setSlotConstraint] = useState('')
  const [slotRole, setSlotRole] = useState<'warmup'|'main'|'cooldown'|'finisher'>('main')
  const [slotTracking, setSlotTracking] = useState<'reps'|'time'>('reps')
  const [slotSets, setSlotSets] = useState('3')
  const [slotReps, setSlotReps] = useState('8-10')
  const [slotDuration, setSlotDuration] = useState('20') // minutes, matches program builder
  const [slotFilterType, setSlotFilterType] = useState<'muscle'|'movement'|'equipment'|'none'>('none')
  const [slotFilterValue, setSlotFilterValue] = useState('')
  const [swapIdx,      setSwapIdx]      = useState<number|null>(null) // index being swapped
  const [loadError,setLoadError]=useState('')
  const [actionModal,setActionModal]= useState<any>(null) // {template, action}
  const [actionForm, setActionForm] = useState({ client_id:'', date:'', program_id:'', resource_group_id:'' })
  const [actionSaving,setActionSaving]=useState(false)
  const [resourceGroups, setResourceGroups] = useState<any[]>([])

  useEffect(() => { load() }, [])

  // Read auto-assign params from URL (from ScheduleTab "Build New")
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    const clientId = p.get('auto_client')
    const date     = p.get('auto_date')
    const ret      = p.get('return')
    if (clientId) {
      setAutoAssignClient(clientId)
      setAutoAssignDate(date)
      const calendarPath = `/dashboard/coach/clients/${clientId}?tab=calendar`
      setAutoAssignReturn(ret===calendarPath+'&schedule_date='+date ? ret : calendarPath)
      openNew()
    }
  }, [])

  const load = useCallback(async () => {
    try {
    setLoadError('')
    const { data:{ user } } = await supabase.auth.getUser()
    if (!user) { router.push('/login'); return }
    setCoachId(user.id)

    const [
      { data: tmpl, error:templateError },
      library,
      { data: cls },
      { data: progs },
      { data: rgroups },
    ] = await Promise.all([
      supabase.from('workout_templates').select(`*, workout_template_exercises(*)`)
        .eq('coach_id', user.id).order('created_at', { ascending: false }),
      loadLibrary(supabase),
      supabase.from('clients')
        .select('id, profile_id, profiles!profile_id(full_name)')
        .eq('coach_id', user.id).eq('active', true),
      supabase.from('programs').select('id, name, is_template')
        .eq('coach_id', user.id).eq('active', true),
      supabase.from('content_groups').select('id, name, icon, color').eq('coach_id', user.id),
    ])

    if(templateError)throw templateError
    setTemplates(tmpl || [])
    setExercises(library)
    setPrograms(progs || [])
    setResourceGroups(rgroups || [])

    const clientsWithNames = (cls || []).map((c: any) => ({
      ...c,
      full_name: Array.isArray(c.profiles) ? c.profiles[0]?.full_name : c.profiles?.full_name || 'Unknown'
    }))
    setClients(clientsWithNames)
    }catch(err:any){setLoadError(err.message || 'Could not load the workout library.')}
    finally {setLoading(false)}
  }, [])

  // ── Builder state ──────────────────────────────────────────────────────
  const [form, setForm] = useState({
    title: '', category: 'strength', difficulty: 'intermediate',
    estimated_minutes: '', description: '', notes_coach: '', tags: ''
  })
  const [day,setDay]=useState<Day>(()=>templateDay({title:'New workout'},[]))

  const [saveError,setSaveError]=useState('')
  const [draftIssue,setDraftIssue]=useState(false)
  const [draftReady,setDraftReady]=useState('')
  const [initial,setInitial]=useState('')
  const draftKey='workout-template:'+coachId+':'+(editing?.id || autoAssignClient || 'new')+':'+(autoAssignDate || '')
  const buildExercises=day.block_exercises
  const dirty=draftReady===draftKey && JSON.stringify([day,form])!==initial

  useEffect(()=>{
    if(!coachId || view!=='build' || loading || draftReady===draftKey)return
    setInitial(JSON.stringify([day,form]))
    setSaveError('')
    try {
      const draft=JSON.parse(sessionStorage.getItem(draftKey) || 'null')
      if(draft?.day && draft.form && (!editing || draft.version===editing.updated_at)){
        setDay(draft.day)
        setForm(draft.form)
      }else if(draft){
        setSaveError('The saved workout changed since your draft. Showing the latest saved version.')
      }
    }catch {setDraftIssue(true)}
    setDraftReady(draftKey)
  },[coachId,view,loading,draftKey,draftReady,editing,day,form])
  useEffect(()=>{
    if(view!=='build' || draftReady!==draftKey)return
    try {
      if(dirty)sessionStorage.setItem(draftKey,JSON.stringify({day,form,version:editing?.updated_at}))
      else sessionStorage.removeItem(draftKey)
      setDraftIssue(false)
    }catch {setDraftIssue(true)}
    if(!dirty)return
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[view,draftReady,draftKey,editing,day,form,dirty])

  function closeEditor(discard=false) {
    if(discard && !confirm('Discard your unsaved changes?'))return
    if(discard)try{sessionStorage.removeItem(draftKey)}catch{}
    if(autoAssignClient){
      setDraftReady('')
      router.push(autoAssignReturn || '/dashboard/coach')
      return
    }
    setView('list')
    setDraftReady('')
    setSaveError('')
  }
  function openNew() {
    setEditing(null)
    setForm({ title:'', category:'strength', difficulty:'intermediate', estimated_minutes:'', description:'', notes_coach:'', tags:'' })
    setDay(templateDay({title:'New workout'},exercises))
    setView('build')
  }

  function openEdit(tmpl: any) {
    setEditing(tmpl)
    setForm({
      title: tmpl.title,
      category: tmpl.category || 'strength',
      difficulty: tmpl.difficulty || 'intermediate',
      estimated_minutes: tmpl.estimated_minutes || '',
      description: tmpl.description || '',
      notes_coach: tmpl.notes_coach || '',
      tags: (tmpl.tags || []).join(', '),
    })
    setDay(templateDay(tmpl,exercises))
    setView('build')
  }

  function addOpenSlot() {
    setDay(withRows(day,[...buildExercises,{
      id:crypto.randomUUID(),exercise_id:null,sets:parseInt(slotSets)||3,
      reps:slotTracking==='time'?'':slotReps,rest_seconds:90,order_index:buildExercises.length,
      tracking_type:slotTracking,duration_seconds:slotTracking==='time'?parseInt(slotDuration)*60:null,
      exercise_role:slotRole,is_open_slot:true,slot_constraint:slotConstraint.trim() || 'Client’s choice',
      slot_filter_type:slotFilterType==='none'?null:slotFilterType,
      slot_filter_value:slotFilterType==='none'?null:slotFilterValue,
    }]))
    // Reset for next slot
    setShowSlotPicker(false)
    setSlotConstraint(''); setSlotRole('main')
    setSlotTracking('reps'); setSlotSets('3'); setSlotReps('8-10'); setSlotDuration('20')
    setSlotFilterType('none'); setSlotFilterValue('')
  }

  async function saveTemplate() {
    if(saving || !form.title.trim() || !buildExercises.length)return
    const issue=rowError(day)
    if(issue){setSaveError(issue);return}
    const minutes=Number(form.estimated_minutes || 0)
    if(!Number.isInteger(minutes) || minutes<0){setSaveError('Check the workout duration.');return}
    setSaving(true)
    setSaveError('')
    try {
      const response=await fetch(autoAssignClient?'/api/workouts/save-and-assign':'/api/workouts/save-template',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          template:{...form,title:form.title.trim(),estimated_minutes:minutes || null,
            description:form.description || null,notes_coach:form.notes_coach || null,
            tags:form.tags.split(',').map(s=>s.trim()).filter(Boolean)},
          template_id:editing?.id || null, exercises:templateRows(day),
          client_id:autoAssignClient,scheduled_date:autoAssignDate || null,
        }),
      })
      const result=await response.json()
      if(!response.ok || !result.template_id || (autoAssignClient && !result.session_id))throw new Error(result.error || 'Save could not be confirmed.')
      try {sessionStorage.removeItem(draftKey)}catch{}
      closeEditor()
      if(!autoAssignClient)await load()
    }catch(err:any){setSaveError(err.message || 'Check the library and calendar before retrying.')}
    finally {setSaving(false)}
  }

  async function deleteTemplate(id: string) {
    await supabase.from('workout_templates').delete().eq('id', id)
    setTemplates(prev => prev.filter(t => t.id !== id))
  }

  async function duplicateTemplate(tmpl:any) {
    const {data,error}=await supabase.rpc('save_builder_template',{
      p_id:null,p_template:{...tmpl,title:tmpl.title+' (copy)'},p_rows:templateRows(templateDay(tmpl,exercises)),
    })
    if(error || !data){alert(error?.message || 'Could not duplicate this workout.');return}
    await load()
  }

  // ── Action handlers ────────────────────────────────────────────────────
  function openAction(template: any, action: 'client'|'program'|'resource') {
    setActionModal({ template, action })
    setActionForm({ client_id:'', date: localDateStr(), program_id:'', resource_group_id: resourceGroups[0]?.id || '' })
  }

  async function executeAction() {
    if (!actionModal) return
    setActionSaving(true)
    try {
    const { template, action } = actionModal
    if (action === 'client') {
      if (!actionForm.client_id) { setActionSaving(false); return }
      const client = clients.find(c => c.id === actionForm.client_id)

      const res = await fetch('/api/workouts/assign-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: template.id,
          client_id: actionForm.client_id,
          scheduled_date: actionForm.date || null,
        }),
      })

      if(!res.ok)throw new Error((await res.json()).error || 'Assignment failed.')
      if (client?.profile_id) {
        const { data: { session: authSession } } = await supabase.auth.getSession()
        if (authSession?.access_token) {
          fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/send-notification`, {
            method: 'POST', headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${authSession.access_token}`,
              'apikey': process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            },
            body: JSON.stringify({
              user_id: client.profile_id,
              notification_type: 'program_assigned',
              title: `New workout assigned: ${template.title}`,
              body: actionForm.date ? `Scheduled for ${actionForm.date}` : 'Ready when you are!',
              link_url: '/dashboard/client',
            })
          }).catch(err => console.warn('[notify:coach-workouts] failed', err))
        }
      }
    }


    if (action === 'program') {
      // Add as a workout_block to an existing program
      if (!actionForm.program_id) { setActionSaving(false); return }
      const {data:existing,error}=await supabase.from('workout_blocks').select('order_index')
        .eq('program_id',actionForm.program_id).eq('week_number',1).order('order_index',{ascending:false}).limit(1)
      if(error)throw error
      const added=templateDay(template,exercises,1,(existing?.[0]?.order_index ?? -1)+1)
      added.block_label=template.category
      const result=await supabase.rpc('save_builder_days',{p_program:actionForm.program_id,...planChanges([],[added])})
      if(result.error || result.data!==1)throw result.error || new Error('Could not add workout to program.')
    }

    if (action === 'resource') {
      // Save as a content_item of type 'workout'
      const exs = (template.workout_template_exercises || [])
        .sort((a:any,b:any) => a.order_index - b.order_index)
      const {error}=await supabase.from('content_items').insert({
        coach_id: coachId,
        group_id: actionForm.resource_group_id || null,
        title: template.title,
        description: template.description || null,
        content_type: 'workout',
        difficulty: template.difficulty,
        estimated_duration: template.estimated_minutes ? `${template.estimated_minutes} min` : null,
        tags: template.tags || [],
        workout_exercises: exs.map((e:any) => ({
          order: e.order_index + 1,
          name: e.exercise_name,
          prescription: [e.sets_prescribed, e.reps_prescribed].filter(Boolean).join('x') + (e.weight_prescribed ? ` @ ${e.weight_prescribed}` : '')
        })),
      })
      if(error)throw error
    }
    setActionModal(null)
    }catch(err:any){alert(err.message || 'Could not complete this action.')}
    finally {setActionSaving(false)}
  }

  // ── Filtered exercises (used in modal) ────────────────────────────────────
  const [searchEx, setSearchEx] = useState('')
  const [exGroup,     setExGroup]     = useState('all')
  const [exMovement,  setExMovement]  = useState('all')
  const [exEquipment, setExEquipment] = useState('all')
  const muscleGroups = [...new Set(
    exercises.flatMap((e:any) => {
      if (!e.muscles) return []
      if (Array.isArray(e.muscles)) return e.muscles.map((m:string) => m.trim()).filter(Boolean)
      return String(e.muscles).split(',').map((m:string) => m.trim()).filter(Boolean)
    })
  )].sort() as string[]
  const movementPatterns = [...new Set(exercises.map((e:any) => e.movement_pattern).filter(Boolean))].sort() as string[]
  const equipmentList = [...new Set(exercises.map((e:any) => e.equipment).filter(Boolean))].sort() as string[]
  const filteredEx = exercises.filter((e:any) => {
    const matchSearch = !searchEx || e.name.toLowerCase().includes(searchEx.toLowerCase())
    const exMuscles: string[] = !e.muscles ? [] :
      Array.isArray(e.muscles) ? e.muscles.map((m:string) => m.trim()) :
      String(e.muscles).split(',').map((m:string) => m.trim())
    const matchGroup    = exGroup     === 'all' || exMuscles.includes(exGroup)
    const matchMovement = exMovement  === 'all' || e.movement_pattern === exMovement
    const matchEquip    = exEquipment === 'all' || e.equipment === exEquipment
    return matchSearch && matchGroup && matchMovement && matchEquip
  })

  const inp = {
    background: t.surfaceHigh, border: `1px solid ${t.border}`, borderRadius: 8,
    padding: '9px 12px', fontSize: 13, color: t.text, outline: 'none' as const,
    fontFamily: "'DM Sans',sans-serif", width: '100%',
  }

  if (loading) return (
    <div style={{background:t.bg,minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:"'DM Sans',sans-serif",color:t.teal,fontSize:14,fontWeight:700}}>Loading...</div>
  )

  return (
    <>      <style>{`*{box-sizing:border-box;margin:0;padding:0;}body{background:${t.bg};}::-webkit-scrollbar{width:4px;}::-webkit-scrollbar-thumb{background:${t.border};border-radius:4px;}.ex-chips::-webkit-scrollbar{display:none;}`}</style>
      <div style={{minHeight:'100vh',background:t.bg,color:t.text,fontFamily:"'DM Sans',sans-serif"}}>

        {/* Top bar */}
        <div className="wb-toolbar" style={{background:t.surface,borderBottom:`1px solid ${t.border}`,display:'flex',alignItems:'center',gap:12}}>
          {view === 'build' ? (
            <button disabled={saving} onClick={()=>closeEditor()} style={{background:'none',border:'none',color:t.textMuted,cursor:'pointer',fontSize:13,fontWeight:600,fontFamily:"'DM Sans',sans-serif"}}>
              {autoAssignClient?'← Calendar':'← Back to Library'}
            </button>
          ) : (
            <button onClick={()=>router.push('/dashboard/coach')} style={{background:'none',border:'none',color:t.textMuted,cursor:'pointer',fontSize:13,fontWeight:600,fontFamily:"'DM Sans',sans-serif"}}>
              ← Dashboard
            </button>
          )}
          <div style={{width:1,height:28,background:t.border}}/>
          <div style={{fontSize:14,fontWeight:800}}>💪 Workout Library</div>
          <div style={{flex:1}}/>
          {view === 'list' && (
            <button onClick={openNew}
              style={{background:`linear-gradient(135deg,${t.accent},${t.accent}cc)`,border:'none',borderRadius:9,padding:'8px 18px',fontSize:12,fontWeight:800,color:'#0f0f0f',cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
              + Build Workout
            </button>
          )}
          {view === 'build' && (
            <button onClick={saveTemplate} disabled={saving || !form.title.trim() || buildExercises.length === 0}
              style={{background:saving||!form.title.trim()||buildExercises.length===0?t.surfaceHigh:`linear-gradient(135deg,${t.teal},${t.teal}cc)`,border:'none',borderRadius:9,padding:'8px 18px',fontSize:12,fontWeight:800,color:saving||!form.title.trim()||buildExercises.length===0?t.textMuted:'#000',cursor:'pointer',fontFamily:"'DM Sans',sans-serif",transition:'all 0.2s'}}>
              {saving ? 'Saving...' : editing ? '💾 Save Changes' : autoAssignClient ? 'Save & schedule · '+autoAssignDate : '✓ Save Workout'}
            </button>
          )}
        </div>
        {loadError && <div className="wb-actions" role="alert">{loadError} <button onClick={load}>Retry</button></div>}
        {view==='build' && (dirty || saveError) && <div className="wb-actions" role="status">
          {saveError && <span role="alert">{saveError}</span>}
          {dirty && <>
            <span>{draftIssue?'Draft storage unavailable. Save before leaving.':'Unsaved changes in this tab.'}</span>
            <button disabled={saving} onClick={()=>closeEditor(true)}>Discard changes</button>
          </>}
        </div>}

        {/* ── LIST VIEW ── */}
        {view === 'list' && (
          <div style={{maxWidth:960,margin:'0 auto',padding:24}}>
            {templates.length === 0 ? (
              <div style={{textAlign:'center',padding:'80px 20px'}}>
                <div style={{fontSize:56,marginBottom:16}}>💪</div>
                <div style={{fontSize:20,fontWeight:900,marginBottom:8}}>Workout Library</div>
                <div style={{fontSize:13,color:t.textMuted,marginBottom:28,lineHeight:1.7,maxWidth:400,margin:'0 auto 28px'}}>
                  Build reusable workouts once, then send them to a client,<br/>drop them into a program, or publish to the resource library.
                </div>
                <button onClick={openNew}
                  style={{background:`linear-gradient(135deg,${t.accent},${t.accent}cc)`,border:'none',borderRadius:12,padding:'12px 28px',fontSize:14,fontWeight:800,color:'#0f0f0f',cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                  + Build Your First Workout
                </button>
              </div>
            ) : (
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(300px,1fr))',gap:14}}>
                {templates.map(tmpl => {
                  const cm = catMeta(tmpl.category)
                  const exCount = tmpl.workout_template_exercises?.length || 0
                  return (
                    <div key={tmpl.id} style={{background:t.surface,border:`1px solid ${t.border}`,borderRadius:16,overflow:'hidden',transition:'border-color 0.15s'}}>
                      <div style={{height:3,background:`linear-gradient(90deg,${cm.color},${cm.color}88)`}}/>
                      <div style={{padding:'16px 18px'}}>
                        {/* Header */}
                        <div style={{display:'flex',alignItems:'flex-start',gap:10,marginBottom:10}}>
                          <div style={{width:40,height:40,borderRadius:11,background:cm.color+'18',border:`1px solid ${cm.color}30`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:18,flexShrink:0}}>
                            {cm.icon}
                          </div>
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{fontSize:14,fontWeight:800,marginBottom:2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{tmpl.title}</div>
                            <div style={{display:'flex',gap:5,flexWrap:'wrap'}}>
                              <span style={{fontSize:10,fontWeight:700,padding:'1px 7px',borderRadius:20,background:cm.color+'18',color:cm.color}}>{cm.label}</span>
                              <span style={{fontSize:10,padding:'1px 7px',borderRadius:20,background:t.surfaceHigh,color:t.textMuted}}>{tmpl.difficulty}</span>
                              {tmpl.estimated_minutes && <span style={{fontSize:10,padding:'1px 7px',borderRadius:20,background:t.surfaceHigh,color:t.textMuted}}>⏱ {tmpl.estimated_minutes}m</span>}
                            </div>
                          </div>
                        </div>

                        {/* Exercise list preview */}
                        <div style={{background:t.surfaceUp,borderRadius:10,padding:'10px 12px',marginBottom:12}}>
                          <div style={{fontSize:11,fontWeight:700,color:t.textMuted,marginBottom:6}}>{exCount} exercise{exCount!==1?'s':''}</div>
                          {(tmpl.workout_template_exercises || [])
                            .sort((a:any,b:any)=>a.order_index-b.order_index)
                            .slice(0,4).map((ex:any,i:number) => (
                              <div key={i} style={{display:'flex',alignItems:'center',gap:6,padding:'3px 0',borderBottom:i<Math.min(3,exCount-1)?`1px solid ${t.border}44`:'none'}}>
                                <span style={{fontSize:10,fontWeight:800,color:t.teal,minWidth:16}}>{i+1}.</span>
                                <span style={{fontSize:12,flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                                  {ex.is_open_slot && <span style={{color:t.yellow,marginRight:4}}>🎲</span>}
                                  {ex.is_open_slot ? (ex.slot_constraint || 'Open Slot') : ex.exercise_name}
                                </span>
                                {ex.exercise_role && ex.exercise_role !== 'main' && (
                                  <span style={{fontSize:9,fontWeight:700,padding:'1px 5px',borderRadius:20,
                                    background: ex.exercise_role==='warmup'?t.teal+'18':ex.exercise_role==='finisher'?t.red+'18':t.purple+'18',
                                    color: ex.exercise_role==='warmup'?t.teal:ex.exercise_role==='finisher'?t.red:t.purple,
                                    flexShrink:0}}>
                                    {ex.exercise_role==='warmup'?'WU':ex.exercise_role==='finisher'?'FIN':'CD'}
                                  </span>
                                )}
                                <span style={{fontSize:11,color:t.textMuted,flexShrink:0}}>{ex.sets_prescribed}×{ex.reps_prescribed}</span>
                              </div>
                            ))}
                          {exCount > 4 && <div style={{fontSize:10,color:t.textMuted,marginTop:4}}>+{exCount-4} more</div>}
                        </div>

                        {/* Action buttons */}
                        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:6,marginBottom:8}}>
                          {[
                            { label:'→ Client',   action:'client',   color:t.teal,   bg:t.tealDim },
                            { label:'→ Program',  action:'program',  color:t.orange, bg:t.orangeDim },
                            { label:'→ Resource', action:'resource', color:t.purple, bg:t.purpleDim },
                          ].map(a => (
                            <button key={a.action} onClick={()=>openAction(tmpl, a.action as any)}
                              style={{background:a.bg,border:`1px solid ${a.color}40`,borderRadius:8,padding:'7px 4px',fontSize:11,fontWeight:700,color:a.color,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                              {a.label}
                            </button>
                          ))}
                        </div>

                        {/* Edit / Duplicate / Delete */}
                        <div style={{display:'flex',gap:6}}>
                          <button onClick={()=>openEdit(tmpl)}
                            style={{flex:1,background:t.surfaceHigh,border:`1px solid ${t.border}`,borderRadius:8,padding:'6px',fontSize:11,fontWeight:700,color:t.textDim,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                            ✏️ Edit
                          </button>
                          <button onClick={()=>duplicateTemplate(tmpl)}
                            style={{background:t.purpleDim,border:`1px solid ${t.purple}40`,borderRadius:8,padding:'6px 10px',fontSize:11,fontWeight:700,color:t.purple,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                            ⧉
                          </button>
                          <DeleteButton onDelete={()=>deleteTemplate(tmpl.id)} t={t}/>
                        </div>
                      </div>
                    </div>
                  )
                })}

                {/* New workout card */}
                <div onClick={openNew} style={{background:'transparent',border:`2px dashed ${t.border}`,borderRadius:16,padding:'40px 20px',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:8,cursor:'pointer',minHeight:200,transition:'border-color 0.15s'}}
                  onMouseEnter={e=>e.currentTarget.style.borderColor=t.teal+'50'}
                  onMouseLeave={e=>e.currentTarget.style.borderColor=t.border}>
                  <span style={{fontSize:28}}>+</span>
                  <span style={{fontSize:12,fontWeight:700,color:t.textMuted}}>Build Workout</span>
                </div>
              </div>
            )}
          </div>
        )}

        {view==='build' && (
          <fieldset disabled={saving || draftReady!==draftKey} style={{minWidth:0,border:0}}>
            <WorkoutBuilder days={[day]} selected={day.id} onChange={next=>{setDay(next[0]);setSaveError('')}}
              onSelect={()=>{}} coachId={coachId} library={exercises} clientId={autoAssignClient || undefined}
              onSlot={()=>setShowSlotPicker(true)} onEstimate={minutes=>setForm({...form,estimated_minutes:String(minutes)})} disabled={saving}
              onSwap={(_,index)=>{setSwapIdx(index);setSearchEx('');setExGroup('all');setExMovement('all');setExEquipment('all');setShowExPicker(true)}}>
              <div className="wb-info">
                <input aria-label="Workout title" placeholder="Name your workout" value={form.title} onChange={e=>setForm({...form,title:e.target.value})}/>
                <details>
                  <summary>📝 Workout details · {catMeta(form.category).label} · {form.estimated_minutes ? form.estimated_minutes+' min' : 'Optional duration'}</summary>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:10,marginBottom:12}}>
                <div>
                  <label style={{fontSize:11,color:t.textDim,display:'block',marginBottom:4}}>Category</label>
                  <select value={form.category} onChange={e=>setForm(p=>({...p,category:e.target.value}))} style={inp}>
                    {CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{fontSize:11,color:t.textDim,display:'block',marginBottom:4}}>Difficulty</label>
                  <select value={form.difficulty} onChange={e=>setForm(p=>({...p,difficulty:e.target.value}))} style={inp}>
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                </div>
                <div>
                  <label style={{fontSize:11,color:t.textDim,display:'block',marginBottom:4}}>Est. Duration (min)</label>
                  <input type="number" value={form.estimated_minutes} onChange={e=>setForm(p=>({...p,estimated_minutes:e.target.value}))} placeholder="Optional" style={inp}/>
                </div>
              </div>
              <div style={{marginBottom:10}}>
                <label style={{fontSize:11,color:t.textDim,display:'block',marginBottom:4}}>Description (optional)</label>
                <textarea value={form.description} onChange={e=>setForm(p=>({...p,description:e.target.value}))} rows={2} placeholder="What's this workout for? Any context for the client..." style={{...inp,resize:'vertical' as const}}/>
              </div>
              <div style={{marginBottom:10}}>
                <label style={{fontSize:11,color:t.textDim,display:'block',marginBottom:4}}>Coach Notes (shown to client)</label>
                <textarea value={form.notes_coach} onChange={e=>setForm(p=>({...p,notes_coach:e.target.value}))} rows={2} placeholder="Focus on tempo today. Keep RPE at 8 max..." style={{...inp,resize:'vertical' as const}}/>
              </div>
              <div>
                <label style={{fontSize:11,color:t.textDim,display:'block',marginBottom:4}}>Tags (comma-separated)</label>
                <input value={form.tags} onChange={e=>setForm(p=>({...p,tags:e.target.value}))} placeholder="push, chest, upper body" style={inp}/>
              </div>
                </details>
              </div>
            </WorkoutBuilder>
          </fieldset>
        )}

        {/* ── EXERCISE PICKER MODAL ── */}
        {showExPicker && (
          <div style={{position:'fixed',inset:0,background:'#000000cc',display:'flex',alignItems:'center',justifyContent:'center',zIndex:100,padding:20}} onClick={()=>{ setShowExPicker(false); setSwapIdx(null) }}>
            <div onClick={e=>e.stopPropagation()} style={{background:t.surface,border:`1px solid ${t.border}`,borderRadius:20,width:'100%',maxWidth:560,maxHeight:'85vh',display:'flex',flexDirection:'column'}}>
              {/* Header */}
              <div style={{padding:'18px 20px 12px',borderBottom:`1px solid ${t.border}`,flexShrink:0}}>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12}}>
                  <div>
                    <div style={{fontSize:15,fontWeight:800}}>{swapIdx !== null ? '🔄 Swap Exercise' : 'Exercise Library'}</div>
                    {swapIdx !== null && <div style={{fontSize:11,color:t.textMuted,marginTop:2}}>Pick a replacement — sets and settings are kept</div>}
                  </div>
                  <button onClick={()=>{ setShowExPicker(false); setSwapIdx(null) }} style={{background:'none',border:'none',color:t.textMuted,cursor:'pointer',fontSize:20,lineHeight:1}}>✕</button>
                </div>
                {/* Search */}
                <input
                  value={searchEx}
                  onChange={e=>setSearchEx(e.target.value)}
                  placeholder="Search exercises..."
                  autoFocus
                  style={{...inp,marginBottom:10}}
                />
                {/* Filters — compact labeled rows */}
                <div style={{display:'flex',flexDirection:'column' as const,gap:3,marginBottom:6}}>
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
              </div>
              {/* Results */}
              <div style={{overflowY:'auto',flex:1,padding:'8px 12px',display:'grid',gap:4}}>
                <div style={{fontSize:11,color:t.textMuted,padding:'4px 4px 8px',fontWeight:600}}>{filteredEx.length} exercise{filteredEx.length!==1?'s':''}</div>
                {filteredEx.map((ex:any)=>{
                  return (
                    <button key={ex.id} style={{...inp,marginBottom:6,textAlign:'left',cursor:'pointer'}} onClick={()=>{
                      setDay(withRows(day,buildExercises.map((row,i)=>i!==swapIdx?row:{
                        ...row,exercise_id:ex.id,exercise:{name:ex.name,muscles:ex.muscles,movement_pattern:ex.movement_pattern}
                      })))
                      setSwapIdx(null);setShowExPicker(false)
                    }}>{ex.name} · ⇄ Swap</button>
                  )
                })}
                {filteredEx.length === 0 && (
                  <div style={{textAlign:'center',padding:'40px 20px',color:t.textMuted,fontSize:13}}>
                    No exercises found. Try a different search.
                  </div>
                )}
              </div>
              {/* Footer */}
              <div style={{padding:'12px 20px',borderTop:`1px solid ${t.border}`,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                <div style={{fontSize:12,color:t.textMuted}}>{buildExercises.length} exercise{buildExercises.length!==1?'s':''} in workout</div>
                <button onClick={()=>setShowExPicker(false)}
                  style={{background:`linear-gradient(135deg,${t.teal},${t.teal}cc)`,border:'none',borderRadius:9,padding:'8px 20px',fontSize:13,fontWeight:700,color:'#000',cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                  Done ✓
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── SLOT PICKER MODAL ── matches program builder shape */}
        {showSlotPicker && (
          <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.85)',backdropFilter:'blur(10px)',zIndex:200,display:'flex',alignItems:'center',justifyContent:'center',padding:20}}
            onClick={()=>setShowSlotPicker(false)}>
            <div onClick={e=>e.stopPropagation()} style={{background:t.surface,border:'1px solid '+t.border,borderRadius:20,width:'100%',maxWidth:480,padding:20,maxHeight:'85vh',overflowY:'auto'}}>
              <div style={{fontSize:16,fontWeight:800,marginBottom:16,color:t.yellow}}>🎲 Add Open Slot</div>

              {/* Constraint / label */}
              <div style={{marginBottom:14}}>
                <div style={{fontSize:11,fontWeight:700,color:t.textMuted,marginBottom:5,textTransform:'uppercase' as const,letterSpacing:'0.06em'}}>Slot Name</div>
                <input value={slotConstraint} onChange={e=>setSlotConstraint(e.target.value)}
                  placeholder="e.g. Your Choice, Chest Finisher, Core Work"
                  style={inp}/>
                <div style={{fontSize:10,color:t.textMuted,marginTop:4}}>The label the client will see when they hit this slot.</div>
              </div>

              {/* Section / role */}
              <div style={{marginBottom:14}}>
                <div style={{fontSize:11,fontWeight:700,color:t.textMuted,marginBottom:5,textTransform:'uppercase' as const,letterSpacing:'0.06em'}}>Section</div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr 1fr',gap:5}}>
                  {([
                    {role:'warmup',   label:'🔥 Warm-Up',  color:t.teal},
                    {role:'main',     label:'💪 Main',      color:t.orange},
                    {role:'cooldown', label:'🧘 Cool-Down', color:t.purple},
                    {role:'finisher', label:'🔴 Finisher',  color:t.red},
                  ] as const).map(opt => {
                    const active = slotRole === opt.role
                    return (
                      <button key={opt.role} onClick={()=>setSlotRole(opt.role)}
                        style={{padding:'7px 3px',borderRadius:7,border:'1px solid '+(active?opt.color:t.border),background:active?opt.color+'18':'transparent',color:active?opt.color:t.textDim,fontSize:10,fontWeight:700,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Tracking type */}
              <div style={{marginBottom:14}}>
                <div style={{fontSize:11,fontWeight:700,color:t.textMuted,marginBottom:5,textTransform:'uppercase' as const,letterSpacing:'0.06em'}}>Tracking</div>
                <div style={{display:'flex',gap:4}}>
                  {(['reps','time'] as const).map(type => (
                    <button key={type} onClick={()=>setSlotTracking(type)}
                      style={{padding:'6px 16px',borderRadius:20,border:'1px solid '+(slotTracking===type?t.teal:t.border),background:slotTracking===type?t.tealDim:'transparent',color:slotTracking===type?t.teal:t.textMuted,cursor:'pointer',fontSize:12,fontWeight:700,fontFamily:"'DM Sans',sans-serif"}}>
                      {type==='reps'?'🔢 Reps':'⏱ Time'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sets / reps / duration */}
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:14}}>
                <div>
                  <div style={{fontSize:10,fontWeight:700,color:t.textMuted,marginBottom:4}}>Sets</div>
                  <input type="number" value={slotSets} onChange={e=>setSlotSets(e.target.value)}
                    style={{...inp,padding:'7px 10px'}}/>
                </div>
                <div>
                  <div style={{fontSize:10,fontWeight:700,color:t.textMuted,marginBottom:4}}>{slotTracking==='reps'?'Reps':'Duration (min)'}</div>
                  <input value={slotTracking==='reps'?slotReps:slotDuration} onChange={e=>slotTracking==='reps'?setSlotReps(e.target.value):setSlotDuration(e.target.value)}
                    placeholder={slotTracking==='reps'?'8-10':'20'}
                    style={{...inp,padding:'7px 10px'}}/>
                </div>
              </div>

              {/* Filter — optional */}
              <div style={{marginBottom:14,padding:'12px',borderRadius:10,background:t.surfaceHigh,border:'1px solid '+t.border}}>
                <div style={{fontSize:11,fontWeight:700,color:t.textMuted,marginBottom:8,textTransform:'uppercase' as const,letterSpacing:'0.06em'}}>
                  Filter <span style={{fontWeight:500,textTransform:'none' as const,letterSpacing:'normal'}}>(optional · narrows what the client can pick)</span>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr 1fr',gap:5,marginBottom:10}}>
                  {([
                    {v:'none',     label:'🎲 Any',       color:t.yellow},
                    {v:'muscle',   label:'💪 Muscle',    color:t.teal},
                    {v:'movement', label:'🔄 Movement',  color:t.orange},
                    {v:'equipment',label:'🏋️ Equipment', color:t.purple},
                  ] as const).map(opt => {
                    const active = slotFilterType === opt.v
                    return (
                      <button key={opt.v} onClick={()=>{ setSlotFilterType(opt.v); setSlotFilterValue('') }}
                        style={{padding:'6px 3px',borderRadius:7,border:'1px solid '+(active?opt.color:t.border),background:active?opt.color+'18':'transparent',color:active?opt.color:t.textDim,fontSize:10,fontWeight:700,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
                {slotFilterType !== 'none' && (() => {
                  const options: string[] =
                    slotFilterType === 'muscle' ? muscleGroups :
                    slotFilterType === 'movement' ? movementPatterns :
                    equipmentList
                  return (
                    <>
                      <div style={{fontSize:10,fontWeight:700,color:t.textMuted,marginBottom:6}}>Value · {options.length} options</div>
                      <div style={{display:'flex',flexWrap:'wrap',gap:4,maxHeight:140,overflowY:'auto'}}>
                        {options.map(v => {
                          const active = slotFilterValue === v
                          return (
                            <button key={v} onClick={()=>setSlotFilterValue(v)}
                              style={{padding:'3px 9px',borderRadius:20,border:'1px solid '+(active?t.yellow:t.border),background:active?t.yellowDim:'transparent',color:active?t.yellow:t.textDim,fontSize:10,fontWeight:700,cursor:'pointer',fontFamily:"'DM Sans',sans-serif",textTransform:slotFilterType==='movement'||slotFilterType==='equipment'?'capitalize' as const:'none' as const}}>
                              {v}
                            </button>
                          )
                        })}
                      </div>
                    </>
                  )
                })()}
              </div>

              {/* Actions */}
              <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
                <button onClick={()=>setShowSlotPicker(false)}
                  style={{background:t.surfaceHigh,border:'1px solid '+t.border,borderRadius:9,padding:'8px 16px',fontSize:12,fontWeight:700,color:t.textDim,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                  Cancel
                </button>
                <button
                  disabled={slotFilterType !== 'none' && !slotFilterValue}
                  onClick={addOpenSlot}
                  style={{background:(slotFilterType!=='none' && !slotFilterValue)?t.surfaceHigh:`linear-gradient(135deg,${t.yellow},${t.yellow}cc)`,border:'none',borderRadius:9,padding:'8px 20px',fontSize:12,fontWeight:800,color:(slotFilterType!=='none' && !slotFilterValue)?t.textMuted:'#0f0f0f',cursor:(slotFilterType!=='none' && !slotFilterValue)?'default':'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                  🎲 Add Slot
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── ACTION MODAL ── */}
        {actionModal && (
          <div style={{position:'fixed',inset:0,background:'#000000bb',display:'flex',alignItems:'center',justifyContent:'center',zIndex:100,padding:20}} onClick={()=>setActionModal(null)}>
            <div onClick={e=>e.stopPropagation()} style={{background:t.surface,border:`1px solid ${t.border}`,borderRadius:20,padding:28,width:'100%',maxWidth:440}}>
              <div style={{fontSize:15,fontWeight:800,marginBottom:4}}>
                {actionModal.action==='client'   && '👤 Assign to Client'}
                {actionModal.action==='program'  && '📋 Add to Program'}
                {actionModal.action==='resource' && '📚 Save to Resource Library'}
              </div>
              <div style={{fontSize:12,color:t.teal,fontWeight:700,marginBottom:20}}>💪 {actionModal.template.title}</div>

              {actionModal.action === 'client' && (
                <div style={{display:'flex',flexDirection:'column',gap:14}}>
                  <div>
                    <label style={{fontSize:11,fontWeight:700,color:t.textMuted,display:'block',marginBottom:5,textTransform:'uppercase'}}>Client *</label>
                    <select value={actionForm.client_id} onChange={e=>setActionForm(p=>({...p,client_id:e.target.value}))} style={{...inp,fontSize:14}}>
                      <option value="">Select client...</option>
                      {clients.map(c=><option key={c.id} value={c.id}>{c.full_name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={{fontSize:11,fontWeight:700,color:t.textMuted,display:'block',marginBottom:5,textTransform:'uppercase'}}>Scheduled Date</label>
                    <input type="date" value={actionForm.date} onChange={e=>setActionForm(p=>({...p,date:e.target.value}))} style={{...inp,fontSize:14}}/>
                  </div>
                </div>
              )}

              {actionModal.action === 'program' && (
                <div>
                  <label style={{fontSize:11,fontWeight:700,color:t.textMuted,display:'block',marginBottom:5,textTransform:'uppercase'}}>Add to Program *</label>
                  <select value={actionForm.program_id} onChange={e=>setActionForm(p=>({...p,program_id:e.target.value}))} style={{...inp,fontSize:14}}>
                    <option value="">Select program...</option>
                    {programs.map(p=>(
                      <option key={p.id} value={p.id}>{p.is_template?'📐 ':'👤 '}{p.name}</option>
                    ))}
                  </select>
                  <div style={{fontSize:11,color:t.textMuted,marginTop:8}}>This workout will be added as a new block in the program builder.</div>
                </div>
              )}

              {actionModal.action === 'resource' && (
                <div>
                  <label style={{fontSize:11,fontWeight:700,color:t.textMuted,display:'block',marginBottom:5,textTransform:'uppercase'}}>Resource Collection</label>
                  <select value={actionForm.resource_group_id} onChange={e=>setActionForm(p=>({...p,resource_group_id:e.target.value}))} style={{...inp,fontSize:14}}>
                    <option value="">No collection (uncategorized)</option>
                    {resourceGroups.map(g=><option key={g.id} value={g.id}>{g.icon} {g.name}</option>)}
                  </select>
                  <div style={{fontSize:11,color:t.textMuted,marginTop:8}}>Clients will see this workout in their Resource Library with all exercises listed.</div>
                </div>
              )}

              <div style={{display:'flex',gap:10,marginTop:20}}>
                <button onClick={()=>setActionModal(null)} style={{flex:1,background:'transparent',border:`1px solid ${t.border}`,borderRadius:10,padding:'11px',fontSize:13,fontWeight:700,color:t.textMuted,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>Cancel</button>
                <button onClick={executeAction} disabled={actionSaving||(actionModal.action==='client'&&!actionForm.client_id)||(actionModal.action==='program'&&!actionForm.program_id)}
                  style={{flex:2,background:`linear-gradient(135deg,${t.teal},${t.teal}cc)`,border:'none',borderRadius:10,padding:'11px',fontSize:13,fontWeight:800,color:'#000',cursor:'pointer',fontFamily:"'DM Sans',sans-serif",opacity:actionSaving?0.6:1}}>
                  {actionSaving ? 'Saving...' : actionModal.action==='client' ? '📤 Assign Workout' : actionModal.action==='program' ? '📋 Add to Program' : '📚 Save to Library'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function DeleteButton({ onDelete, t }: { onDelete: ()=>void, t: any }) {
  const [confirm, setConfirm] = useState(false)
  if (confirm) return (
    <div style={{display:'flex',gap:4}}>
      <button onClick={onDelete} style={{background:t.red,border:'none',borderRadius:7,padding:'6px 10px',fontSize:11,fontWeight:700,color:'#fff',cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>Delete</button>
      <button onClick={()=>setConfirm(false)} style={{background:t.surfaceHigh,border:`1px solid ${t.border}`,borderRadius:7,padding:'6px 8px',fontSize:11,fontWeight:700,color:t.textMuted,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>Cancel</button>
    </div>
  )
  return (
    <button onClick={()=>setConfirm(true)} style={{background:t.redDim,border:`1px solid ${t.red}40`,borderRadius:8,padding:'6px 12px',fontSize:11,fontWeight:700,color:t.red,cursor:'pointer',fontFamily:"'DM Sans',sans-serif"}}>🗑</button>
  )
}
