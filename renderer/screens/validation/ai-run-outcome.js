// Classify the provider results separately from applied answers: an applied
// random fallback is not a successful model response.
export function getAiRunOutcome(result) {
  const results = Array.isArray(result?.results) ? result.results : []
  const total = results.length
  const errors = results.filter(
    (item) => item?.error || item?.forcedDecisionReason === 'provider_error'
  ).length
  const randomFallbacks = results.filter(
    (item) => item?.forcedDecisionPolicy === 'random'
  ).length
  let status = 'completed'
  if (total > 0 && errors === total) status = 'failed'
  else if (errors > 0 || randomFallbacks > 0) status = 'degraded'
  return {status, total, errors, randomFallbacks}
}
