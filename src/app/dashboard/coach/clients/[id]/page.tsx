'use client'

import { useState, useEffect, useRef } from 'react'
import ScheduleTab from '@/components/coach/ScheduleTab'
import ProgressPhotosViewer from '@/components/client/ProgressPhotosViewer'
import { createClient } from '@/lib/supabase-browser'
import { useRouter, useParams, useSearchParams } from 'next/navigation'
import { localDateStr } from '@/lib/date'
import {
  formatClientActivityDate,
  getClientActivityConfig,
  getClientActivityTitle,
  summarizeClientActivity,
  type ClientActivityRecord,
} from '@/lib/client-activities'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend
} from 'recharts'
import { alpha } from '@/lib/theme'
import { resolveSignedMediaUrl } from '@/lib/media'
import { toastError } from '@/components/ui/Toast'
import { syncWaterHabit } from '@/lib/water-habit'
import GifPicker from '@/components/coach/GifPicker'

const t = {
  bg:"#080810", surface:"#0f0f1a", surfaceUp:"#161624", surfaceHigh:"#1d1d2e", border:"#252538",
  teal:"#00c9b1", tealDim:"#00c9b115", orange:"#f5a623", orangeDim:"#f5a62315",
  purple:"#8b5cf6", purpleDim:"#8b5cf615", red:"#ef4444", redDim:"#ef444415",
  yellow:"#eab308", yellowDim:"#eab30815", green:"#22c55e", greenDim:"#22c55e15",
  pink:"#f472b6", pinkDim:"#f472b615",
  text:"#eeeef8", textMuted:"#5a5a78", textDim:"#8888a8",
}

const TABS = [
  { id:'overview', icon:'👤', label:'Overview' },
  { id:'program', icon:'📋', label:'Program' },
  { id:'calendar', icon:'📅', label:'Calendar' },
  { id:'nutrition', icon:'🥦', label:'Nutrition' },
  { id:'checkins', icon:'📩', label:'Check-ins', online:true },
  { id:'progress', icon:'📈', label:'Progress' },
  { id:'messages', icon:'💬', label:'Messages', online:true },
  { id:'notes', icon:'📝', label:'Notes' },
  { id:'settings', icon:'🔧', label:'Settings' },
]

const LEGACY_TAB_MAP: Record<string, string> = {
  goals: 'progress', metrics: 'progress', pulse: 'progress', intake: 'overview',
}

const icons = {
  training: 'M3 9v6m3-9v12m12-12v12m3-9v6M6 12h12M1 12h2m18 0h2',
  food: 'M4 3v6q0 3 3 3t3-3V3M7 3v18m12 0V3q-5 3-5 11h5',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  check: 'M9 4H6a2 2 0 00-2 2v14a1 1 0 001 1h14a1 1 0 001-1V6a2 2 0 00-2-2h-3M9 2h6v4H9zM8 13l3 3 5-6',
  goals: 'M21 12a9 9 0 11-9-9m5 9a5 5 0 11-5-5m0 5 9-9m-4 0v4h4',
  notes: 'M4 4h10m-10 0v16h16V10M9 15l1-4L19 2l3 3-9 9z',
  person: 'M16 8a4 4 0 11-8 0 4 4 0 018 0zM4 21a8 7 0 0116 0',
  message: 'M6 4h12a3 3 0 013 3v8a3 3 0 01-3 3H9l-6 4V7a3 3 0 013-3zM7 9h10m-10 4h6',
  bell: 'M18 9a6 6 0 00-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 21h4',
  search: 'M17 10a7 7 0 11-14 0 7 7 0 0114 0zM15 15l6 6',
  trend: 'M3 18l6-7 4 4 8-10m-7 0h7v7',
  clock: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0zM12 7v5l4 2',
  arrow: 'M9 5l7 7-7 7',
  list: 'M4 6h16M4 12h16M4 18h16',
}

function Mark({ name, size = 18 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>
}

function Heading({ icon, label, color = t.teal, action, onClick, detail }: {
  icon: keyof typeof icons; label:string; color?:string; action?:string; onClick?:()=>void; detail?:string
}) {
  return <div className="cd-heading">
    <span className="cd-mark" style={{ color, background:alpha(color, 12) }}><Mark name={icon}/></span>
    <h2>{label}</h2>
    {detail && <span className="cd-detail">{detail}</span>}
    {action && <button className="cd-link" onClick={onClick}>{action}<Mark name="arrow" size={13}/></button>}
  </div>
}

function clientName(c:any):string {
  return c.profile?.full_name?.trim() || c.display_name?.trim() || 'Unnamed client'
}

function Avatar({ person }: { person:any }) {
  const [broken, setBroken] = useState(false)
  const parts = clientName(person).split(/\s+/)
  const initials = (parts[0][0] + (parts.length > 1 ? parts[parts.length-1][0] : '')).toUpperCase()
  return <span aria-hidden="true" className="cd-avatar">
    {person.avatar && !broken ? <img src={person.avatar} alt="" loading="lazy" onError={()=>setBroken(true)}/> : initials}
  </span>
}

function trainingLabel(type:string) {
  return type === 'in_person' ? 'In person' : type === 'hybrid' ? 'Hybrid' : 'Remote'
}

function ClientRoster({ coachId, client }: { coachId:string; client:any }) {
  const [people, setPeople] = useState<any[]>([])
  const [search, setSearch] = useState('')
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let ignore = false
    const db = createClient()
    const load = async () => {
      const { data, error } = await db.from('clients')
        .select('id, display_name, training_type, paused, flagged, profile:profiles!clients_profile_id_fkey(full_name, avatar_url)')
        .eq('coach_id', coachId).neq('archived', true)
      if (error) throw error
      const rows = await Promise.all((data || []).map(async (c:any) => ({
        ...c, avatar:c.profile?.avatar_url ? await resolveSignedMediaUrl(db, 'avatars', c.profile.avatar_url) : null,
      })))
      if (!ignore) setPeople(rows.sort((a,b)=>clientName(a).localeCompare(clientName(b))))
    }
    load().catch(()=>{ if (!ignore) setError(true) })
    return () => { ignore = true }
  }, [coachId])
  const filtered = people.filter(c => clientName(c).toLowerCase().includes(search.trim().toLowerCase()))
  return <aside className="cd-rail" aria-label="Client list">
    <a className="cd-home" href="/dashboard/coach"><img alt="SRG Fit" src="/icon-192.png"/>Coach dashboard</a>
    <button className="cd-switch" aria-label="Switch client" aria-expanded={open} onClick={()=>setOpen(!open)}><Mark name="list"/>{open?'Close list':'Switch client'}</button>
    <div className={'cd-people'+(open?' is-open':'')}>
      <div className="cd-rail-heading">Clients <small>{people.length || ''}</small></div>
      <label className="cd-search"><Mark name="search"/><input type="search" placeholder="Search clients" aria-label="Search clients" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <nav aria-label="Switch client">
        {filtered.map(c => {
          const current = c.id === client.id
          const row = current ? client : c
          return <a key={c.id} href={'/dashboard/coach/clients/'+c.id} aria-current={current?'page':undefined}>
            <Avatar person={row}/>
            <span><strong>{clientName(row)}</strong><small>{row.paused?'Paused':trainingLabel(row.training_type)}</small></span>
            {row.flagged && <span title="Flagged" aria-label="Flagged" style={{color:t.orange}}>⚑</span>}
          </a>
        })}
        {error ? <p role="alert">Couldn’t load the client list. Refresh to retry.</p> : people.length > 0 && !filtered.length && <p>No matching clients</p>}
      </nav>
    </div>
  </aside>
}

function dateLabel(value:string) {
  return new Date(value+'T12:00:00').toLocaleDateString('en-US',{month:'short', day:'numeric'})
}

function localDay(value?:string|null) {
  if (!value) return ''
  return value.length === 10 ? value : localDateStr(new Date(value))
}

function trainingWeek(workouts:any[], now:Date) {
  const day = (offset:number) => localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate()+offset))
  const today = day(0)
  const monday = -(now.getDay()+6)%7
  const scheduled = workouts.filter(w=>w.scheduled_date && ['assigned','scheduled','completed','in_progress','skipped'].includes(w.status))
  const days = Array.from({length:7}, (_,i)=>{
    const date = day(monday+i)
    return { date, sessions:scheduled.filter(w=>w.scheduled_date === date) }
  })
  const week = days.flatMap(d=>d.sessions)
  const past = scheduled.filter(w=>w.scheduled_date >= day(-29) && w.scheduled_date <= today)
  const planned = scheduled.filter(w=>['assigned','scheduled','in_progress'].includes(w.status))
  const upcoming = planned.filter(w=>w.scheduled_date >= today).sort((a,b)=>a.scheduled_date.localeCompare(b.scheduled_date))
  const completed = workouts.filter(w=>w.status === 'completed')
    .sort((a,b)=>(b.completed_at || b.scheduled_date || '').localeCompare(a.completed_at || a.scheduled_date || ''))
  return {
    today, day, days, week, past, completed, next:upcoming[0],
    upcoming:upcoming.filter(w=>w.scheduled_date <= day(6)),
    overdue:planned.filter(w=>w.scheduled_date >= day(-7) && w.scheduled_date < today),
  }
}

function fetchSessions(db:ReturnType<typeof createClient>, clientId:string) {
  return db.from('workout_sessions')
    .select('id, title, scheduled_date, status, completed_at, created_at, duration_seconds, session_rpe, mood, review_due_at, coach_reviewed_at, program:programs!workout_sessions_program_id_fkey(name)')
    .eq('client_id', clientId).not('program_id','is',null).neq('status','template')
    .order('scheduled_date', { ascending:false, nullsFirst:false })
}

export default function ClientDetail() {
  const params = useParams()
  const id = params.id as string
  return <ClientPage key={id} clientId={id}/>
}

