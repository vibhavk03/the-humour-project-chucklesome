import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/supabase/client', () => ({ supabase: null }))
import { buildStudyAnalytics, type ResultCaption, type StudyRating } from '@/services/study-results.service'
import StudyFlavorBreakdown from './StudyFlavorBreakdown'

const imported = (id: number, name: string, sourceId: number): ResultCaption => ({
  id, caption_id: `caption-${id}`, captions: {
    content: `Caption ${id}`, humor_flavor_id: null, humor_flavors: null,
    metadata: { flavor_name: name, flavor_id: sourceId },
  },
})
const vote = (id: number, mapping: number): StudyRating => ({
  id, caption_id: `caption-${mapping}`, study_caption_mapping_id: mapping,
  profile_id: 'private-participant-id', vote_value: 'funny', created_datetime_utc: '2026-11-10T12:00:00Z',
})
const render = (captions: ResultCaption[], ratings: StudyRating[]) => renderToStaticMarkup(
  createElement(StudyFlavorBreakdown, { analytics: buildStudyAnalytics(captions, ratings) }),
)

describe('StudyFlavorBreakdown', () => {
  it('compares two or more flavors with source IDs and Funny %', () => {
    const html = render([imported(1, 'Imported recipe', 1517), imported(2, 'Other recipe', 1600)], [vote(1, 1)])
    expect(html).toContain('Imported recipe')
    expect(html).toContain('Other recipe')
    expect(html).toContain('Source 1517')
    expect(html).toContain('Imported label')
    expect(html).toContain('Funny %')
    expect(html).not.toContain('/humor-flavor/1517')
    expect(html).not.toContain('private-participant-id')
    expect(html).not.toContain('NaN')
    expect(html.indexOf('>Id</th>')).toBeLessThan(html.indexOf('>Humor flavor</th>'))
  })

  it('renders nothing when there is only one flavor, no attribution, or no captions', () => {
    const unknown = { ...imported(2, 'x', 1), captions: { ...imported(2, 'x', 1).captions!, metadata: null } }
    expect(render([imported(1, 'Only recipe', 1517)], [vote(1, 1)])).toBe('')
    expect(render([imported(1, 'Only recipe', 1517), unknown], [])).toBe('')
    expect(render([], [])).toBe('')
  })
})
