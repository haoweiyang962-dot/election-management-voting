import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { api } from '../api'
import { ApiError } from '../api/client'
import { AuthContext } from '../store/auth-context'
import type { AuthState } from '../store/auth-context'
import { AuthProvider } from '../store/AuthContext'
import LoginPage from './LoginPage'

function state(error: unknown = null): AuthState {
  return {
    user: null,
    loading: false,
    error,
    restore: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn(),
  }
}

function mount(auth?: AuthState) {
  const form = (
    <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/elections' } }]}>
      <LoginPage />
    </MemoryRouter>
  )
  render(
    auth ? (
      <AuthContext.Provider value={auth}>{form}</AuthContext.Provider>
    ) : (
      <AuthProvider>{form}</AuthProvider>
    ),
  )
}

async function submit() {
  const button = screen.getByRole('button', { name: 'Sign in' })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
}

describe('login failure feedback', () => {
  it('drops the rejected attempt message as soon as a credential is edited', () => {
    mount(state(new ApiError('INVALID_CREDENTIALS', 401)))
    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect username or password')

    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Second123' } })

    // The provider still holds the old failure; the form must not keep showing it
    // next to the credentials being retyped.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('announces a later failure again after an edit cleared the first one', async () => {
    const login = vi.spyOn(api, 'login').mockRejectedValue(new ApiError('INVALID_CREDENTIALS', 401))
    mount()

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin' } })
    const password = screen.getByLabelText('Password')
    fireEvent.change(password, { target: { value: 'First123' } })
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect username or password')

    fireEvent.change(password, { target: { value: 'Second123' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect username or password')
    expect(login).toHaveBeenLastCalledWith('admin', 'Second123')
  })

  it('hides a failure when the credentials changed while login was pending', async () => {
    let rejectLogin!: (error: ApiError) => void
    vi.spyOn(api, 'login').mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectLogin = reject
        }),
    )
    mount()

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin' } })
    const password = screen.getByLabelText('Password')
    fireEvent.change(password, { target: { value: 'First123' } })
    await submit()
    fireEvent.change(password, { target: { value: 'Second123' } })
    rejectLogin(new ApiError('INVALID_CREDENTIALS', 401))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled())
    expect(password).toHaveValue('Second123')
    expect(password).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('associates the failure with both fields so it is read out on focus', () => {
    mount(state(new ApiError('INVALID_CREDENTIALS', 401)))

    const message = document.getElementById('login-error')
    expect(message).toHaveTextContent('Incorrect username or password')
    for (const label of ['Username', 'Password']) {
      const input = screen.getByLabelText(label)
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(input).toHaveAttribute('aria-describedby', 'login-error')
    }
  })

  it('keeps the empty form free of invalid-state attributes', () => {
    mount(state())

    for (const label of ['Username', 'Password']) {
      const input = screen.getByLabelText(label)
      expect(input).not.toHaveAttribute('aria-invalid')
      expect(input).not.toHaveAttribute('aria-describedby')
    }
  })
})
