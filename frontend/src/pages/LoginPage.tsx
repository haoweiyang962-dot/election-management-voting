import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useAuth } from '../hooks/useAuth'
import { errorMessage } from '../shared/errors'

export default function LoginPage() {
  const { user, loading, error, signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const from = (location.state as { from?: string } | null)?.from || '/'
  // A rejected attempt leaves the provider error in place until the next
  // sign-in. Keep it on screen while the user edits, but drop it as soon as a
  // field changes so a stale message cannot contradict the credentials being
  // retyped. A new failure replaces the object and shows again.
  const [hiddenError, setHiddenError] = useState<unknown>(null)
  const visibleError = error && error !== hiddenError ? error : null

  function edit(next: string, apply: (value: string) => void) {
    apply(next)
    if (error) setHiddenError(error)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    try {
      await signIn(username, password)
      navigate(from, { replace: true })
    } catch {
      // AuthProvider exposes the failure in its error state.
    } finally {
      setSubmitting(false)
    }
  }

  if (user) {
    return (
      <div className="wrap">
        <section className="state">
          <h1>Signed in</h1>
          <p>
            {user.display_name} ({user.username} · {user.role === 'ADMIN' ? 'Admin' : 'Voter'})
          </p>
          <p className="actions">
            <Link to="/">Continue to elections</Link>
          </p>
        </section>
      </div>
    )
  }

  return (
    <div className="login" lang="en">
      <div className="lgl">
        <div className="brandrow">
          <b>Civic</b>
          <span className="sep" />
          <span>Election Management &amp; Voting System</span>
        </div>
        <div className="lglcenter">
          <h1>Sign in</h1>
          <p className="lglead">Continue with your account.</p>
        </div>
      </div>
      <div className="lgr">
        <form className="lgbox" onSubmit={handleSubmit}>
          <label className="lfield">
            <span>Username</span>
            <input
              name="username"
              autoComplete="username"
              value={username}
              aria-invalid={visibleError ? true : undefined}
              aria-describedby={visibleError ? 'login-error' : undefined}
              onChange={(e) => edit(e.target.value, setUsername)}
            />
          </label>
          <label className="lfield">
            <span>Password</span>
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              aria-invalid={visibleError ? true : undefined}
              aria-describedby={visibleError ? 'login-error' : undefined}
              onChange={(e) => edit(e.target.value, setPassword)}
            />
          </label>
          <div className="lerr-slot">
            {visibleError ? (
              <p className="lerr" id="login-error" role="alert">
                {errorMessage(visibleError)}
              </p>
            ) : null}
          </div>
          <button
            className="lbtn"
            type="submit"
            disabled={submitting || loading || !username || !password}
          >
            Sign in
          </button>
          <p className="lsub">Use a pre-seeded account; there is no self-registration.</p>
        </form>
      </div>
    </div>
  )
}
