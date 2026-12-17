import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'

// Write the template and all of its rows together under the coach's session.
export async function POST(req: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Coach-only: writes to workout_templates which is shared coach-owned content.
  // Clients have no business creating or editing workout templates.
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'coach') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { template, exercises, template_id } = await req.json()
  if (!template?.title || !exercises?.length) {
    return NextResponse.json({ error: 'template and exercises required' }, { status: 400 })
  }

  const { data, error } = await supabase.rpc('save_builder_template', {
    p_id: template_id || null, p_template: template, p_rows: exercises,
  })
  if (error || !data) {
    return NextResponse.json({ error: error?.message || 'Workout save failed' }, { status: 400 })
  }
  return NextResponse.json({ template_id: data, exercise_count: exercises.length })
}
