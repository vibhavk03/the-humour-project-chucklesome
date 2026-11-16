import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  gte: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
  in: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  getUser: vi.fn(),
}))
vi.mock('@/utils/supabase/client', () => ({
  supabase: { from: mocks.from, auth: { getUser: mocks.getUser } },
}))
import { CaptionLeaderboardsService, likePercent } from './caption-leaderboards.service'

const detailRow = (id: string) => ({
  id,
  is_featured: id === 'b',
  image_id: `img-${id}`,
  humor_flavors: { slug: `flavor-${id}` },
  images: { image_description: `desc-${id}` },
})

beforeEach(() => {
  vi.resetAllMocks()
  for (const fn of ['from', 'select', 'gte', 'order', 'update', 'eq'] as const) mocks[fn].mockReturnValue(mocks)
  mocks.in.mockImplementation((_column: string, ids: string[]) =>
    Promise.resolve({ data: ids.map(detailRow), error: null })
  )
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin' } }, error: null })
})
afterEach(() => vi.restoreAllMocks())

describe('likePercent', () => {
  it('handles empty and missing totals', () => {
    expect(likePercent(3, 4)).toBe(75)
    expect(likePercent(null, 4)).toBeNull()
    expect(likePercent(0, 0)).toBeNull()
  })
})

describe('caption leaderboard', () => {
  it('sorts most split first, requests one extra row, and merges caption details', async () => {
    mocks.range.mockResolvedValue({
      data: [
        { id: 'a', content: 'A', image_url: 'https://x/a.png', total_votes: 10, likes: 5, dislikes: 5, controversy_score: 0 },
        { id: 'b', content: 'B', image_url: null, total_votes: 8, likes: 6, dislikes: 2, controversy_score: 0.5 },
        { id: 'c', content: 'C', image_url: null, total_votes: 7, likes: 7, dislikes: 0, controversy_score: 1 },
      ],
      error: null,
    })
    const result = await CaptionLeaderboardsService.getLeaderboard({ page: 2, pageSize: 2, minVotes: 20, sort: 'split' })

    expect(mocks.from).toHaveBeenCalledWith('v_caption_controversy')
    expect(mocks.gte).toHaveBeenCalledWith('total_votes', 20)
    expect(mocks.order.mock.calls[0]).toEqual(['controversy_score', { ascending: true, nullsFirst: false }])
    expect(mocks.range).toHaveBeenCalledWith(2, 4)
    expect(mocks.in).toHaveBeenCalledWith('id', ['a', 'b'])
    expect(result.hasMore).toBe(true)
    expect(result.rows.map((row) => row.id)).toEqual(['a', 'b'])
    expect(result.rows[1]).toMatchObject({
      likePercent: 75,
      details: { imageId: 'img-b', flavor: 'flavor-b', isFeatured: true, imageDescription: 'desc-b' },
    })
  })

  it('reports the last page and skips the detail query when empty', async () => {
    mocks.range.mockResolvedValue({ data: [], error: null })
    const result = await CaptionLeaderboardsService.getLeaderboard({ page: 1, pageSize: 25, minVotes: 5, sort: 'split' })
    expect(result).toEqual({ rows: [], hasMore: false })
    expect(mocks.in).not.toHaveBeenCalled()
  })

  it.each([
    ['split', [['controversy_score', true], ['total_votes', false]]],
    ['votes', [['total_votes', false], ['controversy_score', true]]],
    ['likes', [['likes', false], ['total_votes', false]]],
    ['dislikes', [['dislikes', false], ['total_votes', false]]],
  ] as const)('orders the %s sort with a stable id tie-break', async (sort, expected) => {
    mocks.range.mockResolvedValue({ data: [], error: null })
    await CaptionLeaderboardsService.getLeaderboard({ page: 1, pageSize: 25, minVotes: 5, sort })
    expect(mocks.order.mock.calls).toEqual([
      ...expected.map(([column, ascending]) => [column, { ascending, nullsFirst: false }]),
      ['id', { ascending: true }],
    ])
    expect(mocks.gte).toHaveBeenCalledWith('total_votes', 5)
  })

  it('surfaces database errors', async () => {
    mocks.range.mockResolvedValue({ data: null, error: { message: 'permission denied' } })
    await expect(
      CaptionLeaderboardsService.getLeaderboard({ page: 1, pageSize: 25, minVotes: 5, sort: 'split' })
    ).rejects.toThrow('permission denied')
  })
})

describe('setFeatured', () => {
  it('saves the flag with audit fields and returns the stored value', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { is_featured: true }, error: null })
    expect(await CaptionLeaderboardsService.setFeatured('cap', true)).toBe(true)
    expect(mocks.update).toHaveBeenCalledWith({ is_featured: true, modified_by_user_id: 'admin' })
    expect(mocks.eq).toHaveBeenCalledWith('id', 'cap')
  })

  it('fails when no row was updated', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null })
    await expect(CaptionLeaderboardsService.setFeatured('cap', true)).rejects.toThrow('not updated')
  })
})
