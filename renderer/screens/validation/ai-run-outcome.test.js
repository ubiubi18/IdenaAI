import {getAiRunOutcome} from './ai-run-outcome'

describe('AI run outcome', () => {
  test('reports complete provider failure despite applied fallback answers', () => {
    const result = {
      answers: [{option: 1}, {option: 2}],
      results: [
        {error: 'HTTP 400', forcedDecisionPolicy: 'random'},
        {error: 'HTTP 400', forcedDecisionPolicy: 'random'},
      ],
    }
    expect(getAiRunOutcome(result)).toEqual({
      status: 'failed',
      total: 2,
      errors: 2,
      randomFallbacks: 2,
    })
  })

  test('reports complete provider failure when every answer was skipped', () => {
    expect(
      getAiRunOutcome({results: [{answer: 'skip', error: 'HTTP 400'}]})
    ).toEqual({status: 'failed', total: 1, errors: 1, randomFallbacks: 0})
  })

  test('reports a partial failure without discarding successful results', () => {
    const result = {results: [{answer: 'left'}, {error: 'timeout'}]}
    expect(getAiRunOutcome(result).status).toBe('degraded')
    expect(result.results[0]).toEqual({answer: 'left'})
  })

  test('distinguishes random fallback from an ordinary skip', () => {
    expect(
      getAiRunOutcome({results: [{forcedDecisionPolicy: 'random'}]}).status
    ).toBe('degraded')
    expect(getAiRunOutcome({results: [{answer: 'skip'}]}).status).toBe(
      'completed'
    )
  })

  test('does not infer failure from missing token usage', () => {
    expect(getAiRunOutcome({results: [{answer: 'right'}]}).status).toBe(
      'completed'
    )
  })

  test('handles absent results without reporting a provider failure', () => {
    expect(getAiRunOutcome(null)).toEqual({
      status: 'completed',
      total: 0,
      errors: 0,
      randomFallbacks: 0,
    })
  })
})
