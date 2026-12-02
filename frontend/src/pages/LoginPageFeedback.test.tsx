import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { ApiError } from '../api/client'
import { AuthContext } from '../store/auth-context'
import type { AuthState } from '../store/auth-context'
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

function mount(auth: AuthState) {
  const tree = (value: AuthState) => (
    <AuthContext.Provider value={value}>
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/elections' } }]}>
        <LoginPage />
      </MemoryRouter>
    </AuthContext.Provider>
  )
  const view = render(tree(auth))
  return {
    rerender: (value: AuthState) => view.rerender(tree(value)),
  }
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

  it('announces a later failure again after an edit cleared the first one', () => {
    const { rerender } = mount(state(new ApiError('INVALID_CREDENTIALS', 401)))

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    rerender(state(new ApiError('INVALID_CREDENTIALS', 401)))

    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect username or password')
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