function ClientPage({clientId}:{clientId:string}) {
  const [coachId,  setCoachId]  = useState<string | null>(null)
  const [client,   setClient]   = useState<any>(null)
  const [metrics,  setMetrics]  = useState<any[]>([])
  const [workouts, setWorkouts] = useState<any[]>([])
  const [expandedWorkout,    setExpandedWorkout]    = useState<string|null>(null)
  const [showCompleted,      setShowCompleted]       = useState(true)
  const [workoutDetails,     setWorkoutDetails]     = useState<Record<string,any>>({}) // sessionId → {exercises, sets}
  const [nutritionPlan, setNutritionPlan] = useState<any>(null)
  const [nutritionLogs28d, setNutritionLogs28d] = useState<Array<{ log_date: string; total_calories: number | null; total_protein: number | null }>>([])
  // Last 7 days of actual food entries (names, macros, photo thumbnails) —
  // the coach-side view of what the client really ate, not just totals.
  const [recentMeals, setRecentMeals] = useState<any[]>([])
  const [nutritionEdit, setNutritionEdit] = useState(false)
  const [nutritionForm, setNutritionForm] = useState({ calories:'', protein:'', carbs:'', fat:'', fiber:'', water:'64', notes:'' })
  const [nutritionSaving, setNutritionSaving] = useState(false)
  const [aiMacrosLoading, setAiMacrosLoading] = useState(false)
  // F1a: 7-day nutrition critique. Lazy-loaded — coach hits the button.
  const [weekCritique, setWeekCritique] = useState<any>(null)
  const [critiqueLoading, setCritiqueLoading] = useState(false)
  const [critiqueError, setCritiqueError] = useState<string | null>(null)
  // F3: Weekly Brief — proactive summary of last 7 days across all areas.
  // Lazy: coach hits the button. Result is also cached in ai_insights so
  // the brain-icon modal picks it up automatically.
  const [weeklyBrief, setWeeklyBrief] = useState<any>(null)
  const [briefLoading, setBriefLoading] = useState(false)
  const [briefError, setBriefError] = useState<string | null>(null)
  const [aiMacrosRationale, setAiMacrosRationale] = useState('')
  const [mealPlan, setMealPlan] = useState<any[]>([])
  const [mealPlanNotes, setMealPlanNotes] = useState('')
  const [aiPlanLoading, setAiPlanLoading] = useState(false)
  // F1b: 7-day meal plan + grocery list. Read-only display, separate
  // from the editable 1-day Sample Plan above. Coach copies to send.
  const [weeklyPlan, setWeeklyPlan] = useState<any>(null)
  const [weeklyPlanLoading, setWeeklyPlanLoading] = useState(false)
  const [weeklyPlanError, setWeeklyPlanError] = useState<string | null>(null)
  const [monthlyMacros, setMonthlyMacros] = useState<any[]>([])
  const [program,       setProgram]       = useState<any>(null)
  const [scheduleRefreshKey, setScheduleRefreshKey] = useState(0)
  const [dailyPulse,    setDailyPulse]    = useState<any[]>([])
  const [journalEntries,setJournalEntries]= useState<any[]>([])
  const [showArchive, setShowArchive] = useState(false)
  const [showDelete,  setShowDelete]  = useState(false)
  const [actioning,   setActioning]   = useState(false)
  // Check-in schedule
  const [checkinSchedule,     setCheckinSchedule]     = useState<any>(null)
  const [checkinAssignments,  setCheckinAssignments]  = useState<any[]>([])
  // Question metadata for the latest check-in's form. Used to bridge two
  // submission code paths that key answers differently in the response JSON:
  // forms/[formAssignmentId] writes question.id keys, dashboard/client/checkin
  // writes maps_to keys. Without this lookup we can't read either reliably.
  const [latestCheckinQuestions, setLatestCheckinQuestions] = useState<Array<{ id: string; maps_to: string | null }>>([])
  const [scheduleForm,        setScheduleForm]        = useState({ send_day:0, send_time:'08:00', active:true, form_id:'' })
  const [scheduleSaving,      setScheduleSaving]      = useState(false)
  const [scheduleSaved,       setScheduleSaved]       = useState(false)
  const [sendingNow,          setSendingNow]          = useState(false)
  const [expandedCheckin,     setExpandedCheckin]     = useState<string|null>(null)
  const [respondingTo,        setRespondingTo]        = useState<string|null>(null)
  const [responseText,        setResponseText]        = useState('')
  const [responseVideo,       setResponseVideo]       = useState('')
  const [responseGif,         setResponseGif]         = useState('')
  const [savingResponse,      setSavingResponse]      = useState(false)
  const [loading,  setLoading]  = useState(true)
  const [intake,        setIntake]        = useState<any>(null)
  const [callRequests,  setCallRequests]  = useState<any[]>([])
  const [approvingCall, setApprovingCall] = useState<string|null>(null)
  const [zoomLink,      setZoomLink]      = useState('')
  const [goals,         setGoals]         = useState<any[]>([])
  const [activities,    setActivities]    = useState<ClientActivityRecord[]>([])
  const [showAddGoal,   setShowAddGoal]   = useState(false)
  const [goalForm,      setGoalForm]      = useState({ title:'', description:'', type:'weight_lifted', target_value:'', unit:'lbs', target_date:'', exercise_id:'' })
  const [goalSaving,    setGoalSaving]    = useState(false)
  // F4.4: AI-suggested SMART goals from intake
  const [goalProposals, setGoalProposals] = useState<any[]>([])
  const [goalProposalsLoading, setGoalProposalsLoading] = useState(false)
  const [goalProposalsError, setGoalProposalsError] = useState<string | null>(null)
  const [goalAddingIndex, setGoalAddingIndex] = useState<number | null>(null)
  // F4.1: Quick session note structurer. Coach pastes raw, AI structures,
  // coach saves to coach_notes table.
  const [noteRaw, setNoteRaw] = useState('')
  const [noteStructuring, setNoteStructuring] = useState(false)
  const [noteStructured, setNoteStructured] = useState<any>(null)
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteSaving, setNoteSaving] = useState(false)
  const [noteSavedFlash, setNoteSavedFlash] = useState(false)
  const [editingGoalId, setEditingGoalId] = useState<string|null>(null)
  const [editingGoalVal, setEditingGoalVal] = useState('')
  const [exerciseSearch, setExerciseSearch] = useState('')
  const [exerciseResults, setExerciseResults] = useState<{id:string,name:string}[]>([])
  const [exerciseSearching, setExerciseSearching] = useState(false)
  const [flagNote, setFlagNote] = useState('')
  const [showFlag, setShowFlag] = useState(false)
  const [coachNotes, setCoachNotes] = useState('')
  const [notesSaved, setNotesSaved] = useState(false)
  const [clientGender, setClientGender] = useState('')
  const [trainingType, setTrainingType] = useState('remote')
  const [perms, setPerms] = useState({ show_nutrition:true, show_macros:true, show_body_metrics:true, show_progress_photos:true })
  const [forms,        setForms]        = useState<any[]>([])
  const [showAssignForm, setShowAssignForm] = useState(false)
  const [assignFormId,   setAssignFormId]   = useState('')
  const [assignNote,     setAssignNote]     = useState('')
  const [assigning,      setAssigning]      = useState(false)
  const [assignedDone,   setAssignedDone]   = useState(false)
  const [resending,      setResending]      = useState(false)
  const [resendDone,     setResendDone]     = useState(false)
  const [showActions, setShowActions] = useState(false)
  const [showReportMenu, setShowReportMenu] = useState(false)
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [settingsSaved, setSettingsSaved] = useState(false)
  const [savingNotes, setSavingNotes] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [loadError, setLoadError] = useState(false)
  const [trainingError, setTrainingError] = useState(false)
  const [summaryError, setSummaryError] = useState(false)
  const [sessionNotes, setSessionNotes] = useState<Array<{id:string;content:string;note_date:string|null;created_at:string}>>([])
  const router = useRouter()
  const searchParams = useSearchParams()
  const supabase = createClient()
  const tabs = TABS.filter(tab=>!(tab.online && client?.training_type === 'in_person'))
  const rawTab = searchParams?.get('tab') || 'overview'
  const [intakeOpen, setIntakeOpen] = useState(rawTab === 'intake')
  const activeTab = tabs.find(tab=>tab.id === (LEGACY_TAB_MAP[rawTab] || rawTab))?.id || 'overview'
  const target = useRef('')
  const lastTab = useRef(activeTab)
  const draftKey = 'client-notes:'+coachId+':'+clientId

  function openTab(tab:string, anchor = '', date = '') {
    target.current = anchor
    const query = new URLSearchParams(searchParams?.toString())
    query.set('tab', tab)
    if (date) query.set('schedule_date', date)
    else query.delete('schedule_date')
    router.replace('/dashboard/coach/clients/'+clientId+'?'+query.toString(), {scroll:false})
  }

  useEffect(()=>{
    if (loading) return
    document.querySelector('.cd-tabs [aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
    if (target.current) document.getElementById(target.current)?.scrollIntoView({block:'start'})
    else if (activeTab !== lastTab.current) window.scrollTo({top:0, behavior:'instant'})
    target.current = ''
    setSaveError('')
    const refresh = ['calendar','program'].includes(lastTab.current) && activeTab !== lastTab.current
    lastTab.current = activeTab
    if (!refresh) return
    let ignore = false
    fetchSessions(supabase, clientId).then(({data, error})=>{
      if (ignore) return
      setTrainingError(!!error)
      if (!error) setWorkouts(data || [])
    })
    return () => { ignore = true }
  }, [activeTab, loading, clientId, supabase])

  useEffect(()=>{
    if (!showActions) return
    const dismiss = (event:KeyboardEvent)=>{ if (event.key === 'Escape') setShowActions(false) }
    window.addEventListener('keydown',dismiss)
    return ()=>window.removeEventListener('keydown',dismiss)
  }, [showActions])

  // Only the unsaved portion belongs on this device. Keep each coach/client pair isolated.
  useEffect(()=>{
    if (loading || !coachId || !client) return
    const changed = coachNotes !== (client.coach_notes || '')
    try {
      if (changed || noteRaw || noteStructured) {
        localStorage.setItem(draftKey,JSON.stringify({ notes:changed ? coachNotes : undefined, noteRaw, noteStructured }))
      } else localStorage.removeItem(draftKey)
    } catch { /* Storage may be disabled */ }
  }, [loading, coachId, client, draftKey, coachNotes, noteRaw, noteStructured])

  async function searchExercises(query: string) {
    if (!query.trim()) { setExerciseResults([]); return }
    setExerciseSearching(true)
    const { data } = await supabase.from('exercises')
      .select('id, name')
      .ilike('name', `%${query}%`)
      .limit(8)
    setExerciseResults((data || []) as {id:string,name:string}[])
    setExerciseSearching(false)
  }

  async function loadWorkoutDetail(sessionId: string) {
    if (workoutDetails[sessionId]) { setExpandedWorkout(sessionId); return }
    const [{ data: exs }, { data: sets }] = await Promise.all([
      supabase.from('session_exercises').select('*').eq('session_id', sessionId).order('order_index'),
      supabase.from('exercise_sets').select('*').eq('session_id', sessionId).order('set_number'),
    ])
    setWorkoutDetails(prev => ({ ...prev, [sessionId]: { exercises: exs||[], sets: sets||[] } }))
    setExpandedWorkout(sessionId)
  }

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login'); return }
      setCoachId(user.id)

      const { data: clientData, error: clientError } = await supabase
        .from('clients')
        .select('*, profile:profiles!clients_profile_id_fkey(full_name, email, avatar_url)')
        .eq('id', clientId).eq('coach_id',user.id)
        .single()
      if (clientError || !clientData) throw new Error('Client unavailable')
      const avatar = clientData.profile?.avatar_url ? await resolveSignedMediaUrl(supabase, 'avatars', clientData.profile.avatar_url) : null
      setClient({...clientData,avatar})
      let notes = clientData.coach_notes || ''
      try {
        const draft = JSON.parse(localStorage.getItem('client-notes:'+user.id+':'+clientId) || 'null')
        if (typeof draft?.notes === 'string') notes = draft.notes
        if (typeof draft?.noteRaw === 'string') setNoteRaw(draft.noteRaw)
        if (typeof draft?.noteStructured?.headline === 'string') setNoteStructured(draft.noteStructured)
      } catch { /* Storage may be disabled */ }
      setCoachNotes(notes)
      if (clientData?.gender) setClientGender(clientData.gender)
      if (clientData?.training_type) setTrainingType(clientData.training_type)
      setPerms({ show_nutrition: clientData?.show_nutrition ?? true, show_macros: clientData?.show_macros ?? true, show_body_metrics: clientData?.show_body_metrics ?? true, show_progress_photos: clientData?.show_progress_photos ?? true })

      // Fire all secondary queries in parallel
      const [
        { data: formData },
        { data: metricsData, error: metricsError },
        { data: workoutData, error: workoutError },
        { data: nutritionData, error: nutritionError },
        { data: programData, error: programError },
        { data: pulseData, error: pulseError },
        { data: journalData },
        { data: intakeData },
        { data: schedData },
        { data: assignData, error: assignError },
        { data: activityData, error: activityError },
        { data: macroData },
        { data: nutritionLogsData, error: nutritionLogsError },
        { data: recentMealData },
        { data: noteData, error: notesError },
      ] = await Promise.all([
        supabase.from('onboarding_forms').select('id,title,form_type,is_default,is_checkin_type').eq('coach_id', user.id),
        supabase.from('metrics').select('*').eq('client_id', clientId).order('logged_date', { ascending: false }).limit(60),
        fetchSessions(supabase,clientId),
        supabase.from('nutrition_plans').select('*').eq('client_id', clientId).eq('is_active', true).maybeSingle(),
        supabase.from('programs').select('*').eq('client_id', clientId).eq('is_template', false).eq('status','active').order('created_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('daily_checkins').select('*').eq('client_id', clientId).order('checkin_date', { ascending: false }).limit(30),
        clientData.profile_id ? supabase.from('journal_entries').select('*').eq('client_id', clientData.profile_id).eq('is_private', false).order('entry_date', { ascending: false }).limit(30) : Promise.resolve({data:[]}),
        supabase.from('client_intake_profiles').select('*').eq('client_id', clientId).single(),
        supabase.from('check_in_schedules').select('*').eq('client_id', clientId).eq('coach_id', user.id).order('created_at', { ascending: false }).limit(1).single(),
        supabase.from('client_form_assignments').select('*, form:onboarding_forms(title)').eq('client_id', clientId).not('checkin_schedule_id', 'is', null).order('assigned_at', { ascending: false }).limit(20),
        supabase.from('client_activities').select('*').eq('client_id', clientId).order('activity_date', { ascending: false }).order('created_at', { ascending: false }).limit(8),
        supabase.from('food_entries').select('logged_at,calories,protein_g,carbs_g,fat_g').eq('client_id', clientId).gte('logged_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()).order('logged_at', { ascending: true }),
        supabase.from('nutrition_daily_logs').select('log_date, total_calories, total_protein').eq('client_id', clientId).gte('log_date', localDateStr(new Date(Date.now() - 28 * 24 * 60 * 60 * 1000))).order('log_date', { ascending: false }),
        supabase.from('food_entries').select('id, meal_time, food_name, serving_size, calories, protein_g, fiber_g, photo_url, source, logged_at').eq('client_id', clientId).gte('logged_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()).order('logged_at', { ascending: false }).limit(100),
        supabase.from('coach_notes').select('id, content, note_date, created_at').eq('coach_id',user.id).eq('client_id',clientId).order('created_at',{ascending:false}).limit(10),
      ])
      setSessionNotes(noteData || [])
      setTrainingError(!!workoutError)

      setForms(formData || [])
      setMetrics(metricsData || [])
      setWorkouts(workoutData || [])
      setNutritionPlan(nutritionData || null)
      setNutritionLogs28d((nutritionLogsData || []) as Array<{ log_date: string; total_calories: number | null; total_protein: number | null }>)
      if (nutritionData) {
        setNutritionForm({
          calories: String(nutritionData.calories_target || ''),
          protein:  String(nutritionData.protein_g || ''),
          carbs:    String(nutritionData.carbs_g || ''),
          fat:      String(nutritionData.fat_g || ''),
          fiber:    String(nutritionData.fiber_g || ''),
          water:    String(nutritionData.water_oz || '64'),
          notes:    nutritionData.notes || '',
        })
        setMealPlan(Array.isArray(nutritionData.meal_plan) ? nutritionData.meal_plan : [])
        setMealPlanNotes(nutritionData.meal_plan_notes || '')
      }
      setProgram(programData || null)
      setDailyPulse(pulseData || [])
      setJournalEntries(journalData || [])
      setIntake(intakeData || null)
      setCheckinSchedule(schedData || null)
      setActivities((activityData || []) as ClientActivityRecord[])

      // Aggregate food_entries by day for monthly macro log
      const byDay: Record<string, {date:string,calories:number,protein:number,carbs:number,fat:number}> = {}
      for (const entry of (macroData || []) as any[]) {
        const date = entry.logged_at.slice(0, 10)
        if (!byDay[date]) byDay[date] = { date, calories:0, protein:0, carbs:0, fat:0 }
        byDay[date].calories += Number(entry.calories || 0)
        byDay[date].protein  += Number(entry.protein_g || 0)
        byDay[date].carbs    += Number(entry.carbs_g || 0)
        byDay[date].fat      += Number(entry.fat_g || 0)
      }
      setMonthlyMacros(Object.values(byDay).sort((a,b) => a.date.localeCompare(b.date)))

      // Recent meals: sign photo paths (private bucket) for thumbnails.
      const signedMeals = await Promise.all(((recentMealData || []) as any[]).map(async (m) => {
        if (m.source === 'photo' && m.photo_url) {
          const signed = await resolveSignedMediaUrl(supabase, 'workout-reviews', m.photo_url)
          return { ...m, photo_url: signed }
        }
        return m
      }))
      setRecentMeals(signedMeals)
      if (schedData) {
        setScheduleForm({
          send_day:  schedData.send_day  ?? 0,
          send_time: schedData.send_time ?? '08:00',
          active:    schedData.active    ?? true,
          form_id:   schedData.form_id   ?? '',
        })
      }
      setCheckinAssignments(assignData || [])

      // Pull questions for the latest check-in's form so the Overview panel
      // can resolve maps_to-keyed and UUID-keyed responses uniformly.
      const latestAssign = (assignData || []).find((a:any)=>a.status === 'completed')
      if (latestAssign?.form_id) {
        const { data: latestQs } = await supabase
          .from('onboarding_questions')
          .select('id, maps_to')
          .eq('form_id', latestAssign.form_id)
        setLatestCheckinQuestions((latestQs || []) as Array<{ id: string; maps_to: string | null }>)
      } else {
        setLatestCheckinQuestions([])
      }

      // Load pending call requests
      const { data: callData, error: callError } = await supabase
        .from('call_requests').select('*')
        .eq('client_id', clientId).eq('status','pending')
        .order('created_at', { ascending: false })
      setCallRequests(callData || [])

      // Load active goals
      const { data: goalsData, error: goalsError } = await supabase
        .from('client_goals').select('*')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false })
      setGoals(goalsData || [])

      setSummaryError(!!(assignError || nutritionLogsError || goalsError || callError || notesError || metricsError || pulseError || activityError || nutritionError || programError))
      setLoading(false)
    }
    load().catch(()=>{setLoadError(true);setLoading(false)})
  }, [clientId])

  const assignForm = async () => {
    if (!assignFormId || !coachId) return
    setAssigning(true)
    const { error } = await supabase.from('client_form_assignments').insert({
      coach_id: coachId,
      client_id: clientId,
      form_id: assignFormId,
      note: assignNote || null,
      status: 'pending',
    })
    setAssigning(false)
    if (error) { toastError('Could not assign form: ' + error.message); return }
    setAssignedDone(true)
    setTimeout(() => { setShowAssignForm(false); setAssignedDone(false); setAssignFormId(''); setAssignNote('') }, 1800)
  }

  const resendInvite = async () => {
    setResending(true)
    try {
      // Sends a Supabase set-password (recovery) email to the client's existing
      // account. Works for accounts that were provisioned but never activated,
      // and surfaces a real error instead of a false "Sent!". Replaces the old
      // client_invites + Resend-sandbox path that silently never delivered.
      const res = await fetch('/api/invite/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId }),
      })
      const data = await res.json().catch(() => ({}))
      setResending(false)
      if (!res.ok) {
        alert('Could not send set-password email: ' + (data?.error || res.status))
        return
      }
      setResendDone(true)
      setTimeout(() => setResendDone(false), 2500)
    } catch (e: any) {
      setResending(false)
      alert('Could not send set-password email: ' + (e?.message || 'network error'))
    }
  }

  async function saveNotes(back = false) {
    if (savingNotes) return
    setSavingNotes(true)
    setSaveError('')
    try {
      const {data,error} = await supabase.from('clients').update({coach_notes:coachNotes})
        .eq('id',clientId).eq('coach_id',coachId).select('id').single()
      if (error || !data) throw new Error(error?.message || 'Client unavailable')
      setClient((c:any)=>({...c, coach_notes:coachNotes}))
      setNotesSaved(true)
      if (back) router.push('/dashboard/coach')
    } catch (e:any) {
      setSaveError('Could not save notes. '+e.message)
    } finally { setSavingNotes(false) }
  }

  async function saveSettings() {
    if (settingsSaving) return
    setSettingsSaving(true)
    setSaveError('')
    try {
      const patch:Record<string, string | boolean | null> = {}
      if (trainingType !== (client.training_type || 'remote')) patch.training_type = trainingType
      if (clientGender !== (client.gender || '')) patch.gender = clientGender || null
      for (const [key,value] of Object.entries(perms)) {
        if (value !== (client[key] ?? true)) patch[key] = value
      }
      const {data,error} = await supabase.from('clients').update(patch)
        .eq('id',clientId).eq('coach_id',coachId).select('id').single()
      if (error || !data) throw new Error(error?.message || 'Client unavailable')
      setClient((c:any)=>({...c,...patch}))
      setSettingsSaved(true)
    } catch (e:any) {
      setSaveError('Could not save settings. '+e.message)
    } finally { setSettingsSaving(false) }
  }

  const handleFlag = async () => {
    const { error } = await supabase.from('clients').update({ flagged: true, flag_note: flagNote }).eq('id', clientId)
    if (error) { alert('Could not flag client: ' + error.message); return }
    setClient((prev:any) => ({ ...prev, flagged: true, flag_note: flagNote }))
    setShowFlag(false)
  }

  const handleUnflag = async () => {
    const { error } = await supabase.from('clients').update({ flagged: false, flag_note: null }).eq('id', clientId)
    if (error) { alert('Could not unflag client: ' + error.message); return }
    setClient((prev:any) => ({ ...prev, flagged: false, flag_note: null }))
  }

  const handleArchive = async () => {
    setActioning(true)
    const { data, error } = await supabase.from('clients').update({active:false, archived:true, archived_at:new Date().toISOString()})
      .eq('id', clientId).eq('coach_id',coachId).select('id').single()
    if (error || !data) { setActioning(false); alert('Could not archive client. ' + (error?.message || 'Client unavailable')); return }
    router.push('/dashboard/coach')
  }

  const handleDelete = async () => {
    setActioning(true)
    // Deactivate habits, then remove client record (keeps auth user + profile intact)
    const { error: habitsErr } = await supabase.from('habits').update({ active: false }).eq('client_id', clientId)
    if (habitsErr) { setActioning(false); alert('Could not deactivate habits: ' + habitsErr.message); return }
    const { error: clientErr } = await supabase.from('clients').delete().eq('id', clientId)
    if (clientErr) { setActioning(false); alert('Could not delete client: ' + clientErr.message); return }
    router.push('/dashboard/coach')
  }


  if (loading) return (
    <div style={{ background:t.bg, minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', fontFamily:"'DM Sans',sans-serif" }}>
      <div style={{ color:t.teal, fontSize:14, fontWeight:700 }}>Loading client...</div>
    </div>
  )

  if (loadError || !client) return (
    <div style={{ background:t.bg, minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', fontFamily:"'DM Sans',sans-serif" }}>
      <div style={{ color:t.red, fontSize:14, fontWeight:700 }} role="alert">Couldn’t load this client. <a style={{color:t.teal}} href="/dashboard/coach">Back to dashboard</a></div>
    </div>
  )

  const latestMetric = metrics[0]
  // Most-recent NON-NULL value per metric field. The Latest Metrics panel
  // was previously reading metrics[0] which is just the newest row -- if
  // the client only logged weight that day, all other fields render as
  // dashes even though older rows have measurements. Walk newest-first and
  // pick the first non-null per field instead.
  const latestMetricByField: Record<string, number | string | null> = (() => {
    const fields = ['weight', 'chest', 'waist', 'hips', 'left_arm', 'right_arm', 'body_fat', 'neck', 'calves', 'shoulders', 'left_thigh', 'right_thigh']
    const out: Record<string, number | string | null> = Object.fromEntries(fields.map(f => [f, null]))
    for (const m of metrics as Array<Record<string, unknown>>) {
      for (const f of fields) {
        if (out[f] === null && m[f] !== null && m[f] !== undefined && m[f] !== '') {
          out[f] = m[f] as number | string
        }
      }
    }
    return out
  })()
  const latestCheckin = checkinAssignments.find(a=>a.status === 'completed') || null
  const latestCheckinResponse = latestCheckin?.response || {}

  // Read a check-in answer by canonical maps_to key, with fallback to the
  // question.id (UUID) lookup. Accepts multiple aliases since check-in form
  // templates use varying conventions (`weight`/`weight_lbs`, `stress`/`stress_score`,
  // `sleep_quality`/`sleep_hours`, etc.). Returns the first non-empty match.
  const checkinValue = (...aliases: string[]): string | number | null => {
    for (const key of aliases) {
      const direct = latestCheckinResponse[key]
      if (direct !== undefined && direct !== null && direct !== '') return direct
      const q = latestCheckinQuestions.find(qq => qq.maps_to === key)
      if (q) {
        const byId = latestCheckinResponse[q.id]
        if (byId !== undefined && byId !== null && byId !== '') return byId
      }
    }
    return null
  }

  const name = clientName(client)
  const online = client.training_type !== 'in_person'
  const status = client.archived ? 'Archived' : client.paused ? 'Paused' : client.active === false ? 'Inactive' : 'Active'
  const training = trainingWeek(workouts, new Date())
  const { today, day, completed, next } = training
  const last = completed[0]
  const lastSessionDay = localDay(last?.completed_at || last?.scheduled_date)
  const latestActivity = [
    localDay(client.last_checkin_at), localDay(client.last_active_at), lastSessionDay,
    dailyPulse[0]?.checkin_date, localDay(latestCheckin?.completed_at), activities[0]?.activity_date,
    metrics[0]?.logged_date, localDay(recentMeals[0]?.logged_at),
  ].filter(d=>d && d <= today).sort().pop()
  const activityText = !latestActivity ? 'No activity yet' : 'Last active '+(latestActivity === today ? 'today' : latestActivity === day(-1) ? 'yesterday' : dateLabel(latestActivity))
  const activeGoals = goals.filter(g=>g.status === 'active')
  const meals = nutritionLogs28d.filter(l=>l.log_date >= day(-6) && l.log_date <= today && Number(l.total_calories)>0)
  const average = (key:'total_calories'|'total_protein')=>{
    const entries = meals.filter(l=>l[key] != null)
    return entries.length ? Math.round(entries.reduce((total,l)=>total+Number(l[key]),0)/entries.length) : null
  }
  const pulse = dailyPulse[0]
  const unanswered = checkinAssignments.find(a=>a.status === 'completed' && !a.coach_response && !a.coach_response_video_url && !a.coach_response_gif_url && !a.coach_responded_at)
  const reviewCount = completed.filter(w=>w.review_due_at && !w.coach_reviewed_at).length
  const viewCheckin = (a:any) => {
    if (a) setExpandedCheckin(a.id)
    openTab('checkins', a ? 'checkin-'+a.id : '')
  }
  const actions:{text:string;label:string;go:()=>void}[] = []
  if (client.flagged) actions.push({text:client.flag_note || 'You flagged this client.', label:'Unflag', go:handleUnflag})
  if (online && callRequests.length) actions.push({text:callRequests.length === 1 ? 'A call request is waiting.' : callRequests.length+' call requests are waiting.', label:'View', go:()=>openTab('messages')})
  if (online && unanswered) actions.push({text:'Check-in from '+dateLabel(localDay(unanswered.completed_at || unanswered.assigned_at))+' needs a reply.', label:'Review', go:()=>viewCheckin(unanswered)})
  if (!trainingError && reviewCount) actions.push({text:reviewCount+(reviewCount === 1 ? ' workout is' : ' workouts are')+' ready for review.', label:'Reviews', go:()=>router.push('/dashboard/coach/reviews')})
  if (!trainingError && training.overdue.length) {
    const count = training.overdue.length
    actions.push({text:count+(count === 1 ? ' unfinished workout' : ' unfinished workouts')+' in the past week.', label:'Calendar', go:()=>openTab('calendar','',training.overdue[0].scheduled_date)})
  }
  const notesDirty = coachNotes !== (client.coach_notes || '')
  const settingsDirty = trainingType !== (client.training_type || 'remote') || clientGender !== (client.gender || '') ||
    (Object.keys(perms) as (keyof typeof perms)[]).some(k=>perms[k] !== (client[k] ?? true))
  const hasDraft = (tab:string) => (tab==='notes' && !!(notesDirty || noteRaw || noteStructured)) || (tab==='settings' && settingsDirty)
  const recent = [
    ...completed.map(w=>({id:w.id, title:w.title || 'Workout', date:localDay(w.completed_at || w.scheduled_date || w.created_at), sub:'Workout completed', icon:'💪'})),
    ...activities.map(a=>({id:a.id, title:getClientActivityTitle(a), date:a.activity_date, sub:summarizeClientActivity(a).slice(0,2).join(' · ') || getClientActivityConfig(a.activity_type).label, icon:getClientActivityConfig(a.activity_type).icon})),
  ].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,6)
  const weights = metrics.filter(m=>m.weight != null && m.logged_date >= day(-27) && m.logged_date <= today).reverse()
  const checkinStats = [
    ['Weight',checkinValue('weight','weight_lbs')], ['Sleep',checkinValue('sleep_quality','sleep_hours','sleep')],
    ['Stress',checkinValue('stress','stress_score','stress_level')], ['Energy',checkinValue('energy_score','energy','energy_level','motivation')],
  ].filter(([,value])=>value != null)
  const wins = checkinValue('wins')
  const struggles = checkinValue('struggles')

  return (
    <>      <style>{`
        *{box-sizing:border-box;margin:0;padding:0;}
        body{background:${t.bg};}
        .client-detail-root{--line:#272a3d;--dim:#a6a9c2;--sheet:#121420;--accent:#43ddc7;display:flex;align-items:flex-start;max-width:100vw;overflow-x:clip;font-size:14px;line-height:1.45;}
        .client-detail-root button,.client-detail-root a{font-family:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;}
        .client-detail-root button:disabled{cursor:default;opacity:.65;}
        .client-detail-root button:focus-visible,.client-detail-root a:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;}
        .client-detail-root svg{flex-shrink:0}
        .cd-rail{position:sticky;top:0;width:clamp(224px,18vw,300px);background:#10121e;border-right:1px solid var(--line);height:100dvh;overflow:auto;flex-shrink:0;padding:20px 14px}
        .cd-home,.cd-switch{display:flex;align-items:center;gap:10px;color:var(--dim);font-size:13px;font-weight:650;}
        .cd-home{padding-left:6px;}
        .cd-home:hover,.cd-link:hover,.cd-switch:hover{color:var(--accent)}
        .cd-home img{width:34px;height:34px;border-radius:9px}
        .cd-switch{display:none;}
        .cd-rail-heading{display:flex;align-items:center;gap:10px;font-size:20px;font-weight:800;padding:28px 6px 14px;}
        .cd-rail-heading small{font-weight:700;font-size:12px;color:var(--dim)}
        .cd-search{display:flex;gap:8px;align-items:center;color:var(--dim);background:#1a1d2c;border-radius:10px;border:1px solid #32354b;margin-bottom:14px;padding:9px 10px;}
        .cd-search input{background:transparent;width:100%;min-width:0;outline:0;font-size:16px;color:#eeeef8;}
        .cd-search input::placeholder{font-size:14px;color:var(--dim)}
        .cd-search:focus-within{border-color:var(--accent)}
        .cd-people nav a{display:flex;align-items:center;gap:10px;padding:12px 10px;border-radius:12px;margin-bottom:4px;border:1px solid transparent;}
        .cd-people nav a:hover{background:#1a1d2c;}
        .cd-people nav a[aria-current]{background:#103133;border-color:#205655;}
        .cd-people nav a>span:nth-child(2){flex:1;min-width:0}
        .cd-people strong{display:block;overflow-wrap:anywhere;font-size:14px;}
        .cd-people small,.cd-people p{color:var(--dim);font-size:12px;}
        .cd-people a[aria-current] small{color:var(--accent)}
        .cd-avatar{display:grid;place-items:center;width:36px;height:36px;flex-shrink:0;border-radius:50%;overflow:hidden;background:#25283e;color:#c8cbe7;font-weight:800;font-size:13px}
        .cd-avatar img{width:100%;height:100%;object-fit:cover}
        .cd-identity .cd-avatar,.cd-people a[aria-current] .cd-avatar{color:#76eada;background:#1b474b;}
        .cd-identity .cd-avatar{height:60px;width:60px;font-size:21px;box-shadow:0 0 0 3px #122729;}
        .cd-body{min-width:0;flex:1;padding:0 clamp(20px,2.3vw,46px) 48px;max-width:1600px;margin:0 auto}
        .cd-top,.cd-identity,.cd-name,.cd-tools,.cd-actions,.cd-btn,.cd-link,.cd-heading,.cd-row,.cd-sub{display:flex;align-items:center;gap:10px;}
        .cd-top{padding:26px 0 14px;justify-content:space-between;flex-wrap:wrap;row-gap:18px;}
        .cd-identity{gap:18px;flex:1 1 350px;min-width:0;}
        .cd-name,.cd-sub,.cd-actions{flex-wrap:wrap;}
        .cd-name h1{font-size:clamp(22px,2vw,30px);font-weight:850;letter-spacing:-.035em;line-height:1.2;overflow-wrap:anywhere}
        .cd-badge{display:inline-flex;align-items:center;border-radius:20px;padding:3px 9px;font-size:12px;background:#202334;color:var(--dim);font-weight:700;}
        .cd-badge.live{background:#0c302b;color:#5ae2ba;}
        .cd-sub{font-size:13px;color:var(--dim);margin-top:6px;gap:4px 10px;}
        .cd-sub span+span:before{content:"·";margin-right:10px;color:#686d8c}
        .cd-tools{position:relative;}
        .cd-btn{border-radius:10px;justify-content:center;border:1px solid #373a50;color:#e9ebfb;font-size:13px;font-weight:700;padding:8px 15px;background:#171a29;gap:7px;}
        .cd-btn:hover{background:#25293e}
        .cd-btn.primary{background:#25d3bd;color:#061c20;border-color:transparent}
        .cd-btn.primary:hover{background:#61ead6}
        .cd-btn.danger{color:#ffa1ad}
        .cd-menu{position:absolute;top:calc(100% + 8px);right:0;width:min(252px,90vw);max-height:62dvh;overflow:auto;border-radius:14px;background:#181b2b;border:1px solid #393d54;padding:6px;box-shadow:0 12px 40px #0008;z-index:81;}
        .cd-menu button,.cd-menu a{display:block;width:100%;text-align:left;padding:11px;border-radius:8px;font-size:14px;font-weight:600;}
        .cd-menu button:hover,.cd-menu a:hover{background:#242e40;color:var(--accent)}
        .cd-mobile-tabs{display:none;}
        .cd-follow .cd-detail{background:#392e22;color:#ffc06b;line-height:22px;border-radius:14px;padding:0 8px;font-weight:800;}
        .cd-heading+.cd-row{padding-top:0;}
        .cd-tabs{display:flex;overflow-x:auto;gap:clamp(14px,1.8vw,32px);border-bottom:1px solid #303348;scrollbar-width:thin;}
        .cd-tabs button{white-space:nowrap;font-weight:650;font-size:14px;color:var(--dim);padding:11px 1px 14px;border-bottom:3px solid transparent;}
        .cd-tabs button:hover{color:white}
        .cd-tabs button[aria-current]{color:var(--accent);border-color:var(--accent)}
        .tab-content{padding:22px 0 0;min-width:0;}
        .cd-overview{display:grid;grid-template-columns:minmax(0,2.15fr) minmax(280px,1fr);align-items:start;gap:18px;}
        .cd-stack{display:grid;gap:16px;min-width:0;grid-template-columns:minmax(0,1fr);}
        .cd-card{padding:20px 22px;background:var(--sheet);border:1px solid var(--line);border-radius:16px;min-width:0;overflow-wrap:anywhere;}
        .cd-side .cd-card{padding:18px;}
        .cd-heading{margin-bottom:17px;gap:10px;flex-wrap:wrap;}
        .cd-mark{display:inline-grid;place-items:center;border-radius:10px;width:33px;height:33px;}
        .cd-heading h2{font-size:16px;font-weight:800;letter-spacing:-.02em}
        .cd-detail,.cd-caption{font-size:12px;color:var(--dim);font-weight:500;}
        .cd-link{color:#c5c9df;margin-left:auto;min-height:32px;font-size:13px;gap:4px;font-weight:650;}
        .cd-card p{color:var(--dim);line-height:1.6;font-size:14px;white-space:pre-line;}
        .cd-card p strong{color:#eef0fa;font-weight:700}
        .cd-row{justify-content:space-between;font-size:14px;padding:11px 0;}
        .cd-row:first-of-type{padding-top:0}
        .cd-row:last-child{padding-bottom:0}
        .cd-row+.cd-row{border-top:1px solid var(--line);}
        .cd-row .cd-link{flex-shrink:0;color:var(--accent);}
        .cd-row .cd-link:hover{text-decoration:underline}
        .cd-key{display:grid;grid-template-columns:78px minmax(0,1fr);gap:8px;align-items:baseline;margin-top:10px;font-size:13px;}
        .cd-key span{color:var(--dim)}
        .cd-key button{text-align:left;min-height:24px;font-weight:700;}
        .cd-key button:hover{color:var(--accent)}
        .cd-metrics{display:flex;row-gap:14px;}
        .cd-metrics>div{min-width:0;flex:1;padding:0 6px 0 clamp(10px,1.5vw,26px);border-left:1px solid var(--line);}
        .cd-metrics>div:first-child{padding-left:0;border-left:0;}
        .cd-metrics span,.cd-metrics small{display:block;color:var(--dim);font-size:13px;}
        .cd-metrics strong{display:block;font-size:23px;font-weight:800;letter-spacing:-.03em;margin:3px 0 0;line-height:1.3;font-variant-numeric:tabular-nums;}
        .cd-metrics strong em{font-style:normal;color:var(--dim);font-size:14px;font-weight:600;letter-spacing:0;}
        .cd-metrics small{font-size:12px;margin-top:3px;}
        .cd-week{margin:19px 0 16px;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;padding-bottom:17px;border-bottom:1px solid var(--line);}
        .cd-day{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:9px 4px;min-width:0;border-radius:10px;border:1px solid transparent;background:#171a29;min-height:104px;text-align:left;}
        .cd-day[aria-current],.cd-day:hover{background:#162931;border-color:#23645f;}
        .cd-day:hover{border-color:var(--accent)}
        .cd-date{font-size:12px;font-weight:700;color:#bdc1da;padding:0 3px;}
        .cd-day[aria-current] .cd-date{color:var(--accent)}
        .cd-session{font-size:12px;line-height:1.35;display:block;border-radius:7px;background:#292d44;color:#e1e5fc;padding:7px 6px;font-weight:650;}
        .cd-session.done{background:#113934;color:#75e3c9}
        .cd-session.late{background:#3c2b24;color:#ffbd74}
        .cd-session small{display:block;font-size:10px;letter-spacing:.01em;margin-bottom:3px;font-weight:600;opacity:.88}
        .cd-rest{font-size:12px;color:#9296b0;padding:6px 3px;}
        .cd-note{line-height:1.6;border-left:2px solid #3e4867;padding-left:12px;margin-top:12px;}
        .cd-clamp{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;}
        .cd-field{width:100%;padding:11px 12px;border:1px solid #353951;background:#0c0f19;border-radius:10px;color-scheme:dark;font-size:16px;line-height:1.5;margin:6px 0 12px;resize:vertical;}
        .cd-editor{max-width:900px;margin:0 auto}
        .cd-editor label{font-weight:650}
        .cd-editor .dirty{border-color:#f5a623;}
        .cd-alert{padding:12px 16px;border-radius:10px;margin-bottom:16px;color:#ffd29a;background:#36271e;font-size:14px;}
        .cd-split{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
        .cd-summary-chart{height:82px;min-width:0;margin-top:16px;}
        .cd-summary-chart svg{width:100%;height:100%;overflow:visible;}
        @media(max-width:1320px){
          .cd-card,.cd-side .cd-card{padding:16px;}
          .cd-overview{gap:14px;}
          .cd-week{gap:3px;}
          .cd-day{padding:8px 2px;}
          .cd-session{font-size:11px;padding:6px 4px;}
          .cd-split{grid-template-columns:minmax(0,1fr)}
        }
        @media(max-width:1199px){
          .client-detail-root{display:block;}
          .cd-rail{height:auto;width:100%;display:flex;align-items:center;justify-content:space-between;position:relative;border:0;border-bottom:1px solid var(--line);padding:5px 20px;overflow:visible;}
          .cd-switch{display:flex;}
          .cd-people{display:none;}
          .cd-people.is-open{display:block;position:absolute;right:12px;top:100%;width:min(340px,92vw);padding:0 16px 16px;background:#121420;z-index:90;border:1px solid #373a50;border-radius:14px;max-height:72dvh;overflow:auto;box-shadow:0 18px 50px #000a;}
          .cd-rail-heading{padding-top:16px;}
        }
        @media(max-width:940px){
          .cd-overview{display:flex;flex-direction:column;gap:14px;}
          .cd-overview>.cd-stack{display:contents;}
          .cd-overview>div>*{width:100%;order:4;}
          .cd-overview .cd-follow{order:1;}
          .cd-overview .cd-training{order:2;}
          .cd-overview .cd-split{order:3;}
          .cd-split{grid-template-columns:repeat(2,minmax(0,1fr));}
          .cd-top{padding-top:18px;}
        }
        @media(max-width:680px){
          .cd-body{padding:0 12px 32px;}
          .cd-rail{padding:4px 12px;}
          .cd-home{padding:0;}
          .cd-home img{width:28px;height:28px;}
          .cd-identity{gap:12px;}
          .cd-identity .cd-avatar{width:46px;height:46px;font-size:16px;}
          .cd-top{row-gap:14px;padding-bottom:6px;}
          .cd-tools{width:100%;gap:8px;}
          .cd-tools button.cd-btn{flex:1;padding:8px;}
          .cd-tools button.cd-more{flex:0 0 46px;}
          .cd-tabs{display:none;}
          .cd-mobile-tabs{display:block;width:100%;border:1px solid #34384e;border-radius:10px;background:#151928;padding:10px 12px;color:#dcf7f4;font-weight:700;font-size:16px;color-scheme:dark;margin-top:8px;}
          .tab-content{padding-top:14px;}
          .cd-split{grid-template-columns:minmax(0,1fr);}
          .cd-heading{gap:8px;margin-bottom:14px;}
          .cd-heading h2{font-size:15px;}
          .cd-heading:has(button) .cd-detail{order:5;flex-basis:100%;}
          .cd-metrics>div{padding-left:9px;}
          .cd-metrics strong{font-size:19px;}
          .cd-metrics span,.cd-metrics small,.cd-metrics strong em{font-size:12px;}
          .cd-week{grid-template-columns:minmax(0,1fr);gap:3px;margin:14px 0;padding-bottom:12px;}
          .cd-day{display:grid;grid-template-columns:70px minmax(0,1fr);align-items:center;min-height:44px;padding:4px 7px;}
          .cd-session,.cd-rest{grid-column:2;font-size:13px;padding:5px 7px;}
          .cd-session small{display:inline;margin-right:8px;font-size:11px;}
          .cd-card,.cd-side .cd-card{padding:14px;}
          .cd-key{grid-template-columns:66px minmax(0,1fr);}
          .cd-row{flex-wrap:wrap;}
          .cd-editor select,.cd-editor textarea{font-size:16px!important;}
        }
      `}</style>
      <div className="client-detail-root" style={{ background:t.bg, minHeight:'100vh', fontFamily:"'DM Sans',sans-serif", color:t.text }}>

        {coachId && <ClientRoster coachId={coachId} client={client}/>}
        <div className="cd-body">
          <header className="cd-top">
            <div className="cd-identity">
              <Avatar person={client}/>
              <div style={{minWidth:0}}>
                <div className="cd-name">
                  <h1>{name}</h1>
                  <span className={'cd-badge'+(status === 'Active'?' live':'')}>{status}</span>
                  {client.flagged && <span className="cd-badge" style={{color:t.orange}}>⚑ Flagged</span>}
                </div>
                <div className="cd-sub"><span>{trainingLabel(client.training_type)}</span><span>{activityText}</span></div>
              </div>
            </div>
            <div className="cd-tools">
              {online && <button className="cd-btn primary" onClick={()=>openTab('messages')}><Mark name="message"/>Message</button>}
              <button className={'cd-btn'+(online?'':' primary')} onClick={()=>setShowAssignForm(true)}><Mark name="check"/>Send form</button>
              <button className="cd-btn cd-more" aria-label="More client actions" aria-expanded={showActions} onClick={()=>{setShowReportMenu(false);setShowActions(!showActions)}}>•••</button>
              {showActions && <>
                <div style={{position:'fixed',inset:0,zIndex:80}} onClick={()=>setShowActions(false)}/>
                <div className="cd-menu">
                  {showReportMenu ? <>
                    <button onClick={()=>setShowReportMenu(false)}>← Monthly reports</button>
                    {Array.from({length:6},(_,i)=>{
                      const now = new Date()
                      const month = new Date(now.getFullYear(),now.getMonth()-i,1)
                      const key = localDateStr(month).slice(0,7)
                      return <a key={key} href={'/api/reports/monthly?clientId='+clientId+'&month='+key} onClick={()=>setShowActions(false)}>
                        {month.toLocaleDateString('en-US',{month:'long',year:'numeric'})}{i===0?' · To date':''}
                      </a>
                    })}
                  </> : <>
                    <button onClick={()=>router.push('/dashboard/preview/'+clientId)}>👁️ Preview as client</button>
                    <button onClick={()=>router.push('/dashboard/coach/clients/'+clientId+'/habits')}>✅ Manage habits</button>
                    <button onClick={()=>setShowReportMenu(true)}>📊 Monthly report</button>
                    <button onClick={()=>{setShowActions(false);openTab('notes')}}>📝 Quick session note</button>
                    <button onClick={()=>{setShowActions(false);client.flagged ? handleUnflag() : setShowFlag(true)}}>🚩 {client.flagged?'Unflag':'Flag client'}</button>
                  </>}
                </div>
              </>}
            </div>
          </header>
          <nav className="cd-tabs" aria-label="Client sections">
            {tabs.map(tab=><button key={tab.id} aria-current={activeTab===tab.id?'page':undefined} onClick={()=>openTab(tab.id)}>
              {tab.label}{hasDraft(tab.id) && <span aria-label="Unsaved changes" style={{color:t.orange}}> ●</span>}
            </button>)}
          </nav>
          <select className="cd-mobile-tabs" aria-label="Client section" value={activeTab} onChange={e=>openTab(e.target.value)}>
            {tabs.map(tab=><option key={tab.id} value={tab.id}>{tab.icon}  {tab.label}{hasDraft(tab.id)?' · Unsaved':''}</option>)}
          </select>

          <div className="tab-content">
            {activeTab === 'overview' && <>
              {(trainingError || summaryError) && <div className="cd-alert" role="alert">Some client information couldn’t load. Refresh before acting on the summary.</div>}
              <div className="cd-overview">
                <div className="cd-stack">
                  <section className="cd-card cd-training">
                    <Heading icon="training" label="Training" detail={dateLabel(training.days[0].date)+' – '+dateLabel(training.days[6].date)} action="Calendar" onClick={()=>openTab('calendar')}/>
                    {trainingError ? <p>Training history unavailable.</p> : <>
                      <div className="cd-metrics">
                        {[['This week',training.week],['Last 30 days',training.past]].map(([label,rows])=>{
                          const sessions = rows as any[]
                          return <div key={String(label)}>
                            <span>{String(label)}</span>
                            <strong>{sessions.length ? <>{sessions.filter(s=>s.status==='completed').length}<em> / {sessions.length}</em></> : '—'}</strong>
                            <small>{sessions.length?'completed':'none scheduled'}</small>
                          </div>
                        })}
                        <div><span>Next 7 days</span><strong>{training.upcoming.length}</strong><small>scheduled</small></div>
                      </div>
                      <div className="cd-week">
                        {training.days.map(({date,sessions})=>{
                          const current = date === today
                          const local = new Date(date+'T12:00:00')
                          const label = local.toLocaleDateString('en-US',{weekday:'short'})+' '+local.getDate()
                          return <button key={date} className="cd-day" aria-current={current?'date':undefined} onClick={()=>openTab('calendar','',date)}
                            title={'Open calendar for '+dateLabel(date)}>
                            <span className="cd-date">{current?'Today':label}</span>
                            {sessions.length === 0 && <span className="cd-rest">Rest</span>}
                            {sessions.map(w=>{
                              const done = w.status === 'completed'
                              const late = !done && (w.status === 'skipped' || date < today)
                              return <span key={w.id} className={'cd-session'+(done?' done':late?' late':'')}>
                                <small>{done?'✓ Done':w.status==='skipped'?'Skipped':late?'Unfinished':w.status==='in_progress'?'In progress':'Planned'}</small>
                                {w.title || 'Workout'}
                              </span>
                            })}
                          </button>
                        })}
                      </div>
                      <div className="cd-key"><span>Up next</span><button onClick={()=>openTab('calendar','',next?.scheduled_date)}>{next ? (next.title || 'Workout')+' · '+(next.scheduled_date===today?'Today':dateLabel(next.scheduled_date)) : 'Schedule a workout →'}</button></div>
                      {last && <div className="cd-key"><span>Last done</span><strong>{last.title || 'Workout'}{lastSessionDay && ' · '+dateLabel(lastSessionDay)}</strong></div>}
                      <div className="cd-key"><span>Program</span><button onClick={()=>openTab('program')}>{next?.program?.name || (program?.status === 'active' && program.name) || 'Manage programs'} <span>›</span></button></div>
                    </>}
                  </section>

                  <section className="cd-card">
                    <Heading icon="food" color="#69baff" label="Nutrition" detail="Last 7 days" action="Open nutrition" onClick={()=>openTab('nutrition')}/>
                    {meals.length || nutritionPlan ? <>
                      <div className="cd-metrics">
                        <div><span>Days logged</span><strong>{meals.length}<em> / 7</em></strong></div>
                        {([['Calories','total_calories',nutritionPlan?.calories_target,'kcal'],['Protein','total_protein',nutritionPlan?.protein_g,'g']] as const).map(([label,key,goal,unit])=>
                          <div key={key}>
                            <span>{label}</span><strong>{average(key)?.toLocaleString() ?? '—'} <em>{unit}</em></strong>
                            {goal > 0 && <small>Target {Number(goal).toLocaleString()} {unit}</small>}
                          </div>
                        )}
                      </div>
                      <div className="cd-caption" style={{marginTop:14}}>{meals.length?'Daily averages use logged days only.':'No meals logged in the last 7 days.'}</div>
                    </> : <p>No recent food logs or active nutrition plan.</p>}
                  </section>

                  {online && <div className="cd-split">
                    <section className="cd-card">
                      <Heading icon="pulse" color="#f58eb5" label="Morning Pulse" action="History" onClick={()=>openTab('progress','pulse-history')}/>
                      {pulse ? <>
                        <div className="cd-caption" style={{marginBottom:12}}>{formatClientActivityDate(pulse.checkin_date)}</div>
                        <div className="cd-metrics">
                          {[['Sleep',pulse.sleep_quality,5],['Energy',pulse.energy_score,5],['Stress',pulse.stress_score,10]].map(([label,value,max])=>
                            <div key={label}><span>{label}</span><strong>{value ?? '—'}<em> / {max}</em></strong></div>)}
                        </div>
                        {pulse.body && !pulse.is_private && <p className="cd-note cd-clamp">{pulse.body}</p>}
                      </> : <p>No Morning Pulse entries yet.</p>}
                    </section>
                    <section className="cd-card">
                      <Heading icon="check" color="#b29bff" label="Latest check-in" action={latestCheckin?'Open':'Set up'} onClick={()=>viewCheckin(latestCheckin)}/>
                      {latestCheckin ? <>
                        <div className="cd-caption">{formatClientActivityDate(localDay(latestCheckin.completed_at || latestCheckin.assigned_at))}</div>
                        {checkinStats.length>0 && <p style={{marginTop:10}}>{checkinStats.map(([k,v])=>k+' '+String(v)+(k==='Weight'?' lb':'')).join(' · ')}</p>}
                        {wins != null && <p className="cd-note cd-clamp"><strong>Wins </strong>{String(wins)}</p>}
                        {struggles != null && <p className="cd-note cd-clamp"><strong>Challenges </strong>{String(struggles)}</p>}
                        {wins == null && struggles == null && !checkinStats.length && <p>{latestCheckin.form?.title || 'Check-in completed'}</p>}
                      </> : <p>{checkinAssignments.length ? 'Waiting for the first response.' : 'No check-ins yet.'}</p>}
                    </section>
                  </div>}

                  <section className="cd-card">
                    <Heading icon="trend" label="Body metrics" detail="Latest measurements" action="Progress" onClick={()=>openTab('progress')}/>
                    {latestMetric && Object.values(latestMetricByField).some(v=>v!=null) ? <>
                      <div className="cd-metrics" style={{flexWrap:'wrap'}}>
                        {Object.keys(latestMetricByField).filter(key=>latestMetricByField[key] != null).map(key=>
                          <div key={key} style={{flexBasis:'28%', marginTop:4}}>
                            <span style={{textTransform:'capitalize'}}>{key.replace('_',' ')}</span>
                            <strong>{latestMetricByField[key]} <em>{key==='weight'?'lb':key==='body_fat'?'%':'in'}</em></strong>
                          </div>)}
                      </div>
                      {weights.length>1 && (()=>{
                        const values = weights.map(m=>Number(m.weight))
                        const min = Math.min(...values), max = Math.max(...values)
                        const points = weights.map((m,i)=>{
                          const x = (27 - Math.round((new Date(today+'T12:00').getTime()-new Date(m.logged_date+'T12:00').getTime())/86400000))*600/27
                          const y = min===max ? 40 : 76 - (values[i]-min)/(max-min)*72
                          return {x,y}
                        })
                        return <>
                          <div className="cd-summary-chart">
                            <svg role="img" aria-label={'Weight over 4 weeks, '+min+' to '+max+' pounds'} viewBox="0 0 600 80" preserveAspectRatio="none">
                              <path d="M0 4H600M0 40H600M0 76H600" stroke="#2c3047" strokeDasharray="4 4"/>
                              <polyline points={points.map(p=>p.x+','+p.y).join(' ')} stroke={t.teal} fill="none" strokeWidth="2.5" strokeLinejoin="round"/>
                              {points.map(({x,y},i)=><circle key={i} cx={x} cy={y} r="3.5" fill="#83ebda"><title>{dateLabel(weights[i].logged_date)+' · '+values[i]+' lb'}</title></circle>)}
                            </svg>
                          </div>
                          <div className="cd-row cd-caption"><span>{dateLabel(day(-27))}</span><span>Weight · {min}–{max} lb</span><span>Today</span></div>
                        </>
                      })()}
                    </> : <p>No measurements logged yet.</p>}
                  </section>

                  <section className="cd-card">
                    <Heading icon="clock" label="Recent activity" color="#a99dff"/>
                    {!recent.length && <p>Completed workouts and activities will appear here.</p>}
                    {recent.map(item=><div key={item.id} className="cd-row">
                      <span aria-hidden="true">{item.icon}</span>
                      <div style={{flex:1}}><strong>{item.title}</strong><div className="cd-caption">{item.sub}</div></div>
                      <span className="cd-caption">{dateLabel(item.date)}</span>
                    </div>)}
                  </section>

              {/* F3: Weekly Brief banner — span full width above pulse/checkin cards.
                  Coach hits Generate, server aggregates last 7 days, LLM frames
                  summary + 3 prescriptions. Result cached in ai_insights. */}
              <div style={{ gridColumn:'1 / -1', background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'18px 22px' }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, flexWrap:'wrap' as const }}>
                  <div>
                    <div style={{ fontSize:14, fontWeight:800 }}>📋 AI Weekly Brief</div>
                    <div style={{ fontSize:11, color:t.textMuted, marginTop:2 }}>
                      Review the last 7 days of training, nutrition, habits and check-ins.
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      setBriefLoading(true); setBriefError(null)
                      try {
                        const res = await fetch('/api/ai-insight/weekly-brief', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ clientId }),
                        })
                        const data = await res.json()
                        if (!res.ok) {
                          setBriefError(data?.error || 'Could not generate brief')
                          setBriefLoading(false); return
                        }
                        setWeeklyBrief(data)
                      } catch (e: any) {
                        setBriefError(e?.message || 'Network error')
                      }
                      setBriefLoading(false)
                    }}
                    disabled={briefLoading}
                    style={{ background: briefLoading ? t.surfaceHigh : 'linear-gradient(135deg,'+t.purple+','+alpha(t.purple, 80)+')', border:'none', borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:700, color: briefLoading ? t.textMuted : '#fff', cursor: briefLoading ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {briefLoading ? 'Analyzing…' : weeklyBrief ? 'Refresh brief' : '✨ Generate weekly brief'}
                  </button>
                </div>

                {briefError && (
                  <div style={{ marginTop:14, padding:'10px 12px', background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, fontSize:12, color:t.red }}>
                    {briefError}
                  </div>
                )}

                {weeklyBrief && !briefError && (
                  <div style={{ marginTop:16, display:'flex', flexDirection:'column', gap:14 }}>
                    {weeklyBrief.title && (
                      <div style={{ fontSize:13, fontWeight:800, color:t.text }}>{weeklyBrief.title}</div>
                    )}
                    {/* Stats strip — week pulse + training + logging adherence */}
                    <div style={{ display:'flex', gap:8, flexWrap:'wrap' as const }}>
                      {weeklyBrief.stats?.checkins_logged != null && (
                        <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                          Check-ins <strong style={{ color:t.text }}>{weeklyBrief.stats.checkins_logged}/7</strong>
                        </span>
                      )}
                      {weeklyBrief.stats?.sessions && (
                        <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                          Workouts <strong style={{ color:t.text }}>{weeklyBrief.stats.sessions.completed}/{weeklyBrief.stats.sessions.assigned}</strong>
                        </span>
                      )}
                      {weeklyBrief.stats?.nutrition?.days_logged != null && (
                        <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                          Food logs <strong style={{ color:t.text }}>{weeklyBrief.stats.nutrition.days_logged}/7</strong>
                        </span>
                      )}
                      {weeklyBrief.stats?.avg_sleep != null && (
                        <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                          Sleep avg <strong style={{ color:t.text }}>{weeklyBrief.stats.avg_sleep}</strong> ({weeklyBrief.stats.trend?.sleep})
                        </span>
                      )}
                      {weeklyBrief.stats?.prs && weeklyBrief.stats.prs.length > 0 && (
                        <span style={{ background:alpha(t.green, 12), border:'1px solid '+alpha(t.green, 25), borderRadius:8, padding:'6px 10px', fontSize:11, color:t.green, fontWeight:700 }}>
                          🏆 {weeklyBrief.stats.prs.length} new PR{weeklyBrief.stats.prs.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>

                    {/* Summary */}
                    {weeklyBrief.summary && (
                      <div style={{ fontSize:13, color:t.text, lineHeight:1.55 }}>{weeklyBrief.summary}</div>
                    )}

                    {/* Highlights + Concerns side-by-side on wide, stack on narrow */}
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(220px, 1fr))', gap:12 }}>
                      {Array.isArray(weeklyBrief.highlights) && weeklyBrief.highlights.length > 0 && (
                        <div style={{ background:alpha(t.green, 8), border:'1px solid '+alpha(t.green, 25), borderRadius:10, padding:'12px 14px' }}>
                          <div style={{ fontSize:11, fontWeight:800, color:t.green, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>Highlights</div>
                          <ul style={{ margin:0, paddingLeft:18, fontSize:12, color:t.text, lineHeight:1.6 }}>
                            {weeklyBrief.highlights.map((h: string, i: number) => <li key={i}>{h}</li>)}
                          </ul>
                        </div>
                      )}
                      {Array.isArray(weeklyBrief.concerns) && weeklyBrief.concerns.length > 0 && (
                        <div style={{ background:alpha(t.orange, 8), border:'1px solid '+alpha(t.orange, 25), borderRadius:10, padding:'12px 14px' }}>
                          <div style={{ fontSize:11, fontWeight:800, color:t.orange, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>Concerns</div>
                          <ul style={{ margin:0, paddingLeft:18, fontSize:12, color:t.text, lineHeight:1.6 }}>
                            {weeklyBrief.concerns.map((c: string, i: number) => <li key={i}>{c}</li>)}
                          </ul>
                        </div>
                      )}
                    </div>

                    {/* Prescriptions */}
                    {Array.isArray(weeklyBrief.prescriptions) && weeklyBrief.prescriptions.length > 0 && (
                      <div style={{ background:alpha(t.purple, 8), border:'1px solid '+alpha(t.purple, 25), borderRadius:10, padding:'12px 14px' }}>
                        <div style={{ fontSize:11, fontWeight:800, color:t.purple, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>⚡ Prescribe next week</div>
                        <ul style={{ margin:0, paddingLeft:18, fontSize:12, color:t.text, lineHeight:1.6 }}>
                          {weeklyBrief.prescriptions.map((p: string, i: number) => <li key={i}>{p}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

                </div>
                <div className="cd-stack cd-side">
                  <section className="cd-card cd-follow">
                    <Heading icon="bell" label="Follow-ups" color={actions.length?t.orange:t.teal} detail={actions.length?String(actions.length):undefined}/>
                    {actions.length ? actions.map(a=><div className="cd-row" key={a.label}>
                      <span>{a.text}</span><button className="cd-link" onClick={a.go}>{a.label}<Mark name="arrow" size={13}/></button>
                    </div>) : <p>{summaryError || trainingError ? 'Some follow-ups are unavailable.' : 'You’re caught up.'}</p>}
                  </section>
                  <section className="cd-card">
                    <Heading icon="goals" label="Goals" action={activeGoals.length?'All goals':'Add goal'} onClick={()=>activeGoals.length?openTab('progress','client-goals'):setShowAddGoal(true)}/>
                    {activeGoals.length ? activeGoals.slice(0,3).map(g=><div key={g.id} style={{marginTop:14}}>
                      <strong>{g.title}</strong>
                      {g.target_value != null && <p>{g.current_value != null ? 'Current '+g.current_value+' '+(g.unit || '')+' · ':''}Target {g.target_value} {g.unit}</p>}
                      {g.deadline && <div className="cd-caption">By {dateLabel(g.deadline)}</div>}
                    </div>) : <p>No active goals.</p>}
                  </section>
                  <section className="cd-card">
                    <Heading icon="notes" label="Coach notes" color="#f7b95d" action="Notes" onClick={()=>openTab('notes')}/>
                    <p className="cd-clamp">{client.coach_notes || sessionNotes[0]?.content || 'Add reminders, preferences or training limitations.'}</p>
                    {(notesDirty || noteRaw || noteStructured) && <div className="cd-caption" style={{color:t.orange,marginTop:10}}>Unsaved draft</div>}
                  </section>
                  <section className="cd-card">
                    <Heading icon="person" label="Profile" color="#ad97ff" action="Settings" onClick={()=>openTab('settings')}/>
                    {(client.profile?.email || client.contact_email) && <div className="cd-key"><span>Email</span><strong>{client.profile?.email || client.contact_email}</strong></div>}
                    {client.contact_phone && <div className="cd-key"><span>Phone</span><strong>{client.contact_phone}</strong></div>}
                    {client.start_date && <div className="cd-key"><span>Since</span><strong>{new Date(client.start_date+'T12:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</strong></div>}
                    <div className="cd-key"><span>Intake</span><button onClick={()=>{setIntakeOpen(true);requestAnimationFrame(()=>document.getElementById('client-intake')?.scrollIntoView())}}>{intake?.intake_completed_at?'View intake':'View profile'} ›</button></div>
                  </section>
                </div>
              </div>
            </>}

            {activeTab === 'notes' && <div className="cd-stack cd-editor">
              <section className={'cd-card'+(notesDirty?' dirty':'')}>
                <Heading icon="notes" label="Private coach notes" detail="Only you can see these notes"/>
                <textarea aria-label="Private coach notes" className="cd-field" rows={5} value={coachNotes} disabled={savingNotes}
                  onChange={e=>{setCoachNotes(e.target.value);setNotesSaved(false)}} placeholder="Training limitations, preferences and reminders…"/>
                {saveError && <div role="alert" className="cd-alert">{saveError}</div>}
                <div className="cd-actions">
                  <button className="cd-btn primary" disabled={!notesDirty || savingNotes} onClick={()=>saveNotes()}>{savingNotes?'Saving…':notesSaved?'✓ Saved':'Save notes'}</button>
                  {notesDirty && <button className="cd-btn" disabled={savingNotes} onClick={()=>saveNotes(true)}>Save &amp; back</button>}
                </div>
              </section>
              <div style={{ gridColumn:'1 / -1', background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'18px 22px' }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, marginBottom:12, flexWrap:'wrap' as const }}>
                  <div>
                    <div style={{ fontSize:14, fontWeight:800 }}>📝 Quick session note</div>
                    <div style={{ fontSize:11, color:t.textMuted, marginTop:2 }}>
                      Save your observations as written or use AI to organize them before saving.
                    </div>
                  </div>
                  {noteSavedFlash && (
                    <span style={{ fontSize:11, fontWeight:800, color:t.green, padding:'4px 10px', background:alpha(t.green, 12), border:'1px solid '+alpha(t.green, 25), borderRadius:6 }}>
                      ✓ Saved
                    </span>
                  )}
                </div>

                {!noteStructured && (
                  <>
                    <textarea
                      value={noteRaw} disabled={noteSaving || noteStructuring}
                      onChange={e => setNoteRaw(e.target.value)}
                      rows={4}
                      placeholder="What went well? What would you change next session?"
                      style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+(noteRaw?t.orange:t.border), borderRadius:10, padding:'10px 12px', fontSize:16, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", resize:'vertical' as const, boxSizing:'border-box' as const, lineHeight:1.5 }}/>
                    <div style={{ display:'flex', gap:8, alignItems:'center', marginTop:10, flexWrap:'wrap' as const }}>
                      <button
                        onClick={async () => {
                          if (!noteRaw.trim()) return
                          setNoteStructuring(true); setNoteError(null)
                          try {
                            const res = await fetch('/api/ai-coach-note', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ clientId, raw: noteRaw }),
                            })
                            const data = await res.json()
                            if (!res.ok) {
                              setNoteError(data?.error || 'Could not structure note')
                              setNoteStructuring(false); return
                            }
                            setNoteStructured(data)
                          } catch (e: any) {
                            setNoteError(e?.message || 'Network error')
                          }
                          setNoteStructuring(false)
                        }}
                        disabled={!noteRaw.trim() || noteStructuring || noteSaving}
                        style={{ background: !noteRaw.trim() || noteStructuring ? t.surfaceHigh : 'linear-gradient(135deg,'+t.purple+','+alpha(t.purple, 80)+')', border:'none', borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:800, color: !noteRaw.trim() || noteStructuring ? t.textMuted : '#fff', cursor: !noteRaw.trim() || noteStructuring ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        {noteStructuring ? 'Structuring…' : '✨ Structure'}
                      </button>
                      <button
                        onClick={async () => {
                          if (!noteRaw.trim()) return
                          setNoteSaving(true); setNoteError(null)
                          const { data, error } = await supabase.from('coach_notes').insert({
                            client_id: clientId, coach_id: coachId, content: noteRaw.trim(), note_type: 'general',
                          }).select('id, content, note_date, created_at').single()
                          setNoteSaving(false)
                          if (error || !data) { setNoteError('Could not save note. ' + (error?.message || 'Try again.')); return }
                          setSessionNotes(p=>[data,...p].slice(0,10))
                          setNoteRaw(''); setNoteSavedFlash(true); setTimeout(() => setNoteSavedFlash(false), 2200)
                        }}
                        disabled={!noteRaw.trim() || noteSaving || noteStructuring}
                        title="Save your note as-is, without AI structuring"
                        style={{ background: !noteRaw.trim() || noteSaving ? t.surfaceHigh : 'linear-gradient(135deg,'+t.green+','+alpha(t.green, 80)+')', border:'none', borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:800, color: !noteRaw.trim() || noteSaving ? t.textMuted : '#000', cursor: !noteRaw.trim() || noteSaving ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        {noteSaving ? 'Saving…' : '💾 Save note'}
                      </button>
                      {noteRaw && (
                        <button
                          disabled={noteSaving || noteStructuring} onClick={() => setNoteRaw('')}
                          style={{ background:'transparent', border:'1px solid '+t.border, borderRadius:9, padding:'8px 14px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                          Clear
                        </button>
                      )}
                    </div>
                  </>
                )}

                {noteError && (
                  <div style={{ marginTop:10, padding:'10px 12px', background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, fontSize:12, color:t.red }}>
                    {noteError}
                  </div>
                )}

                {noteStructured && (
                  <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                    {/* Headline + meta */}
                    <div style={{ background:alpha(t.purple, 6), border:'1px solid '+alpha(t.purple, 19), borderRadius:10, padding:'12px 14px' }}>
                      <div style={{ fontSize:13, fontWeight:800, color:t.text, marginBottom:6, lineHeight:1.4 }}>{noteStructured.headline}</div>
                      <div style={{ display:'flex', gap:6, flexWrap:'wrap' as const, alignItems:'center' }}>
                        {noteStructured.category && (
                          <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:5, background:t.surfaceHigh, color:t.purple, textTransform:'capitalize' as const }}>
                            {noteStructured.category}
                          </span>
                        )}
                        {Array.isArray(noteStructured.tags) && noteStructured.tags.map((tag: string, ti: number) => (
                          <span key={ti} style={{ fontSize:10, color:t.textMuted, padding:'2px 7px', borderRadius:5, background:t.surfaceHigh }}>#{tag}</span>
                        ))}
                      </div>
                    </div>

                    {/* Structured bullets — editable so coach can tweak before save */}
                    <div>
                      <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>Structured (editable)</div>
                      <textarea
                        value={noteStructured.structured || ''} disabled={noteSaving}
                        onChange={e => setNoteStructured((s: any) => ({ ...s, structured: e.target.value }))}
                        rows={4}
                        style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:12, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", resize:'vertical' as const, boxSizing:'border-box' as const, lineHeight:1.5 }}/>
                    </div>

                    <div style={{ display:'flex', gap:8, flexWrap:'wrap' as const }}>
                      <button
                        onClick={async () => {
                          if (!noteStructured?.headline) return
                          setNoteSaving(true)
                          // Build content body: headline + tags + structured bullets,
                          // so the saved row stays useful even without the metadata fields.
                          const tagsLine = Array.isArray(noteStructured.tags) && noteStructured.tags.length > 0
                            ? `Tags: ${noteStructured.tags.map((x: string) => '#' + x).join(' ')}\n\n`
                            : ''
                          const content = `${noteStructured.headline}\n\n${tagsLine}${noteStructured.structured || ''}`.trim()
                          const { data, error } = await supabase.from('coach_notes').insert({
                            client_id: clientId,
                            coach_id: coachId,
                            content,
                            note_type: noteStructured.category || 'general',
                          }).select('id, content, note_date, created_at').single()
                          setNoteSaving(false)
                          if (error || !data) {
                            setNoteError('Could not save note. ' + (error?.message || 'Try again.'))
                            return
                          }
                          setSessionNotes(p=>[data,...p].slice(0,10))
                          setNoteRaw(''); setNoteStructured(null); setNoteError(null)
                          setNoteSavedFlash(true)
                          setTimeout(() => setNoteSavedFlash(false), 2200)
                        }}
                        disabled={noteSaving}
                        style={{ background: noteSaving ? t.surfaceHigh : 'linear-gradient(135deg,'+t.green+','+alpha(t.green, 80)+')', border:'none', borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:800, color: noteSaving ? t.textMuted : '#000', cursor: noteSaving ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        {noteSaving ? 'Saving…' : '💾 Save note'}
                      </button>
                      <button
                        disabled={noteSaving} onClick={() => { setNoteStructured(null); setNoteError(null) }}
                        style={{ background:'transparent', border:'1px solid '+t.border, borderRadius:9, padding:'8px 14px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        Edit raw
                      </button>
                      <button
                        disabled={noteSaving} onClick={() => { setNoteStructured(null); setNoteRaw(''); setNoteError(null) }}
                        style={{ background:'transparent', border:'1px solid '+t.border, borderRadius:9, padding:'8px 14px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        Discard
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {sessionNotes.length>0 && <section className="cd-card">
                <Heading icon="clock" label="Recent session notes"/>
                {sessionNotes.map(n=><details key={n.id} style={{padding:'12px 0',borderTop:'1px solid '+t.border}}>
                  <summary style={{cursor:'pointer'}}>{dateLabel(n.note_date || localDay(n.created_at))} · {(n.content || '').split('\n')[0].slice(0,80)}</summary>
                  <p style={{marginTop:10}}>{n.content}</p>
                </details>)}
              </section>}
            </div>}

            {activeTab === 'settings' && <div className="cd-stack cd-editor">
              <section className={'cd-card'+(settingsDirty?' dirty':'')}>
                <Heading icon="person" label="Client settings"/>
                <fieldset disabled={settingsSaving}>
                  <div className="cd-split">
                    <label>Training type
                      <select className="cd-field" value={trainingType} onChange={e=>{setTrainingType(e.target.value);setSettingsSaved(false)}}>
                        <option value="remote">🌐 Remote</option>
                        <option value="hybrid">⚡ Hybrid</option>
                        <option value="in_person">🏋️ In person</option>
                      </select>
                    </label>
                    <label>Demo video gender
                      <select className="cd-field" value={clientGender} onChange={e=>{setClientGender(e.target.value);setSettingsSaved(false)}}>
                        <option value="">Not set (defaults to male)</option>
                        <option value="male">♂ Male</option>
                        <option value="female">♀ Female</option>
                        <option value="non-binary">Non-binary</option>
                        <option value="prefer_not_to_say">Prefer not to say</option>
                      </select>
                    </label>
                  </div>
                  <h3 style={{fontSize:16,fontWeight:800,margin:'10px 0'}}>Client permissions</h3>
                  {([
                    ['show_nutrition','Nutrition tab','Access to food logging'],
                    ['show_macros','Macro targets','See macro rings and targets'],
                    ['show_body_metrics','Body metrics','See measurements alongside weight'],
                    ['show_progress_photos','Progress photos','Upload and view progress photos'],
                  ] as const).map(([key,label,info])=><label key={key} className="cd-row" style={{cursor:'pointer'}}>
                    <div>{label}<div className="cd-caption">{info}</div></div>
                    <input type="checkbox" checked={perms[key]} onChange={e=>{setPerms({...perms,[key]:e.target.checked});setSettingsSaved(false)}} style={{width:20,height:20,accentColor:t.teal}}/>
                  </label>)}
                </fieldset>
                {saveError && <div role="alert" className="cd-alert">{saveError}</div>}
                <button style={{marginTop:18}} className="cd-btn primary" disabled={settingsSaving || !settingsDirty} onClick={saveSettings}>{settingsSaving?'Saving…':settingsSaved?'✓ Saved':'Save settings'}</button>
              </section>
              <section className="cd-card">
                <Heading icon="person" label="Account actions"/>
                <div className="cd-actions">
                  {client.client_type !== 'offline' && <button className="cd-btn" onClick={resendInvite} disabled={resending || resendDone}>
                    {resendDone?'✓ Sent!':resending?'Sending…':'📨 Resend invite'}
                  </button>}
                  {client.training_type === 'in_person' && <button className="cd-btn" disabled={resending || settingsDirty} onClick={async()=>{
                    if (!confirm('Invite this client to the app and change their training type to Hybrid?')) return
                    const change = {training_type:'hybrid',client_type:'online'}
                    const {data,error}=await supabase.from('clients').update(change).eq('id',clientId).eq('coach_id',coachId).select('id').single()
                    if (error || !data) {setSaveError('Could not upgrade client. '+(error?.message || 'Client unavailable'));return}
                    setTrainingType('hybrid')
                    setClient((c:any)=>({...c,...change}))
                    await resendInvite()
                  }}>📱 Invite to app (Hybrid)</button>}
                  <button className="cd-btn" onClick={()=>setShowArchive(true)} disabled={client.archived}>📦 Archive</button>
                  <button className="cd-btn danger" onClick={()=>setShowDelete(true)}>🗑 Delete client</button>
                </div>
              </section>
            </div>}

          {/* ── WORKOUTS TAB ── */}
          {/* CHECK-INS TAB */}
          {activeTab === 'checkins' && (
            <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

              {/* ── Schedule Card ── */}
              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:24 }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:20 }}>
                  <div>
                    <div style={{ fontSize:15, fontWeight:800 }}>📅 Weekly Schedule</div>
                    <div style={{ fontSize:12, color:t.textMuted, marginTop:2 }}>
                      {checkinSchedule?.active
                        ? `Sends every ${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][scheduleForm.send_day]} at ${scheduleForm.send_time}`
                        : 'No active schedule — check-ins are manual only'}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      if (!coachId) return
                      setScheduleSaving(true)
                      const now = new Date()
                      // Calculate next send date
                      const next = new Date()
                      next.setDate(now.getDate() + ((scheduleForm.send_day - now.getDay() + 7) % 7 || 7))
                      const [h, m] = scheduleForm.send_time.split(':')
                      next.setHours(+h, +m, 0, 0)
                      if (checkinSchedule) {
                        const { error } = await supabase.from('check_in_schedules').update({
                          send_day:  scheduleForm.send_day,
                          send_time: scheduleForm.send_time,
                          active:    scheduleForm.active,
                          form_id:   scheduleForm.form_id || null,
                          next_send_at: next.toISOString(),
                        }).eq('id', checkinSchedule.id)
                        if (error) { setScheduleSaving(false); alert('Could not save schedule: ' + error.message); return }
                        setCheckinSchedule((p:any) => ({ ...p, ...scheduleForm, next_send_at: next.toISOString() }))
                      } else {
                        const { data: newSched, error } = await supabase.from('check_in_schedules').insert({
                          coach_id: coachId, client_id: clientId,
                          send_day:  scheduleForm.send_day,
                          send_time: scheduleForm.send_time,
                          active:    scheduleForm.active,
                          form_id:   scheduleForm.form_id || null,
                          frequency: 'weekly',
                          next_send_at: next.toISOString(),
                        }).select().single()
                        if (error || !newSched) { setScheduleSaving(false); alert('Could not create schedule: ' + (error?.message || 'unknown error')); return }
                        setCheckinSchedule(newSched)
                      }
                      setScheduleSaving(false)
                      setScheduleSaved(true)
                      setTimeout(() => setScheduleSaved(false), 2000)
                    }}
                    style={{ background:scheduleSaved?t.greenDim:t.tealDim, border:'1px solid '+(scheduleSaved?t.green:t.teal)+'40', borderRadius:9, padding:'7px 16px', fontSize:12, fontWeight:700, color:scheduleSaved?t.green:t.teal, cursor:scheduleSaving?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {scheduleSaved ? '✓ Saved!' : scheduleSaving ? 'Saving...' : 'Save Schedule'}
                  </button>
                </div>

                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:12 }}>
                  {/* Day picker */}
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:6, textTransform:'uppercase', letterSpacing:'0.06em' }}>Send Day</div>
                    <select value={scheduleForm.send_day}
                      onChange={e => setScheduleForm(p => ({ ...p, send_day: +e.target.value }))}
                      style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", colorScheme:'dark', outline:'none' }}>
                      {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d,i) => (
                        <option key={i} value={i}>{d}</option>
                      ))}
                    </select>
                  </div>
                  {/* Time picker */}
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:6, textTransform:'uppercase', letterSpacing:'0.06em' }}>Send Time</div>
                    <input type="time" value={scheduleForm.send_time}
                      onChange={e => setScheduleForm(p => ({ ...p, send_time: e.target.value }))}
                      style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", colorScheme:'dark', outline:'none' }} />
                  </div>
                  {/* Active toggle */}
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:6, textTransform:'uppercase', letterSpacing:'0.06em' }}>Status</div>
                    <button onClick={() => setScheduleForm(p => ({ ...p, active: !p.active }))}
                      style={{ width:'100%', padding:'10px 12px', borderRadius:9, border:'1px solid '+(scheduleForm.active?alpha(t.teal, 25):t.border), background:scheduleForm.active?t.tealDim:t.surfaceHigh, fontSize:13, fontWeight:700, color:scheduleForm.active?t.teal:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                      {scheduleForm.active ? '✓ Active' : '⏸ Paused'}
                    </button>
                  </div>
                </div>

                {/* Form picker */}
                <div style={{ marginTop:12 }}>
                  <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:6, textTransform:'uppercase', letterSpacing:'0.06em' }}>Check-in Form</div>
                  <div style={{ display:'flex', gap:8, alignItems:'center' }}>
                    <select
                      value={scheduleForm.form_id}
                      onChange={e => setScheduleForm(p => ({ ...p, form_id: e.target.value }))}
                      style={{ flex:1, background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", colorScheme:'dark', outline:'none' }}>
                      <option value="">Default (Weekly Check In)</option>
                      {forms.filter(f => f.form_type === 'check_in' || f.is_checkin_type).map((f:any) => (
                        <option key={f.id} value={f.id}>{f.title}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        const target = scheduleForm.form_id || forms.find((f:any) => f.form_type === 'check_in' || f.is_checkin_type)?.id
                        if (target) router.push(`/dashboard/coach/onboarding?edit=${target}`)
                        else router.push('/dashboard/coach/onboarding')
                      }}
                      style={{ background:t.purpleDim, border:'1px solid '+alpha(t.purple, 25), borderRadius:9, padding:'10px 14px', fontSize:12, fontWeight:700, color:t.purple, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", whiteSpace:'nowrap' as const }}>
                      ✏️ Edit Form
                    </button>
                  </div>
                  <div style={{ fontSize:11, color:t.textMuted, marginTop:5 }}>
                    Edit questions in the form builder. Changes apply to all future check-ins using this form.
                  </div>
                </div>
                <div style={{ marginTop:16, paddingTop:16, borderTop:'1px solid '+t.border }}>
                  <button
                    disabled={sendingNow}
                    onClick={async () => {
                      if (!coachId || !checkinSchedule) return
                      setSendingNow(true)
                      // Use the schedule's form_id if set, otherwise find first check_in type form
                      let ciFormId = checkinSchedule?.form_id
                      if (!ciFormId) {
                        const { data: ciForm } = await supabase
                          .from('onboarding_forms').select('id')
                          .eq('coach_id', coachId)
                          .or('form_type.eq.check_in,is_checkin_type.eq.true')
                          .limit(1).single()
                        ciFormId = ciForm?.id
                      }
                      if (ciFormId) {
                        const { data: newAssign, error } = await supabase.from('client_form_assignments').insert({
                          coach_id: coachId, client_id: clientId,
                          form_id: ciFormId,
                          checkin_schedule_id: checkinSchedule.id,
                          status: 'pending',
                          note: 'Sent manually by coach',
                        }).select().single()
                        if (error || !newAssign) {
                          alert('Could not send check-in: ' + (error?.message || 'unknown error'))
                        } else {
                          setCheckinAssignments(p => [newAssign, ...p])
                          // Push notification to client
                          const clientProfile = client?.profile_id
                          if (clientProfile) {
                            await supabase.functions.invoke('send-notification', {
                              body: {
                                user_id: clientProfile,
                                notification_type: 'checkin_due',
                                title: 'Check-in time! 📋',
                                body: 'Coach Shane sent your weekly check-in. Tap to fill it out.',
                                link_url: '/dashboard/client/checkin',
                              }
                            })
                          }
                        }
                      }
                      setSendingNow(false)
                    }}
                    style={{ background:checkinSchedule?t.orangeDim:'transparent', border:'1px solid '+(checkinSchedule?alpha(t.orange, 25):t.border), borderRadius:9, padding:'8px 18px', fontSize:12, fontWeight:700, color:checkinSchedule?t.orange:t.textMuted, cursor:sendingNow||!checkinSchedule?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:!checkinSchedule?0.5:1 }}>
                    {sendingNow ? 'Sending...' : '📤 Send Check-in Now'}
                  </button>
                  {!checkinSchedule && <span style={{ fontSize:11, color:t.textMuted, marginLeft:10 }}>Save a schedule first to enable manual sends</span>}
                </div>
              </div>

              {/* ── History ── */}
              <div style={{ fontSize:13, fontWeight:800, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.08em' }}>
                History ({checkinAssignments.length})
              </div>

              {checkinAssignments.length === 0 ? (
                <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'48px', textAlign:'center' }}>
                  <div style={{ fontSize:32, marginBottom:12 }}>📋</div>
                  <div style={{ fontSize:14, fontWeight:700, marginBottom:6 }}>No check-ins sent yet</div>
                  <div style={{ fontSize:13, color:t.textMuted }}>Save a schedule above or use "Send Now" to send the first one</div>
                </div>
              ) : checkinAssignments.map((a:any) => {
                const isExpanded = expandedCheckin === a.id
                const response = a.response || {}
                const statusColor = a.status === 'completed' ? t.green : a.status === 'pending' ? t.orange : t.textMuted
                const snoozed = a.snoozed_until && new Date(a.snoozed_until) > new Date()
                return (
                  <div id={'checkin-'+a.id} key={a.id} style={{ background:t.surface, border:'1px solid '+(isExpanded?alpha(t.teal, 25):t.border), borderRadius:16, overflow:'hidden' }}>
                    {/* Header */}
                    <div onClick={() => setExpandedCheckin(isExpanded ? null : a.id)}
                      style={{ display:'flex', alignItems:'center', gap:14, padding:'16px 20px', cursor:'pointer' }}>
                      <div style={{ width:38, height:38, borderRadius:11, background:a.status==='completed'?t.greenDim:t.orangeDim, border:'1px solid '+(a.status==='completed'?alpha(t.green, 25):alpha(t.orange, 25)), display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, flexShrink:0 }}>
                        {a.status === 'completed' ? '✅' : snoozed ? '⏰' : '📋'}
                      </div>
                      <div style={{ flex:1 }}>
                        <div style={{ fontSize:13, fontWeight:700, marginBottom:2 }}>
                          {new Date(a.assigned_at).toLocaleDateString([], { weekday:'long', month:'long', day:'numeric' })}
                        </div>
                        <div style={{ fontSize:11, color:t.textMuted }}>
                          {a.status === 'completed' && a.completed_at
                            ? `Submitted ${new Date(a.completed_at).toLocaleDateString([], { month:'short', day:'numeric' })} at ${new Date(a.completed_at).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}`
                            : snoozed ? `Snoozed until ${new Date(a.snoozed_until).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}` : 'Pending response'}
                        </div>
                      </div>
                      <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                        <span style={{ fontSize:11, fontWeight:700, color:statusColor, textTransform:'capitalize' }}>{a.status}</span>
                        {a.coach_response && <span style={{ fontSize:10, color:t.teal, background:t.tealDim, borderRadius:20, padding:'2px 8px' }}>Replied</span>}
                        <span style={{ color:t.textMuted, fontSize:12, transform:isExpanded?'rotate(180deg)':'rotate(0)', transition:'transform 0.2s' }}>▼</span>
                      </div>
                    </div>

                    {/* Expanded response */}
                    {isExpanded && a.status === 'completed' && (
                      <div style={{ borderTop:'1px solid '+t.border, padding:'16px 20px' }}>
                        {/* Render response fields */}
                        {Object.entries(response).length > 0 ? (
                          <div style={{ display:'flex', flexDirection:'column', gap:10, marginBottom:16 }}>
                            {Object.entries(response).map(([key, val]: any) => (
                              <div key={key} style={{ background:t.surfaceHigh, borderRadius:10, padding:'10px 14px' }}>
                                <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:4 }}>{key.replace(/_/g,' ')}</div>
                                <div style={{ fontSize:13, color:t.text, lineHeight:1.6 }}>{String(val)}</div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div style={{ fontSize:13, color:t.textMuted, marginBottom:16 }}>No response data</div>
                        )}

                        {/* Coach response */}
                        {(a.coach_response || a.coach_response_video_url || a.coach_response_gif_url) && respondingTo !== a.id ? (
                          <div style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 19), borderRadius:10, padding:'12px 16px', fontSize:13, color:t.teal, lineHeight:1.6 }}>
                            {a.coach_response && <span><strong>Your response:</strong> {a.coach_response}</span>}
                            {a.coach_response_video_url && (
                              <a href={a.coach_response_video_url} target="_blank" rel="noreferrer"
                                style={{ display:'inline-block', marginLeft: a.coach_response ? 10 : 0, color:t.teal, fontWeight:700, textDecoration:'underline' }}>
                                📹 Video reply ↗
                              </a>
                            )}
                            <button onClick={() => { setRespondingTo(a.id); setResponseText(a.coach_response || ''); setResponseVideo(a.coach_response_video_url || ''); setResponseGif(a.coach_response_gif_url || '') }}
                              style={{ marginLeft:10, background:'none', border:'none', color:t.teal, cursor:'pointer', fontSize:11, fontWeight:700, fontFamily:"'DM Sans',sans-serif", textDecoration:'underline' }}>
                              Edit
                            </button>
                            {a.coach_response_gif_url && (
                              <img src={a.coach_response_gif_url} alt="GIF reply" style={{ display:'block', marginTop:8, maxWidth:160, borderRadius:8 }} />
                            )}
                          </div>
                        ) : respondingTo === a.id ? (
                          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                            <textarea value={responseText} onChange={e => setResponseText(e.target.value)} rows={3}
                              placeholder="Write your response to this check-in..."
                              style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", resize:'none', colorScheme:'dark', boxSizing:'border-box' as any, lineHeight:1.6 }} />
                            <div style={{ display:'flex', alignItems:'center', gap:8, background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'0 12px' }}>
                              <span style={{ fontSize:14, flexShrink:0 }}>🔗</span>
                              <input value={responseVideo} onChange={e => setResponseVideo(e.target.value)}
                                placeholder="Paste a video link (Cap, Loom, Drive...)"
                                style={{ flex:1, background:'transparent', border:'none', padding:'10px 0', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' }} />
                            </div>
                            <GifPicker value={responseGif} onPick={setResponseGif} onClear={()=>setResponseGif('')} />
                            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
                              <button onClick={() => { setRespondingTo(null); setResponseText(''); setResponseVideo(''); setResponseGif('') }}
                                style={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'7px 14px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                Cancel
                              </button>
                              <button disabled={savingResponse || (!responseText.trim() && !responseVideo.trim() && !responseGif.trim())}
                                onClick={async () => {
                                  const text = responseText.trim()
                                  const video = responseVideo.trim()
                                  const gif = responseGif.trim()
                                  setSavingResponse(true)
                                  const respondedAt = new Date().toISOString()
                                  const { error } = await supabase.from('client_form_assignments').update({
                                    coach_response: text || null,
                                    coach_response_video_url: video || null,
                                    coach_response_gif_url: gif || null,
                                    coach_responded_at: respondedAt,
                                    coach_response_seen_at: null,
                                  }).eq('id', a.id)
                                  if (error) { setSavingResponse(false); alert('Could not send response: ' + error.message); return }
                                  setCheckinAssignments(p => p.map(x => x.id === a.id ? { ...x, coach_response: text || null, coach_response_video_url: video || null, coach_response_gif_url: gif || null } : x))
                                  // Notify the client — fire-and-forget (Rule 8).
                                  // send-notification inserts the bell row AND fires
                                  // push — do NOT also insert into notifications here.
                                  const clientProfile = client?.profile_id
                                  if (clientProfile) {
                                    const link = '/dashboard/client'
                                    const title = '💬 Coach replied to your check-in'
                                    const body = text ? text.slice(0, 100) : 'Tap to see your feedback'
                                    supabase.auth.getSession().then(({ data: { session } }) => {
                                      if (!session?.access_token) return
                                      fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/send-notification`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}`, 'apikey': process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
                                        body: JSON.stringify({ user_id: clientProfile, notification_type: 'review_ready', title, body, link_url: link }),
                                      }).catch(err => console.warn('[notify:checkin-resp-2]', err))
                                    }).catch(() => {})
                                  }
                                  setRespondingTo(null); setResponseText(''); setResponseVideo(''); setResponseGif(''); setSavingResponse(false)
                                }}
                                style={{ background:'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)', border:'none', borderRadius:8, padding:'7px 16px', fontSize:12, fontWeight:700, color:'#000', cursor:savingResponse||(!responseText.trim()&&!responseVideo.trim()&&!responseGif.trim())?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                {savingResponse ? 'Saving...' : '✓ Send Response'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button onClick={() => { setRespondingTo(a.id); setResponseText(''); setResponseVideo(''); setResponseGif('') }}
                            style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 25), borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                            💬 Respond to Check-in
                          </button>
                        )}
                      </div>
                    )}

                    {/* Pending — show pending state */}
                    {isExpanded && a.status === 'pending' && (
                      <div style={{ borderTop:'1px solid '+t.border, padding:'16px 20px', color:t.textMuted, fontSize:13 }}>
                        {snoozed
                          ? `Client snoozed this check-in until ${new Date(a.snoozed_until).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}.`
                          : 'Waiting for client to submit this check-in.'}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* PROGRESS TAB — section 1: body metrics (was the Metrics tab) */}
          {activeTab === 'progress' && (
            <CoachMetricsTab
              metrics={metrics}
              t={t}
              clientId={clientId}
              clientProfileId={client?.profile_id ?? null}
              coachId={coachId}
              onSaved={async () => {
                const { data } = await supabase.from('metrics').select('*').eq('client_id', clientId).order('logged_date', { ascending: false }).limit(20)
                setMetrics(data || [])
              }}
            />
          )}

          {/* PROGRAM TAB */}
          {activeTab === 'program' && coachId && (
            <ProgramTab
              clientId={clientId}
              coachId={coachId}
              program={program}
              workouts={workouts}
              supabase={supabase}
              router={router}
              t={t}
              onProgramChange={setProgram}
              onScheduled={()=>setScheduleRefreshKey(k=>k+1)}
            />
          )}

          {/* SCHEDULE TAB */}
          {activeTab === 'calendar' && client && coachId && (
            <div>
              <ScheduleTab
                clientId={client.id}
                coachId={coachId}
                clientName={name}
                supabase={supabase}
                t={t}
                refreshKey={scheduleRefreshKey}
              />
              {/* Completed sessions — collapsible */}
              <div style={{ marginTop:24 }}>
                <button
                  onClick={()=>setShowCompleted(prev=>!prev)}
                  style={{ display:'flex', alignItems:'center', gap:8, background:'none', border:'none', cursor:'pointer', fontFamily:"'DM Sans',sans-serif", marginBottom:12, padding:0 }}>
                  <span style={{ fontSize:13, fontWeight:800, color:t.textMuted }}>Completed Sessions</span>
                  <span style={{ fontSize:11, color:t.textMuted, background:t.surfaceHigh, borderRadius:20, padding:'2px 8px' }}>
                    {workouts.filter((w:any)=>w.status==='completed').length}
                  </span>
                  <span style={{ color:t.textMuted, fontSize:12, transform:showCompleted?'rotate(180deg)':'rotate(0)', transition:'transform 0.2s' }}>▼</span>
                </button>
                {showCompleted && (
                  <div>
                    <div style={{ fontSize:12, color:t.textMuted, marginBottom:12 }}>Tap any session to see the full set-by-set log.</div>
                    {workouts.filter((w:any) => w.status === 'completed').length === 0 ? (
                      <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:14, padding:'48px 20px', textAlign:'center' as const, color:t.textMuted, fontSize:13 }}>
                        No completed sessions yet.
                      </div>
                    ) : workouts.filter((w:any) => w.status === 'completed').map((w:any) => {
                      const isExpanded = expandedWorkout === w.id
                      const detail = workoutDetails[w.id]
                      const fmtDuration = (s:number) => s ? Math.floor(s/60)+'m '+s%60+'s' : null
                      return (
                        <div key={w.id} style={{ background:t.surface, border:'1px solid '+(isExpanded?alpha(t.teal, 31):t.border), borderRadius:16, marginBottom:10, overflow:'hidden', transition:'border-color 0.15s' }}>
                          <div onClick={()=>{ isExpanded ? setExpandedWorkout(null) : loadWorkoutDetail(w.id) }}
                            style={{ display:'flex', alignItems:'center', gap:12, padding:'14px 18px', cursor:'pointer' }}>
                            <div style={{ width:40, height:40, borderRadius:12, background:t.greenDim, border:'1px solid '+alpha(t.green, 25), display:'flex', alignItems:'center', justifyContent:'center', fontSize:18, flexShrink:0 }}>✅</div>
                            <div style={{ flex:1, minWidth:0 }}>
                              <div style={{ fontSize:13, fontWeight:700, marginBottom:2 }}>{w.title || 'Workout Session'}</div>
                              <div style={{ fontSize:11, color:t.textMuted, display:'flex', gap:10, flexWrap:'wrap' as const }}>
                                <span>{new Date(w.scheduled_date ? w.scheduled_date+'T12:00' : w.created_at).toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'})}</span>
                                {w.duration_seconds && <span>⏱ {fmtDuration(w.duration_seconds)}</span>}
                                {w.session_rpe && <span>RPE {w.session_rpe}/10</span>}
                                {w.mood && <span>{w.mood}</span>}
                              </div>
                            </div>
                            <span style={{ color:t.textMuted, fontSize:14, transform:isExpanded?'rotate(180deg)':'rotate(0)', transition:'transform 0.2s' }}>▼</span>
                          </div>
                          {isExpanded && (
                            <div style={{ borderTop:'1px solid '+t.border, padding:'16px 18px' }}>
                              {!detail ? (
                                <div style={{ color:t.textMuted, fontSize:13, textAlign:'center' as const }}>Loading...</div>
                              ) : detail.exercises.length === 0 ? (
                                <div style={{ color:t.textMuted, fontSize:13, textAlign:'center' as const }}>No exercises logged.</div>
                              ) : detail.exercises.map((ex:any) => {
                                const exSets = detail.sets.filter((s:any) => s.session_exercise_id === ex.id)
                                return (
                                  <div key={ex.id} style={{ marginBottom:16 }}>
                                    <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
                                      <div style={{ fontSize:13, fontWeight:800, color:t.teal }}>{ex.exercise_name}</div>
                                      <div style={{ fontSize:11, color:t.textMuted }}>Target: {ex.sets_prescribed}×{ex.reps_prescribed}{ex.weight_prescribed?' @ '+ex.weight_prescribed:''}</div>
                                      {ex.client_video_url && (
                                        <a href={ex.client_video_url} target="_blank" rel="noreferrer"
                                          style={{ marginLeft:'auto', fontSize:11, fontWeight:700, color:t.purple, background:t.purpleDim, border:'1px solid '+alpha(t.purple, 25), borderRadius:20, padding:'3px 10px', textDecoration:'none' }}>
                                          📹 Form Check
                                        </a>
                                      )}
                                    </div>
                                    {exSets.length > 0 && (
                                      <div style={{ background:t.surfaceHigh, borderRadius:10, overflow:'hidden' }}>
                                        <div style={{ display:'grid', gridTemplateColumns:'40px 1fr 1fr 1fr 1fr', padding:'6px 12px', borderBottom:'1px solid '+t.border }}>
                                          {['Set','Reps','Weight','RPE','Notes'].map(h=>(
                                            <div key={h} style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.05em' }}>{h}</div>
                                          ))}
                                        </div>
                                        {exSets.map((s:any,i:number)=>(
                                          <div key={s.id} style={{ display:'grid', gridTemplateColumns:'40px 1fr 1fr 1fr 1fr', padding:'8px 12px', borderBottom:i<exSets.length-1?'1px solid '+alpha(t.border, 40):'none', background:s.is_warmup?t.orangeDim:'transparent' }}>
                                            <div style={{ fontSize:12, fontWeight:700, color:s.is_warmup?t.orange:t.textDim }}>{s.is_warmup?'W':s.set_number}</div>
                                            <div style={{ fontSize:13, fontWeight:700 }}>{s.reps_completed||'—'}</div>
                                            <div style={{ fontSize:13, fontWeight:700 }}>{s.weight_value!=null?s.weight_value+(s.weight_unit||'lbs'):s.weight_unit==='bw'?'BW':'—'}</div>
                                            <div style={{ fontSize:13 }}>{s.rpe||'—'}</div>
                                            <div style={{ fontSize:11, color:t.textMuted }}>{s.notes||''}</div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* NUTRITION TAB */}
          {activeTab === 'nutrition' && (
            <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

              {/* Recent meals — what the client actually logged, last 7 days.
                  Names + macros + photo-log thumbnails (signed; private
                  bucket). Before this the coach only ever saw aggregates,
                  so meal photos went into a void. */}
              {recentMeals.length > 0 && (
                <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:14, padding:'14px 16px' }}>
                  <div style={{ fontSize:12, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.07em', marginBottom:12 }}>
                    🍽️ Recent Meals — last 7 days
                  </div>
                  {(() => {
                    const byDay = new Map<string, any[]>()
                    for (const m of recentMeals) {
                      const day = new Date(m.logged_at).toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' })
                      const list = byDay.get(day) || []
                      list.push(m)
                      byDay.set(day, list)
                    }
                    return [...byDay.entries()].map(([day, items]) => {
                      const dayCals = items.reduce((a, m) => a + Number(m.calories || 0), 0)
                      return (
                        <div key={day} style={{ marginBottom:12 }}>
                          <div style={{ display:'flex', justifyContent:'space-between', marginBottom:6 }}>
                            <span style={{ fontSize:12, fontWeight:800, color:t.teal }}>{day}</span>
                            {dayCals > 0 && <span style={{ fontSize:11, fontWeight:700, color:t.orange }}>{Math.round(dayCals)} kcal</span>}
                          </div>
                          <div style={{ display:'flex', flexDirection:'column' as const, gap:4 }}>
                            {items.map((m: any) => (
                              <div key={m.id} style={{ display:'flex', alignItems:'center', gap:10, background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:9, padding:'6px 10px' }}>
                                {m.source === 'photo' && m.photo_url && (
                                  <img src={m.photo_url} alt={m.food_name}
                                    style={{ width:44, height:44, borderRadius:8, objectFit:'cover' as const, flexShrink:0 }} />
                                )}
                                <div style={{ flex:1, minWidth:0 }}>
                                  <div style={{ fontSize:12, fontWeight:700, color:t.text, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' as const }}>
                                    {m.source === 'photo' ? '📸 ' : ''}{m.food_name}
                                  </div>
                                  <div style={{ fontSize:10, color:t.textMuted }}>
                                    {(m.meal_time || '').replace('_', ' ')}
                                    {m.calories != null ? ` · ${Math.round(m.calories)} kcal` : ''}
                                    {m.protein_g != null ? ` · ${m.protein_g}g P` : ''}
                                    {m.fiber_g ? ` · ${m.fiber_g}g fiber` : ''}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })
                  })()}
                </div>
              )}

              {/* 28-day adherence heatmap. Each cell = one day. Empty = no log;
                  filled intensity scales with calories logged vs the active
                  plan target (or against logged average if no target set). */}
              {(() => {
                const target = (nutritionPlan?.calories_target as number | null) || null
                const logsByDate = new Map<string, number>()
                for (const log of nutritionLogs28d) {
                  if (log.log_date && log.total_calories != null && log.total_calories > 0) {
                    logsByDate.set(log.log_date, log.total_calories)
                  }
                }
                // Build 28 days ending today, oldest first so the grid reads
                // top-left = 4 weeks ago, bottom-right = today.
                const cells: Array<{ date: string; cals: number | null; iso: string }> = []
                const today = new Date()
                for (let i = 27; i >= 0; i--) {
                  const d = new Date(today)
                  d.setDate(today.getDate() - i)
                  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                  cells.push({ date: d.toLocaleDateString([], { month: 'short', day: 'numeric' }), cals: logsByDate.get(iso) ?? null, iso })
                }
                const loggedDays = cells.filter(c => c.cals !== null).length
                const compliancePct = Math.round((loggedDays / 28) * 100)
                const colorFor = (cals: number | null) => {
                  if (cals === null) return 'transparent'
                  if (target) {
                    const ratio = cals / target
                    if (ratio >= 0.85 && ratio <= 1.15) return t.green // on target
                    if (ratio >= 0.6 && ratio < 0.85)  return t.teal  // under
                    if (ratio > 1.15 && ratio <= 1.4)  return t.orange // over
                    return t.red // way under or way over
                  }
                  // No target -- just show logged-vs-not.
                  return t.teal
                }
                const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
                return (
                  <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'20px 24px' }}>
                    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14, flexWrap:'wrap' as const, gap:8 }}>
                      <div>
                        <div style={{ fontSize:13, fontWeight:800 }}>📅 28-day adherence</div>
                        <div style={{ fontSize:11, color:t.textMuted, marginTop:2 }}>
                          {loggedDays}/28 days logged · {compliancePct}% compliance
                          {target ? ' · color = on/under/over target' : ' · no target set'}
                        </div>
                      </div>
                      {target && (
                        <div style={{ display:'flex', gap:10, fontSize:10, color:t.textMuted, alignItems:'center', flexWrap:'wrap' as const }}>
                          <span style={{ display:'inline-flex', alignItems:'center', gap:4 }}><span style={{ width:10, height:10, borderRadius:2, background:t.green, display:'inline-block' }}/> on target</span>
                          <span style={{ display:'inline-flex', alignItems:'center', gap:4 }}><span style={{ width:10, height:10, borderRadius:2, background:t.teal, display:'inline-block' }}/> under</span>
                          <span style={{ display:'inline-flex', alignItems:'center', gap:4 }}><span style={{ width:10, height:10, borderRadius:2, background:t.orange, display:'inline-block' }}/> over</span>
                          <span style={{ display:'inline-flex', alignItems:'center', gap:4 }}><span style={{ width:10, height:10, borderRadius:2, background:t.red, display:'inline-block' }}/> way off</span>
                        </div>
                      )}
                    </div>
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(7, 1fr)', gap:6 }}>
                      {cells.map((c) => {
                        const isToday = c.iso === todayIso
                        const bg = colorFor(c.cals)
                        return (
                          <div key={c.iso}
                            title={`${c.date} · ${c.cals !== null ? Math.round(c.cals) + ' kcal' : 'no log'}${target && c.cals ? ' / ' + target + ' target' : ''}`}
                            style={{ height:36, borderRadius:6, background: bg === 'transparent' ? t.surfaceHigh : bg, border:'1px solid '+(isToday ? t.teal : (bg === 'transparent' ? t.border : 'transparent')), display:'flex', alignItems:'center', justifyContent:'center', fontSize:9, color: bg === 'transparent' ? t.textMuted : '#000', fontWeight:700 }}>
                            {new Date(c.iso).getDate()}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })()}

              {/* F1a: AI Critique this week. Server pulls food_entries + active
                  plan, computes daily totals + adherence math, LLM writes
                  prose summary + 3 prescriptions. Lazy: coach hits the button. */}
              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'18px 22px' }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, flexWrap:'wrap' as const }}>
                  <div>
                    <div style={{ fontSize:14, fontWeight:800 }}>🧠 AI weekly critique</div>
                    <div style={{ fontSize:11, color:t.textMuted, marginTop:2 }}>
                      Last 7 days of food logs vs target. Patterns + prescriptions for next week.
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      setCritiqueLoading(true); setCritiqueError(null)
                      try {
                        const res = await fetch('/api/ai-nutrition/critique-week', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ clientId }),
                        })
                        const data = await res.json()
                        if (!res.ok) {
                          setCritiqueError(data?.error || 'Could not generate critique')
                          setCritiqueLoading(false); return
                        }
                        setWeekCritique(data)
                      } catch (e: any) {
                        setCritiqueError(e?.message || 'Network error')
                      }
                      setCritiqueLoading(false)
                    }}
                    disabled={critiqueLoading}
                    style={{ background: critiqueLoading ? t.surfaceHigh : 'linear-gradient(135deg,'+t.purple+','+alpha(t.purple, 80)+')', border:'none', borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:700, color: critiqueLoading ? t.textMuted : '#fff', cursor: critiqueLoading ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {critiqueLoading ? 'Analyzing…' : weekCritique ? 'Refresh' : '✨ Critique this week'}
                  </button>
                </div>

                {critiqueError && (
                  <div style={{ marginTop:14, padding:'10px 12px', background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, fontSize:12, color:t.red }}>
                    {critiqueError}
                  </div>
                )}

                {weekCritique && !critiqueError && (
                  <div style={{ marginTop:16, display:'flex', flexDirection:'column', gap:14 }}>
                    {/* Stats strip */}
                    <div style={{ display:'flex', gap:10, flexWrap:'wrap' as const }}>
                      <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                        <strong style={{ color:t.text }}>{weekCritique.stats?.logged_days ?? 0}/7</strong> days logged
                      </span>
                      {weekCritique.has_plan && weekCritique.stats?.hits && (
                        <>
                          <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                            Cal hits <strong style={{ color:t.text }}>{weekCritique.stats.hits.calories}/{weekCritique.stats.logged_days}</strong>
                          </span>
                          <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                            Protein hits <strong style={{ color:t.text }}>{weekCritique.stats.hits.protein}/{weekCritique.stats.logged_days}</strong>
                          </span>
                        </>
                      )}
                      {weekCritique.stats?.averages && (
                        <span style={{ background:t.surfaceHigh, borderRadius:8, padding:'6px 10px', fontSize:11, color:t.textDim }}>
                          Avg <strong style={{ color:t.text }}>{weekCritique.stats.averages.calories}</strong> kcal · <strong style={{ color:t.text }}>{weekCritique.stats.averages.protein_g}g</strong> P
                        </span>
                      )}
                    </div>

                    {/* Summary */}
                    {weekCritique.summary && (
                      <div style={{ fontSize:13, color:t.text, lineHeight:1.55 }}>{weekCritique.summary}</div>
                    )}

                    {/* Patterns */}
                    {Array.isArray(weekCritique.patterns) && weekCritique.patterns.length > 0 && (
                      <div>
                        <div style={{ fontSize:11, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>Patterns</div>
                        <ul style={{ margin:0, paddingLeft:18, fontSize:12, color:t.textDim, lineHeight:1.6 }}>
                          {weekCritique.patterns.map((p: string, i: number) => <li key={i}>{p}</li>)}
                        </ul>
                      </div>
                    )}

                    {/* Prescriptions */}
                    {Array.isArray(weekCritique.prescriptions) && weekCritique.prescriptions.length > 0 && (
                      <div style={{ background:alpha(t.purple, 8), border:'1px solid '+alpha(t.purple, 25), borderRadius:10, padding:'12px 14px' }}>
                        <div style={{ fontSize:11, fontWeight:800, color:t.purple, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>⚡ Prescribe next week</div>
                        <ul style={{ margin:0, paddingLeft:18, fontSize:12, color:t.text, lineHeight:1.6 }}>
                          {weekCritique.prescriptions.map((p: string, i: number) => <li key={i}>{p}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:24 }}>

                {/* Header */}
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:20 }}>
                  <div>
                    <div style={{ fontSize:15, fontWeight:800 }}>🥗 Nutrition Targets</div>
                    <div style={{ fontSize:12, color:t.textMuted, marginTop:2 }}>
                      {nutritionPlan ? 'Active plan · tap Edit to adjust' : 'No plan set yet'}
                    </div>
                  </div>
                  <button onClick={() => {
                    if (!nutritionEdit && nutritionPlan) {
                      setNutritionForm({
                        calories: String(nutritionPlan.calories_target || ''),
                        protein:  String(nutritionPlan.protein_g || ''),
                        carbs:    String(nutritionPlan.carbs_g || ''),
                        fat:      String(nutritionPlan.fat_g || ''),
                        fiber:    String(nutritionPlan.fiber_g || ''),
                        water:    String(nutritionPlan.water_oz || '64'),
                        notes:    nutritionPlan.notes || '',
                      })
                    }
                    setNutritionEdit(e => !e)
                  }}
                    style={{ background:nutritionEdit?t.surfaceHigh:t.tealDim, border:'1px solid '+(nutritionEdit?t.border:alpha(t.teal, 25)), borderRadius:9, padding:'7px 16px', fontSize:12, fontWeight:700, color:nutritionEdit?t.textMuted:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {nutritionEdit ? 'Cancel' : nutritionPlan ? 'Edit' : '+ Set Plan'}
                  </button>
                </div>

                {/* View mode — macro tiles */}
                {!nutritionEdit && nutritionPlan && (
                  <>
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(6,1fr)', gap:10 }}>
                      {[
                        { label:'Calories', val: nutritionPlan.calories_target ? nutritionPlan.calories_target+'kcal' : '—', color:t.orange },
                        { label:'Protein',  val: nutritionPlan.protein_g  ? nutritionPlan.protein_g+'g'  : '—', color:t.teal   },
                        { label:'Carbs',    val: nutritionPlan.carbs_g    ? nutritionPlan.carbs_g+'g'    : '—', color:t.yellow },
                        { label:'Fat',      val: nutritionPlan.fat_g      ? nutritionPlan.fat_g+'g'      : '—', color:t.purple },
                        { label:'Fiber',    val: nutritionPlan.fiber_g    ? nutritionPlan.fiber_g+'g'    : '—', color:t.green  },
                        { label:'Water',    val: nutritionPlan.water_oz   ? nutritionPlan.water_oz+'oz'  : '—', color:'#38bdf8' },
                      ].map(s => (
                        <div key={s.label} style={{ background:t.surfaceHigh, borderRadius:12, padding:'14px 16px', textAlign:'center' }}>
                          <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6 }}>{s.label}</div>
                          <div style={{ fontSize:16, fontWeight:800, color:s.color }}>{s.val}</div>
                        </div>
                      ))}
                    </div>
                    {nutritionPlan.notes && (
                      <div style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 19), borderRadius:10, padding:'12px 16px', fontSize:13, color:t.teal, lineHeight:1.6, marginTop:16 }}>
                        <strong>Notes:</strong> {nutritionPlan.notes}
                      </div>
                    )}
                    {/* Meal plan view — read-only summary */}
                    {Array.isArray(nutritionPlan.meal_plan) && nutritionPlan.meal_plan.length > 0 && (
                      <div style={{ marginTop:16 }}>
                        <div style={{ fontSize:12, fontWeight:800, color:t.textDim, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:10 }}>🍽️ Sample Meal Plan</div>
                        <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                          {nutritionPlan.meal_plan.map((meal: any, mi: number) => (
                            <div key={mi} style={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, padding:'12px 14px' }}>
                              <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:6 }}>
                                <div style={{ fontSize:13, fontWeight:800 }}>{meal.name}</div>
                                {meal.time && <div style={{ fontSize:11, color:t.textMuted }}>· {meal.time}</div>}
                                <div style={{ marginLeft:'auto', fontSize:11, fontWeight:700, color:t.orange }}>
                                  {meal.calories ? `${meal.calories}kcal` : ''}
                                  {meal.protein_g ? ` · ${meal.protein_g}P` : ''}
                                  {meal.carbs_g ? ` · ${meal.carbs_g}C` : ''}
                                  {meal.fat_g ? ` · ${meal.fat_g}F` : ''}
                                </div>
                              </div>
                              {Array.isArray(meal.items) && meal.items.map((item: any, ii: number) => (
                                <div key={ii} style={{ fontSize:12, color:t.textDim, marginLeft:4 }}>
                                  · {item.food}{item.qty ? ` — ${item.qty}` : ''}
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                        {nutritionPlan.meal_plan_notes && (
                          <div style={{ background:t.purpleDim, border:'1px solid '+alpha(t.purple, 19), borderRadius:10, padding:'10px 14px', fontSize:12, color:t.purple, lineHeight:1.5, marginTop:10 }}>
                            💬 {nutritionPlan.meal_plan_notes}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Empty state */}
                {!nutritionEdit && !nutritionPlan && (
                  <div style={{ textAlign:'center', padding:'32px 0', color:t.textMuted }}>
                    <div style={{ fontSize:36, marginBottom:10 }}>🥗</div>
                    <div style={{ fontSize:13 }}>No nutrition plan set. Hit "+ Set Plan" to add targets.</div>
                  </div>
                )}

                {/* Edit mode — inline form */}
                {nutritionEdit && (
                  <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
                    {/* AI Suggest Macros — reads intake, fills form */}
                    <button
                      disabled={aiMacrosLoading || !intake}
                      onClick={async () => {
                        setAiMacrosLoading(true)
                        setAiMacrosRationale('')
                        try {
                          const res = await fetch('/api/ai-nutrition/suggest-macros', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ clientId }),
                          })
                          const data = await res.json()
                          if (res.ok && data.calories) {
                            setNutritionForm(prev => ({
                              ...prev,
                              calories: String(data.calories || ''),
                              protein:  String(data.protein_g || ''),
                              carbs:    String(data.carbs_g || ''),
                              fat:      String(data.fat_g || ''),
                            }))
                            setAiMacrosRationale(data.rationale || '')
                          } else {
                            setAiMacrosRationale(data.error || 'AI request failed')
                          }
                        } catch (e) {
                          setAiMacrosRationale('Network error — try again')
                        }
                        setAiMacrosLoading(false)
                      }}
                      style={{ background:t.purpleDim, border:'1px solid '+alpha(t.purple, 25), borderRadius:10, padding:'10px', fontSize:13, fontWeight:700, color:t.purple, cursor:aiMacrosLoading||!intake?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:!intake?0.5:1 }}>
                      {aiMacrosLoading ? 'Thinking…' : !intake ? '🤖 Suggest Macros (intake required)' : '🤖 Suggest Macros from Intake'}
                    </button>
                    {aiMacrosRationale && (
                      <div style={{ background:t.purpleDim, border:'1px solid '+alpha(t.purple, 19), borderRadius:10, padding:'12px 14px', fontSize:12, color:t.purple, lineHeight:1.6 }}>
                        <strong>AI rationale:</strong> {aiMacrosRationale}
                      </div>
                    )}
                    <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:12 }}>
                      {[
                        { label:'Calories (kcal)', key:'calories', placeholder:'2000', color:t.orange },
                        { label:'Protein (g)',      key:'protein',  placeholder:'150',  color:t.teal   },
                        { label:'Carbs (g)',        key:'carbs',    placeholder:'200',  color:t.yellow },
                        { label:'Fat (g)',          key:'fat',      placeholder:'65',   color:t.purple },
                        { label:'Fiber (g)',        key:'fiber',    placeholder:'25',   color:t.green  },
                        { label:'Water (oz)',       key:'water',    placeholder:'64',   color:'#38bdf8' },
                      ].map(f => (
                        <div key={f.key}>
                          <div style={{ fontSize:11, fontWeight:700, color:f.color, marginBottom:5, textTransform:'uppercase', letterSpacing:'0.06em' }}>{f.label}</div>
                          <input
                            type="number"
                            value={(nutritionForm as any)[f.key]}
                            onChange={e => setNutritionForm(prev => ({ ...prev, [f.key]: e.target.value }))}
                            placeholder={f.placeholder}
                            style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:14, fontWeight:700, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark', boxSizing:'border-box' as any }}
                          />
                        </div>
                      ))}
                    </div>
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:5, textTransform:'uppercase', letterSpacing:'0.06em' }}>Coach Notes (visible to client)</div>
                      <textarea
                        value={nutritionForm.notes}
                        onChange={e => setNutritionForm(prev => ({ ...prev, notes: e.target.value }))}
                        placeholder="Focus on hitting protein first. Don't stress about exact calories..."
                        rows={3}
                        style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark', resize:'none', lineHeight:1.6, boxSizing:'border-box' as any }}
                      />
                    </div>
                    <button
                      disabled={nutritionSaving}
                      onClick={async () => {
                        if (!coachId) return
                        setNutritionSaving(true)
                        const payload = {
                          client_id: clientId, coach_id: coachId,
                          name: 'Nutrition Plan',
                          calories_target: parseInt(nutritionForm.calories) || null,
                          protein_g:  parseInt(nutritionForm.protein)  || null,
                          carbs_g:    parseInt(nutritionForm.carbs)    || null,
                          fat_g:      parseInt(nutritionForm.fat)      || null,
                          fiber_g:    parseInt(nutritionForm.fiber)    || null,
                          water_oz:   parseInt(nutritionForm.water)    || 64,
                          notes:      nutritionForm.notes || null,
                          meal_plan:  mealPlan.length > 0 ? mealPlan : null,
                          meal_plan_notes: mealPlanNotes || null,
                          is_active: true,
                        }
                        if (nutritionPlan) {
                          const { error } = await supabase.from('nutrition_plans').update(payload).eq('id', nutritionPlan.id)
                          if (error) { setNutritionSaving(false); alert('Could not save nutrition plan: ' + error.message); return }
                          setNutritionPlan({ ...nutritionPlan, ...payload })
                        } else {
                          const { data: newPlan, error } = await supabase.from('nutrition_plans').insert(payload).select().single()
                          if (error || !newPlan) { setNutritionSaving(false); alert('Could not create nutrition plan: ' + (error?.message || 'unknown error')); return }
                          setNutritionPlan(newPlan)
                        }
                        // Mirror the water target onto the client's water habit
                        // (single source of truth for water). Best-effort.
                        await syncWaterHabit(supabase, { clientId, coachId, targetOz: payload.water_oz })
                        setNutritionSaving(false)
                        setNutritionEdit(false)
                      }}
                      style={{ background:'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)', border:'none', borderRadius:10, padding:'12px', fontSize:13, fontWeight:800, color:'#000', cursor:nutritionSaving?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:nutritionSaving?0.6:1 }}>
                      {nutritionSaving ? 'Saving...' : '✓ Save Nutrition Plan'}
                    </button>

                    {/* ── Meal Plan Builder ── */}
                    <div style={{ marginTop:8, paddingTop:18, borderTop:'1px solid '+t.border }}>
                      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
                        <div>
                          <div style={{ fontSize:13, fontWeight:800 }}>🍽️ Sample Meal Plan</div>
                          <div style={{ fontSize:11, color:t.textMuted, marginTop:2 }}>A reference day — client sees this as guidance, not tracking</div>
                        </div>
                        <button
                          disabled={aiPlanLoading || !nutritionForm.calories}
                          onClick={async () => {
                            setAiPlanLoading(true)
                            try {
                              const res = await fetch('/api/ai-nutrition/generate-meal-plan', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  clientId,
                                  calories: parseInt(nutritionForm.calories) || 2000,
                                  protein_g: parseInt(nutritionForm.protein) || 150,
                                  carbs_g: parseInt(nutritionForm.carbs) || 200,
                                  fat_g: parseInt(nutritionForm.fat) || 65,
                                  meals_per_day: 4,
                                }),
                              })
                              const data = await res.json()
                              if (res.ok && Array.isArray(data.meals)) {
                                setMealPlan(data.meals)
                                if (data.notes) setMealPlanNotes(data.notes)
                              }
                            } catch {}
                            setAiPlanLoading(false)
                          }}
                          style={{ background:t.purpleDim, border:'1px solid '+alpha(t.purple, 25), borderRadius:9, padding:'7px 14px', fontSize:12, fontWeight:700, color:t.purple, cursor:aiPlanLoading||!nutritionForm.calories?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:!nutritionForm.calories?0.5:1 }}>
                          {aiPlanLoading ? 'Generating…' : mealPlan.length > 0 ? '🤖 Regenerate' : '🤖 Generate Sample Plan'}
                        </button>
                      </div>

                      {mealPlan.length === 0 ? (
                        <div style={{ background:t.surfaceHigh, border:'1px dashed '+t.border, borderRadius:12, padding:'24px', textAlign:'center' as const, color:t.textMuted, fontSize:13 }}>
                          {!nutritionForm.calories ? 'Set calories first, then generate a plan' : 'No meal plan yet — tap Generate above'}
                        </div>
                      ) : (
                        <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                          {mealPlan.map((meal: any, mi: number) => (
                            <div key={mi} style={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:12, padding:14 }}>
                              <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:10 }}>
                                <input
                                  value={meal.name || ''}
                                  onChange={e => setMealPlan(prev => prev.map((m,i) => i===mi ? { ...m, name: e.target.value } : m))}
                                  placeholder="Meal name"
                                  style={{ flex:1, background:t.surface, border:'1px solid '+t.border, borderRadius:8, padding:'7px 10px', fontSize:13, fontWeight:700, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif" }}/>
                                <input
                                  value={meal.time || ''}
                                  onChange={e => setMealPlan(prev => prev.map((m,i) => i===mi ? { ...m, time: e.target.value } : m))}
                                  placeholder="7:00 AM"
                                  style={{ width:90, background:t.surface, border:'1px solid '+t.border, borderRadius:8, padding:'7px 10px', fontSize:12, color:t.textDim, outline:'none', fontFamily:"'DM Sans',sans-serif" }}/>
                                <button onClick={() => setMealPlan(prev => prev.filter((_,i) => i !== mi))}
                                  style={{ background:'none', border:'none', color:t.red, cursor:'pointer', fontSize:16, padding:'4px 8px' }}>×</button>
                              </div>
                              {/* Items */}
                              <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom:10 }}>
                                {(meal.items || []).map((item: any, ii: number) => (
                                  <div key={ii} style={{ display:'flex', gap:6 }}>
                                    <input
                                      value={item.food || ''}
                                      onChange={e => setMealPlan(prev => prev.map((m,i) => i===mi ? { ...m, items: m.items.map((it:any,j:number) => j===ii ? { ...it, food: e.target.value } : it) } : m))}
                                      placeholder="Food"
                                      style={{ flex:2, background:t.surface, border:'1px solid '+t.border, borderRadius:7, padding:'6px 9px', fontSize:12, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif" }}/>
                                    <input
                                      value={item.qty || ''}
                                      onChange={e => setMealPlan(prev => prev.map((m,i) => i===mi ? { ...m, items: m.items.map((it:any,j:number) => j===ii ? { ...it, qty: e.target.value } : it) } : m))}
                                      placeholder="Qty"
                                      style={{ flex:1, background:t.surface, border:'1px solid '+t.border, borderRadius:7, padding:'6px 9px', fontSize:12, color:t.textDim, outline:'none', fontFamily:"'DM Sans',sans-serif" }}/>
                                    <button onClick={() => setMealPlan(prev => prev.map((m,i) => i===mi ? { ...m, items: m.items.filter((_:any,j:number) => j !== ii) } : m))}
                                      style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:14, padding:'0 6px' }}>×</button>
                                  </div>
                                ))}
                                <button onClick={() => setMealPlan(prev => prev.map((m,i) => i===mi ? { ...m, items: [...(m.items||[]), { food:'', qty:'' }] } : m))}
                                  style={{ background:'none', border:'1px dashed '+t.border, borderRadius:7, padding:'6px', fontSize:11, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                  + Add food
                                </button>
                              </div>
                              {/* Meal macros */}
                              <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:6 }}>
                                {([
                                  { k:'calories', label:'kcal', color:t.orange },
                                  { k:'protein_g', label:'P', color:t.teal },
                                  { k:'carbs_g', label:'C', color:t.yellow },
                                  { k:'fat_g', label:'F', color:t.purple },
                                ] as const).map(f => (
                                  <div key={f.k} style={{ display:'flex', alignItems:'center', gap:4 }}>
                                    <input
                                      type="number"
                                      value={meal[f.k] || ''}
                                      onChange={e => setMealPlan(prev => prev.map((m,i) => i===mi ? { ...m, [f.k]: parseInt(e.target.value) || null } : m))}
                                      style={{ flex:1, background:t.surface, border:'1px solid '+t.border, borderRadius:7, padding:'5px 8px', fontSize:12, fontWeight:700, color:f.color, outline:'none', fontFamily:"'DM Sans',sans-serif", textAlign:'center' as const }}/>
                                    <span style={{ fontSize:10, color:t.textMuted, fontWeight:700 }}>{f.label}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                          <button onClick={() => setMealPlan(prev => [...prev, { name:'New Meal', time:'', items:[{food:'',qty:''}], calories:null, protein_g:null, carbs_g:null, fat_g:null }])}
                            style={{ background:'none', border:'1px dashed '+t.border, borderRadius:10, padding:'10px', fontSize:12, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                            + Add meal
                          </button>
                        </div>
                      )}

                      {/* Meal plan notes — client-visible coaching note */}
                      <div style={{ marginTop:12 }}>
                        <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, marginBottom:5, textTransform:'uppercase' as const, letterSpacing:'0.06em' }}>Meal Plan Note (visible to client)</div>
                        <textarea
                          value={mealPlanNotes}
                          onChange={e => setMealPlanNotes(e.target.value)}
                          placeholder="Tips on timing, swaps, hydration…"
                          rows={2}
                          style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'8px 12px', fontSize:12, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", resize:'none' as const, colorScheme:'dark' as const, boxSizing:'border-box' as const }}/>
                      </div>
                    </div>

                    {/* F1b: 7-day meal plan + grocery list ────────────────── */}
                    <div style={{ marginTop:8, paddingTop:18, borderTop:'1px solid '+t.border }}>
                      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12, gap:10, flexWrap:'wrap' as const }}>
                        <div>
                          <div style={{ fontSize:13, fontWeight:800 }}>📋 7-day plan + grocery list</div>
                          <div style={{ fontSize:11, color:t.textMuted, marginTop:2 }}>Coach-only read-only view — copy/paste to send to client</div>
                        </div>
                        <button
                          disabled={weeklyPlanLoading || !nutritionForm.calories}
                          onClick={async () => {
                            setWeeklyPlanLoading(true); setWeeklyPlanError(null)
                            try {
                              const res = await fetch('/api/ai-nutrition/weekly-meal-plan', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  clientId,
                                  calories: parseInt(nutritionForm.calories) || 2000,
                                  protein_g: parseInt(nutritionForm.protein) || 150,
                                  carbs_g: parseInt(nutritionForm.carbs) || 200,
                                  fat_g: parseInt(nutritionForm.fat) || 65,
                                  meals_per_day: 4,
                                }),
                              })
                              const data = await res.json()
                              if (!res.ok) {
                                setWeeklyPlanError(data?.error || 'Could not generate weekly plan')
                                setWeeklyPlanLoading(false); return
                              }
                              setWeeklyPlan(data)
                            } catch (e: any) {
                              setWeeklyPlanError(e?.message || 'Network error')
                            }
                            setWeeklyPlanLoading(false)
                          }}
                          style={{ background: weeklyPlanLoading ? t.surfaceHigh : 'linear-gradient(135deg,'+t.purple+','+alpha(t.purple, 80)+')', border:'none', borderRadius:9, padding:'7px 14px', fontSize:12, fontWeight:800, color: weeklyPlanLoading ? t.textMuted : '#fff', cursor: weeklyPlanLoading || !nutritionForm.calories ? 'not-allowed' : 'pointer', fontFamily:"'DM Sans',sans-serif", opacity: !nutritionForm.calories ? 0.5 : 1 }}>
                          {weeklyPlanLoading ? 'Generating… (20-40s)' : weeklyPlan ? '🔄 Regenerate' : '✨ Generate 7-day plan'}
                        </button>
                      </div>

                      {weeklyPlanError && (
                        <div style={{ padding:'10px 12px', background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, fontSize:12, color:t.red, marginBottom:10 }}>
                          {weeklyPlanError}
                        </div>
                      )}

                      {weeklyPlan && (
                        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
                          {/* Copy-as-text button */}
                          <div style={{ display:'flex', justifyContent:'flex-end' }}>
                            <button
                              onClick={() => {
                                const lines: string[] = []
                                lines.push('=== 7-DAY MEAL PLAN ===\n')
                                for (const d of (weeklyPlan.days || [])) {
                                  lines.push(`--- ${d.day} ---`)
                                  if (d.totals) lines.push(`Targets: ${d.totals.calories}kcal · ${d.totals.protein_g}P / ${d.totals.carbs_g}C / ${d.totals.fat_g}F`)
                                  for (const m of (d.meals || [])) {
                                    lines.push(`\n${m.name}${m.time ? ' (' + m.time + ')' : ''}`)
                                    for (const it of (m.items || [])) lines.push(`  • ${it.food} — ${it.qty}`)
                                    if (m.calories) lines.push(`  → ${m.calories}kcal · ${m.protein_g}P / ${m.carbs_g}C / ${m.fat_g}F`)
                                  }
                                  lines.push('')
                                }
                                lines.push('=== GROCERY LIST ===\n')
                                for (const cat of (weeklyPlan.grocery_list || [])) {
                                  if (!Array.isArray(cat.items) || cat.items.length === 0) continue
                                  lines.push(`${cat.category}:`)
                                  for (const it of cat.items) lines.push(`  - ${it}`)
                                  lines.push('')
                                }
                                if (weeklyPlan.rotation_notes) lines.push(`Rotation: ${weeklyPlan.rotation_notes}\n`)
                                if (weeklyPlan.notes) lines.push(`Coach notes: ${weeklyPlan.notes}`)
                                navigator.clipboard.writeText(lines.join('\n'))
                              }}
                              style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 25), borderRadius:8, padding:'5px 12px', fontSize:11, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                              📋 Copy as text
                            </button>
                          </div>

                          {/* Days */}
                          {Array.isArray(weeklyPlan.days) && weeklyPlan.days.map((d: any, di: number) => (
                            <div key={di} style={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, padding:'12px 14px' }}>
                              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:8, flexWrap:'wrap' as const, gap:6 }}>
                                <span style={{ fontSize:13, fontWeight:800 }}>{d.day}</span>
                                {d.totals && <span style={{ fontSize:10, color:t.textMuted }}>{d.totals.calories}kcal · {d.totals.protein_g}P / {d.totals.carbs_g}C / {d.totals.fat_g}F</span>}
                              </div>
                              <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                                {Array.isArray(d.meals) && d.meals.map((m: any, mi: number) => (
                                  <div key={mi} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:8, padding:'8px 10px' }}>
                                    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:6, marginBottom:4 }}>
                                      <span style={{ fontSize:12, fontWeight:700 }}>{m.name}{m.time ? ' · ' + m.time : ''}</span>
                                      {m.calories && <span style={{ fontSize:10, color:t.textMuted }}>{m.calories}kcal · {m.protein_g}P/{m.carbs_g}C/{m.fat_g}F</span>}
                                    </div>
                                    {Array.isArray(m.items) && m.items.length > 0 && (
                                      <div style={{ fontSize:11, color:t.textDim, lineHeight:1.5 }}>
                                        {m.items.map((it: any, ii: number) => (
                                          <div key={ii}>• {it.food} <span style={{ color:t.textMuted }}>— {it.qty}</span></div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}

                          {/* Grocery list */}
                          {Array.isArray(weeklyPlan.grocery_list) && weeklyPlan.grocery_list.length > 0 && (
                            <div style={{ background:alpha(t.green, 8), border:'1px solid '+alpha(t.green, 25), borderRadius:10, padding:'12px 14px' }}>
                              <div style={{ fontSize:12, fontWeight:800, color:t.green, marginBottom:8, textTransform:'uppercase' as const, letterSpacing:'0.06em' }}>🛒 Grocery list</div>
                              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(180px, 1fr))', gap:10 }}>
                                {weeklyPlan.grocery_list.map((cat: any, ci: number) => (
                                  Array.isArray(cat.items) && cat.items.length > 0 && (
                                    <div key={ci}>
                                      <div style={{ fontSize:11, fontWeight:800, color:t.text, marginBottom:4 }}>{cat.category}</div>
                                      <ul style={{ margin:0, paddingLeft:18, fontSize:11, color:t.textDim, lineHeight:1.6 }}>
                                        {cat.items.map((it: string, ii: number) => <li key={ii}>{it}</li>)}
                                      </ul>
                                    </div>
                                  )
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Rotation + coach notes */}
                          {weeklyPlan.rotation_notes && (
                            <div style={{ fontSize:12, color:t.textDim, padding:'8px 0' }}>
                              <strong style={{ color:t.text }}>Rotation:</strong> {weeklyPlan.rotation_notes}
                            </div>
                          )}
                          {weeklyPlan.notes && (
                            <div style={{ background:alpha(t.purple, 6), border:'1px solid '+alpha(t.purple, 19), borderRadius:8, padding:'10px 12px', fontSize:12, color:t.text, lineHeight:1.5 }}>
                              <strong style={{ color:t.purple }}>Coach note for client:</strong> {weeklyPlan.notes}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Monthly macro log */}
              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:24 }}>
                <div style={{ fontSize:15, fontWeight:800, marginBottom:4 }}>
                  {new Date().toLocaleString('default',{month:'long'})} Food Log
                </div>
                <div style={{ fontSize:12, color:t.textMuted, marginBottom:16 }}>Daily totals from tracked entries this month</div>
                {monthlyMacros.length === 0 ? (
                  <div style={{ textAlign:'center' as const, padding:'20px 0', color:t.textMuted, fontSize:13 }}>No entries logged this month</div>
                ) : (
                  <div style={{ overflowX:'auto' as const }}>
                    <table style={{ width:'100%', borderCollapse:'collapse' as const, fontSize:12 }}>
                      <thead>
                        <tr style={{ color:t.textMuted, textTransform:'uppercase' as const, fontSize:10, letterSpacing:'0.06em' }}>
                          <th style={{ textAlign:'left' as const, padding:'6px 8px', borderBottom:'1px solid '+t.border }}>Date</th>
                          <th style={{ textAlign:'right' as const, padding:'6px 8px', borderBottom:'1px solid '+t.border }}>Cal</th>
                          <th style={{ textAlign:'right' as const, padding:'6px 8px', borderBottom:'1px solid '+t.border }}>Protein</th>
                          <th style={{ textAlign:'right' as const, padding:'6px 8px', borderBottom:'1px solid '+t.border }}>Carbs</th>
                          <th style={{ textAlign:'right' as const, padding:'6px 8px', borderBottom:'1px solid '+t.border }}>Fat</th>
                          {nutritionPlan && <th style={{ textAlign:'right' as const, padding:'6px 8px', borderBottom:'1px solid '+t.border }}>vs Target</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {monthlyMacros.map((day:any) => {
                          const calTarget = nutritionPlan?.calories_target
                          const diff = calTarget ? Math.round(day.calories - calTarget) : null
                          const onTrack = diff !== null && Math.abs(diff) <= 150
                          return (
                            <tr key={day.date} style={{ borderBottom:'1px solid '+alpha(t.border, 38) }}>
                              <td style={{ padding:'8px 8px', color:t.textMuted }}>{new Date(day.date+'T12:00:00').toLocaleDateString([],{month:'short',day:'numeric'})}</td>
                              <td style={{ padding:'8px 8px', textAlign:'right' as const, fontWeight:700, color:t.text }}>{Math.round(day.calories)}</td>
                              <td style={{ padding:'8px 8px', textAlign:'right' as const, color:t.teal }}>{Math.round(day.protein)}g</td>
                              <td style={{ padding:'8px 8px', textAlign:'right' as const, color:t.orange }}>{Math.round(day.carbs)}g</td>
                              <td style={{ padding:'8px 8px', textAlign:'right' as const, color:t.yellow }}>{Math.round(day.fat)}g</td>
                              {nutritionPlan && (
                                <td style={{ padding:'8px 8px', textAlign:'right' as const, fontWeight:700, color: onTrack ? t.green : diff! > 0 ? t.red : t.textMuted }}>
                                  {diff !== null ? (diff > 0 ? '+' : '') + diff : '—'}
                                </td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* FORMS TAB */}
          {activeTab === 'checkins' && (
            <FormsTab clientId={clientId} coachId={coachId || ''} forms={forms} onAssign={() => setShowAssignForm(true)} supabase={supabase} router={router} t={t} />
          )}

          {/* MESSAGES TAB */}
          {activeTab === 'messages' && client && (
            <div>
            {/* Pending Call Requests */}
            {callRequests.length > 0 && (
              <div style={{ marginBottom:20 }}>
                <div style={{ fontSize:13, fontWeight:800, color:'#f5a623', marginBottom:12 }}>
                  📞 Pending Call Requests
                </div>
                {callRequests.map(req => (
                  <div key={req.id} style={{ background:'#0f0f1a', border:'1px solid #f5a62330', borderRadius:14, padding:16, marginBottom:10 }}>
                    <div style={{ fontSize:12, color:'#5a5a78', marginBottom:8 }}>
                      Requested {new Date(req.created_at).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}
                    </div>
                    <div style={{ fontSize:12, fontWeight:700, color:'#eeeef8', marginBottom:6 }}>Proposed times:</div>
                    <div style={{ display:'flex', flexDirection:'column', gap:4, marginBottom:12 }}>
                      {(req.proposed_times||[]).map((slot:any,i:number) => (
                        <div key={i} style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <div style={{ width:18, height:18, borderRadius:'50%', background:'#f5a62320', border:'1px solid #f5a62340', display:'flex', alignItems:'center', justifyContent:'center', fontSize:9, fontWeight:800, color:'#f5a623', flexShrink:0 }}>{i+1}</div>
                          <div style={{ fontSize:13, color:'#eeeef8' }}>{slot.date} at {slot.time}</div>
                        </div>
                      ))}
                    </div>
                    {req.client_note && (
                      <div style={{ background:'#161624', borderRadius:9, padding:'8px 12px', marginBottom:12, fontSize:12, color:'#8888a8', lineHeight:1.5 }}>
                        &ldquo;{req.client_note}&rdquo;
                      </div>
                    )}
                    {approvingCall === req.id ? (
                      <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                        <div style={{ fontSize:11, fontWeight:700, color:'#5a5a78', textTransform:'uppercase', letterSpacing:'0.06em' }}>Zoom Link</div>
                        <input type="text" value={zoomLink} onChange={e=>setZoomLink(e.target.value)}
                          placeholder="https://zoom.us/j/..."
                          style={{ width:'100%', background:'#161624', border:'1px solid #252538', borderRadius:9, padding:'9px 12px', fontSize:13, color:'#eeeef8', outline:'none', fontFamily:"'DM Sans',sans-serif", boxSizing:'border-box' as const }}/>
                        <div style={{ display:'flex', gap:8 }}>
                          <button onClick={()=>{setApprovingCall(null);setZoomLink('')}}
                            style={{ flex:1, padding:'9px', borderRadius:9, border:'1px solid #252538', background:'transparent', color:'#5a5a78', fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                            Cancel
                          </button>
                          <button disabled={!zoomLink.trim()} onClick={async()=>{
                            const { error } = await supabase.from('call_requests').update({
                              status:'approved', zoom_link: zoomLink.trim(), updated_at: new Date().toISOString()
                            }).eq('id', req.id)
                            if (error) { alert('Could not approve call request: ' + error.message); return }
                            setCallRequests(p=>p.filter(r=>r.id!==req.id))
                            setApprovingCall(null); setZoomLink('')
                          }}
                            style={{ flex:2, padding:'9px', borderRadius:9, border:'none', background: zoomLink.trim()?'linear-gradient(135deg,#00c9b1,#00c9b1cc)':'#1d1d2e', color: zoomLink.trim()?'#000':'#5a5a78', fontSize:12, fontWeight:800, cursor: zoomLink.trim()?'pointer':'not-allowed', fontFamily:"'DM Sans',sans-serif" }}>
                            ✓ Confirm &amp; Send Link
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display:'flex', gap:8 }}>
                        <button onClick={async()=>{
                          const { error } = await supabase.from('call_requests').update({status:'declined',updated_at:new Date().toISOString()}).eq('id',req.id)
                          if (error) { alert('Could not decline call request: ' + error.message); return }
                          setCallRequests(p=>p.filter(r=>r.id!==req.id))
                        }}
                          style={{ flex:1, padding:'9px', borderRadius:9, border:'1px solid #ef444430', background:'#ef444415', color:'#ef4444', fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                          Decline
                        </button>
                        <button onClick={()=>setApprovingCall(req.id)}
                          style={{ flex:2, padding:'9px', borderRadius:9, border:'none', background:'linear-gradient(135deg,#00c9b1,#00c9b1cc)', color:'#000', fontSize:12, fontWeight:800, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                          ✓ Approve + Add Link
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <MiniThread coachId={coachId} client={client} />
            </div>
          )}

        </div>



        {/* Add Goal Modal */}
        {showAddGoal && (
          <>
            <div onClick={()=>{if(!goalSaving)setShowAddGoal(false)}}
              style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.8)', backdropFilter:'blur(6px)', zIndex:200 }}/>
            <div style={{ position:'fixed', bottom:0, left:0, right:0, background:t.surface, borderTop:'1px solid '+t.border, borderRadius:'20px 20px 0 0', zIndex:201, padding:'24px 24px 40px', fontFamily:"'DM Sans',sans-serif", maxHeight:'90vh', overflowY:'auto' }}>
              <div style={{ width:36, height:4, borderRadius:2, background:t.border, margin:'0 auto 20px' }}/>
              <div style={{ fontSize:16, fontWeight:800, marginBottom:4 }}>New Goal</div>
              <div style={{ fontSize:12, color:t.textMuted, marginBottom:20 }}>Set a target for {client?.profile?.full_name?.split(' ')[0]}</div>

              <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
                {/* Title */}
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em', marginBottom:6 }}>Goal *</div>
                  <input value={goalForm.title} onChange={e=>setGoalForm(p=>({...p,title:e.target.value}))}
                    placeholder="e.g. Hit 200lb squat, Lose 15 lbs, Complete 30 workouts"
                    style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", outline:'none', boxSizing:'border-box' as const }}/>
                </div>

                {/* Type */}
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em', marginBottom:6 }}>Type</div>
                  <div style={{ display:'flex', gap:8, flexWrap:'wrap' as const }}>
                    {([
                      { value:'weight_lifted', label:'Strength 🏋️' },
                      { value:'bodyweight',    label:'Body Weight ⚖️' },
                      { value:'consistency',   label:'Consistency 🔥' },
                    ] as const).map(({ value, label }) => (
                      <button key={value} onClick={()=>setGoalForm(p=>({...p, type:value, unit: value==='bodyweight' ? 'lbs' : value==='consistency' ? 'workouts' : 'lbs', exercise_id:''}))}
                        style={{ padding:'6px 14px', borderRadius:20, border:'1px solid '+(goalForm.type===value?t.teal:t.border), background:goalForm.type===value?alpha(t.teal, 13):'transparent', color:goalForm.type===value?t.teal:t.textMuted, fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Exercise picker — only for strength goals */}
                {goalForm.type === 'weight_lifted' && (
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em', marginBottom:6 }}>Exercise</div>
                    {goalForm.exercise_id ? (
                      <div style={{ display:'flex', alignItems:'center', gap:8, background:alpha(t.teal, 8), border:'1px solid '+alpha(t.teal, 25), borderRadius:10, padding:'10px 13px' }}>
                        <span style={{ flex:1, fontSize:13, fontWeight:700, color:t.teal }}>{exerciseResults.find(e=>e.id===goalForm.exercise_id)?.name || 'Selected'}</span>
                        <button onClick={()=>{ setGoalForm(p=>({...p,exercise_id:''})); setExerciseSearch(''); setExerciseResults([]) }}
                          style={{ fontSize:11, color:t.textMuted, background:'none', border:'none', cursor:'pointer' }}>✕ Change</button>
                      </div>
                    ) : (
                      <div style={{ position:'relative' as const }}>
                        <input
                          value={exerciseSearch}
                          onChange={e=>{ setExerciseSearch(e.target.value); void searchExercises(e.target.value) }}
                          placeholder="Search exercises e.g. Squat, Bench..."
                          style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", outline:'none', boxSizing:'border-box' as const }}
                        />
                        {exerciseSearching && <div style={{ position:'absolute' as const, right:12, top:'50%', transform:'translateY(-50%)', fontSize:11, color:t.textMuted }}>...</div>}
                        {exerciseResults.length > 0 && (
                          <div style={{ position:'absolute' as const, top:'100%', left:0, right:0, background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, marginTop:4, zIndex:10, overflow:'hidden' }}>
                            {exerciseResults.map(ex => (
                              <button key={ex.id}
                                onClick={()=>{ setGoalForm(p=>({...p, exercise_id:ex.id, title: p.title || ex.name})); setExerciseSearch(ex.name); setExerciseResults([]) }}
                                style={{ width:'100%', textAlign:'left' as const, padding:'10px 13px', fontSize:13, color:t.text, background:'none', border:'none', borderBottom:'1px solid '+t.border, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                {ex.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Target value + unit */}
                <div style={{ display:'flex', gap:10 }}>
                  <div style={{ flex:2 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em', marginBottom:6 }}>Target Value</div>
                    <input type="number" value={goalForm.target_value} onChange={e=>setGoalForm(p=>({...p,target_value:e.target.value}))}
                      placeholder="e.g. 200"
                      style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", outline:'none', boxSizing:'border-box' as const }}/>
                  </div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em', marginBottom:6 }}>Unit</div>
                    <input value={goalForm.unit} onChange={e=>setGoalForm(p=>({...p,unit:e.target.value}))}
                      placeholder="lbs, kg, %..."
                      style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", outline:'none', boxSizing:'border-box' as const }}/>
                  </div>
                </div>

                {/* Target date */}
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em', marginBottom:6 }}>Target Date (optional)</div>
                  <input type="date" value={goalForm.target_date} onChange={e=>setGoalForm(p=>({...p,target_date:e.target.value}))}
                    style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:goalForm.target_date?t.text:t.textMuted, fontFamily:"'DM Sans',sans-serif", outline:'none', boxSizing:'border-box' as const, colorScheme:'dark' as any }}/>
                </div>

                {/* Description */}
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em', marginBottom:6 }}>Notes (optional)</div>
                  <textarea value={goalForm.description} onChange={e=>setGoalForm(p=>({...p,description:e.target.value}))} rows={2}
                    placeholder="Any extra context for this goal..."
                    style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", outline:'none', resize:'none' as any, boxSizing:'border-box' as const }}/>
                </div>

                <div style={{ display:'flex', gap:10, marginTop:4 }}>
                  <button onClick={()=>{ setShowAddGoal(false); setExerciseSearch(''); setExerciseResults([]) }}
                    style={{ flex:1, padding:'12px', borderRadius:11, border:'1px solid '+t.border, background:'transparent', color:t.textMuted, fontSize:13, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    Cancel
                  </button>
                  <button disabled={!goalForm.title.trim()||goalSaving} onClick={async()=>{
                    if (!goalForm.title.trim()) return
                    setGoalSaving(true)
                    const { data: newGoal, error } = await supabase.from('client_goals').insert({
                      client_id: clientId,
                      coach_id: coachId,
                      title: goalForm.title.trim(),
                      description: goalForm.description || null,
                      type: goalForm.type,
                      target_value: goalForm.target_value ? parseFloat(goalForm.target_value) : null,
                      unit: goalForm.unit || null,
                      deadline: goalForm.target_date || null,
                      exercise_id: goalForm.exercise_id || null,
                      status: 'active',
                      suggested_by: 'coach',
                    }).select().single()
                    if (error || !newGoal) {
                      setGoalSaving(false)
                      toastError('Could not save goal: ' + (error?.message || 'unknown error'))
                      return
                    }
                    setGoals(p => [newGoal, ...p])
                    setGoalSaving(false)
                    setShowAddGoal(false)
                    setGoalForm({ title:'', description:'', type:'weight_lifted', target_value:'', unit:'lbs', target_date:'', exercise_id:'' })
                    setExerciseSearch(''); setExerciseResults([])
                  }}
                    style={{ flex:2, padding:'12px', borderRadius:11, border:'none', background: goalForm.title.trim() ? 'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)' : t.surfaceHigh, color: goalForm.title.trim() ? '#000' : t.textMuted, fontSize:13, fontWeight:800, cursor: goalForm.title.trim() ? 'pointer' : 'not-allowed', fontFamily:"'DM Sans',sans-serif" }}>
                    {goalSaving ? 'Saving...' : 'Add Goal'}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Assign form modal */}
        {showAssignForm && (
          <div onClick={()=>setShowAssignForm(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', backdropFilter:'blur(10px)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, width:'100%', maxWidth:440, padding:28 }}>
              <div style={{ fontSize:16, fontWeight:800, marginBottom:4 }}>📝 Send a Form</div>
              <div style={{ fontSize:13, color:t.textMuted, marginBottom:20 }}>
                Assign a form to {client?.profile?.full_name || client?.display_name}
              </div>
              <div style={{ marginBottom:14 }}>
                <div style={{ fontSize:11, fontWeight:800, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:6 }}>Choose Form *</div>
                <select value={assignFormId} onChange={e=>setAssignFormId(e.target.value)}
                  style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:assignFormId?t.text:t.textMuted, outline:'none', fontFamily:"'DM Sans',sans-serif", appearance:'none' as any, colorScheme:'dark', boxSizing:'border-box' as any }}>
                  <option value="">Select a form...</option>
                  {forms.map(f => <option key={f.id} value={f.id} style={{ background:t.surfaceHigh }}>{f.title}{f.is_default?' (default)':''}</option>)}
                </select>
                {forms.length === 0 && (
                  <div style={{ fontSize:12, color:t.orange, marginTop:6 }}>
                    No forms yet. <span onClick={()=>router.push('/dashboard/coach/onboarding')} style={{ cursor:'pointer', textDecoration:'underline' }}>Create one first →</span>
                  </div>
                )}
              </div>
              <div style={{ marginBottom:20 }}>
                <div style={{ fontSize:11, fontWeight:800, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:6 }}>Note to Client (optional)</div>
                <input value={assignNote} onChange={e=>setAssignNote(e.target.value)} placeholder="e.g. Please fill this out before our next session"
                  style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", boxSizing:'border-box' as any }} />
              </div>
              <div style={{ display:'flex', gap:10 }}>
                <button onClick={()=>setShowAssignForm(false)}
                  style={{ flex:1, background:'transparent', border:'1px solid '+t.border, borderRadius:11, padding:'11px', fontSize:13, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                  Cancel
                </button>
                <button onClick={assignForm} disabled={!assignFormId || assigning || assignedDone}
                  style={{ flex:2, background:assignedDone?t.green:'linear-gradient(135deg,'+t.purple+','+t.purple+'cc)', border:'none', borderRadius:11, padding:'11px', fontSize:13, fontWeight:800, color:assignedDone?'#000':'#fff', cursor:!assignFormId||assigning||assignedDone?'not-allowed':'pointer', opacity:!assignFormId||assigning?0.5:1, fontFamily:"'DM Sans',sans-serif", transition:'background .3s' }}>
                  {assignedDone ? '✓ Form Sent!' : assigning ? 'Sending...' : '📝 Send Form'}
                </button>
              </div>
            </div>
          </div>
        )}



          {activeTab === 'overview' && (
            <div id="client-intake" style={{ marginTop:16 }}>
              <button onClick={()=>setIntakeOpen(o=>!o)} aria-expanded={intakeOpen}
                style={{ width:'100%', display:'flex', alignItems:'center', justifyContent:'space-between', background:'#161624', border:'1px solid #252538', borderRadius:12, padding:'12px 16px', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                <span style={{ fontSize:13, fontWeight:800, color:'#8888a8' }}>
                  📊 Intake Profile
                  <span style={{ fontWeight:600, color:'#5a5a78', marginLeft:8 }}>
                    {intake?.intake_completed_at
                      ? `Completed ${new Date(intake.intake_completed_at).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})}`
                      : 'Not yet completed'}
                  </span>
                </span>
                <span style={{ fontSize:12, color:'#5a5a78' }}>{intakeOpen ? '▲' : '▼'}</span>
              </button>
            </div>
          )}
          {activeTab === 'overview' && intakeOpen && (
            <div style={{ paddingBottom:32, marginTop:16 }}>

              {!intake ? (
                <div style={{ background:'#161624', border:'1px solid #252538', borderRadius:14, padding:32, textAlign:'center', color:'#5a5a78' }}>
                  Client has not completed intake yet.
                </div>
              ) : (
                <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

                  {/* Personal */}
                  <IntakeSection title="Personal Info" color="#00c9b1">
                    <IntakeRow label="Date of Birth"    value={intake.date_of_birth} />
                    <IntakeRow label="Phone"            value={intake.phone} />
                    <IntakeRow label="Gender"           value={intake.gender} />
                    <IntakeRow label="Pronouns"         value={intake.pronouns} />
                    <IntakeRow label="Timezone"         value={intake.timezone} />
                  </IntakeSection>

                  {/* Stats */}
                  <IntakeSection title="Starting Stats" color="#f5a623">
                    <IntakeRow label="Height"          value={intake.height_inches ? `${intake.height_inches}"` : null} />
                    <IntakeRow label="Starting Weight" value={intake.starting_weight_lbs ? `${intake.starting_weight_lbs} lbs` : null} />
                    <IntakeRow label="Current Weight"  value={intake.current_weight_lbs ? `${intake.current_weight_lbs} lbs` : null} />
                    <IntakeRow label="Goal Weight"     value={intake.goal_weight_lbs ? `${intake.goal_weight_lbs} lbs` : null} />
                  </IntakeSection>

                  {/* Training */}
                  <IntakeSection title="Training Background" color="#8b5cf6">
                    <IntakeRow label="Experience"       value={intake.training_experience} />
                    <IntakeRow label="Days/Week"        value={intake.training_frequency ? `${intake.training_frequency} days` : null} />
                    <IntakeRow label="Preferred Days"   value={intake.preferred_days?.join(', ')} />
                    <IntakeRow label="Equipment"        value={intake.equipment_access?.join(', ')} />
                    <IntakeRow label="Cardio"           value={intake.cardio_preference} />
                    <IntakeRow label="Injuries"         value={intake.injuries_limitations} long />
                    <IntakeRow label="Past Injuries"    value={intake.past_injuries} long />
                  </IntakeSection>

                  {/* Goals */}
                  <IntakeSection title="Goals" color="#f5a623">
                    <IntakeRow label="Primary Goal"     value={Array.isArray(intake.primary_goal) ? (intake.primary_goal as string[]).join(' • ') : intake.primary_goal} />
                    <IntakeRow label="Secondary Goal"   value={Array.isArray(intake.secondary_goal) ? (intake.secondary_goal as string[]).join(' • ') : intake.secondary_goal} />
                    <IntakeRow label="Target Date"      value={intake.goal_target_date} />
                    <IntakeRow label="Motivation"       value={intake.motivation_why} long />
                    <IntakeRow label="Biggest Obstacle" value={intake.biggest_obstacle} long />
                  </IntakeSection>

                  {/* Lifestyle */}
                  <IntakeSection title="Lifestyle" color="#00c9b1">
                    <IntakeRow label="Activity Level"   value={intake.activity_level} />
                    <IntakeRow label="Avg Sleep"        value={intake.avg_sleep_hours ? `${intake.avg_sleep_hours} hrs` : null} />
                    <IntakeRow label="Stress Level"     value={intake.stress_level ? `${intake.stress_level} / 10` : null} />
                    <IntakeRow label="Alcohol"          value={intake.alcohol_frequency} />
                  </IntakeSection>

                  {/* Nutrition */}
                  <IntakeSection title="Nutrition" color="#22c55e">
                    <IntakeRow label="Dietary Approach"  value={intake.dietary_approach} />
                    <IntakeRow label="Allergies"         value={intake.allergies_restrictions} />
                    <IntakeRow label="Foods Disliked"    value={intake.foods_disliked} />
                    <IntakeRow label="Supplements"       value={intake.supplement_use} />
                  </IntakeSection>

                  {/* Health */}
                  <IntakeSection title="Health" color="#ef4444">
                    <IntakeRow label="Medical Conditions" value={intake.medical_conditions} long />
                    <IntakeRow label="Medications"        value={intake.current_medications} long />
                    <IntakeRow label="Surgeries"          value={intake.recent_surgeries} />
                  </IntakeSection>

                </div>
              )}
            </div>
          )}


          {/* PROGRESS TAB — section 2: goals (was the Goals tab) */}
          {activeTab === 'progress' && (
            <div id="client-goals" className="tab-content">
              {/* Header */}
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:20, gap:8, flexWrap:'wrap' as const }}>
                <div>
                  <div style={{ fontSize:16, fontWeight:800 }}>Client Goals</div>
                  <div style={{ fontSize:12, color:t.textMuted, marginTop:2 }}>Set targets. Track progress. Celebrate wins.</div>
                </div>
                <div style={{ display:'flex', gap:8 }}>
                  <button
                    onClick={async () => {
                      setGoalProposalsLoading(true); setGoalProposalsError(null); setGoalProposals([])
                      try {
                        const res = await fetch('/api/ai-extract-goals', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ clientId }),
                        })
                        const data = await res.json()
                        if (!res.ok) {
                          setGoalProposalsError(data?.error || 'Could not generate proposals')
                          setGoalProposalsLoading(false); return
                        }
                        setGoalProposals(Array.isArray(data?.goals) ? data.goals : [])
                      } catch (e: any) {
                        setGoalProposalsError(e?.message || 'Network error')
                      }
                      setGoalProposalsLoading(false)
                    }}
                    disabled={goalProposalsLoading}
                    style={{ background: goalProposalsLoading ? t.surfaceHigh : 'linear-gradient(135deg,'+t.purple+','+alpha(t.purple, 80)+')', border:'none', borderRadius:10, padding:'9px 14px', fontSize:12, fontWeight:800, color: goalProposalsLoading ? t.textMuted : '#fff', cursor: goalProposalsLoading ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {goalProposalsLoading ? 'Suggesting…' : '✨ AI Suggest'}
                  </button>
                  <button onClick={()=>setShowAddGoal(true)}
                    style={{ background:'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)', border:'none', borderRadius:10, padding:'9px 16px', fontSize:12, fontWeight:800, color:'#000', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    + Add Goal
                  </button>
                </div>
              </div>

              {/* F4.4: AI-suggested goal proposals. Per-card "Add" inserts a row. */}
              {goalProposalsError && (
                <div style={{ padding:'10px 12px', background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, fontSize:12, color:t.red, marginBottom:14 }}>
                  {goalProposalsError}
                </div>
              )}

              {goalProposals.length > 0 && (
                <div style={{ background:alpha(t.purple, 6), border:'1px solid '+alpha(t.purple, 25), borderRadius:14, padding:'14px 16px', marginBottom:14 }}>
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10 }}>
                    <div style={{ fontSize:12, fontWeight:800, color:t.purple, textTransform:'uppercase' as const, letterSpacing:'0.06em' }}>✨ AI proposals from intake</div>
                    <button
                      onClick={() => setGoalProposals([])}
                      style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:11, fontFamily:"'DM Sans',sans-serif" }}>
                      Dismiss all
                    </button>
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                    {goalProposals.map((g: any, idx: number) => (
                      <div key={idx} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:10, padding:'12px 14px', display:'flex', flexDirection:'column', gap:6 }}>
                        <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:10, flexWrap:'wrap' as const }}>
                          <div style={{ flex:1, minWidth:200 }}>
                            <div style={{ fontSize:13, fontWeight:800, color:t.text }}>{g.title}</div>
                            {g.description && <div style={{ fontSize:12, color:t.textMuted, marginTop:2, lineHeight:1.5 }}>{g.description}</div>}
                            <div style={{ display:'flex', gap:8, flexWrap:'wrap' as const, marginTop:6 }}>
                              {g.type && <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:6, background:t.surfaceHigh, color:t.textDim, textTransform:'capitalize' as const }}>{String(g.type).replace('_', ' ')}</span>}
                              {g.target_value != null && <span style={{ fontSize:10, color:t.textDim }}>Target: <strong style={{ color:t.text }}>{g.target_value}{g.unit ? ' ' + g.unit : ''}</strong></span>}
                              {g.target_date && <span style={{ fontSize:10, color:t.textDim }}>📅 {g.target_date}</span>}
                            </div>
                            {g.rationale && <div style={{ fontSize:11, color:t.textMuted, fontStyle:'italic' as const, marginTop:4 }}>↳ {g.rationale}</div>}
                          </div>
                          <div style={{ display:'flex', gap:6, flexShrink:0 }}>
                            <button
                              disabled={goalAddingIndex !== null}
                              onClick={async () => {
                                setGoalAddingIndex(idx)
                                const { data: newGoal, error } = await supabase.from('client_goals').insert({
                                  client_id: clientId,
                                  coach_id: coachId,
                                  title: g.title,
                                  description: g.description || null,
                                  type: g.type || 'custom',
                                  target_value: g.target_value != null ? Number(g.target_value) : null,
                                  unit: g.unit || null,
                                  deadline: g.target_date || null,
                                  status: 'active',
                                  suggested_by: 'ai',
                                }).select().single()
                                if (error || !newGoal) {
                                  toastError('Could not add goal: ' + (error?.message || 'unknown'))
                                  setGoalAddingIndex(null); return
                                }
                                setGoals(p => [newGoal, ...p])
                                setGoalProposals(p => p.filter((_, i) => i !== idx))
                                setGoalAddingIndex(null)
                              }}
                              style={{ background: goalAddingIndex === idx ? t.surfaceHigh : 'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)', border:'none', borderRadius:8, padding:'6px 14px', fontSize:11, fontWeight:800, color: goalAddingIndex === idx ? t.textMuted : '#000', cursor: goalAddingIndex !== null ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                              {goalAddingIndex === idx ? 'Adding…' : '+ Add'}
                            </button>
                            <button
                              onClick={() => setGoalProposals(p => p.filter((_, i) => i !== idx))}
                              style={{ background:'transparent', border:'1px solid '+t.border, borderRadius:8, padding:'6px 10px', fontSize:11, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                              Skip
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Goals list */}
              {goals.length === 0 ? (
                <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'40px 20px', textAlign:'center' as const, color:t.textMuted }}>
                  <div style={{ fontSize:32, marginBottom:12 }}>🎯</div>
                  <div style={{ fontSize:14, fontWeight:700, marginBottom:6 }}>No goals set yet</div>
                  <div style={{ fontSize:12, lineHeight:1.6 }}>Add a goal to give your client something concrete to work toward.</div>
                </div>
              ) : (
                <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                  {goals.map((goal:any) => {
                    const pct = goal.target_value && goal.current_value != null
                      ? Math.min(100, Math.round((Number(goal.current_value) / Number(goal.target_value)) * 100))
                      : null
                    const isCompleted = goal.status === 'completed'
                    const isPast = goal.deadline && new Date(goal.deadline) < new Date() && !isCompleted
                    return (
                      <div key={goal.id} style={{ background:t.surface, border:'1px solid '+(isCompleted ? alpha(t.teal, 31) : isPast ? alpha(t.red, 19) : t.border), borderRadius:16, padding:18, opacity: isCompleted ? 0.8 : 1 }}>
                        <div style={{ display:'flex', alignItems:'flex-start', gap:12, marginBottom: pct !== null ? 14 : 0 }}>
                          <div style={{ flex:1 }}>
                            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:4 }}>
                              <div style={{ fontSize:14, fontWeight:800, color: isCompleted ? t.teal : t.text }}>
                                {isCompleted ? '\u2713 ' : ''}{goal.title}
                              </div>
                              {isPast && !isCompleted && (
                                <span style={{ fontSize:10, fontWeight:700, color:t.red, background:alpha(t.red, 8), borderRadius:20, padding:'2px 8px' }}>Overdue</span>
                              )}
                            </div>
                            {goal.description && (
                              <div style={{ fontSize:12, color:t.textMuted, lineHeight:1.5, marginBottom:6 }}>{goal.description}</div>
                            )}
                            <div style={{ display:'flex', gap:12, flexWrap:'wrap' as const }}>
                              {goal.target_value && (
                                <span style={{ fontSize:11, color:t.textDim }}>
                                  Target: <strong style={{color:t.text}}>{goal.target_value}{goal.unit ? ' '+goal.unit : ''}</strong>
                                  {goal.current_value != null ? <> · Now: <strong style={{color:t.teal}}>{goal.current_value}{goal.unit ? ' '+goal.unit : ''}</strong></> : null}
                                </span>
                              )}
                              {goal.deadline && (
                                <span style={{ fontSize:11, color: isPast ? t.red : t.textDim }}>
                                  📅 {new Date(goal.deadline+'T00:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}
                                </span>
                              )}
                            </div>
                          </div>
                          {/* Actions */}
                          <div style={{ display:'flex', gap:6, flexShrink:0, alignItems:'center' }}>
                            {!isCompleted && editingGoalId === goal.id ? (
                              <>
                                <input
                                  type="number" step="0.1" value={editingGoalVal}
                                  onChange={e => setEditingGoalVal(e.target.value)}
                                  autoFocus
                                  placeholder="Value"
                                  style={{ width:80, background:'#1d1d2e', border:'1px solid '+alpha(t.teal, 38), borderRadius:8, padding:'5px 9px', fontSize:13, color:t.text, fontFamily:"'DM Sans',sans-serif", outline:'none' }}
                                />
                                <button onClick={async () => {
                                  const num = parseFloat(editingGoalVal)
                                  if (isNaN(num)) return
                                  const { error } = await supabase.from('client_goals').update({ current_value: num, updated_at: new Date().toISOString() }).eq('id', goal.id)
                                  if (error) { alert('Could not update goal: ' + error.message); return }
                                  setGoals(p => p.map(g => g.id === goal.id ? {...g, current_value: num} : g))
                                  setEditingGoalId(null); setEditingGoalVal('')
                                }} style={{ padding:'5px 10px', borderRadius:8, border:'none', background:t.teal, color:'#000', fontSize:11, fontWeight:800, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                  ✓
                                </button>
                                <button onClick={() => { setEditingGoalId(null); setEditingGoalVal('') }}
                                  style={{ padding:'5px 9px', borderRadius:8, border:'1px solid '+t.border, background:'transparent', color:t.textMuted, fontSize:11, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                  ✕
                                </button>
                              </>
                            ) : !isCompleted && (
                              <button onClick={() => { setEditingGoalId(goal.id); setEditingGoalVal(String(goal.current_value ?? '')) }}
                                style={{ padding:'6px 10px', borderRadius:8, border:'1px solid '+t.border, background:'transparent', color:t.textMuted, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                Update
                              </button>
                            )}
                            {!isCompleted && (
                              <button onClick={async()=>{
                                if (!confirm('Mark "' + goal.title + '" as complete?')) return
                                const now = new Date().toISOString()
                                const { error } = await supabase.from('client_goals').update({ status:'completed', completed_at: now, current_value: goal.target_value, updated_at: now }).eq('id', goal.id)
                                if (error) { alert('Could not mark goal complete: ' + error.message); return }
                                // Fire milestone (fire-and-forget — celebration is nice-to-have)
                                supabase.from('milestones').insert({ client_id: clientId, milestone_type:'goal', message: '🏆 Goal achieved: ' + goal.title + '!', seen: false }).then(()=>{}, ()=>{})
                                setGoals(p => p.map(g => g.id === goal.id ? {...g, status:'completed', completed_at: now} : g))
                              }}
                                style={{ padding:'6px 10px', borderRadius:8, border:'none', background:'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)', color:'#000', fontSize:11, fontWeight:800, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                                ✓ Done
                              </button>
                            )}
                            <button onClick={async()=>{
                              if (!confirm('Delete this goal?')) return
                              const { error } = await supabase.from('client_goals').delete().eq('id', goal.id)
                              if (error) { alert('Could not delete goal: ' + error.message); return }
                              setGoals(p => p.filter(g => g.id !== goal.id))
                            }}
                              style={{ padding:'6px 10px', borderRadius:8, border:'1px solid '+alpha(t.red, 19), background:alpha(t.red, 6), color:t.red, fontSize:11, fontWeight:700, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                              ✕
                            </button>
                          </div>
                        </div>

                        {/* Progress bar */}
                        {pct !== null && (
                          <div>
                            <div style={{ display:'flex', justifyContent:'space-between', fontSize:10, color:t.textMuted, marginBottom:4 }}>
                              <span>Progress</span>
                              <span style={{ fontWeight:700, color: pct >= 100 ? t.teal : t.text }}>{pct}%</span>
                            </div>
                            <div style={{ height:6, borderRadius:4, background:t.surfaceHigh, overflow:'hidden' }}>
                              <div style={{ height:'100%', width: pct+'%', borderRadius:4, background: pct>=100 ? t.teal : 'linear-gradient(90deg,'+t.orange+','+t.yellow+')', transition:'width 0.4s ease' }}/>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

        {/* ── PROGRESS TAB — section 3: daily pulse (was Pulse & Journal).
            Pulse/journal are remote-client surfaces; hidden for in-person,
            matching the old tab's inPersonOnly flag. ── */}
        {activeTab === 'progress' && client?.training_type !== 'in_person' && (
          <div id="pulse-history" className="tab-content">
            <div style={{ fontSize:15, fontWeight:800, marginBottom:6 }}>Daily Morning Pulse</div>
            <div style={{ fontSize:12, color:t.textMuted, marginBottom:20 }}>Sleep quality, energy, mood and journal entries logged daily. Last 30 days.</div>
            {dailyPulse.length === 0 ? (
              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:14, padding:'48px 20px', textAlign:'center' as const, color:t.textMuted, fontSize:13 }}>
                No morning pulse data yet — client logs this from their Home tab each day.
              </div>
            ) : (<>
              {/* Summary stat tiles */}
              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))', gap:12, marginBottom:20 }}>
                {([
                  { key:'sleep_quality', label:'Sleep',  color:t.purple,  unit:'★', max:5 },
                  { key:'energy_score',  label:'Energy', color:t.yellow,  unit:'⚡', max:5 },
                ] as { key:string, label:string, color:string, unit:string, max:number }[]).map(({ key, label, color, unit, max }) => {
                  const vals = dailyPulse.map((d:any) => d[key]).filter((v:any) => v != null)
                  if (!vals.length) return null
                  const latest = vals[0]
                  const avg = +(vals.reduce((a:number,b:number)=>a+b,0)/vals.length).toFixed(1)
                  const trend = vals.length > 1 ? +(vals[0]-vals[1]).toFixed(1) : 0
                  return (
                    <div key={key} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:14, padding:'14px 16px' }}>
                      <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:8 }}>{label}</div>
                      <div style={{ display:'flex', gap:2, marginBottom:4 }}>
                        {Array.from({length:max}).map((_,i) => (
                          <span key={i} style={{ fontSize:16, opacity: i < latest ? 1 : 0.2 }}>{unit}</span>
                        ))}
                      </div>
                      <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                        <div style={{ fontSize:11, color:t.textMuted }}>avg {avg}/{max}</div>
                        {trend !== 0 && <div style={{ fontSize:11, fontWeight:700, color:trend>0?t.green:t.red }}>{trend>0?'+':''}{trend}</div>}
                      </div>
                    </div>
                  )
                })}
                {/* Mood distribution */}
                {(() => {
                  const moods = dailyPulse.map((d:any) => d.mood_emoji).filter(Boolean)
                  if (!moods.length) return null
                  const counts: Record<string,number> = {}
                  moods.forEach((m:string) => counts[m] = (counts[m]||0)+1)
                  const top = Object.entries(counts).sort((a,b)=>b[1]-a[1])[0]
                  return (
                    <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:14, padding:'14px 16px' }}>
                      <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:8 }}>Mood (most common)</div>
                      <div style={{ fontSize:32, marginBottom:4 }}>{top[0]}</div>
                      <div style={{ fontSize:11, color:t.textMuted }}>{top[1]}x this month</div>
                    </div>
                  )
                })()}
                {/* Journal entries this month */}
                {(() => {
                  const withJournal = dailyPulse.filter((d:any) => d.body && !d.is_private)
                  return (
                    <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:14, padding:'14px 16px' }}>
                      <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:8 }}>Shared Journal</div>
                      <div style={{ fontSize:22, fontWeight:900, color:t.teal, marginBottom:2 }}>{withJournal.length}</div>
                      <div style={{ fontSize:11, color:t.textMuted }}>entries shared</div>
                    </div>
                  )
                })()}
              </div>

              {/* Charts */}
              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:20, marginBottom:16 }}>
                <div style={{ fontSize:13, fontWeight:800, marginBottom:14 }}>Sleep & Energy Trend</div>
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={[...dailyPulse].reverse()} margin={{ top:5, right:10, left:0, bottom:5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={t.border} />
                    <XAxis dataKey="checkin_date" tick={{ fill:t.textMuted, fontSize:10 }} tickFormatter={(v:string)=>new Date(v+'T00:00:00').toLocaleDateString([],{month:'short',day:'numeric'})} axisLine={false} tickLine={false} />
                    <YAxis domain={[0,5]} ticks={[1,2,3,4,5]} tick={{ fill:t.textMuted, fontSize:10 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, color:t.text, fontSize:12 }} />
                    <Legend wrapperStyle={{ paddingTop:10, color:t.textMuted, fontSize:12 }} />
                    <Line type="monotone" dataKey="sleep_quality" name="Sleep ★" stroke={t.purple} strokeWidth={2} dot={false} connectNulls />
                    <Line type="monotone" dataKey="energy_score"  name="Energy ⚡" stroke={t.yellow} strokeWidth={2} dot={false} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Raw log table */}
              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:20 }}>
                <div style={{ fontSize:13, fontWeight:800, marginBottom:14 }}>Daily Log</div>
                <div style={{ overflowX:'auto' as const }}>
                  <table style={{ width:'100%', borderCollapse:'collapse' as const, fontSize:12 }}>
                    <thead><tr style={{ borderBottom:'1px solid '+t.border }}>
                      {['Date','Sleep','Energy','Mood','Journal'].map(h=>(
                        <th key={h} style={{ padding:'6px 10px', color:t.textMuted, fontWeight:700, textAlign:'left' as const }}>{h}</th>
                      ))}
                    </tr></thead>
                    <tbody>{dailyPulse.map((d:any)=>(
                      <tr key={d.id} style={{ borderBottom:'1px solid '+alpha(t.border, 27) }}>
                        <td style={{ padding:'8px 10px', color:t.teal, fontWeight:600 }}>{new Date(d.checkin_date+'T00:00:00').toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'})}</td>
                        <td style={{ padding:'8px 10px', color:t.purple }}>{d.sleep_quality ? '★'.repeat(d.sleep_quality)+'☆'.repeat(5-d.sleep_quality) : '—'}</td>
                        <td style={{ padding:'8px 10px', color:t.yellow }}>{d.energy_score ? '⚡'.repeat(d.energy_score) : '—'}</td>
                        <td style={{ padding:'8px 10px', fontSize:18 }}>{d.mood_emoji ?? '—'}</td>
                        <td style={{ padding:'8px 10px', color:t.textDim, maxWidth:300, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' as const }}>
                          {d.is_private ? <span style={{ color:t.textMuted, fontStyle:'italic' }}>🔒 Private</span> : d.body ? d.body : '—'}
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </div>
            </>)}
          </div>
        )}

        {/* ── PROGRESS TAB — section 4: journal (was Pulse & Journal) ── */}
        {activeTab === 'progress' && client?.training_type !== 'in_person' && (
          <div className="tab-content">
            <div style={{ fontSize:15, fontWeight:800, marginBottom:6 }}>Client Journal</div>
            <div style={{ fontSize:12, color:t.textMuted, marginBottom:20 }}>Only entries the client marked "Visible to Coach" appear here. Private entries are never shown.</div>
            {journalEntries.length === 0 ? (
              <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:14, padding:'48px 20px', textAlign:'center' as const }}>
                <div style={{ fontSize:32, marginBottom:10 }}>🔒</div>
                <div style={{ fontSize:14, fontWeight:700, marginBottom:6 }}>No shared entries yet</div>
                <div style={{ fontSize:12, color:t.textMuted, lineHeight:1.6 }}>When the client shares a journal entry it will appear here.</div>
              </div>
            ) : (
              <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                {journalEntries.map((entry:any) => (
                  <div key={entry.id} style={{ background:t.surface, border:'1px solid '+alpha(t.teal, 19), borderRadius:16, padding:'18px 20px' }}>
                    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10 }}>
                      <div style={{ fontSize:13, fontWeight:800, color:t.teal }}>
                        {new Date(entry.entry_date+'T00:00:00').toLocaleDateString([],{weekday:'long',month:'long',day:'numeric',year:'numeric'})}
                      </div>
                      <div style={{ fontSize:11, color:t.teal, background:t.tealDim, border:'1px solid '+alpha(t.teal, 19), borderRadius:20, padding:'3px 10px' }}>
                        Shared with you
                      </div>
                    </div>
                    <div style={{ fontSize:13, color:t.textDim, lineHeight:1.7, whiteSpace:'pre-wrap' as const }}>{entry.content}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        </div>
        {showFlag && (
          <div onClick={()=>setShowFlag(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', backdropFilter:'blur(10px)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, width:'100%', maxWidth:440, padding:28 }}>
              <div style={{ fontSize:16, fontWeight:800, marginBottom:6 }}>🚩 Flag Client</div>
              <div style={{ fontSize:13, color:t.textMuted, marginBottom:16 }}>Add a note about why you're flagging this client. Only you can see this.</div>
              <textarea value={flagNote} onChange={e=>setFlagNote(e.target.value)} placeholder="e.g. Missed last 3 check-ins, need to follow up..." rows={3}
                style={{ width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:10, padding:'10px 13px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", resize:'none', colorScheme:'dark', boxSizing:'border-box' as any, lineHeight:1.5, marginBottom:16 }} />
              <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
                <button onClick={()=>setShowFlag(false)} style={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>Cancel</button>
                <button onClick={handleFlag} style={{ background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, padding:'8px 16px', fontSize:12, fontWeight:700, color:t.red, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>Flag Client</button>
              </div>
            </div>
          </div>
        )}

        {/* Archive modal */}
        {showArchive && (
          <div onClick={()=>setShowArchive(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', backdropFilter:'blur(10px)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, width:'100%', maxWidth:420, padding:28 }}>
              <div style={{ fontSize:32, marginBottom:12 }}>📦</div>
              <div style={{ fontSize:16, fontWeight:800, marginBottom:8 }}>Archive {name}?</div>
              <div style={{ fontSize:13, color:t.textMuted, lineHeight:1.6, marginBottom:24 }}>
                You can restore this client and their data from Archived on your coach dashboard.
              </div>
              <div style={{ display:'flex', gap:10 }}>
                <button onClick={()=>setShowArchive(false)}
                  style={{ flex:1, padding:'11px', borderRadius:11, border:'1px solid '+t.border, background:t.surfaceHigh, fontSize:13, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                  Cancel
                </button>
                <button onClick={handleArchive} disabled={actioning}
                  style={{ flex:1, padding:'11px', borderRadius:11, border:'none', background:'linear-gradient(135deg,'+t.yellow+','+t.yellow+'cc)', fontSize:13, fontWeight:800, color:'#000', cursor:actioning?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:actioning?0.6:1 }}>
                  {actioning ? 'Archiving...' : '📦 Archive Client'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete modal */}
        {showDelete && (
          <div onClick={()=>setShowDelete(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', backdropFilter:'blur(10px)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+alpha(t.red, 25), borderRadius:20, width:'100%', maxWidth:420, padding:28 }}>
              <div style={{ fontSize:32, marginBottom:12 }}>⚠️</div>
              <div style={{ fontSize:16, fontWeight:800, marginBottom:8, color:t.red }}>Delete {name}?</div>
              <div style={{ fontSize:13, color:t.textMuted, lineHeight:1.6, marginBottom:8 }}>
                This removes the client relationship and deactivates their habits. Their auth account stays intact so they can be re-invited later.
              </div>
              <div style={{ background:t.redDim, border:'1px solid '+alpha(t.red, 19), borderRadius:10, padding:'10px 14px', fontSize:12, color:t.red, marginBottom:24, fontWeight:600 }}>
                ⚠️ This cannot be undone. All check-ins, workout logs, and metrics will remain in the database but will be unlinked.
              </div>
              <div style={{ display:'flex', gap:10 }}>
                <button onClick={()=>setShowDelete(false)}
                  style={{ flex:1, padding:'11px', borderRadius:11, border:'1px solid '+t.border, background:t.surfaceHigh, fontSize:13, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                  Cancel
                </button>
                <button onClick={handleDelete} disabled={actioning}
                  style={{ flex:1, padding:'11px', borderRadius:11, border:'none', background:t.red, fontSize:13, fontWeight:800, color:'#fff', cursor:actioning?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:actioning?0.6:1 }}>
                  {actioning ? 'Deleting...' : '🗑 Delete Client'}
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </>
  )
}


// ── CoachMetricsTab ───────────────────────────────────────────────────────
function CoachMetricsTab({ metrics, t, clientId, clientProfileId, coachId, onSaved }: { metrics: any[], t: any, clientId: string, clientProfileId: string | null, coachId: string | null, onSaved: () => void }) {
  const supabase = createClient()
  const [activeChart, setActiveChart]   = useState<'weight'|'measurements'|'sleep'|'steps'|'water'>('weight')
  const [logOpen,  setLogOpen]  = useState<'none'|'weight'|'measurements'>('none')
  const [logForm,  setLogForm]  = useState<Record<string,string>>({})
  const [saving,   setSaving]   = useState(false)
  const [habitData, setHabitData] = useState<Record<string, Record<string,number>>>({}) // date → {sleep,steps,water}

  useEffect(() => {
    void (async () => {
      const { data } = await supabase
        .from('habit_logs')
        .select('logged_date, value, habit:habits(label, unit)')
        .eq('client_id', clientId)
        .order('logged_date')
      const byDate: Record<string, Record<string, number[]>> = {}
      for (const row of (data || []) as any[]) {
        const label = (row.habit?.label || '').toLowerCase()
        const key = label.includes('sleep') ? 'sleep'
          : label.includes('step') ? 'steps'
          : (label.includes('water') || label.includes('drink')) ? 'water'
          : null
        if (!key) continue
        const d = row.logged_date
        if (!byDate[d]) byDate[d] = {}
        if (!byDate[d][key]) byDate[d][key] = []
        byDate[d][key].push(Number(row.value))
      }
      const result: Record<string, Record<string,number>> = {}
      for (const [d, keys] of Object.entries(byDate)) {
        result[d] = {}
        for (const [k, vals] of Object.entries(keys)) {
          result[d][k] = Math.round((vals.reduce((a,b)=>a+b,0)/vals.length) * 10) / 10
        }
      }
      setHabitData(result)
    })()
  }, [clientId, supabase])

  const localDateStr = () => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
  }

  const saveMetric = async () => {
    if (!coachId) return
    setSaving(true)
    const entry: Record<string,unknown> = {
      client_id:   clientId,
      coach_id:    coachId,
      logged_date: logForm.date || localDateStr(),
    }
    const numFields = ['weight','waist','hips','chest','left_arm','right_arm','neck','calves','shoulders']
    for (const f of numFields) {
      if (logForm[f]) entry[f] = parseFloat(logForm[f])
    }
    if (logForm.notes) entry.notes = logForm.notes
    const { error } = await supabase.from('metrics').upsert(entry, { onConflict: 'client_id,logged_date' })
    setSaving(false)
    if (error) { toastError('Could not save metrics: ' + error.message); return }
    setLogOpen('none')
    setLogForm({})
    onSaved()
  }

  const inp: React.CSSProperties = {
    width:'100%', background:t.surfaceHigh, border:`1px solid ${t.border}`,
    borderRadius:8, padding:'9px 12px', color:t.text, fontSize:13,
    boxSizing:'border-box', colorScheme:'dark',
  }

  const sorted = [...metrics].sort((a,b) => a.logged_date.localeCompare(b.logged_date))
  const fmt = (d: string) => new Date(d+'T00:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric' })

  const chartData = sorted.map(m => ({
    date: fmt(m.logged_date),
    weight: m.weight ?? null,
    waist: m.waist ?? null,
    hips: m.hips ?? null,
    chest: m.chest ?? null,
    left_arm: m.left_arm ?? null,
    right_arm: m.right_arm ?? null,
  }))

  const MCOLORS: Record<string, string> = {
    waist: t.teal, hips: t.pink, chest: '#60a5fa', left_arm: t.green, right_arm: t.purple,
  }

  const latest = sorted[sorted.length - 1]
  const first  = sorted[0]
  const wChange = latest?.weight && first?.weight ? +(latest.weight - first.weight).toFixed(1) : null

  const TABS = [
    { id: 'weight',       label: 'Weight',       color: t.teal,   habit: false },
    { id: 'measurements', label: 'Measurements', color: t.purple, habit: false },
    { id: 'sleep',        label: 'Sleep',        color: '#60a5fa', habit: true, field: 'sleep', unit: 'hrs'   },
    { id: 'steps',        label: 'Steps',        color: t.green,  habit: true, field: 'steps', unit: 'steps' },
    { id: 'water',        label: 'Water',        color: t.teal,   habit: true, field: 'water', unit: 'oz'    },
  ] as const

  // Habit chart data for the active habit tab
  const activeHabitTab = TABS.find(tab => tab.id === activeChart && (tab as any).habit)
  const habitChartData = activeHabitTab
    ? Object.entries(habitData)
        .filter(([, vals]) => vals[(activeHabitTab as any).field] != null)
        .map(([date, vals]) => ({
          date: fmt(date),
          value: vals[(activeHabitTab as any).field],
        }))
        .sort((a, b) => a.date.localeCompare(b.date))
    : []

  const habitAvg = habitChartData.length
    ? (habitChartData.reduce((s, d) => s + d.value, 0) / habitChartData.length).toFixed(
        (activeHabitTab as any).unit === 'steps' ? 0 : 1
      )
    : null

  const tooltipStyle = {
    contentStyle: { background: t.surfaceHigh, border: '1px solid '+t.border, borderRadius: 10, color: t.text, fontSize: 12 },
    cursor: { stroke: t.border },
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

      {/* Log buttons */}
      <div style={{ display:'flex', gap:10 }}>
        <button onClick={()=>{ setLogOpen('weight'); setLogForm({}) }}
          style={{ background:t.teal, color:'#000', border:'none', borderRadius:10, padding:'9px 18px', fontWeight:700, cursor:'pointer', fontSize:13, fontFamily:"'DM Sans',sans-serif" }}>
          ⚖️ Log Weight
        </button>
        <button onClick={()=>{ setLogOpen('measurements'); setLogForm({}) }}
          style={{ background:t.surfaceHigh, color:t.text, border:`1px solid ${t.border}`, borderRadius:10, padding:'9px 18px', fontWeight:700, cursor:'pointer', fontSize:13, fontFamily:"'DM Sans',sans-serif" }}>
          📏 Log Measurements
        </button>
      </div>

      {/* Log Weight Modal */}
      {logOpen === 'weight' && (
        <div style={{ position:'fixed', inset:0, background:'#000a', display:'flex', alignItems:'center', justifyContent:'center', zIndex:200, padding:20 }}>
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:20, padding:26, width:'100%', maxWidth:380 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:18 }}>
              <div style={{ fontWeight:800, fontSize:17 }}>⚖️ Log Weight</div>
              <button onClick={()=>setLogOpen('none')} style={{ background:'none', border:'none', color:t.textMuted, fontSize:20, cursor:'pointer' }}>✕</button>
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              {[
                { key:'date',     label:'Date',             type:'date'   },
                { key:'weight',   label:'Weight (lbs)',     type:'number' },
                { key:'notes',    label:'Notes (optional)', type:'text'   },
              ].map(f => (
                <div key={f.key}>
                  <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, display:'block', marginBottom:4 }}>{f.label}</label>
                  <input type={f.type} step="0.1"
                    defaultValue={f.key==='date' ? localDateStr() : ''}
                    onChange={e => setLogForm(p => ({ ...p, [f.key]: e.target.value }))}
                    style={inp} />
                </div>
              ))}
            </div>
            <button onClick={saveMetric} disabled={saving}
              style={{ marginTop:16, width:'100%', background:t.teal, color:'#000', border:'none', borderRadius:10, padding:'12px', fontWeight:800, cursor:'pointer', fontSize:14, fontFamily:"'DM Sans',sans-serif" }}>
              {saving ? 'Saving...' : 'Save Weight'}
            </button>
          </div>
        </div>
      )}

      {/* Log Measurements Modal */}
      {logOpen === 'measurements' && (
        <div style={{ position:'fixed', inset:0, background:'#000a', display:'flex', alignItems:'center', justifyContent:'center', zIndex:200, padding:20 }}>
          <div style={{ background:t.surface, border:`1px solid ${t.border}`, borderRadius:20, padding:26, width:'100%', maxWidth:500, maxHeight:'90vh', overflowY:'auto' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:18 }}>
              <div style={{ fontWeight:800, fontSize:17 }}>📏 Log Measurements</div>
              <button onClick={()=>setLogOpen('none')} style={{ background:'none', border:'none', color:t.textMuted, fontSize:20, cursor:'pointer' }}>✕</button>
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))', gap:12 }}>
              {[
                { key:'date',        label:'Date',          type:'date',   full:true },
                { key:'waist',       label:'Waist (in)'      },
                { key:'hips',        label:'Hips (in)'       },
                { key:'chest',       label:'Chest (in)'      },
                { key:'left_arm',    label:'Left Arm (in)'   },
                { key:'right_arm',   label:'Right Arm (in)'  },
                { key:'neck',        label:'Neck (in)'       },
                { key:'shoulders',   label:'Shoulders (in)'  },
                { key:'calves',      label:'Calves (in)'     },
                { key:'notes',       label:'Notes',         type:'text', full:true },
              ].map(f => (
                <div key={f.key} style={{ gridColumn: f.full?'1/-1':'auto' }}>
                  <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, display:'block', marginBottom:4 }}>{f.label}</label>
                  <input type={f.type||'number'} step="0.1"
                    defaultValue={f.key==='date' ? localDateStr() : ''}
                    onChange={e => setLogForm(p => ({ ...p, [f.key]: e.target.value }))}
                    style={inp} />
                </div>
              ))}
            </div>
            <button onClick={saveMetric} disabled={saving}
              style={{ marginTop:16, width:'100%', background:t.teal, color:'#000', border:'none', borderRadius:10, padding:'12px', fontWeight:800, cursor:'pointer', fontSize:14, fontFamily:"'DM Sans',sans-serif" }}>
              {saving ? 'Saving...' : 'Save Measurements'}
            </button>
          </div>
        </div>
      )}

      {metrics.length === 0 ? (
        <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'48px', textAlign:'center' }}>
          <div style={{ fontSize:32, marginBottom:12 }}>📈</div>
          <div style={{ fontSize:15, fontWeight:700, marginBottom:6 }}>No metrics yet</div>
          <div style={{ fontSize:13, color:t.textMuted }}>Log the first entry above to start tracking</div>
        </div>
      ) : (<>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(130px, 1fr))', gap:10 }}>
        {[
          { label:'Current Weight', val: latest?.weight ? latest.weight+' lbs' : '—', color: t.teal },
          { label:'Weight Change', val: wChange !== null ? (wChange > 0 ? '+' : '')+wChange+' lbs' : '—', color: wChange !== null ? (wChange < 0 ? t.green : t.red) : t.textMuted },
          { label:'Entries', val: metrics.length, color: t.purple },
        ].map(s => (
          <div key={s.label} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:12, padding:'12px 16px' }}>
            <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:4 }}>{s.label}</div>
            <div style={{ fontSize:18, fontWeight:800, color:s.color }}>{s.val}</div>
          </div>
        ))}
      </div>

      {/* Chart */}
      <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:20 }}>
        <div style={{ display:'flex', gap:6, marginBottom:18, flexWrap:'wrap' }}>
          {TABS.map(tab => (
            <button key={tab.id} onClick={()=>setActiveChart(tab.id)}
              style={{ padding:'6px 14px', borderRadius:20, border:'1px solid', cursor:'pointer', fontSize:12, fontWeight:600, fontFamily:"'DM Sans',sans-serif", transition:'all .15s',
                borderColor: activeChart===tab.id ? tab.color : t.border,
                background:  activeChart===tab.id ? alpha(tab.color, 13) : 'transparent',
                color:       activeChart===tab.id ? tab.color : t.textMuted }}>
              {tab.label}
            </button>
          ))}
        </div>

        {activeChart === 'weight' && (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={chartData} margin={{ top:5, right:20, left:0, bottom:5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={t.border} />
              <XAxis dataKey="date" tick={{ fill:t.textMuted, fontSize:11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill:t.textMuted, fontSize:11 }} axisLine={false} tickLine={false} domain={['auto','auto']} unit=" lbs" />
              <Tooltip {...tooltipStyle} />
              <Line type="monotone" dataKey="weight" stroke={t.teal} strokeWidth={2.5} dot={{ r:4, fill:t.teal }} connectNulls activeDot={{ r:6 }} name="Weight (lbs)" />
            </LineChart>
          </ResponsiveContainer>
        )}

        {activeChart === 'measurements' && (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={chartData} margin={{ top:5, right:20, left:0, bottom:5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={t.border} />
              <XAxis dataKey="date" tick={{ fill:t.textMuted, fontSize:11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill:t.textMuted, fontSize:11 }} axisLine={false} tickLine={false} domain={['auto','auto']} unit='"' />
              <Tooltip {...tooltipStyle} />
              <Legend wrapperStyle={{ paddingTop:10, fontSize:11, color:t.textMuted }} />
              {(['waist','hips','chest','left_arm','right_arm'] as const).map(f => (
                <Line key={f} type="monotone" dataKey={f} stroke={MCOLORS[f]} strokeWidth={2} dot={{ r:3 }} connectNulls name={f.replace('_',' ')} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}

        {/* Sleep / Steps / Water habit charts */}
        {activeHabitTab && (
          habitChartData.length === 0 ? (
            <div style={{ textAlign:'center', padding:'40px 0', color:t.textMuted, fontSize:13 }}>
              No {activeHabitTab.label.toLowerCase()} logged yet
            </div>
          ) : (
            <>
              {/* Running average */}
              {habitAvg && (
                <div style={{ display:'flex', alignItems:'center', gap:16, marginBottom:16, padding:'10px 14px', background:alpha((activeHabitTab as any).color, 7), border:`1px solid ${alpha((activeHabitTab as any).color, 19)}`, borderRadius:12 }}>
                  <div>
                    <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.07em' }}>Average</div>
                    <div style={{ fontSize:22, fontWeight:900, color:(activeHabitTab as any).color }}>{habitAvg} <span style={{ fontSize:13, fontWeight:600 }}>{(activeHabitTab as any).unit}</span></div>
                  </div>
                  <div style={{ fontSize:12, color:t.textMuted }}>{habitChartData.length} entries logged</div>
                </div>
              )}
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={habitChartData} margin={{ top:5, right:20, left:0, bottom:5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={t.border} />
                  <XAxis dataKey="date" tick={{ fill:t.textMuted, fontSize:11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill:t.textMuted, fontSize:11 }} axisLine={false} tickLine={false} domain={['auto','auto']} unit={` ${(activeHabitTab as any).unit}`} />
                  <Tooltip {...tooltipStyle} />
                  <Line type="monotone" dataKey="value" stroke={(activeHabitTab as any).color} strokeWidth={2.5} dot={{ r:4, fill:(activeHabitTab as any).color }} connectNulls activeDot={{ r:6 }} name={(activeHabitTab as any).label} />
                </LineChart>
              </ResponsiveContainer>
            </>
          )
        )}
      </div>

      {/* History table */}
      <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, overflow:'hidden' }}>
        <div style={{ padding:'14px 18px', fontSize:12, fontWeight:700, color:t.textMuted, borderBottom:'1px solid '+t.border, textTransform:'uppercase', letterSpacing:'0.06em' }}>Raw Data</div>
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse' as const, fontSize:12 }}>
            <thead>
              <tr style={{ background:t.surfaceHigh }}>
                {['Date','Weight','Waist','Hips','Chest','L Arm','R Arm','Neck','Calves'].map(h => (
                  <th key={h} style={{ padding:'10px 14px', textAlign:'left' as const, fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.06em', whiteSpace:'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...metrics].sort((a,b)=>b.logged_date.localeCompare(a.logged_date)).map((m, i) => (
                <tr key={m.id} style={{ borderTop:'1px solid '+t.border, background: i%2===0 ? 'transparent' : alpha(t.surfaceUp, 27) }}>
                  <td style={{ padding:'10px 14px', fontWeight:600, color:t.textDim, whiteSpace:'nowrap' }}>{fmt(m.logged_date)}</td>
                  {[
                    m.weight     ? m.weight+'lbs'     : '—',
                    m.waist      ? m.waist+'"'        : '—',
                    m.hips       ? m.hips+'"'         : '—',
                    m.chest      ? m.chest+'"'        : '—',
                    m.left_arm   ? m.left_arm+'"'     : '—',
                    m.right_arm  ? m.right_arm+'"'    : '—',
                    m.neck       ? m.neck+'"'         : '—',
                    m.calves     ? m.calves+'"'       : '—',
                  ].map((val, j) => (
                    <td key={j} style={{ padding:'10px 14px', fontWeight: val==='—' ? 400 : 700, color: val==='—' ? t.textMuted : t.orange }}>{val}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      </>)}

      {/* Progress photos — grouped by angle with date stamps + per-angle compare */}
      {clientProfileId && (
        <div style={{ marginTop:8 }}>
          <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:10 }}>📸 Progress Photos</div>
          <ProgressPhotosViewer
            supabase={supabase}
            clientProfileId={clientProfileId}
            t={t}
          />
        </div>
      )}
    </div>
  )
}


// ── FormsTab: coach view of assigned forms + check-in schedules ──────────
function FormsTab({ clientId, coachId, forms, onAssign, supabase, router, t }: any) {
  const [assignments, setAssignments] = useState<any[]>([])
  const [schedules,   setSchedules]   = useState<any[]>([])
  const [loading,     setLoading]     = useState(true)
  const [showSchedule, setShowSchedule] = useState(false)
  const [schedFormId,  setSchedFormId]  = useState('')
  const [schedFreq,    setSchedFreq]    = useState('weekly')
  const [schedNote,    setSchedNote]    = useState('')
  const [scheduling,   setScheduling]   = useState(false)
  // Pending-delete state for schedule + assignment. Forces an explicit
  // confirm before removing recurring check-ins or assigned forms.
  const [pendingDeleteSchedule,   setPendingDeleteSchedule]   = useState<{ id: string; title: string } | null>(null)
  const [pendingDeleteAssignment, setPendingDeleteAssignment] = useState<{ id: string; title: string } | null>(null)
  const [deletingSchedule,        setDeletingSchedule]        = useState(false)
  const [deletingAssignment,      setDeletingAssignment]      = useState(false)

  const checkinForms = forms.filter((f: any) => f.form_type === 'check_in' || f.is_checkin_type)

  useEffect(() => {
    const load = async () => {
      const [{ data: asgns }, { data: scheds }] = await Promise.all([
        supabase.from('client_form_assignments').select('*, form:onboarding_forms(title, form_type, is_checkin_type)').eq('client_id', clientId).order('assigned_at', { ascending: false }),
        supabase.from('check_in_schedules').select('*, form:onboarding_forms(title)').eq('client_id', clientId).order('created_at'),
      ])
      setAssignments(asgns || [])
      setSchedules(scheds || [])
      setLoading(false)
    }
    load()
  }, [clientId])

  const saveSchedule = async () => {
    if (!schedFormId || !coachId) return
    setScheduling(true)
    const { data, error } = await supabase.from('check_in_schedules').upsert({
      coach_id: coachId, client_id: clientId, form_id: schedFormId,
      frequency: schedFreq, active: true, note: schedNote || null,
    }, { onConflict: 'client_id,form_id' }).select('*, form:onboarding_forms(title)').single()
    setScheduling(false)
    if (error) { toastError('Could not save check-in schedule: ' + error.message); return }
    if (data) setSchedules(p => { const exists = p.find(s=>s.form_id===schedFormId); return exists ? p.map(s=>s.form_id===schedFormId?data:s) : [...p,data] })
    setShowSchedule(false)
    setSchedFormId(''); setSchedFreq('weekly'); setSchedNote('')
  }

  const confirmDeleteSchedule = async () => {
    if (!pendingDeleteSchedule) return
    setDeletingSchedule(true)
    const { error } = await supabase.from('check_in_schedules').delete().eq('id', pendingDeleteSchedule.id)
    setDeletingSchedule(false)
    if (error) { alert('Could not delete schedule: ' + error.message); return }
    setSchedules(p => p.filter(s => s.id !== pendingDeleteSchedule.id))
    setPendingDeleteSchedule(null)
  }

  const confirmDeleteAssignment = async () => {
    if (!pendingDeleteAssignment) return
    setDeletingAssignment(true)
    const { error } = await supabase.from('client_form_assignments').delete().eq('id', pendingDeleteAssignment.id)
    setDeletingAssignment(false)
    if (error) { alert('Could not delete assignment: ' + error.message); return }
    setAssignments(p => p.filter(a => a.id !== pendingDeleteAssignment.id))
    setPendingDeleteAssignment(null)
  }

  const sty = { width:'100%', background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:9, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const, boxSizing:'border-box' as const, appearance:'none' as const }

  if (loading) return <div style={{ padding:'40px', textAlign:'center', color:t.textMuted, fontSize:13 }}>Loading...</div>

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:20 }}>

      {/* ── Check-in Schedules section ── */}
      <div>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
          <div>
            <div style={{ fontSize:14, fontWeight:800 }}>✅ Check-in Schedule</div>
            <div style={{ fontSize:12, color:t.textMuted, marginTop:2 }}>Recurring check-in forms sent on a schedule</div>
          </div>
          {checkinForms.length > 0 && (
            <button onClick={()=>setShowSchedule(true)}
              style={{ background:'linear-gradient(135deg,${t.purple},${alpha(t.purple, 80)})', border:'none', borderRadius:9, padding:'7px 14px', fontSize:12, fontWeight:700, color:'#fff', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
              + Schedule Check-in
            </button>
          )}
        </div>

        {checkinForms.length === 0 && (
          <div style={{ background:t.surfaceUp, border:'1px solid '+t.border, borderRadius:12, padding:'14px 16px', fontSize:12, color:t.textMuted }}>
            No check-in forms yet. Go to <span onClick={()=>router.push('/dashboard/coach/onboarding')} style={{ color:t.teal, cursor:'pointer', textDecoration:'underline' }}>Form Builder</span> → create a form → toggle "Check-in Form" on.
          </div>
        )}

        {schedules.length > 0 && (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {schedules.map((s: any) => (
              <div key={s.id} style={{ background:s.active ? t.purpleDim : t.surfaceUp, border:'1px solid '+(s.active ? alpha(t.purple, 25) : t.border), borderRadius:12, padding:'12px 16px', display:'flex', alignItems:'center', gap:12 }}>
                <div style={{ fontSize:20 }}>📅</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13, fontWeight:700 }}>{s.form?.title}</div>
                  <div style={{ fontSize:11, color:t.textMuted, marginTop:2, textTransform:'capitalize' }}>{s.frequency} · {s.active ? 'Active' : 'Paused'}</div>
                  {s.note && <div style={{ fontSize:11, color:t.textDim, marginTop:2, fontStyle:'italic' }}>"{s.note}"</div>}
                </div>
                <button onClick={()=>setPendingDeleteSchedule({ id: s.id, title: s.form?.title || 'this check-in' })} style={{ background:t.redDim, border:'1px solid '+alpha(t.red, 19), borderRadius:7, padding:'5px 8px', fontSize:11, color:t.red, cursor:'pointer' }}>✕</button>
              </div>
            ))}
          </div>
        )}

        {/* Schedule modal */}
        {showSchedule && (
          <div onClick={()=>setShowSchedule(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, width:'100%', maxWidth:420, padding:28 }}>
              <div style={{ fontSize:16, fontWeight:800, marginBottom:4 }}>📅 Schedule Check-in</div>
              <div style={{ fontSize:13, color:t.textMuted, marginBottom:20 }}>Client will be prompted on this schedule. A new form assignment is created each cycle.</div>
              <div style={{ marginBottom:14 }}>
                <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.08em', display:'block', marginBottom:6 }}>Check-in Form *</label>
                <select value={schedFormId} onChange={e=>setSchedFormId(e.target.value)} style={sty}>
                  <option value="">Select a check-in form...</option>
                  {checkinForms.map((f: any) => <option key={f.id} value={f.id}>{f.title}</option>)}
                </select>
              </div>
              <div style={{ marginBottom:14 }}>
                <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.08em', display:'block', marginBottom:6 }}>Frequency</label>
                <select value={schedFreq} onChange={e=>setSchedFreq(e.target.value)} style={sty}>
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Bi-weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              <div style={{ marginBottom:20 }}>
                <label style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.08em', display:'block', marginBottom:6 }}>Note (optional)</label>
                <input value={schedNote} onChange={e=>setSchedNote(e.target.value)} placeholder="e.g. Please fill this out every Monday morning" style={sty} />
              </div>
              <div style={{ display:'flex', gap:10 }}>
                <button onClick={()=>setShowSchedule(false)} style={{ flex:1, background:'transparent', border:'1px solid '+t.border, borderRadius:11, padding:'11px', fontSize:13, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>Cancel</button>
                <button onClick={saveSchedule} disabled={!schedFormId||scheduling} style={{ flex:2, background:'linear-gradient(135deg,${t.purple},${alpha(t.purple, 80)})', border:'none', borderRadius:11, padding:'11px', fontSize:13, fontWeight:800, color:'#fff', cursor:!schedFormId||scheduling?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:!schedFormId||scheduling?.5:1 }}>
                  {scheduling ? 'Saving...' : '📅 Save Schedule'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── One-off form assignments ── */}
      <div>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
          <div style={{ fontSize:14, fontWeight:800 }}>📝 Sent Forms ({assignments.length})</div>
          <button onClick={onAssign} style={{ background:'linear-gradient(135deg,${t.purple},${alpha(t.purple, 80)})', border:'none', borderRadius:9, padding:'7px 14px', fontSize:12, fontWeight:700, color:'#fff', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>+ Send Form</button>
        </div>

        {assignments.length === 0 ? (
          <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'40px', textAlign:'center' }}>
            <div style={{ fontSize:32, marginBottom:10 }}>📝</div>
            <div style={{ fontSize:14, fontWeight:700, marginBottom:6 }}>No forms sent yet</div>
            <div style={{ fontSize:12, color:t.textMuted }}>Send a one-off form — intake, waiver, survey, whatever you need.</div>
          </div>
        ) : assignments.map((a: any) => (
          <div key={a.id} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:12, padding:'14px 16px', marginBottom:8, display:'flex', alignItems:'center', gap:12 }}>
            <div style={{ width:38, height:38, borderRadius:10, background:a.status==='completed'?t.greenDim:t.purpleDim, border:'1px solid '+(a.status==='completed'?t.green:t.purple)+'40', display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, flexShrink:0 }}>
              {a.status==='completed' ? '✅' : (a.form?.form_type === 'check_in' || a.form?.is_checkin_type) ? '📋' : '📝'}
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:13, fontWeight:700 }}>{a.form?.title}</div>
              <div style={{ fontSize:11, color:t.textMuted }}>
                Sent {new Date(a.assigned_at).toLocaleDateString()} · {a.status==='completed' ? <span style={{ color:t.green }}>Completed {new Date(a.completed_at).toLocaleDateString()}</span> : <span style={{ color:t.orange }}>Pending</span>}
              </div>
              {a.note && <div style={{ fontSize:11, color:t.textDim, fontStyle:'italic' }}>"{a.note}"</div>}
            </div>
            <button onClick={()=>setPendingDeleteAssignment({ id: a.id, title: a.form?.title || 'this assignment' })} style={{ background:t.redDim, border:'1px solid '+alpha(t.red, 19), borderRadius:7, padding:'5px 8px', fontSize:11, color:t.red, cursor:'pointer' }}>✕</button>
          </div>
        ))}
      </div>

      {/* Delete check-in schedule confirm. Stops future automated check-ins. */}
      {pendingDeleteSchedule && (
        <>
          <div onClick={()=>{ if (!deletingSchedule) setPendingDeleteSchedule(null) }}
            style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:200,backdropFilter:'blur(4px)'}}/>
          <div style={{position:'fixed',bottom:0,left:'50%',transform:'translateX(-50%)',width:'100%',maxWidth:440,background:t.surface,borderTop:'1px solid '+t.border,borderRadius:'20px 20px 0 0',zIndex:201,fontFamily:"'DM Sans',sans-serif",padding:'24px 20px 32px'}}>
            <div style={{width:36,height:4,borderRadius:2,background:t.border,margin:'0 auto 18px'}}/>
            <div style={{fontSize:17,fontWeight:800,color:t.text,marginBottom:8}}>Remove this check-in schedule?</div>
            <div style={{fontSize:13,color:t.textMuted,marginBottom:18,lineHeight:1.5}}>
              <strong style={{color:t.text}}>{pendingDeleteSchedule.title}</strong> will stop being sent automatically. Past submissions stay in the client&apos;s history.
            </div>
            <div style={{display:'flex',gap:10,justifyContent:'flex-end'}}>
              <button onClick={()=>setPendingDeleteSchedule(null)} disabled={deletingSchedule}
                style={{background:'transparent',border:'1px solid '+t.border,borderRadius:10,padding:'10px 18px',fontSize:13,fontWeight:700,color:t.textDim,cursor:deletingSchedule?'not-allowed':'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                Cancel
              </button>
              <button onClick={confirmDeleteSchedule} disabled={deletingSchedule}
                style={{background:deletingSchedule?t.surfaceHigh:'linear-gradient(135deg,'+t.red+','+t.red+'cc)',border:'none',borderRadius:10,padding:'10px 20px',fontSize:13,fontWeight:800,color:deletingSchedule?t.textMuted:'#fff',cursor:deletingSchedule?'not-allowed':'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                {deletingSchedule ? 'Removing...' : 'Remove schedule'}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Delete form assignment confirm. */}
      {pendingDeleteAssignment && (
        <>
          <div onClick={()=>{ if (!deletingAssignment) setPendingDeleteAssignment(null) }}
            style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:200,backdropFilter:'blur(4px)'}}/>
          <div style={{position:'fixed',bottom:0,left:'50%',transform:'translateX(-50%)',width:'100%',maxWidth:440,background:t.surface,borderTop:'1px solid '+t.border,borderRadius:'20px 20px 0 0',zIndex:201,fontFamily:"'DM Sans',sans-serif",padding:'24px 20px 32px'}}>
            <div style={{width:36,height:4,borderRadius:2,background:t.border,margin:'0 auto 18px'}}/>
            <div style={{fontSize:17,fontWeight:800,color:t.text,marginBottom:8}}>Remove this form assignment?</div>
            <div style={{fontSize:13,color:t.textMuted,marginBottom:18,lineHeight:1.5}}>
              <strong style={{color:t.text}}>{pendingDeleteAssignment.title}</strong> will be removed. If the client already completed it, their submission goes with it.
            </div>
            <div style={{display:'flex',gap:10,justifyContent:'flex-end'}}>
              <button onClick={()=>setPendingDeleteAssignment(null)} disabled={deletingAssignment}
                style={{background:'transparent',border:'1px solid '+t.border,borderRadius:10,padding:'10px 18px',fontSize:13,fontWeight:700,color:t.textDim,cursor:deletingAssignment?'not-allowed':'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                Cancel
              </button>
              <button onClick={confirmDeleteAssignment} disabled={deletingAssignment}
                style={{background:deletingAssignment?t.surfaceHigh:'linear-gradient(135deg,'+t.red+','+t.red+'cc)',border:'none',borderRadius:10,padding:'10px 20px',fontSize:13,fontWeight:800,color:deletingAssignment?t.textMuted:'#fff',cursor:deletingAssignment?'not-allowed':'pointer',fontFamily:"'DM Sans',sans-serif"}}>
                {deletingAssignment ? 'Removing...' : 'Remove assignment'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}


// ── MiniThread: embedded in client profile ────────────────────────────────
function MiniThread({ coachId: coachIdProp, client }: { coachId: string | null; client: any }) {
  const supabase  = createClient()
  const [coachId, setCoachId] = useState<string | null>(coachIdProp)
  const [thread,  setThread]  = useState<any[]>([])
  const [draft,   setDraft]   = useState('')
  const [sending, setSending] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef  = useRef<HTMLTextAreaElement>(null)
  const profileId = client.profile?.id || client.profile_id

  // Resolve coachId from auth if prop hasn't arrived yet
  useEffect(() => {
    if (coachIdProp) { setCoachId(coachIdProp); return }
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) setCoachId(user.id)
    })
  }, [coachIdProp])

  const colors = {
    bg:"#080810", surface:"#0f0f1a", surfaceUp:"#161624", surfaceHigh:"#1d1d2e", border:"#252538",
    teal:"#00c9b1", tealDim:"#00c9b115", text:"#eeeef8", textMuted:"#5a5a78",
  }

  useEffect(() => {
    if (!profileId || !coachId) return
    const load = async () => {
      const { data } = await supabase
        .from('messages')
        .select('*')
        .or(`and(sender_id.eq.${coachId},recipient_id.eq.${profileId}),and(sender_id.eq.${profileId},recipient_id.eq.${coachId})`)
        .order('created_at', { ascending: true })
      setThread(data || [])
      // Mark incoming as read
      await supabase.from('messages').update({ read: true })
        .eq('sender_id', profileId).eq('recipient_id', coachId).eq('read', false)
    }
    load()
  }, [profileId, coachId])

  // Realtime
  useEffect(() => {
    if (!profileId || !coachId) return
    const channel = supabase.channel('mini-thread-' + profileId)
      .on('postgres_changes', { event:'INSERT', schema:'public', table:'messages', filter:`recipient_id=eq.${coachId}` }, (payload) => {
        const msg = payload.new as any
        if (msg.sender_id === profileId) {
          setThread(prev => [...prev, msg])
          supabase.from('messages').update({ read:true }).eq('id', msg.id)
        }
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [profileId, coachId])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior:'smooth' }) }, [thread])

  const send = async () => {
    if (!draft.trim() || !profileId) return
    setSending(true)
    const { data } = await supabase.from('messages')
      .insert({ sender_id: coachId, recipient_id: profileId, body: draft.trim(), read: false })
      .select().single()
    if (data) setThread(prev => [...prev, data])
    setDraft('')
    setSending(false)
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const handleKey = (e: React.KeyboardEvent) => {
    // Enter does NOT send — use the send button only
  }

  const c = colors
  return (
    <div style={{ background:c.surface, border:'1px solid '+c.border, borderRadius:16, overflow:'hidden', display:'flex', flexDirection:'column', height:500 }}>
      {/* Header */}
      <div style={{ padding:'14px 18px', borderBottom:'1px solid '+c.border, display:'flex', alignItems:'center', justifyContent:'space-between' }}>
        <div style={{ fontSize:13, fontWeight:800 }}>💬 Messages</div>
        <a href={`/dashboard/coach/messages?client=${client.id}`}
          style={{ fontSize:11, fontWeight:700, color:c.teal, textDecoration:'none' }}>
          Open full view →
        </a>
      </div>

      {/* Thread */}
      <div style={{ flex:1, overflowY:'auto', padding:'16px 18px', display:'flex', flexDirection:'column', gap:8 }}>
        {thread.length === 0 && (
          <div style={{ textAlign:'center', marginTop:40, color:c.textMuted, fontSize:13 }}>No messages yet. Send the first one!</div>
        )}
        {thread.map((msg, i) => {
          const isMe = msg.sender_id === coachId
          return (
            <div key={msg.id || i} style={{ display:'flex', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
              <div style={{
                maxWidth:'72%', background: isMe ? c.teal : c.surfaceHigh, color: isMe ? '#000' : c.text,
                borderRadius: isMe ? '14px 14px 3px 14px' : '14px 14px 14px 3px',
                padding:'9px 13px', fontSize:13, fontWeight:500, wordBreak:'break-word', lineHeight:1.5,
              }}>
                {msg.body}
                <div style={{ fontSize:10, marginTop:3, opacity:0.6, textAlign: isMe ? 'right' : 'left' }}>
                  {new Date(msg.created_at).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}
                  {isMe && <span style={{ marginLeft:4 }}>{msg.read ? ' ✓✓' : ' ✓'}</span>}
                </div>
              </div>
            </div>
          )
        })}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div style={{ borderTop:'1px solid '+c.border, padding:'12px 16px', display:'flex', gap:8, alignItems:'flex-end' }}>
        <textarea ref={inputRef}
          value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={handleKey}
          placeholder={'Message '+(client.profile?.full_name?.split(' ')[0] || 'client')+'...'}
          rows={1}
          style={{ flex:1, background:c.surfaceUp, border:'1px solid '+c.border, borderRadius:10, padding:'9px 12px', fontSize:13, color:c.text, outline:'none', fontFamily:"'DM Sans',sans-serif", resize:'none', lineHeight:1.5, maxHeight:100, overflowY:'auto' }}
          onInput={e=>{ const el=e.currentTarget; el.style.height='auto'; el.style.height=Math.min(el.scrollHeight,100)+'px' }}
        />
        <button onClick={send} disabled={!draft.trim()||sending}
          style={{ background:c.teal, border:'none', borderRadius:9, width:36, height:36, display:'flex', alignItems:'center', justifyContent:'center', cursor:!draft.trim()||sending?'not-allowed':'pointer', opacity:!draft.trim()||sending?0.4:1, flexShrink:0 }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
        </button>
      </div>
    </div>
  )
}

// ── ProgramTab ────────────────────────────────────────────────────────────
function ProgramTab({ clientId, coachId, program, workouts, supabase, router, t, onProgramChange, onScheduled }: any) {
  const [clientPrograms, setClientPrograms] = useState<any[]>([])
  const [templates, setTemplates] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [editingId, setEditingId] = useState<string|null>(null)
  const [editName, setEditName] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<string|null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showAssign, setShowAssign] = useState(false)
  const [assignId, setAssignId] = useState('')
  const [assigning, setAssigning] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  // F2a Phase 1: AI Program Builder. Form + result, no save-to-DB yet.
  const [showAiBuilder, setShowAiBuilder] = useState(false)
  const [aiForm, setAiForm] = useState({ duration_weeks: 8, days_per_week: 3, focus: 'hypertrophy', sport: '', special_constraints: '' })
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiResult, setAiResult] = useState<any>(null)
  // F2a Phase 2: save the proposal as a real program
  const [aiSaving, setAiSaving] = useState(false)
  const [aiSaveError, setAiSaveError] = useState<string | null>(null)
  const [aiSaveResult, setAiSaveResult] = useState<any>(null)
  // Start date + scheduling
  const [startDates, setStartDates] = useState<Record<string,string>>({})
  const [scheduling, setScheduling] = useState<string|null>(null)
  const [scheduleMode, setScheduleMode] = useState<Record<string,'add'|'replace'>>({})
  const [scheduleDone, setScheduleDone] = useState<string|null>(null)

  const load = async () => {
    const { data: clientProgs } = await supabase.from('programs')
      .select('id, name, goal, duration_weeks, difficulty, status, created_at, active, start_date')
      .eq('client_id', clientId).eq('is_template', false)
      .order('created_at', { ascending: false })
    setClientPrograms(clientProgs || [])
    // Pre-fill start dates
    const dates: Record<string,string> = {}
    for (const p of (clientProgs || [])) {
      if (p.start_date) dates[p.id] = p.start_date
    }
    setStartDates(dates)
    const { data: tmpl } = await supabase.from('programs')
      .select('id, name, goal, duration_weeks')
      .eq('coach_id', coachId).eq('is_template', true)
      .order('name')
    setTemplates(tmpl || [])
    setLoading(false)
  }

  useEffect(() => { load() }, [clientId])

  const saveRename = async (id: string) => {
    if (!editName.trim()) return
    setEditSaving(true)
    const { error } = await supabase.from('programs').update({ name: editName.trim() }).eq('id', id)
    if (error) { setEditSaving(false); alert('Could not rename program: ' + error.message); return }
    setClientPrograms(prev => prev.map(p => p.id === id ? { ...p, name: editName.trim() } : p))
    if (program?.id === id) onProgramChange({ ...program, name: editName.trim() })
    setEditingId(null)
    setEditSaving(false)
  }

  const saveStartDate = async (id: string, date: string) => {
    const { error } = await supabase.from('programs').update({ start_date: date || null }).eq('id', id)
    if (error) { alert('Could not save start date: ' + error.message); return }
    setClientPrograms(prev => prev.map(p => p.id === id ? { ...p, start_date: date } : p))
  }

  const scheduleProgram = async (progId: string) => {
    const startDate = startDates[progId]
    if (!startDate) return
    setScheduling(progId)
    const mode = scheduleMode[progId] || 'add'

    try {
    // Fetch blocks for this program — join exercises so exercise_name populates
    const { data: blocks } = await supabase.from('workout_blocks')
      .select('*, block_exercises(*, exercise:exercises(name, muscles))')
      .eq('program_id', progId)
      .order('week_number').order('order_index')
      .throwOnError()

    const { data: { user } } = await supabase.auth.getUser()

    // Delete old assigned sessions if replace mode
    if (mode === 'replace') {
      const { data: oldSessions } = await supabase.from('workout_sessions').select('id')
        .eq('program_id', progId).eq('status', 'assigned')
        .throwOnError()
      for (const sess of (oldSessions || [])) {
        await supabase.from('session_exercises').delete().eq('session_id', sess.id).throwOnError()
      }
      await supabase.from('workout_sessions').delete().eq('program_id', progId).eq('status', 'assigned').throwOnError()
    }

    // Calculate week start (Monday of the start date's week)
    const start = new Date(startDate + 'T12:00:00')
    const dayOfWeek = start.getDay()
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
    const weekStart = new Date(start)
    weekStart.setDate(weekStart.getDate() + diffToMonday)

    const DAY_OFFSETS: Record<string,number> = { Mon:0, Tue:1, Wed:2, Thu:3, Fri:4, Sat:5, Sun:6 }
    const sessionsToInsert: any[] = []

    for (const block of (blocks || [])) {
      if (!block.day_of_week || !(block.day_of_week in DAY_OFFSETS)) {
        // Fall back to same day pattern as week 1 block at same order_index
        const week1Block = (blocks || []).find((b:any) => b.week_number === 1 && b.order_index === block.order_index)
        if (!week1Block?.day_of_week || !(week1Block.day_of_week in DAY_OFFSETS)) continue
        block.day_of_week = week1Block.day_of_week
      }
      const weekOffset = (block.week_number - 1) * 7
      const dayOffset = DAY_OFFSETS[block.day_of_week]
      const sessionDate = new Date(weekStart)
      sessionDate.setDate(sessionDate.getDate() + weekOffset + dayOffset)
      sessionsToInsert.push({
        client_id: clientId,
        program_id: progId,
        block_id: block.id,
        coach_id: user?.id,
        title: block.day_label || block.name,
        scheduled_date: localDateStr(sessionDate),
        date: localDateStr(sessionDate),
        status: 'assigned',
        week_number: block.week_number,
        day_label: block.day_of_week,
      })
    }

    if (sessionsToInsert.length > 0) {
      const { data: insertedSessions } = await supabase.from('workout_sessions').insert(sessionsToInsert).select().throwOnError()
      // Populate session_exercises from each block
      for (const session of (insertedSessions || [])) {
        const block = (blocks || []).find((b:any) => b.id === session.block_id)
        const exes = (block?.block_exercises || []).sort((a:any,b:any) => a.order_index - b.order_index)
        if (exes.length === 0) continue
        await supabase.from('session_exercises').insert(
          exes.map((ex:any) => ({
            session_id: session.id,
            exercise_id: ex.exercise_id || null,
            exercise_name: ex.is_open_slot ? '' : (ex.exercise?.name || ''),
            sets_prescribed: ex.sets || 3,
            reps_prescribed: ex.reps || '',
            weight_prescribed: ex.target_weight || '',
            rest_seconds: ex.rest_seconds || null,
            notes_coach: ex.notes || null,
            order_index: ex.order_index,
            exercise_role: ex.exercise_role || 'main',
            tracking_type: ex.tracking_type || 'reps',
            duration_seconds: ex.duration_seconds || null,
            is_open_slot: ex.is_open_slot || false,
            slot_constraint: ex.slot_constraint || null,
            slot_filter_type: ex.slot_filter_type || null,
            slot_filter_value: ex.slot_filter_value || null,
          }))
        ).throwOnError()
      }
      // Save the start date on the program
      await saveStartDate(progId, startDate)
    }

    setScheduling(null)
    setScheduleDone(progId)
    setTimeout(() => setScheduleDone(null), 3000)
    onScheduled?.()
    } catch (err: any) {
      console.error('scheduleProgram failed:', err)
      setScheduling(null)
      alert('Could not schedule program: ' + (err?.message || 'Unknown error'))
    }
  }

  const deleteProgram = async (id: string) => {
    setDeleting(true)
    try {
      // Only delete sessions that haven't been started. Logged sessions
      // (in_progress / completed) are preserved as historical records;
      // FK SET NULL on workout_sessions.program_id makes them orphans
      // that still appear in the client's history.
      await supabase.from('workout_sessions').delete()
        .eq('program_id', id).eq('status', 'assigned').throwOnError()
      // workout_blocks → block_exercises cascades via FK; just drop the blocks
      await supabase.from('workout_blocks').delete().eq('program_id', id).throwOnError()
      // Program goes; surviving (logged) sessions get program_id = NULL via FK
      await supabase.from('programs').delete().eq('id', id).throwOnError()
      setClientPrograms(prev => prev.filter(p => p.id !== id))
      if (program?.id === id) onProgramChange(null)
      setDeleteConfirm(null)
    } catch (err: any) {
      console.error('deleteProgram failed:', err)
      alert('Could not delete program: ' + (err?.message || 'Unknown error'))
    } finally {
      setDeleting(false)
    }
  }

  const assignProgram = async () => {
    if (!assignId) return
    setAssigning(true)
    try {
      await supabase.from('programs').update({ client_id: null }).eq('client_id', clientId).neq('id', assignId).throwOnError()
      await supabase.from('programs').update({ client_id: clientId }).eq('id', assignId).throwOnError()
      const { data: newProg } = await supabase.from('programs').select('*').eq('id', assignId).single().throwOnError()
      onProgramChange(newProg)
      await load()
      setShowAssign(false)
      setAssignId('')
    } catch (err: any) {
      console.error('assignProgram failed:', err)
      alert('Could not assign program: ' + (err?.message || 'Unknown error'))
    } finally {
      setAssigning(false)
    }
  }

  const createFromTemplate = async () => {
    if (!newName.trim()) return
    setCreating(true)
    try {
      const srcId = assignId
      const { data: newProg } = await supabase.from('programs').insert({
        coach_id: coachId, client_id: clientId,
        name: newName.trim(), is_template: false, status: 'active',
      }).select().single().throwOnError()
      if (newProg && srcId) {
        const { data: srcBlocks } = await supabase.from('workout_blocks')
          .select('*, block_exercises(*)')
          .eq('program_id', srcId)
          .throwOnError()
        for (const b of (srcBlocks || [])) {
          const { data: nb } = await supabase.from('workout_blocks').insert({
            program_id: newProg.id, name: b.name, day_label: b.day_label,
            week_number: b.week_number, order_index: b.order_index,
            day_of_week: b.day_of_week, group_types: b.group_types || {},
          }).select().single().throwOnError()
          if (nb) {
            for (const ex of (b.block_exercises || [])) {
              await supabase.from('block_exercises').insert({
                block_id: nb.id, exercise_id: ex.exercise_id,
                sets: ex.sets, reps: ex.reps, target_weight: ex.target_weight,
                rest_seconds: ex.rest_seconds, rpe: ex.rpe, notes: ex.notes,
                order_index: ex.order_index, exercise_role: ex.exercise_role,
              }).throwOnError()
            }
          }
        }
      }
      if (newProg) onProgramChange(newProg)
      await load()
      setShowCreate(false)
      setNewName('')
      setAssignId('')
    } catch (err: any) {
      console.error('createFromTemplate failed:', err)
      alert('Could not create program: ' + (err?.message || 'Unknown error'))
    } finally {
      setCreating(false)
    }
  }

  if (loading) return <div style={{ color:t.textMuted, fontSize:13, padding:20 }}>Loading programs...</div>

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

      {/* Header actions */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
        <div>
          <div style={{ fontSize:15, fontWeight:800 }}>Programs</div>
          <div style={{ fontSize:12, color:t.textMuted, marginTop:2 }}>
            {clientPrograms.length} program{clientPrograms.length !== 1 ? 's' : ''} for this client
          </div>
        </div>
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' as const }}>
          <button onClick={()=>{ setShowAssign(true); setShowCreate(false); setShowAiBuilder(false) }}
            style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 25), borderRadius:9, padding:'7px 14px', fontSize:12, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
            + Assign Template
          </button>
          <button onClick={()=>{ setShowCreate(true); setShowAssign(false); setShowAiBuilder(false) }}
            style={{ background:'linear-gradient(135deg,'+t.orange+','+t.orange+'cc)', border:'none', borderRadius:9, padding:'7px 14px', fontSize:12, fontWeight:800, color:'#000', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
            + New Program
          </button>
          <button onClick={()=>{ setShowAiBuilder(v => !v); setShowAssign(false); setShowCreate(false) }}
            style={{ background: showAiBuilder ? t.surfaceHigh : 'linear-gradient(135deg,'+t.purple+','+alpha(t.purple, 80)+')', border:'none', borderRadius:9, padding:'7px 14px', fontSize:12, fontWeight:800, color: showAiBuilder ? t.textMuted : '#fff', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
            {showAiBuilder ? 'Cancel' : '✨ AI Build'}
          </button>
        </div>
      </div>

      {/* F2a Phase 1: AI Program Builder panel. Form + result. No save-to-DB yet —
          coach reviews the proposal as a brainstorming/reference doc. Phase 2
          will materialize selected proposal into programs/blocks/exercises. */}
      {showAiBuilder && (
        <div style={{ background:t.surface, border:'1px solid '+alpha(t.purple, 25), borderRadius:14, padding:18, display:'flex', flexDirection:'column', gap:14 }}>
          <div>
            <div style={{ fontSize:13, fontWeight:800 }}>✨ AI Program Builder</div>
            <div style={{ fontSize:12, color:t.textMuted, marginTop:2 }}>
              Pulls intake (injuries, equipment, experience, goals) + recent PRs. Sonnet 4 builds a periodized block.
              Phase 1 shows the proposal — it does not save to programs yet.
            </div>
          </div>

          {/* Form — duration + days + focus on one row */}
          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(150px, 1fr))', gap:10 }}>
            <div>
              <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Duration</div>
              <select value={aiForm.duration_weeks} onChange={e=>setAiForm(f=>({ ...f, duration_weeks: Number(e.target.value) }))}
                style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const, appearance:'none' as const, boxSizing:'border-box' as const }}>
                <option value={4}>4 weeks</option>
                <option value={8}>8 weeks</option>
                <option value={12}>12 weeks</option>
              </select>
            </div>
            <div>
              <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Days / week</div>
              <select value={aiForm.days_per_week} onChange={e=>setAiForm(f=>({ ...f, days_per_week: Number(e.target.value) }))}
                style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const, appearance:'none' as const, boxSizing:'border-box' as const }}>
                {[2,3,4,5,6].map(n => <option key={n} value={n}>{n} days</option>)}
              </select>
            </div>
            <div>
              <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Focus</div>
              <select value={aiForm.focus} onChange={e=>setAiForm(f=>({ ...f, focus: e.target.value }))}
                style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const, appearance:'none' as const, boxSizing:'border-box' as const }}>
                <option value="strength">Strength</option>
                <option value="hypertrophy">Hypertrophy</option>
                <option value="fat_loss">Fat loss</option>
                <option value="recomp">Recomp</option>
                <option value="endurance">Endurance</option>
                <option value="general_fitness">General fitness</option>
                <option value="mobility">Mobility</option>
                <option value="sport_specific">Sport-specific</option>
              </select>
            </div>
            {aiForm.focus === 'sport_specific' && (
              <div>
                <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Sport</div>
                <input value={aiForm.sport} onChange={e=>setAiForm(f=>({ ...f, sport: e.target.value }))} placeholder="e.g. powerlifting"
                  style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", boxSizing:'border-box' as const }} />
              </div>
            )}
          </div>

          <div>
            <div style={{ fontSize:10, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Special constraints (optional)</div>
            <input value={aiForm.special_constraints} onChange={e=>setAiForm(f=>({ ...f, special_constraints: e.target.value }))} placeholder="e.g. avoid overhead pressing for first 4 weeks; loves trap bar deadlifts"
              style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", boxSizing:'border-box' as const }} />
          </div>

          <button
            onClick={async () => {
              setAiLoading(true); setAiError(null); setAiResult(null)
              try {
                const res = await fetch('/api/ai-program/build', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ clientId, ...aiForm }),
                })
                const data = await res.json()
                if (!res.ok) {
                  setAiError(data?.error || 'Could not generate program')
                  setAiLoading(false); return
                }
                setAiResult(data)
              } catch (e: any) {
                setAiError(e?.message || 'Network error')
              }
              setAiLoading(false)
            }}
            disabled={aiLoading || (aiForm.focus === 'sport_specific' && !aiForm.sport.trim())}
            style={{ background: aiLoading ? t.surfaceHigh : 'linear-gradient(135deg,'+t.purple+','+alpha(t.purple, 80)+')', border:'none', borderRadius:9, padding:'10px 18px', fontSize:13, fontWeight:800, color: aiLoading ? t.textMuted : '#fff', cursor: aiLoading ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif", alignSelf:'flex-start' }}>
            {aiLoading ? 'Generating program… (15-40s)' : aiResult ? '🔄 Regenerate' : '✨ Generate Program'}
          </button>

          {aiError && (
            <div style={{ padding:'10px 12px', background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, fontSize:12, color:t.red }}>
              {aiError}
            </div>
          )}

          {aiResult && (
            <div style={{ display:'flex', flexDirection:'column', gap:14, marginTop:6 }}>
              {/* Header */}
              <div style={{ background:t.surfaceHigh, borderRadius:10, padding:'12px 14px' }}>
                <div style={{ fontSize:14, fontWeight:800, marginBottom:4 }}>{aiResult.name || 'Program proposal'}</div>
                {aiResult.weekly_split && <div style={{ fontSize:12, color:t.textMuted }}>{aiResult.weekly_split}</div>}
              </div>

              {/* Rationale */}
              {aiResult.rationale && (
                <div>
                  <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>Rationale</div>
                  <div style={{ fontSize:12, color:t.text, lineHeight:1.6, whiteSpace:'pre-wrap' as const }}>{aiResult.rationale}</div>
                </div>
              )}

              {/* Weeks → days → exercises */}
              {Array.isArray(aiResult.weeks) && aiResult.weeks.map((w: any) => (
                <div key={w.week} style={{ background:alpha(t.purple, 6), border:'1px solid '+alpha(t.purple, 19), borderRadius:10, padding:'12px 14px' }}>
                  <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8, flexWrap:'wrap' as const }}>
                    <span style={{ fontSize:13, fontWeight:800, color:t.purple }}>Week {w.week}</span>
                    {w.phase && <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:6, background:t.surfaceHigh, color:t.textDim, textTransform:'capitalize' as const }}>{w.phase}</span>}
                    {w.deload && <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:6, background:t.orangeDim, color:t.orange }}>DELOAD</span>}
                    {w.focus && <span style={{ fontSize:11, color:t.textMuted }}>· {w.focus}</span>}
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                    {Array.isArray(w.days) && w.days.map((d: any, di: number) => (
                      <div key={di} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:8, padding:'10px 12px' }}>
                        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:6, flexWrap:'wrap' as const, gap:6 }}>
                          <div>
                            <span style={{ fontSize:12, fontWeight:800 }}>{d.day || `Day ${di+1}`}</span>
                            {d.label && <span style={{ fontSize:11, color:t.textMuted }}> · {d.label}</span>}
                          </div>
                          {d.estimated_minutes && <span style={{ fontSize:10, color:t.textMuted }}>~{d.estimated_minutes} min</span>}
                        </div>
                        {Array.isArray(d.exercises) && d.exercises.length > 0 && (
                          <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                            {d.exercises.map((ex: any, ei: number) => (
                              <div key={ei} style={{ display:'flex', flexDirection:'column', gap:2, padding:'6px 0', borderTop: ei === 0 ? 'none' : '1px dashed '+t.border }}>
                                <div style={{ display:'flex', alignItems:'baseline', gap:6, flexWrap:'wrap' as const }}>
                                  <span style={{ fontSize:12, fontWeight:700 }}>{ex.name}</span>
                                  {ex.category && <span style={{ fontSize:9, fontWeight:700, padding:'1px 5px', borderRadius:4, background:t.surfaceHigh, color:t.textMuted, textTransform:'uppercase' as const }}>{ex.category}</span>}
                                </div>
                                <div style={{ fontSize:11, color:t.textDim }}>
                                  {ex.sets}×{ex.reps}
                                  {ex.load_guidance ? ` · ${ex.load_guidance}` : ''}
                                  {ex.rest_seconds ? ` · ${ex.rest_seconds}s rest` : ''}
                                  {ex.tempo ? ` · tempo ${ex.tempo}` : ''}
                                </div>
                                {ex.rationale && <div style={{ fontSize:11, color:t.textMuted, fontStyle:'italic' as const }}>↳ {ex.rationale}</div>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              {/* Coach notes */}
              {aiResult.coach_notes && (
                <div style={{ background:alpha(t.teal, 8), border:'1px solid '+alpha(t.teal, 25), borderRadius:10, padding:'12px 14px' }}>
                  <div style={{ fontSize:10, fontWeight:800, color:t.teal, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6 }}>Coach notes for the block</div>
                  <div style={{ fontSize:12, color:t.text, lineHeight:1.6, whiteSpace:'pre-wrap' as const }}>{aiResult.coach_notes}</div>
                </div>
              )}

              {/* Phase 2: save the proposal as a real program */}
              {!aiSaveResult && (
                <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' as const, paddingTop:4 }}>
                  <button
                    onClick={async () => {
                      setAiSaving(true); setAiSaveError(null)
                      try {
                        const res = await fetch('/api/ai-program/save', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            clientId,
                            programName: aiResult?.name,
                            proposal: aiResult,
                            meta: aiResult?.meta,
                          }),
                        })
                        const data = await res.json()
                        if (!res.ok) {
                          setAiSaveError(data?.error || 'Could not save program')
                          setAiSaving(false); return
                        }
                        setAiSaveResult(data)
                        // Refresh program list so the new program shows up below
                        await load()
                      } catch (e: any) {
                        setAiSaveError(e?.message || 'Network error')
                      }
                      setAiSaving(false)
                    }}
                    disabled={aiSaving}
                    style={{ background: aiSaving ? t.surfaceHigh : 'linear-gradient(135deg,'+t.green+','+alpha(t.green, 80)+')', border:'none', borderRadius:9, padding:'10px 18px', fontSize:13, fontWeight:800, color: aiSaving ? t.textMuted : '#000', cursor: aiSaving ? 'default' : 'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                    {aiSaving ? 'Saving program…' : '💾 Save as Program'}
                  </button>
                  <span style={{ fontSize:11, color:t.textMuted, fontStyle:'italic' as const }}>
                    Materializes weeks/days/exercises into a real program for this client.
                  </span>
                </div>
              )}

              {aiSaveError && (
                <div style={{ padding:'10px 12px', background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:9, fontSize:12, color:t.red }}>
                  {aiSaveError}
                </div>
              )}

              {aiSaveResult && (
                <div style={{ background:alpha(t.green, 10), border:'1px solid '+alpha(t.green, 25), borderRadius:10, padding:'12px 14px', display:'flex', flexDirection:'column', gap:6 }}>
                  <div style={{ fontSize:13, fontWeight:800, color:t.green }}>
                    ✓ Program saved — "{aiSaveResult.program_name}"
                  </div>
                  <div style={{ fontSize:12, color:t.text }}>
                    Created <strong>{aiSaveResult.blocks_created}</strong> workout block{aiSaveResult.blocks_created === 1 ? '' : 's'} with <strong>{aiSaveResult.exercises_created}</strong> exercise{aiSaveResult.exercises_created === 1 ? '' : 's'}.
                  </div>
                  {aiSaveResult.warning && (
                    <div style={{ fontSize:12, color:t.orange, padding:'8px 10px', background:t.orangeDim, border:'1px solid '+alpha(t.orange, 25), borderRadius:8 }}>
                      ⚠ {aiSaveResult.warning}
                      {Array.isArray(aiSaveResult.unresolved_names) && aiSaveResult.unresolved_names.length > 0 && (
                        <div style={{ marginTop:4, fontSize:11, color:t.textDim }}>
                          {aiSaveResult.unresolved_names.slice(0, 6).join(' · ')}
                          {aiSaveResult.unresolved_names.length > 6 && ` · +${aiSaveResult.unresolved_names.length - 6} more`}
                        </div>
                      )}
                    </div>
                  )}
                  <div style={{ display:'flex', gap:8, marginTop:4 }}>
                    <button
                      onClick={() => {
                        // Reset for another build
                        setAiResult(null); setAiSaveResult(null); setAiSaveError(null)
                      }}
                      style={{ background:'transparent', border:'1px solid '+t.border, borderRadius:8, padding:'6px 12px', fontSize:11, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                      Build another
                    </button>
                    <button
                      onClick={() => {
                        // Collapse the AI panel — coach can find program in list below
                        setAiResult(null); setAiSaveResult(null); setShowAiBuilder(false)
                      }}
                      style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 25), borderRadius:8, padding:'6px 12px', fontSize:11, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                      Done — close builder
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Assign template panel */}
      {showAssign && (
        <div style={{ background:t.surface, border:'1px solid '+alpha(t.teal, 25), borderRadius:14, padding:18 }}>
          <div style={{ fontSize:13, fontWeight:700, marginBottom:6 }}>Assign a template to this client</div>
          <div style={{ fontSize:12, color:t.textMuted, marginBottom:12 }}>Creates a copy of the template for this client. Changes won't affect the original.</div>
          <select value={assignId} onChange={e=>setAssignId(e.target.value)}
            style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const, marginBottom:10 }}>
            <option value="">— Choose a template —</option>
            {templates.map(p => <option key={p.id} value={p.id}>📐 {p.name}{p.goal ? ' · '+p.goal : ''}</option>)}
            {templates.length === 0 && <option disabled>No templates yet — create one in Programs</option>}
          </select>
          <div style={{ display:'flex', gap:8 }}>
            <button onClick={()=>setShowAssign(false)}
              style={{ flex:1, background:'transparent', border:'1px solid '+t.border, borderRadius:9, padding:'9px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
              Cancel
            </button>
            <button onClick={assignProgram} disabled={!assignId || assigning}
              style={{ flex:2, background:`linear-gradient(135deg,${t.teal},${alpha(t.teal, 80)})`, border:'none', borderRadius:9, padding:'9px', fontSize:12, fontWeight:800, color:'#000', cursor:!assignId||assigning?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:!assignId||assigning?0.5:1 }}>
              {assigning ? 'Assigning...' : '✓ Assign Template'}
            </button>
          </div>
        </div>
      )}

      {/* Create new program panel */}
      {showCreate && (
        <div style={{ background:t.surface, border:'1px solid '+alpha(t.orange, 25), borderRadius:14, padding:18 }}>
          <div style={{ fontSize:13, fontWeight:700, marginBottom:10 }}>Create new program for this client</div>
          <div style={{ marginBottom:10 }}>
            <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Program Name *</div>
            <input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="e.g. Phase 1 — Strength Foundation"
              style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const, boxSizing:'border-box' as const }} />
          </div>
          <div style={{ marginBottom:12 }}>
            <div style={{ fontSize:11, fontWeight:700, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:5 }}>Start from template (optional)</div>
            <select value={assignId} onChange={e=>setAssignId(e.target.value)}
              style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:9, padding:'10px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const }}>
              <option value="">— Start blank —</option>
              {templates.map(p => <option key={p.id} value={p.id}>📐 {p.name}</option>)}
            </select>
          </div>
          <div style={{ display:'flex', gap:8 }}>
            <button onClick={()=>{ setShowCreate(false); setNewName(''); setAssignId('') }}
              style={{ flex:1, background:'transparent', border:'1px solid '+t.border, borderRadius:9, padding:'9px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
              Cancel
            </button>
            <button onClick={createFromTemplate} disabled={!newName.trim() || creating}
              style={{ flex:2, background:`linear-gradient(135deg,${t.orange},${alpha(t.orange, 80)})`, border:'none', borderRadius:9, padding:'9px', fontSize:12, fontWeight:800, color:'#000', cursor:!newName.trim()||creating?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:!newName.trim()||creating?0.5:1 }}>
              {creating ? 'Creating...' : '✓ Create Program'}
            </button>
          </div>
        </div>
      )}

      {/* Program cards */}
      {clientPrograms.length === 0 ? (
        <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:'48px 20px', textAlign:'center' as const }}>
          <div style={{ fontSize:36, marginBottom:12 }}>📋</div>
          <div style={{ fontSize:14, fontWeight:700, marginBottom:6 }}>No programs yet</div>
          <div style={{ fontSize:13, color:t.textMuted }}>Create a new program or assign a template above.</div>
        </div>
      ) : clientPrograms.map((p: any) => {
        const isActive = program?.id === p.id
        const isEditing = editingId === p.id
        const isDeleteConfirm = deleteConfirm === p.id
        const isScheduling = scheduling === p.id
        const isDone = scheduleDone === p.id
        const currentStartDate = startDates[p.id] || ''
        const currentMode = scheduleMode[p.id] || 'add'

        return (
          <div key={p.id} style={{ background:t.surface, border:'1px solid '+(isActive ? alpha(t.teal, 38) : t.border), borderRadius:16, overflow:'hidden' }}>
            {isActive && <div style={{ height:3, background:`linear-gradient(90deg,${t.teal},${t.orange})` }} />}
            <div style={{ padding:18 }}>

              {/* Name row */}
              <div style={{ display:'flex', alignItems:'flex-start', gap:12, marginBottom:14 }}>
                <div style={{ flex:1 }}>
                  {isEditing ? (
                    <input autoFocus value={editName} onChange={e=>setEditName(e.target.value)}
                      onKeyDown={e=>{ if(e.key==='Enter') saveRename(p.id); if(e.key==='Escape') setEditingId(null) }}
                      style={{ width:'100%', background:t.surfaceHigh, border:'1px solid '+alpha(t.orange, 38), borderRadius:8, padding:'7px 10px', fontSize:14, fontWeight:700, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", boxSizing:'border-box' as const }} />
                  ) : (
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <div style={{ fontSize:14, fontWeight:800 }}>{p.name}</div>
                      {isActive && <span style={{ fontSize:10, fontWeight:800, color:t.teal, background:t.tealDim, border:'1px solid '+alpha(t.teal, 25), borderRadius:20, padding:'2px 8px' }}>ACTIVE</span>}
                    </div>
                  )}
                  <div style={{ fontSize:11, color:t.textMuted, marginTop:3 }}>
                    {[p.goal, p.duration_weeks ? p.duration_weeks+'w' : null, p.difficulty].filter(Boolean).join(' · ') || 'No details set'}
                  </div>
                </div>

                {/* Action buttons */}
                <div style={{ display:'flex', gap:6, flexShrink:0, flexWrap:'wrap' as const, justifyContent:'flex-end' }}>
                  {isEditing ? (
                    <>
                      <button onClick={()=>saveRename(p.id)} disabled={editSaving}
                        style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 25), borderRadius:7, padding:'5px 12px', fontSize:11, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        {editSaving ? '...' : '✓ Save'}
                      </button>
                      <button onClick={()=>setEditingId(null)}
                        style={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:7, padding:'5px 10px', fontSize:11, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {!isActive && (
                        <button onClick={async ()=>{
                          try {
                            await supabase.from('programs').update({ active: false }).eq('client_id', clientId).neq('id', p.id).throwOnError()
                            await supabase.from('programs').update({ active: true }).eq('id', p.id).throwOnError()
                            const { data: newProg } = await supabase.from('programs').select('*').eq('id', p.id).single().throwOnError()
                            onProgramChange(newProg)
                            await load()
                          } catch (err: any) {
                            alert('Could not activate program: ' + (err?.message || 'Unknown error'))
                          }
                        }}
                          style={{ background:t.tealDim, border:'1px solid '+alpha(t.teal, 25), borderRadius:7, padding:'5px 10px', fontSize:11, fontWeight:700, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                          Set Active
                        </button>
                      )}
                      <button onClick={()=>router.push('/dashboard/coach/programs/'+p.id)}
                        style={{ background:t.orangeDim, border:'1px solid '+alpha(t.orange, 25), borderRadius:7, padding:'5px 10px', fontSize:11, fontWeight:700, color:t.orange, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        ✏️ Edit Program
                      </button>
                      <button onClick={()=>{ setEditingId(p.id); setEditName(p.name) }}
                        style={{ background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:7, padding:'5px 10px', fontSize:11, color:t.textDim, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        Rename
                      </button>
                      <button onClick={()=>setDeleteConfirm(p.id)}
                        style={{ background:t.redDim, border:'1px solid '+alpha(t.red, 25), borderRadius:7, padding:'5px 10px', fontSize:11, color:t.red, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                        🗑
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* ── Schedule Section ── */}
              <div style={{ background:t.surfaceHigh, borderRadius:12, padding:'14px 16px' }}>
                <div style={{ fontSize:11, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:10 }}>Schedule Sessions</div>

                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginBottom:10 }}>
                  {/* Start date */}
                  <div>
                    <div style={{ fontSize:11, color:t.textMuted, marginBottom:4 }}>Start Date</div>
                    <input type="date"
                      value={currentStartDate}
                      onChange={e => setStartDates(prev => ({ ...prev, [p.id]: e.target.value }))}
                      style={{ width:'100%', background:t.surface, border:'1px solid '+t.border, borderRadius:8, padding:'8px 10px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", colorScheme:'dark' as const }} />
                    <div style={{ fontSize:10, color:t.textMuted, marginTop:3 }}>Week 1 starts on the Monday of this week</div>
                  </div>

                  {/* Mode toggle */}
                  <div>
                    <div style={{ fontSize:11, color:t.textMuted, marginBottom:4 }}>If sessions exist</div>
                    <div style={{ display:'flex', gap:6 }}>
                      {(['add','replace'] as const).map(mode => (
                        <button key={mode} onClick={()=>setScheduleMode(prev=>({...prev,[p.id]:mode}))}
                          style={{ flex:1, padding:'8px 4px', borderRadius:8, border:'1px solid '+(currentMode===mode?alpha(t.teal, 38):t.border), background:currentMode===mode?t.tealDim:'transparent', fontSize:11, fontWeight:700, color:currentMode===mode?t.teal:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                          {mode === 'add' ? '➕ Add' : '🔄 Replace'}
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize:10, color:t.textMuted, marginTop:3 }}>
                      {currentMode === 'replace' ? 'Removes existing assigned sessions first' : 'Keeps existing sessions'}
                    </div>
                  </div>
                </div>

                {/* Schedule button */}
                {isDone ? (
                  <div style={{ background:t.greenDim, border:'1px solid '+alpha(t.green, 25), borderRadius:9, padding:'10px 14px', fontSize:13, fontWeight:700, color:t.green, textAlign:'center' as const }}>
                    ✓ Sessions scheduled!
                  </div>
                ) : (
                  <button onClick={()=>scheduleProgram(p.id)} disabled={!currentStartDate || isScheduling}
                    style={{ width:'100%', background:currentStartDate?`linear-gradient(135deg,${t.orange},${alpha(t.orange, 80)})`:'transparent', border:'1px solid '+(currentStartDate?'transparent':t.border), borderRadius:9, padding:'10px', fontSize:13, fontWeight:800, color:currentStartDate?'#000':t.textMuted, cursor:!currentStartDate||isScheduling?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:!currentStartDate?0.5:1 }}>
                    {isScheduling ? '⏳ Scheduling...' : currentStartDate ? '📤 Schedule Sessions' : 'Set a start date first'}
                  </button>
                )}
              </div>

              {/* Delete confirm */}
              {isDeleteConfirm && (
                <div style={{ marginTop:12, background:t.redDim, border:'1px solid '+alpha(t.red, 19), borderRadius:10, padding:'12px 14px' }}>
                  <div style={{ fontSize:13, fontWeight:700, color:t.red, marginBottom:10 }}>
                    Delete "{p.name}"? This removes all workout sessions too. Cannot be undone.
                  </div>
                  <div style={{ display:'flex', gap:8 }}>
                    <button onClick={()=>setDeleteConfirm(null)}
                      style={{ flex:1, background:'transparent', border:'1px solid '+t.border, borderRadius:8, padding:'8px', fontSize:12, fontWeight:700, color:t.textMuted, cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                      Cancel
                    </button>
                    <button onClick={()=>deleteProgram(p.id)} disabled={deleting}
                      style={{ flex:2, background:t.red, border:'none', borderRadius:8, padding:'8px', fontSize:12, fontWeight:800, color:'#fff', cursor:deleting?'not-allowed':'pointer', fontFamily:"'DM Sans',sans-serif", opacity:deleting?0.7:1 }}>
                      {deleting ? 'Deleting...' : '🗑 Yes, Delete'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )
      })}

      {/* Recent workout sessions */}
      <div style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:16, padding:20 }}>
        <div style={{ fontSize:13, fontWeight:800, marginBottom:14 }}>Recent Workout Sessions</div>
        {workouts.length > 0 ? workouts.slice(0,10).map((w:any, i:number) => (
          <div key={w.id} style={{ display:'flex', alignItems:'center', gap:12, padding:'10px 0', borderBottom: i < Math.min(workouts.length,10)-1 ? '1px solid '+t.border : 'none' }}>
            <div style={{ width:34, height:34, borderRadius:9, background: w.status==='completed' ? t.greenDim : t.orangeDim, border:'1px solid '+(w.status==='completed'?t.green:t.orange)+'30', display:'flex', alignItems:'center', justifyContent:'center', fontSize:15 }}>
              {w.status==='completed' ? '✅' : '💪'}
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:13, fontWeight:600 }}>{w.title || w.name || 'Workout'}</div>
              <div style={{ fontSize:11, color:t.textMuted }}>{new Date(w.scheduled_date ? w.scheduled_date+'T12:00' : w.created_at).toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' })}</div>
            </div>
            <div style={{ fontSize:11, fontWeight:700, color: w.status==='completed' ? t.green : t.orange, textTransform:'capitalize' as const }}>{w.status}</div>
          </div>
        )) : (
          <div style={{ textAlign:'center' as const, padding:'20px 0', color:t.textMuted, fontSize:13 }}>No workout sessions yet</div>
        )}
      </div>
    </div>
  )
}

// ── Intake display helpers ──────────────────────────────────────────────────
function IntakeSection({ title, color, children }: { title:string, color:string, children:React.ReactNode }) {
  return (
    <div style={{ background:'#0f0f1a', border:`1px solid ${alpha(color, 15)}`, borderRadius:14, overflow:'hidden' }}>
      <div style={{ background:`${alpha(color, 8)}`, padding:'10px 16px', fontSize:11, fontWeight:800, color, textTransform:'uppercase' as const, letterSpacing:'0.06em' }}>{title}</div>
      <div style={{ padding:'12px 16px', display:'flex', flexDirection:'column', gap:8 }}>{children}</div>
    </div>
  )
}
function IntakeRow({ label, value, long=false }: { label:string, value:any, long?:boolean }) {
  if (value === null || value === undefined || value === '') return null
  const display = Array.isArray(value) ? value.join(', ') : String(value)
  return (
    <div style={{ display: long ? 'block' : 'flex', gap:8, alignItems:'baseline' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#5a5a78', textTransform:'uppercase' as const, letterSpacing:'0.05em', minWidth:140, flexShrink:0, marginBottom: long ? 3 : 0 }}>{label}</div>
      <div style={{ fontSize:13, color:'#eeeef8', lineHeight:1.6 }}>{display}</div>
    </div>
  )
}
