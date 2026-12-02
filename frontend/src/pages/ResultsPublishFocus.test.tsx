import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { api } from '../api'
import { ApiError } from '../api/client'
import type { Election, Result } from '../api/types'
import { AppRoutes } from '../routes/AppRoutes'
import { AuthContext } from '../store/auth-context'

const election: Election = {
  id: '9007199254740993',
  title: 'Community election',
  position_title: 'Representative',
  description: null,
  created_by: '1',
  status: 'CLOSED',
  privacy_mode: 'FORCED_ANONYMOUS',
  starts_at: '2026-10-20T01:00:00Z',
  ends_at: '2026-10-20T09:00:00Z',
  results_published_at: null,
  created_at: '',
  updated_at: '',
}
const count: Result = {
  election_id: election.id,
  position_title: election.position_title,
  results_published_at: null,
  total_votes: 3,
  candidates: [
    { candidate_id: '9007199254740995', name: 'Avery Chen', vote_count: 3 },
    { candidate_id: '9007199254740996', name: 'Sam Lee', vote_count: 0 },
  ],
  winner_candidate_id: '9007199254740995',
}
const publishedAt = '2026-10-20T10:00:00Z'

function mount() {
  return render(
    <AuthContext.Provider
      value={{
        user: {
          id: '1',
          username: 'admin',
          display_name: 'Admin',
          role: 'ADMIN',
          status: 'ACTIVE',
          created_at: '',
          updated_at: '',
        },
        loading: false,
        error: null,
        restore: vi.fn(),
        signIn: vi.fn(),
        signOut: vi.fn(),
      }}
    >
      <MemoryRouter initialEntries={[`/elections/${election.id}/results`]}>
        <AppRoutes />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('results publication focus', () => {
  it('moves focus to the replacement action after publishing instead of dropping it', async () => {
    vi.spyOn(api, 'election').mockResolvedValue({ data: election })
    vi.spyOn(api, 'results').mockResolvedValue({ data: count })
    vi.spyOn(api, 'publishResults').mockResolvedValue({
      data: { ...count, results_published_at: publishedAt },
    })

    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Publish results' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm publication' }))

    // The confirmation used to hand focus back to a button that publishing
    // removed, so the keyboard position fell to the document body.
    const print = await screen.findByRole('button', { name: 'Print results' })
    await waitFor(() => expect(print).toHaveFocus())
    expect(document.activeElement).not.toBe(document.body)
  })

  it('does not steal focus when the page loads an already published result', async () => {
    vi.spyOn(api, 'election').mockResolvedValue({
      data: { ...election, results_published_at: publishedAt },
    })
    vi.spyOn(api, 'results').mockResolvedValue({
      data: { ...count, results_published_at: publishedAt },
    })

    mount()

    const print = await screen.findByRole('button', { name: 'Print results' })
    expect(print).not.toHaveFocus()
    expect(document.activeElement).toBe(document.body)
  })

  it('does not focus print when a refresh discovers publication after a failed write', async () => {
    vi.spyOn(api, 'election')
      .mockResolvedValueOnce({ data: election })
      .mockResolvedValue({ data: { ...election, results_published_at: publishedAt } })
    vi.spyOn(api, 'results')
      .mockResolvedValueOnce({ data: count })
      .mockResolvedValue({ data: { ...count, results_published_at: publishedAt } })
    vi.spyOn(api, 'publishResults').mockRejectedValue(new ApiError('INTERNAL_ERROR', 500))

    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Publish results' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm publication' }))
    await screen.findByRole('alert')
    const refresh = screen.getByRole('button', { name: 'Refresh results' })
    await waitFor(() => expect(refresh).toBeEnabled())
    fireEvent.click(refresh)

    expect(await screen.findByRole('button', { name: 'Print results' })).not.toHaveFocus()
  })
})
