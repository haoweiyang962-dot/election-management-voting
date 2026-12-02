import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { api } from '../api'
import { ApiError } from '../api/client'
import type { Election, Paginated, Voter, VoterOption } from '../api/types'
import { AppRoutes } from '../routes/AppRoutes'
import { AuthContext } from '../store/auth-context'

const election: Election = {
  id: '9007199254740993',
  title: 'Community election',
  position_title: 'Representative',
  description: null,
  created_by: '1',
  status: 'DRAFT',
  privacy_mode: 'FORCED_ANONYMOUS',
  starts_at: '2026-10-20T01:00:00Z',
  ends_at: '2026-10-20T09:00:00Z',
  results_published_at: null,
  created_at: '',
  updated_at: '',
}
const voter: Voter = {
  election_id: election.id,
  user_id: '18446744073709551615',
  display_name: 'Alex Morgan',
  vote_quota: 1,
  created_at: '',
  updated_at: '',
}
const roster: Paginated<Voter> = { data: [voter], meta: { page: 1, page_size: 20, total: 1 } }
const directory: Paginated<VoterOption> = {
  data: [
    { user_id: '18446744073709551615', display_name: 'Alex Morgan' },
    { user_id: '9007199254740993', display_name: 'Sam Lee' },
  ],
  meta: { page: 1, page_size: 100, total: 2 },
}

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
      <MemoryRouter initialEntries={[`/elections/${election.id}/voters`]}>
        <AppRoutes />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

function setup(record: Election = election) {
  const detail = vi.spyOn(api, 'election').mockResolvedValue({ data: record })
  const read = vi.spyOn(api, 'voters').mockResolvedValue(roster)
  const accounts = vi.spyOn(api, 'eligibleVoters').mockResolvedValue(directory)
  return { detail, read, accounts }
}

describe('voter roll account picker', () => {
  it('offers the active accounts with names and exact string IDs', async () => {
    setup()
    mount()
    const picker = await screen.findByLabelText('Choose an account')
    expect(picker).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: `Alex Morgan · ID ${voter.user_id}` }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Sam Lee · ID 9007199254740993' }),
    ).toBeInTheDocument()
  })

  it('fills the ID field from the chosen account and submits that exact string', async () => {
    setup()
    const add = vi.spyOn(api, 'addVoter').mockResolvedValue({ data: voter })
    mount()
    const picker = await screen.findByLabelText('Choose an account')
    fireEvent.change(picker, { target: { value: '9007199254740993' } })
    expect(picker).toHaveValue('9007199254740993')
    expect(screen.getByLabelText('Voter ID')).toHaveValue('9007199254740993')
    fireEvent.click(screen.getByRole('button', { name: 'Add voter' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith(election.id, '9007199254740993'))
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('keeps manual input usable for IDs outside the directory', async () => {
    setup()
    mount()
    const picker = await screen.findByLabelText('Choose an account')
    const input = screen.getByLabelText('Voter ID')
    fireEvent.change(picker, { target: { value: voter.user_id } })
    fireEvent.change(input, { target: { value: '764' } })
    expect(picker).toHaveValue('')
    expect(input).toHaveValue('764')
  })

  it('keeps the current account directory when the roll is refreshed', async () => {
    const { read, accounts } = setup()
    mount()
    await screen.findByLabelText('Choose an account')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh roll' }))
    await screen.findByLabelText('Choose an account')
    expect(read).toHaveBeenCalledTimes(2)
    expect(accounts).toHaveBeenCalledTimes(1)
  })

  it('keeps the ID field as the only entry point when no account is available', async () => {
    setup()
    vi.spyOn(api, 'eligibleVoters').mockResolvedValue({
      ...directory,
      data: [],
      meta: { ...directory.meta, total: 0 },
    })
    mount()
    await screen.findByText(voter.display_name)
    await waitFor(() =>
      expect(screen.queryByLabelText('Choose an account')).not.toBeInTheDocument(),
    )
    expect(screen.getByLabelText('Voter ID')).toBeInTheDocument()
  })

  it('degrades to manual entry when the account directory cannot be read', async () => {
    setup()
    vi.spyOn(api, 'eligibleVoters').mockRejectedValue(new ApiError('NETWORK_ERROR'))
    mount()
    await screen.findByText(voter.display_name)
    await waitFor(() =>
      expect(screen.queryByLabelText('Choose an account')).not.toBeInTheDocument(),
    )
    expect(screen.getByLabelText('Voter ID')).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not request the account directory for a read-only roll', async () => {
    const { accounts } = setup({ ...election, status: 'OPEN' })
    mount()
    await screen.findByText(voter.display_name)
    expect(screen.queryByLabelText('Choose an account')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Voter ID')).not.toBeInTheDocument()
    expect(accounts).not.toHaveBeenCalled()
  })
})
