import Stripe from 'stripe'

const t = {
  bg:'var(--bg)', surface:'var(--surface)', border:'var(--border)',
  teal:'var(--teal)', tealDim:'var(--teal-dim)', orange:'var(--orange)',
  text:'var(--text)', textMuted:'var(--text-muted)', textDim:'var(--text-dim)',
}

const steps = [
  ['Accept your invite', 'Follow the link in the email to set your password.'],
  ['Complete your onboarding', 'Share your goals, schedule, and training experience so Shane can build your plan.'],
  ['Explore the app', 'Take a look around your dashboard and message Coach Shane anytime.'],
]

export const dynamic = 'force-dynamic'

export default async function JoinSuccess({ searchParams }: {
  searchParams: Promise<{ session_id?: string | string[], source?: string | string[] }>
}) {
  const { session_id: sessionId, source } = await searchParams
  // The direct link shows instructions without confirming a payment.
  const directInvite = source === 'direct' && sessionId === undefined
  let confirmed = false
  let trialEnd: string | null = null
  const hasSession = typeof sessionId === 'string' && sessionId.length <= 255 && /^cs_(?:live|test)_[A-Za-z0-9]+$/.test(sessionId)

  if (hasSession) {
    try {
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2022-11-15' as Stripe.LatestApiVersion })
      const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['subscription'] })
      confirmed = session.mode === 'subscription' && session.status === 'complete'
        && ['paid', 'no_payment_required'].includes(session.payment_status)
      if (confirmed && session.subscription && typeof session.subscription !== 'string' && session.subscription.status === 'trialing' && session.subscription.trial_end) {
        trialEnd = new Date(session.subscription.trial_end * 1000).toLocaleDateString('en-US', {
          month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York',
        })
      }
    } catch {
      // A completed payment must never be inferred from the URL alone.
      console.error('[join-success] checkout verification failed')
    }
  }

  const showSteps = confirmed || directInvite
  return (
    <div style={{ minHeight:'100svh', background:t.bg, color:t.text, display:'grid', placeItems:'center', padding:'32px 20px' }}>
      <div style={{ maxWidth:480, width:'100%', textAlign:'center', lineHeight:1.55 }}>
        {showSteps && (
          <div aria-hidden="true" style={{ display:'grid', placeItems:'center', width:64, height:64, margin:'0 auto 16px', borderRadius:20, background:t.tealDim, color:t.teal }}>
            <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="7" width="30" height="22" rx="4" />
              <path d="m4 10 12 9a3.4 3.4 0 0 0 4 0l12-9" />
              <circle cx="31" cy="8" r="4.5" fill={t.orange} stroke={t.surface} />
            </svg>
          </div>
        )}
        <p style={{ fontSize:15, color:t.teal, fontWeight:700, marginBottom:6 }}>
          {confirmed ? 'Checkout confirmed 🎉' : directInvite ? 'Welcome to SRG Fit 🎉' : 'SRG Fit 💪'}
        </p>
        <h1 style={{ fontSize:32, fontWeight:900, lineHeight:1.2, letterSpacing:'-0.03em', marginBottom:12 }}>
          {showSteps ? 'Check your inbox' : 'Check your signup status'}
        </h1>
        {showSteps ? (
          <>
            <p style={{ fontSize:16, maxWidth:400, margin:'0 auto' }}>
              {confirmed && 'New to SRG Fit? '}You&apos;ll receive an email from <strong style={{ color:t.teal }}>Coach Shane</strong> with your invite to the SRG Fit app.
            </p>
            <ol style={{ display:'grid', gap:18, background:t.surface, border:'1px solid '+t.border, borderRadius:18, padding:20, margin:'24px 0 20px', textAlign:'left' }}>
              {steps.map(([title, detail], index) => (
                <li key={title} style={{ display:'flex', gap:14 }}>
                  <span aria-hidden="true" style={{ display:'grid', placeItems:'center', width:30, height:30, borderRadius:'50%', background:t.tealDim, color:t.teal, fontWeight:800, flexShrink:0 }}>
                    {index + 1}
                  </span>
                  <div>
                    <h2 style={{ fontWeight:800, fontSize:16, marginBottom:2 }}>{title}</h2>
                    <p style={{ fontSize:14, color:t.textMuted }}>{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
            {trialEnd && (
              <p style={{ fontSize:14, marginBottom:16 }}>
                Your trial ends <strong>{trialEnd} (Eastern Time)</strong>. You can cancel before then in Billing.
              </p>
            )}
          </>
        ) : (
          <p style={{ marginBottom:20 }}>
            We could not confirm a completed checkout from this link. If you just paid, do not pay again. Refresh this page or contact Shane for help.
          </p>
        )}
        <p style={{ fontSize:14, color:t.textDim }}>
          {showSteps ? 'No email yet? Check your spam or junk folder. ' : 'Questions? '}
          <a href="mailto:shane@srgfit.training" style={{ color:t.teal, textDecoration:'underline', whiteSpace:'nowrap' }}>Email Coach Shane</a>
        </p>
        <p style={{ fontSize:14, marginTop:14 }}>
          Already have an account? <a href="/login" style={{ color:t.teal, fontWeight:700, textDecoration:'underline' }}>Sign in</a>
        </p>
        <p style={{ marginTop:24, fontSize:12, color:t.textDim }}>Be Kind to Yourself &amp; Stay Awesome 💪</p>
      </div>
    </div>
  )
}
