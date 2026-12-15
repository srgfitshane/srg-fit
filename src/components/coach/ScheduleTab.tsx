'use client'
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { toastError } from '@/components/ui/Toast'

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']

function toDateStr(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
function isSameDay(a: Date, b: Date) {
  return a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate()
}

// Quick-add modal. Date is editable inline so the coach can open this from
// a top-bar shortcut (today's date as default) and pick a different day
// without leaving the modal — saves the scroll-to-day-cell flow.
function AddDayModal({ date: initialDate, clientId, coachId, supabase, t, onSave, onClose, returnUrl }: any) {
  const router = useRouter()
  const inp = { background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:8, padding:'9px 12px', fontSize:13, color:t.text, outline:'none', fontFamily:"'DM Sans',sans-serif", width:'100%', colorScheme:'dark' as const }
  const [date,       setDate]       = useState<string>(initialDate)
  const [mode,       setMode]       = useState<'pick'|'workout'|'event'|'video'>('pick')
  const [wkMode,     setWkMode]     = useState<'template'|'build'>('template')
  const [title,      setTitle]      = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [templates,  setTemplates]  = useState<any[]>([])
  const [templateId, setTemplateId] = useState('')
  const [eventType,  setEventType]  = useState('check_in_call')
  const [saving,     setSaving]     = useState(false)
  const [error,      setError]      = useState('')

  useEffect(() => { if (mode === 'workout') loadTemplates() }, [mode])

  const loadTemplates = async () => {
    const { data, error } = await supabase.from('workout_templates').select('id, title').eq('coach_id', coachId).order('title')
    if (error) setError(error.message)
    setTemplates(data || [])
  }

  const EVENT_TYPES = [
    { id:'check_in_call', label:'Check-in Call', icon:'📞', color:'#8b5cf6' },
    { id:'consultation',  label:'Consultation',  icon:'💬', color:'#f472b6' },
    { id:'rest_day',      label:'Rest Day',       icon:'😴', color:'#5a5a78' },
    { id:'note',          label:'Coach Note',     icon:'📌', color:'#f5a623' },
  ]

  const handleSave = async () => {
    if (!date || saving) return
    setSaving(true); setError('')
    try {
      if (mode === 'workout') {
        if (!templateId) { setError('Select a template'); setSaving(false); return }
        const res = await fetch('/api/workouts/assign-template', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ template_id: templateId, client_id: clientId, scheduled_date: date }),
        })
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Failed to assign template')
      } else {
        const video = mode === 'video'
        const meta = EVENT_TYPES.find(e => e.id === eventType)
        let location = null
        if (video) {
          let url
          try { url = new URL(videoUrl) } catch { throw new Error('Enter a valid HTTPS video link.') }
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Enter a valid HTTPS video link.')
          location = url.href
        }
        const { data, error } = await supabase.from('calendar_events').insert({
          coach_id:coachId, client_id:clientId,
          title:title.trim() || (video ? 'Video from Coach Shane' : meta?.label || 'Event'),
          event_type:video ? 'note' : eventType, location,
          all_day:video, start_at:date+(video ? 'T12:00:00Z' : 'T10:00:00'),
          color:video ? '#66baff' : meta?.color || '#8b5cf6',
        }).select('id').single()
        if (error || !data) throw new Error(error?.message || 'Could not save this calendar item.')
      }
      onSave(date)
    } catch(e: any) { setError(e.message); setSaving(false) }
  }

  // pick screen
  if (mode === 'pick') return (
    <div style={{ position:'fixed', inset:0, background:'#00000090', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }} onClick={()=>{if (!saving) onClose()}}>
      <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, padding:24, maxHeight:'90dvh', overflowY:'auto', width:'100%', maxWidth:420 }}>
        <div style={{ marginBottom:16 }}>
          <div style={{ fontSize:10, fontWeight:800, color:t.textMuted, textTransform:'uppercase' as const, letterSpacing:'0.06em', marginBottom:6, textAlign:'center' as const }}>
            Schedule for
          </div>
          <input type="date" value={date} onChange={e=>setDate(e.target.value)}
            style={{ ...inp, fontSize:14, fontWeight:800, textAlign:'center' as const }} />
          <div style={{ fontSize:11, color:t.textMuted, marginTop:6, textAlign:'center' as const }}>
            {new Date(date+'T12:00').toLocaleDateString([], { weekday:'long', month:'long', day:'numeric' })}
          </div>
        </div>
        <div style={{ display:'grid', gridTemplateColumns:'repeat(3, 1fr)', gap:8 }}>
          <button disabled={!date} onClick={()=>setMode('workout')}
            style={{ padding:'18px 12px', borderRadius:14, border:'1px solid '+t.teal+'40', background:t.tealDim, color:t.teal, fontWeight:800, fontSize:13, cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:8 }}>
            <span style={{ fontSize:24 }}>🏋️</span>Workout
          </button>
          <button disabled={!date} onClick={()=>setMode('video')}
            style={{ padding:12, borderRadius:14, border:'1px solid #66baff55', background:'#66baff12', color:'#66baff', fontWeight:800, cursor:'pointer' }}>
            <span style={{ display:'block', fontSize:24, marginBottom:8 }}>🎬</span>Video link
          </button>
          <button disabled={!date} onClick={()=>setMode('event')}
            style={{ padding:'18px 12px', borderRadius:14, border:'1px solid '+t.border, background:t.surfaceHigh, color:t.textDim, fontWeight:800, fontSize:13, cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:8 }}>
            <span style={{ fontSize:24 }}>📅</span>Event / Note
          </button>
        </div>
      </div>
    </div>
  )

  // workout screen
  if (mode === 'workout') return (
    <div style={{ position:'fixed', inset:0, background:'#00000090', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }} onClick={()=>{if (!saving) onClose()}}>
      <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, padding:24, maxHeight:'90dvh', overflowY:'auto', width:'100%', maxWidth:420 }}>
        <div style={{ display:'flex', justifyContent:'space-between', marginBottom:16 }}>
          <button disabled={saving} onClick={()=>{setError('');setMode('pick')}} style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:13 }}>← Back</button>
          <div style={{ fontSize:13, fontWeight:800 }}>🏋️ Schedule workout · {date}</div>
          <button onClick={()=>{if (!saving) onClose()}} style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:18 }}>✕</button>
        </div>
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
            {(['template','build'] as const).map(m=>(
              <button key={m} onClick={()=>setWkMode(m as any)}
                style={{ padding:'10px', borderRadius:10, border:'1px solid '+(wkMode===m?t.teal:t.border), background:wkMode===m?t.tealDim:'transparent', color:wkMode===m?t.teal:t.textDim, fontWeight:700, fontSize:12, cursor:'pointer' }}>
                {m==='template' ? '📋 Template' : '🔨 Build New'}
              </button>
            ))}
          </div>
          {wkMode==='build' && (
            <div style={{ textAlign:'center' as const, padding:'8px 0' }}>
              <div style={{ fontSize:12, color:t.textMuted, marginBottom:12, lineHeight:1.6 }}>
                Build a new workout in the library.<br/>It will be saved and auto-assigned to this client on this date.
              </div>
              <button onClick={()=>{
                onClose()
                router.push(`/dashboard/coach/workouts?auto_client=${clientId}&auto_date=${date}&return=${encodeURIComponent(returnUrl+'&schedule_date='+date)}`)
              }} style={{ background:`linear-gradient(135deg,${t.teal},${t.teal}cc)`, border:'none', borderRadius:10, padding:'11px 20px', fontSize:13, fontWeight:800, color:'#000', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
                🔨 Open Workout Builder
              </button>
            </div>
          )}
          {wkMode==='template' && (
            templates.length===0
              ? <div style={{ fontSize:12, color:t.textMuted, padding:'8px 0' }}>No templates yet. Choose Build New to create one.</div>
              : <select value={templateId} onChange={e=>setTemplateId(e.target.value)} style={inp}>
                  <option value="">— Select template —</option>
                  {templates.map(tpl=><option key={tpl.id} value={tpl.id}>{tpl.title}</option>)}
                </select>
          )}
          {error && <div style={{ fontSize:12, color:t.red, background:t.redDim, borderRadius:8, padding:'8px 12px' }}>{error}</div>}
          {wkMode==='template' && <button onClick={handleSave} disabled={saving || !templateId}
            style={{ background:'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)', border:'none', borderRadius:10, padding:'12px', fontSize:13, fontWeight:800, color:'#000', cursor:'pointer', opacity:saving?0.6:1 }}>
            {saving ? 'Scheduling...' : 'Save workout to calendar'}
          </button>}
        </div>
      </div>
    </div>
  )

  // event screen
  return (
    <div style={{ position:'fixed', inset:0, background:'#00000090', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }} onClick={()=>{if (!saving) onClose()}}>
      <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, padding:24, maxHeight:'90dvh', overflowY:'auto', width:'100%', maxWidth:420 }}>
        <div style={{ display:'flex', justifyContent:'space-between', marginBottom:16 }}>
          <button disabled={saving} onClick={()=>{setError('');setMode('pick')}} style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:13 }}>← Back</button>
          <div style={{ fontSize:13, fontWeight:800 }}>{mode==='video' ? '🎬 Schedule video' : '📅 Add event'} · {date}</div>
          <button onClick={()=>{if (!saving) onClose()}} style={{ background:'none', border:'none', color:t.textMuted, cursor:'pointer', fontSize:18 }}>✕</button>
        </div>
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          {mode==='video' ? (
            <input type="url" aria-label="Video link" value={videoUrl} onChange={e=>setVideoUrl(e.target.value)}
              placeholder="Paste a shareable HTTPS video link" style={{ ...inp, fontSize:16, borderColor:t.orange }} />
          ) : <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
            {EVENT_TYPES.map(et=>(
              <button key={et.id} onClick={()=>setEventType(et.id)}
                style={{ padding:'10px', borderRadius:10, border:'1px solid '+(eventType===et.id?et.color:t.border), background:eventType===et.id?et.color+'22':'transparent', color:eventType===et.id?et.color:t.textDim, fontWeight:700, fontSize:12, cursor:'pointer', textAlign:'left' }}>
                {et.icon} {et.label}
              </button>
            ))}
          </div>}
          <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Title (optional — defaults to type)" style={inp} />
          {error && <div style={{ fontSize:12, color:t.red, background:t.redDim, borderRadius:8, padding:'8px 12px' }}>{error}</div>}
          <button onClick={handleSave} disabled={saving}
            style={{ background:'linear-gradient(135deg,'+t.teal+','+t.teal+'cc)', border:'none', borderRadius:10, padding:'12px', fontSize:13, fontWeight:800, color:'#000', cursor:'pointer', opacity:saving?0.6:1 }}>
            {saving ? 'Saving...' : 'Save to calendar'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main ScheduleTab component ────────────────────────────────────────────────
export default function ScheduleTab({ clientId, coachId, clientName, supabase, t, refreshKey }: {
  clientId: string
  coachId: string
  clientName: string
  supabase: any
  t: any
  refreshKey?: number
}) {
  const router = useRouter()
  const today = new Date()
  const [anchor, setAnchor] = useState(today)
  const [fortnight, setFortnight] = useState(false)
  useEffect(() => {
    setFortnight(window.matchMedia('(min-width: 1000px)').matches)
    const focus = new URLSearchParams(window.location.search).get('schedule_date')
    if (focus && /^\d{4}-\d{2}-\d{2}$/.test(focus)) {
      const date = new Date(focus+'T12:00')
      if (toDateStr(date)===focus) setAnchor(date)
    }
  }, [])
  const [dragged, setDragged] = useState<any>(null)
  const [target, setTarget] = useState('')
  const [moving, setMoving] = useState(false)
  const [moveError, setMoveError] = useState('')
  const viewYear = anchor.getFullYear(), viewMonth = anchor.getMonth()
  const [sessions,   setSessions]   = useState<any[]>([])
  const [calEvents,  setCalEvents]  = useState<any[]>([])
  const [loading,    setLoading]    = useState(true)
  const [addModal,   setAddModal]   = useState<string|null>(null) // date string or null
  const [delConfirm, setDelConfirm] = useState<any>(null) // item to delete
  const [reschedDate, setReschedDate] = useState('')      // new date when rescheduling
  const [clipboard, setClipboard] = useState<{ sessionId: string; title: string; sourceDate: string } | null>(null)
  const [pasting, setPasting] = useState(false)

  useEffect(() => { load() }, [clientId, refreshKey])

  const handlePaste = async (targetDate: string) => {
    if (!clipboard || pasting) return
    setPasting(true)
    try {
      const res = await fetch('/api/workouts/clone-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_session_id: clipboard.sessionId,
          target_date: targetDate,
          target_client_id: clientId,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        alert('Paste failed: ' + (err.error || 'Unknown error'))
        setPasting(false)
        return
      }
      setClipboard(null)
      await load()
    } catch (e: any) {
      alert('Paste failed: ' + e.message)
    } finally {
      setPasting(false)
    }
  }

  const load = async () => {
    setLoading(true)
    const [{ data: sess, error: sessionError }, { data: evts, error: eventError }] = await Promise.all([
      supabase.from('workout_sessions')
        .select('id, title, scheduled_date, status, started_at, completed_at, session_exercises(sets_prescribed, reps_prescribed, id, is_open_slot, slot_constraint, exercise_name, order_index)')
        .eq('client_id', clientId)
        .not('scheduled_date', 'is', null)
        .not('program_id', 'is', null)
        .neq('status', 'template')
        .order('scheduled_date'),
      supabase.from('calendar_events')
        .select('id, title, event_type, start_at, color, location, all_day')
        .eq('client_id', clientId)
        .order('start_at'),
    ])
    if (sessionError || eventError) {
      toastError('Could not load calendar: ' + (sessionError || eventError).message)
      setLoading(false)
      return
    }
    setSessions(sess || [])
    setCalEvents(evts || [])
    setLoading(false)
  }

  // Rule 14: each mutation checks error and only mutates UI state on
  // success. Previously these used optimistic delete/reschedule that
  // would leave the list out of sync with the DB if Supabase rejected
  // the operation (e.g. RLS, network blip).
  const deleteSession = async (id: string) => {
    const { error } = await supabase.from('workout_sessions').delete().eq('id', id)
      .eq('client_id',clientId).eq('coach_id',coachId).not('program_id','is',null).select('id').single()
    if (error) {
      toastError('Could not delete session: ' + error.message)
      return
    }
    setSessions(p => p.filter(s => s.id !== id))
    setDelConfirm(null)
  }
  const deleteEvent = async (id: string) => {
    const { error } = await supabase.from('calendar_events').delete().eq('id', id)
      .eq('client_id',clientId).eq('coach_id',coachId).select('id').single()
    if (error) {
      toastError('Could not delete event: ' + error.message)
      return
    }
    setCalEvents(p => p.filter(e => e.id !== id))
    setDelConfirm(null)
  }
  const movable = (item:any) => item._type === 'session' && ['scheduled','assigned'].includes(item.status) && !item.started_at && !item.completed_at
  const openItem = (item:any, date = '') => {
    setDelConfirm(item)
    setMoveError('')
    setReschedDate(date)
  }
  const rescheduleSession = async () => {
    const session = delConfirm
    if (!reschedDate || !movable(session) || moving || reschedDate === session.scheduled_date) return
    setMoving(true)
    setMoveError('')
    try {
      const { data, error } = await supabase.from('workout_sessions').update({ scheduled_date: reschedDate })
        .eq('id', session.id).eq('client_id', clientId).eq('coach_id', coachId)
        .eq('scheduled_date', session.scheduled_date).eq('status', session.status)
        .not('program_id','is',null).is('started_at',null).is('completed_at',null).select('id').single()
      if (error || !data) throw new Error(error?.code === 'PGRST116' ? 'This workout changed. Refresh the calendar and try again.' : error?.message || 'Could not move this workout.')
      setSessions(prev => prev.map(s => s.id === session.id ? { ...s, scheduled_date: reschedDate } : s))
      if (!cells.some(d => d && toDateStr(d) === reschedDate)) setAnchor(new Date(reschedDate+'T12:00'))
      openItem(null)
    } catch (err:any) { setMoveError(err.message) }
    finally { setMoving(false) }
  }

  // Build calendar grid
  const firstDay = new Date(viewYear, viewMonth, 1)
  const lastDay  = new Date(viewYear, viewMonth + 1, 0)
  const monday = anchor.getDate() - (anchor.getDay()+6)%7
  const days = Array.from({ length:14 }, (_,i) => new Date(viewYear,viewMonth,monday+i))
  const step = (n:number) => setAnchor(fortnight ? new Date(viewYear,viewMonth,monday+n*7) : new Date(viewYear,viewMonth+n,1))
  const fmt = (d:Date) => d.toLocaleDateString([], { month:'short', day:'numeric' })
  const cells: (Date|null)[] = fortnight ? days : [
    ...Array(firstDay.getDay()).fill(null),
    ...Array.from({ length: lastDay.getDate() }, (_, i) => new Date(viewYear, viewMonth, i + 1))
  ]
  while (cells.length % 7 !== 0) cells.push(null)

  const itemsForDay = (d: Date) => {
    const ds = toDateStr(d)
    const sess = sessions
      .filter(s => s.scheduled_date === ds)
      .map(s => ({ ...s, _type: 'session', _color: s.status === 'completed' ? '#22c55e' : s.status === 'in_progress' ? '#f5a623' : t.teal }))
    const evts = calEvents
      .filter(e => e.start_at?.startsWith(ds))
      .map(e => ({ ...e, _type: 'event', video: e.all_day && e.event_type==='note' && e.location?.startsWith('https://') ? e.location : null, _color: e.color || '#8b5cf6' }))
    return [...sess, ...evts]
  }

  const STATUS_LABEL: Record<string,string> = {
    assigned: 'Scheduled', scheduled: 'Scheduled', in_progress: 'In Progress',
    completed: 'Done', skipped: 'Skipped',
  }
  const EVENT_ICON: Record<string,string> = {
    check_in_call:'📞', consultation:'💬', rest_day:'😴', note:'📌', session:'🏋️', other:'📅',
  }

  if (loading) return (
    <div style={{ padding:40, textAlign:'center', color:t.textMuted, fontSize:13 }}>Loading schedule...</div>
  )

  return (
    <div style={{ padding:'16px 0', maxWidth:1144, margin:'0 auto' }}>

      {/* Header */}
      <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:14 }}>
        <div style={{ flex:1 }}>
          <div style={{ fontSize:15, fontWeight:800 }}>📅 Schedule</div>
          <div style={{ fontSize:12, color:t.textMuted }}>Drag a planned workout or open it to change dates. Use + to add to any day.</div>
        </div>
        <button onClick={()=>{ setAnchor(today) }}
          style={{ background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:8, padding:'6px 12px', fontSize:11, fontWeight:700, color:t.teal, cursor:'pointer' }}>
          Today
        </button>
      </div>

      {/* Quick actions — saves scrolling around the calendar to find a day cell.
          "+ Schedule" opens the AddDayModal pre-filled with today; the modal lets
          you change the date inline. "💪 Log Today" is shown when an assigned or
          in-progress session exists for today, so logging-on-behalf-of is one tap. */}
      {(() => {
        const todayStr = toDateStr(today)
        const todayLoggable = sessions.find(s =>
          s.scheduled_date === todayStr && (s.status === 'assigned' || s.status === 'in_progress')
        )
        return (
          <div style={{ display:'flex', gap:8, marginBottom:16 }}>
            <button onClick={()=>setAddModal(todayStr)}
              style={{ flex:1, background:`linear-gradient(135deg,${t.teal},${t.teal}cc)`, border:'none', borderRadius:10, padding:'11px', fontSize:13, fontWeight:800, color:'#000', cursor:'pointer', fontFamily:"'DM Sans',sans-serif" }}>
              + Schedule workout, video or event
            </button>
            {todayLoggable && (
              <button onClick={()=>{
                const returnUrl = encodeURIComponent(`/dashboard/coach/clients/${clientId}?tab=calendar`)
                router.push(`/dashboard/client/workout/${todayLoggable.id}?return=${returnUrl}`)
              }}
                title={todayLoggable.title}
                style={{ flex:1, background:`linear-gradient(135deg,#f5a623,#f5a623cc)`, border:'none', borderRadius:10, padding:'11px', fontSize:13, fontWeight:800, color:'#000', cursor:'pointer', fontFamily:"'DM Sans',sans-serif", whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                {todayLoggable.status === 'in_progress' ? '▶ Continue Today' : '💪 Log Today'}
              </button>
            )}
          </div>
        )
      })()}

      <div style={{ display:'flex', alignItems:'center', flexWrap:'wrap', gap:8, marginBottom:14 }}>
        <div style={{ display:'flex', gap:4 }}>
          {['2 weeks', 'Month'].map((label,i) => <button key={label} aria-pressed={fortnight===(i===0)} onClick={()=>setFortnight(i===0)}
            style={{ background:fortnight===(i===0)?t.tealDim:t.surface, color:fortnight===(i===0)?t.teal:t.textDim, border:'1px solid '+t.border, borderRadius:8, padding:'8px 12px', fontWeight:700, cursor:'pointer' }}>{label}</button>)}
        </div>
        <div style={{ display:'flex', alignItems:'center', flex:'1 1 230px', gap:8 }}>
          <button aria-label="Previous" onClick={()=>step(-1)} style={{ background:t.surfaceHigh, color:t.text, border:0, borderRadius:8, padding:'7px 14px', cursor:'pointer' }}>‹</button>
          <strong style={{ fontSize:15, flex:1, textAlign:'center' }}>{fortnight ? `${fmt(days[0])} – ${fmt(days[13])}, ${days[13].getFullYear()}` : `${MONTHS[viewMonth]} ${viewYear}`}</strong>
          <button aria-label="Next" onClick={()=>step(1)} style={{ background:t.surfaceHigh, color:t.text, border:0, borderRadius:8, padding:'7px 14px', cursor:'pointer' }}>›</button>
        </div>
      </div>

      {/* Clipboard banner — shown only when a session has been copied */}
      {clipboard && (
        <div style={{ display:'flex', alignItems:'center', gap:10, background:t.tealDim, border:'1px solid '+t.teal+'60', borderRadius:10, padding:'10px 14px', marginBottom:10 }}>
          <span style={{ fontSize:14 }}>📋</span>
          <div style={{ flex:1, fontSize:12, fontWeight:700, color:t.teal, lineHeight:1.4 }}>
            {pasting ? (
              <>Pasting {clipboard.title}...</>
            ) : (
              <>Copied <strong>{clipboard.title}</strong> — tap any day to paste</>
            )}
          </div>
          <button onClick={()=>setClipboard(null)} disabled={pasting}
            style={{ background:'transparent', border:'1px solid '+t.teal+'40', borderRadius:6, padding:'4px 10px', color:t.teal, fontSize:11, fontWeight:700, cursor:pasting?'not-allowed':'pointer', opacity:pasting?0.5:1 }}>
            Cancel
          </button>
        </div>
      )}

      <div style={{ overflowX:'auto' }}>
        <div style={{ minWidth:fortnight?850:0, display:'grid', gridTemplateColumns:'repeat(7,minmax(0,1fr))', gap:fortnight?6:3 }}>
          {(fortnight ? ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'] : ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']).map(day =>
            <div key={day} style={{ fontSize:11, fontWeight:800, textAlign:'center', color:t.textDim, paddingBottom:6 }}>{day}</div>
          )}
          {cells.map((d,i) => {
            if (!d) return <div key={i} />
            const isToday = isSameDay(d, today)
            const dateStr = toDateStr(d)
            const add = () => clipboard ? handlePaste(dateStr) : setAddModal(dateStr)
            const hovered = target === dateStr
            return (
              <div key={dateStr} onClick={add}
                onDragOver={e => {
                  if (!dragged || dragged.scheduled_date===dateStr) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect='move'
                  setTarget(dateStr)
                }}
                onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setTarget('') }}
                onDrop={e => {
                  e.preventDefault()
                  if (dragged && dragged.scheduled_date !== dateStr) openItem(dragged,dateStr)
                  setDragged(null)
                  setTarget('')
                }}
                style={{ minHeight:fortnight?175:68, padding:fortnight?7:2, cursor:'pointer', borderRadius:9,
                  background:hovered?t.tealDim:isToday?t.surfaceHigh:t.surface, border:'1px solid '+(hovered?t.orange:isToday?t.teal:t.border) }}>
                <button onClick={e=>{e.stopPropagation(); add()}} disabled={pasting}
                  aria-label={`${clipboard?'Paste workout':'Add item'} on ${dateStr}`}
                  style={{ display:'flex', justifyContent:'space-between', alignItems:'center', width:'100%', padding:fortnight?'0 3px 7px':'0 1px', border:0, background:'none', cursor:'pointer', fontSize:fortnight?13:11, fontWeight:800, color:isToday?t.teal:t.textDim }}>
                  {fortnight ? fmt(d) : d.getDate()}<span style={{ color:t.teal, fontSize:19 }}>+</span>
                </button>
                {itemsForDay(d).map(item => {
                  const session = item._type==='session'
                  const canMove = !clipboard && movable(item)
                  const exercises = [...(item.session_exercises||[])].sort((a,b)=>a.order_index-b.order_index)
                  const openSlots = exercises.filter(e=>e.is_open_slot).length
                  const late = movable(item) && dateStr < toDateStr(today)
                  const accent = late ? t.orange : item._color
                  return (
                    <button key={item.id} title={item.title} draggable={canMove}
                      onDragStart={e=>{
                        e.dataTransfer.setData('text/plain',item.title)
                        e.dataTransfer.effectAllowed='move'
                        setDragged(item)
                      }}
                      onDragEnd={()=>{setDragged(null);setTarget('')}}
                      onClick={e=>{e.stopPropagation();openItem(item)}}
                      style={{ display:'block', width:'100%', marginBottom:4, textAlign:'left', background:accent+'13', color:t.text, padding:fortnight?'10px 8px':'5px 2px',
                        border:0, borderLeft:'3px solid '+accent, borderRadius:6, cursor:canMove?'grab':'pointer', opacity:dragged?.id===item.id?0.5:1, overflow:'hidden' }}>
                      {fortnight && <span style={{ display:'block', fontSize:10, fontWeight:800, color:accent, marginBottom:5 }}>
                        {canMove && '⠿ '}{session ? (late?'Past due':STATUS_LABEL[item.status]||item.status) : item.video?'▶ Video':'Event'}
                      </span>}
                      <strong style={{ display:'block', fontSize:fortnight?13:10, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:fortnight?'normal':'nowrap', overflowWrap:'anywhere' }}>
                        {!fortnight && (session?'🏋️ ':item.video?'▶ ':'📅 ')}{item.title}
                      </strong>
                      {fortnight && exercises.slice(0,3).map(ex=>
                        <span key={ex.id} title={ex.exercise_name} style={{ display:'block', color:t.textDim, marginTop:5, fontSize:11, overflow:'hidden', whiteSpace:'nowrap', textOverflow:'ellipsis' }}>
                          {ex.sets_prescribed && ex.reps_prescribed ? `${ex.sets_prescribed}×${ex.reps_prescribed} ` : ''}{ex.is_open_slot?'Open slot':ex.exercise_name}
                        </span>)}
                      {fortnight && exercises.length>3 && <span style={{ fontSize:11, color:t.textMuted }}>+{exercises.length-3} more</span>}
                      {openSlots>0 && <span style={{ display:'block', fontSize:10, color:t.orange }}>🎲 {openSlots}</span>}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
      {fortnight && <div style={{ display:'flex', gap:16, flexWrap:'wrap', marginTop:12 }}>
        {[0,7].map(i => {
          const week = sessions.filter(s=>s.scheduled_date>=toDateStr(days[i]) && s.scheduled_date<=toDateStr(days[i+6]))
          return <div key={i} style={{ flex:'1 1 220px', background:t.surface, padding:'10px 14px', borderRadius:9, fontSize:12, color:t.textDim }}>
            <strong style={{ color:t.text }}>{fmt(days[i])} – {fmt(days[i+6])}</strong> · {week.filter(s=>s.status==='completed').length} of {week.length} workouts done
          </div>
        })}
      </div>}

      {/* Legend */}
      <div style={{ display:'flex', gap:16, marginTop:16, flexWrap:'wrap' }}>
        {[{color:t.teal,label:'Scheduled'},{color:'#f5a623',label:'In Progress'},{color:'#22c55e',label:'Completed'},{color:'#8b5cf6',label:'Event'}].map(l=>(
          <div key={l.label} style={{ display:'flex', alignItems:'center', gap:5, fontSize:11, color:t.textDim }}>
            <div style={{ width:8, height:8, borderRadius:'50%', background:l.color }}/>
            {l.label}
          </div>
        ))}
      </div>

      {/* Add modal — portal to body so position:fixed works on mobile */}
      {addModal && typeof document !== 'undefined' && createPortal(
        <AddDayModal
          date={addModal}
          clientId={clientId}
          coachId={coachId}
          supabase={supabase}
          t={t}
          onSave={async (date:string) => {
            setAddModal(null)
            if (!cells.some(d => d && toDateStr(d)===date)) setAnchor(new Date(date+'T12:00'))
            await load()
          }}
          onClose={() => setAddModal(null)}
          returnUrl={`/dashboard/coach/clients/${clientId}?tab=calendar`}
        />,
        document.body
      )}

      {/* Delete / detail confirm — portal to body */}
      {delConfirm && typeof document !== 'undefined' && createPortal(
        <div style={{ position:'fixed', inset:0, background:'#00000090', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }} onClick={()=>{ if (!moving) openItem(null) }}>
          <div onClick={e=>e.stopPropagation()} style={{ background:t.surface, border:'1px solid '+t.border, borderRadius:20, padding:24, maxHeight:'90dvh', overflowY:'auto', width:'100%', maxWidth:420 }}>
            <div style={{ fontSize:14, fontWeight:800, marginBottom:8 }}>
              {delConfirm._type==='session' ? '🏋️' : delConfirm.video?'▶':(EVENT_ICON[delConfirm.event_type]||'📅')} {delConfirm.title}
            </div>
            <div style={{ fontSize:12, color:t.textMuted, marginBottom:6 }}>
              {delConfirm._type==='session' ? delConfirm.scheduled_date : delConfirm.start_at?.split('T')[0]}
            </div>
            {delConfirm._type==='session' && (
              <div style={{ marginBottom:16 }}>
                <span style={{ fontSize:11, fontWeight:700, padding:'2px 8px', borderRadius:5, background:delConfirm._color+'22', color:delConfirm._color }}>
                  {STATUS_LABEL[delConfirm.status] || delConfirm.status}
                </span>
              </div>
            )}
            {/* Open slots — show if any */}
            {delConfirm._type==='session' && (() => {
              const slots = (delConfirm.session_exercises||[]).filter((e:any)=>e.is_open_slot)
              if (slots.length === 0) return null
              return (
                <div style={{ marginBottom:16, background:'#f5a62310', border:'1px solid #f5a62330', borderRadius:10, padding:'10px 12px' }}>
                  <div style={{ fontSize:11, fontWeight:800, color:'#f5a623', marginBottom:6 }}>🎲 {slots.length} Open Slot{slots.length!==1?'s':''} — Client Chooses</div>
                  {slots.map((s:any) => (
                    <div key={s.id} style={{ fontSize:11, color:'#f5a623', opacity:0.8, marginBottom:2 }}>
                      · {s.slot_constraint || 'Client\'s choice'}
                    </div>
                  ))}
                </div>
              )
            })()}
            {delConfirm.video && <a href={delConfirm.video} target="_blank" rel="noopener noreferrer" style={{ display:'block', marginBottom:16, color:t.teal }}>▶ Watch video ↗</a>}
            {movable(delConfirm) && (
              <div style={{ marginBottom:16, padding:12, border:'1px solid '+(reschedDate?t.orange:t.border), borderRadius:12 }}>
                <label style={{ fontSize:12, color:t.textDim }}>📅 Move workout to
                  <input type="date" disabled={moving} value={reschedDate || delConfirm.scheduled_date} onChange={e=>setReschedDate(e.target.value===delConfirm.scheduled_date?'':e.target.value)}
                    style={{ display:'block', width:'100%', background:t.surfaceHigh, color:t.text, fontSize:16, padding:9, borderRadius:8, marginTop:6, border:'1px solid '+t.border, colorScheme:'dark' }} />
                </label>
                {moveError && <p role="alert" style={{ color:t.red, fontSize:13 }}>{moveError}</p>}
                {reschedDate && reschedDate!==delConfirm.scheduled_date && <button disabled={moving} onClick={rescheduleSession}
                  style={{ width:'100%', marginTop:10, background:t.orange, border:0, borderRadius:8, padding:11, fontWeight:800, cursor:'pointer', color:'#101010' }}>
                  {moving ? 'Saving…' : 'Save move'}
                </button>}
              </div>
            )}
            {!reschedDate && <>
            {/* Copy to another day — sessions only */}
            {delConfirm._type==='session' && (
              <button onClick={()=>{
                setClipboard({
                  sessionId: delConfirm.id,
                  title: delConfirm.title,
                  sourceDate: delConfirm.scheduled_date,
                })
                setDelConfirm(null)
                setReschedDate('')
              }}
                style={{ width:'100%', background:t.tealDim, border:'1px solid '+t.teal+'40', borderRadius:10, padding:'11px', fontSize:13, fontWeight:800, color:t.teal, cursor:'pointer', fontFamily:"'DM Sans',sans-serif", marginBottom:8 }}>
                📋 Copy to Another Day
              </button>
            )}

            {/* Log Workout — assigned/in_progress sessions only */}
            {delConfirm._type==='session' && (delConfirm.status==='assigned'||delConfirm.status==='in_progress') && (
              <button onClick={()=>{
                const returnUrl = encodeURIComponent(`/dashboard/coach/clients/${clientId}?tab=calendar`)
                router.push(`/dashboard/client/workout/${delConfirm.id}?return=${returnUrl}`)
              }}
                style={{ width:'100%', background:`linear-gradient(135deg,${t.orange},${t.orange}cc)`, border:'none', borderRadius:10, padding:'11px', fontSize:13, fontWeight:800, color:'#000', cursor:'pointer', fontFamily:"'DM Sans',sans-serif", marginBottom:8 }}>
                {delConfirm.status==='in_progress' ? '▶️ Continue Logging' : '💪 Log This Workout'}
              </button>
            )}
            </>}
            <div style={{ display:'flex', gap:8 }}>
              <button disabled={moving} onClick={()=>openItem(null)}
                style={{ flex:1, background:t.surfaceHigh, border:'1px solid '+t.border, borderRadius:10, padding:'10px', fontSize:13, fontWeight:700, color:t.textDim, cursor:'pointer' }}>
                Cancel
              </button>
              {!reschedDate && <button onClick={()=>delConfirm._type==='session' ? deleteSession(delConfirm.id) : deleteEvent(delConfirm.id)}
                style={{ flex:1, background:t.redDim, border:'1px solid '+t.red+'40', borderRadius:10, padding:'10px', fontSize:13, fontWeight:700, color:t.red, cursor:'pointer' }}>
                Remove
              </button>}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
