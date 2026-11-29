const {parseRemoteUrl} = require('../url-policy')

function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '')
}

function stripControlCharacters(value) {
  return String(value || '')
    .split('')
    .map((char) => {
      const code = char.charCodeAt(0)
      return code < 32 || code === 127 ? '' : char
    })
    .join('')
}

function toTokenNumber(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
}

function normalizeOpenAiUsage(usage = {}) {
  return {
    promptTokens: toTokenNumber(usage.prompt_tokens),
    completionTokens: toTokenNumber(usage.completion_tokens),
    totalTokens: toTokenNumber(usage.total_tokens),
  }
}

function normalizePath(value, fallback) {
  const raw = stripControlCharacters(value || fallback || '').trim()
  if (!raw) return fallback

  try {
    const parsed = new URL(
      raw.startsWith('/') ? raw : `/${raw}`,
      'https://provider.local'
    )
    return parsed.pathname || fallback
  } catch {
    return fallback
  }
}

function normalizeProviderBaseUrl(value, fallback) {
  const raw = stripControlCharacters(value || fallback || '').trim()

  try {
    const parsed = new URL(raw)
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('unsupported protocol')
    }
    if (parsed.username || parsed.password) {
      throw new Error('embedded credentials are not allowed')
    }
    parsed.search = ''
    parsed.hash = ''
    return trimTrailingSlash(parsed.toString())
  } catch {
    throw new Error(
      'Provider base URL must be an http(s) URL without embedded credentials'
    )
  }
}

function resolveOpenAiEndpoint(providerConfig = {}) {
  const config = providerConfig || {}
  const baseUrl = normalizeProviderBaseUrl(
    config.baseUrl || 'https://api.openai.com/v1'
  )
  const chatPath = normalizePath(config.chatPath, '/chat/completions')
  return `${baseUrl}${chatPath}`
}

function resolveOpenAiModelsEndpoint(providerConfig = {}) {
  const config = providerConfig || {}
  const baseUrl = normalizeProviderBaseUrl(
    config.baseUrl || 'https://api.openai.com/v1'
  )
  const modelsPath = normalizePath(config.modelsPath, '/models')
  return `${baseUrl}${modelsPath}`
}

function resolveOpenAiImagesEndpoint(providerConfig = {}) {
  const config = providerConfig || {}
  const baseUrl = normalizeProviderBaseUrl(
    config.baseUrl || 'https://api.openai.com/v1'
  )
  const imagesPath = normalizePath(config.imagesPath, '/images/generations')
  return `${baseUrl}${imagesPath}`
}

function normalizeOpenAiModelList(data) {
  let items = []
  if (Array.isArray(data && data.data)) {
    items = data.data
  } else if (Array.isArray(data && data.models)) {
    items = data.models
  }

  return items
    .map((item) => {
      if (typeof item === 'string') {
        return item.trim()
      }
      if (item && typeof item === 'object') {
        const candidate =
          item.id || item.model || item.name || item.slug || item.alias
        return String(candidate || '').trim()
      }
      return ''
    })
    .filter(Boolean)
}

function createAuthHeaders(apiKey, providerConfig = {}) {
  const config = providerConfig || {}
  const headerName = normalizeHeaderName(
    config.authHeader || 'Authorization',
    'Authorization'
  )
  const prefix = config.authPrefix == null ? 'Bearer' : config.authPrefix
  const normalizedPrefix = stripControlCharacters(prefix || '').trim()
  const headerValue = normalizedPrefix
    ? `${normalizedPrefix} ${apiKey}`
    : String(apiKey || '')
  const baseHeaders = {
    [headerName || 'Authorization']: headerValue,
  }

  const extraHeaders =
    config && config.extraHeaders && typeof config.extraHeaders === 'object'
      ? config.extraHeaders
      : null

  if (!extraHeaders) {
    return baseHeaders
  }

  return Object.keys(extraHeaders).reduce(
    (acc, key) => {
      const headerKey = normalizeHeaderName(key, '')
      if (!headerKey) return acc
      if (isReservedAuthHeader(headerKey, headerName)) return acc
      acc[headerKey] = stripControlCharacters(extraHeaders[key] || '')
      return acc
    },
    {...baseHeaders}
  )
}

function normalizeHeaderName(value, fallback) {
  const headerName = stripControlCharacters(value || fallback || '').trim()
  if (!headerName) {
    return fallback
  }
  if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(headerName)) {
    if (fallback) {
      return fallback
    }
    return ''
  }
  return headerName
}

function isReservedAuthHeader(headerName, authHeaderName) {
  const normalized = String(headerName || '').toLowerCase()
  const auth = String(authHeaderName || '').toLowerCase()
  return (
    normalized === auth ||
    normalized === 'authorization' ||
    normalized === 'x-api-key'
  )
}

function getRemoteError(error) {
  const data = error && error.response && error.response.data
  if (data && typeof data === 'object' && data.error && data.error !== null) {
    return data.error
  }
  return data && typeof data === 'object' ? data : {}
}

function shouldRetryWithCompatibilityVariant(error) {
  const status = error && error.response && error.response.status
  if (status !== 400) {
    return false
  }

  const remote = getRemoteError(error)
  const code = String(remote.code || '')
    .trim()
    .toLowerCase()
  const type = String(remote.type || '')
    .trim()
    .toLowerCase()
  const param = String(remote.param || '')
    .trim()
    .toLowerCase()
  const message = String(remote.message || '')
    .trim()
    .toLowerCase()

  const marker = [code, type, param, message].join(' ')
  return (
    marker.includes('unsupported_parameter') ||
    marker.includes('unsupported parameter') ||
    marker.includes('not supported') ||
    marker.includes('max_tokens') ||
    marker.includes('max_completion_tokens') ||
    marker.includes('response_format') ||
    marker.includes('temperature') ||
    marker.includes('reasoning_effort') ||
    marker.includes('service_tier')
  )
}

function buildMessageContent(prompt, images = []) {
  if (!Array.isArray(images) || images.length === 0) {
    return prompt
  }
  return [
    {type: 'text', text: prompt},
    ...images.map((url) => ({
      type: 'image_url',
      image_url: {url},
    })),
  ]
}

function buildOpenAiPayload({
  model,
  prompt,
  systemPrompt,
  images,
  profile,
  tokenField,
  includeTemperature,
  includeResponseFormat,
  includeServiceTier,
  includeReasoningEffort,
  responseFormat,
  serviceTier,
  reasoningEffort,
}) {
  const payload = {
    model,
    messages: [
      ...(String(systemPrompt || '').trim()
        ? [{role: 'system', content: String(systemPrompt).trim()}]
        : []),
      {
        role: 'user',
        content: buildMessageContent(prompt, images),
      },
    ],
  }

  if (includeTemperature) {
    payload.temperature = profile.temperature
  }

  if (tokenField && Number(profile.maxOutputTokens) > 0) {
    payload[tokenField] = Number(profile.maxOutputTokens)
  }

  if (includeResponseFormat) {
    payload.response_format =
      responseFormat && typeof responseFormat === 'object'
        ? responseFormat
        : {
            type: 'json_object',
          }
  }

  if (includeServiceTier && serviceTier) {
    payload.service_tier = serviceTier
  }

  if (includeReasoningEffort && reasoningEffort) {
    payload.reasoning_effort = reasoningEffort
  }

  return payload
}

function providerExtraBody(providerConfig = {}) {
  const extraBody = providerConfig && providerConfig.extraBody
  if (!extraBody || typeof extraBody !== 'object' || Array.isArray(extraBody)) {
    return null
  }
  return extraBody
}

function applyProviderExtraBody(payload, providerConfig = {}) {
  const extraBody = providerExtraBody(providerConfig)
  if (!extraBody) {
    return payload
  }

  // Provider defaults may add compatibility flags, but the generated payload
  // remains authoritative for core chat fields and safety-controlled options.
  return {
    ...extraBody,
    ...payload,
  }
}

function normalizeModelPayload(payload, providerConfig = {}) {
  const {hostname} = new URL(resolveOpenAiEndpoint(providerConfig))
  if (hostname === 'api.deepseek.com') {
    const deepseekPayload = {...payload}
    // DeepSeek's Chat API supports JSON objects, not OpenAI JSON schemas.
    // The bridge still validates the resulting story against its full schema.
    if (deepseekPayload.response_format?.type === 'json_schema') {
      deepseekPayload.response_format = {type: 'json_object'}
    }
    delete deepseekPayload.service_tier
    if (deepseekPayload.max_completion_tokens !== undefined) {
      deepseekPayload.max_tokens =
        deepseekPayload.max_tokens ?? deepseekPayload.max_completion_tokens
      delete deepseekPayload.max_completion_tokens
    }
    // Keep time-bounded tasks in non-thinking mode unless reasoning is requested.
    const effort = deepseekPayload.reasoning_effort || 'none'
    deepseekPayload.reasoning_effort =
      {minimal: 'low', medium: 'high', xhigh: 'high'}[effort] || effort
    deepseekPayload.thinking = {
      type:
        deepseekPayload.reasoning_effort === 'none' ? 'disabled' : 'enabled',
    }
    if (deepseekPayload.thinking.type === 'enabled')
      delete deepseekPayload.temperature
    return deepseekPayload
  }
  const model = String(payload.model || '')
  const isGpt6Astra = /^gpt-6-astra(?:-|$)/u.test(model)
  const isGpt6Sol = /^gpt-6-sol(?:-|$)/u.test(model)
  if (!isGpt6Astra && !isGpt6Sol) return payload

  const normalized = {...payload}
  if (isGpt6Astra || normalized.reasoning_effort !== 'none') {
    for (const parameter of [
      'temperature',
      'top_p',
      'top_logprobs',
      'logprobs',
    ]) {
      delete normalized[parameter]
    }
  }
  if (normalized.max_tokens !== undefined) {
    if (normalized.max_completion_tokens === undefined) {
      normalized.max_completion_tokens = normalized.max_tokens
    }
    delete normalized.max_tokens
  }
  if (
    (isGpt6Astra &&
      (!normalized.reasoning_effort ||
        ['none', 'minimal'].includes(normalized.reasoning_effort))) ||
    (isGpt6Sol && normalized.reasoning_effort === 'minimal')
  ) {
    normalized.reasoning_effort = 'low'
  }
  if (normalized.prompt_cache_retention !== undefined) {
    delete normalized.prompt_cache_retention
    normalized.prompt_cache_options = {ttl: '30m'}
  }
  if (
    hostname === 'eu.api.openai.com' &&
    ['fast', 'priority'].includes(normalized.service_tier)
  ) {
    normalized.service_tier = 'default'
  }
  return normalized
}

function dedupePayloadVariants(payloads) {
  const seen = new Set()
  const result = []
  payloads.forEach((payload) => {
    const marker = JSON.stringify(payload)
    if (seen.has(marker)) return
    seen.add(marker)
    result.push(payload)
  })
  return result
}

function stringifyJsonLike(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch (error) {
    return ''
  }
}

function buildOpenAiPayloadVariants({
  model,
  prompt,
  systemPrompt,
  images,
  profile,
  promptOptions = {},
  providerConfig = {},
}) {
  const structuredOutput =
    promptOptions &&
    promptOptions.structuredOutput &&
    typeof promptOptions.structuredOutput === 'object'
      ? promptOptions.structuredOutput
      : null
  const responseFormat =
    structuredOutput &&
    structuredOutput.responseFormat &&
    typeof structuredOutput.responseFormat === 'object'
      ? structuredOutput.responseFormat
      : null
  const serviceTier = String(promptOptions.openAiServiceTier || '').trim()
  const reasoningEffort = String(
    promptOptions.openAiReasoningEffort || ''
  ).trim()
  const includeTemperature = !(providerConfig && providerConfig.omitTemperature)

  const payloads = [
    buildOpenAiPayload({
      model,
      prompt,
      systemPrompt,
      images,
      profile,
      tokenField: 'max_tokens',
      includeTemperature,
      includeResponseFormat: true,
      includeServiceTier: true,
      includeReasoningEffort: true,
      responseFormat,
      serviceTier,
      reasoningEffort,
    }),
    buildOpenAiPayload({
      model,
      prompt,
      systemPrompt,
      images,
      profile,
      tokenField: 'max_completion_tokens',
      includeTemperature,
      includeResponseFormat: true,
      includeServiceTier: true,
      includeReasoningEffort: true,
      responseFormat,
      serviceTier,
      reasoningEffort,
    }),
    buildOpenAiPayload({
      model,
      prompt,
      systemPrompt,
      images,
      profile,
      tokenField: 'max_completion_tokens',
      includeTemperature,
      includeResponseFormat: false,
      includeServiceTier: true,
      includeReasoningEffort: true,
      serviceTier,
      reasoningEffort,
    }),
    buildOpenAiPayload({
      model,
      prompt,
      systemPrompt,
      images,
      profile,
      tokenField: 'max_completion_tokens',
      includeTemperature: false,
      includeResponseFormat: false,
      includeServiceTier: true,
      includeReasoningEffort: true,
      serviceTier,
      reasoningEffort,
    }),
    buildOpenAiPayload({
      model,
      prompt,
      systemPrompt,
      images,
      profile,
      tokenField: 'max_completion_tokens',
      includeTemperature: false,
      includeResponseFormat: false,
      includeServiceTier: true,
      includeReasoningEffort: false,
      serviceTier,
      reasoningEffort,
    }),
    buildOpenAiPayload({
      model,
      prompt,
      systemPrompt,
      images,
      profile,
      tokenField: 'max_completion_tokens',
      includeTemperature: false,
      includeResponseFormat: false,
      includeServiceTier: false,
      includeReasoningEffort: false,
      serviceTier,
      reasoningEffort,
    }),
    buildOpenAiPayload({
      model,
      prompt,
      systemPrompt,
      images,
      profile,
      tokenField: null,
      includeTemperature: false,
      includeResponseFormat: false,
      includeServiceTier: false,
      includeReasoningEffort: false,
      serviceTier,
      reasoningEffort,
    }),
  ].map((payload) =>
    normalizeModelPayload(
      applyProviderExtraBody(
        /^gpt-6-astra(?:-|$)/u.test(model) &&
          Number(profile.maxOutputTokens) > 0
          ? {...payload, max_completion_tokens: profile.maxOutputTokens}
          : payload,
        providerConfig
      ),
      providerConfig
    )
  )

  return dedupePayloadVariants(payloads)
}

function extractOpenAiRawText(message) {
  const parsed = message && message.parsed
  const content = message && message.content
  const reasoningContent =
    message && typeof message.reasoning_content === 'string'
      ? message.reasoning_content
      : ''
  const functionCall = message && message.function_call
  const toolCalls =
    message && Array.isArray(message.tool_calls) ? message.tool_calls : []

  if (parsed && typeof parsed === 'object') {
    return stringifyJsonLike(parsed)
  }

  if (
    functionCall &&
    typeof functionCall === 'object' &&
    typeof functionCall.arguments === 'string' &&
    functionCall.arguments.trim()
  ) {
    return functionCall.arguments
  }

  for (const toolCall of toolCalls) {
    const fn =
      toolCall && toolCall.function && typeof toolCall.function === 'object'
        ? toolCall.function
        : null
    if (fn && typeof fn.arguments === 'string' && fn.arguments.trim()) {
      return fn.arguments
    }
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part) return ''
        if (typeof part.text === 'string' && part.text.trim()) {
          return part.text
        }
        if (typeof part.output_text === 'string' && part.output_text.trim()) {
          return part.output_text
        }
        if (part.json && typeof part.json === 'object') {
          return stringifyJsonLike(part.json)
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }

  if (content && typeof content === 'object') {
    if (typeof content.text === 'string' && content.text.trim()) {
      return content.text
    }
    if (typeof content.output_text === 'string' && content.output_text.trim()) {
      return content.output_text
    }
    return stringifyJsonLike(content)
  }

  const rawContent = String(content || '').trim()
  if (rawContent) {
    return rawContent
  }

  return reasoningContent.trim()
}

function extractOpenAiProviderMeta(responseData) {
  const choices =
    responseData && Array.isArray(responseData.choices)
      ? responseData.choices
      : []
  const firstChoice = choices[0] || {}
  const message =
    firstChoice &&
    firstChoice.message &&
    typeof firstChoice.message === 'object'
      ? firstChoice.message
      : {}
  const finishReason = String(firstChoice.finish_reason || '')
    .trim()
    .toLowerCase()
  const refusalText = String(message.refusal || '').trim()

  return {
    finishReason,
    refusal: refusalText,
    safetyBlock: finishReason === 'content_filter',
    truncated: finishReason === 'length',
  }
}

async function postWithCompatibilityFallback({
  httpClient,
  endpoint,
  payloadVariants,
  requestConfig,
}) {
  let lastError = null
  for (let index = 0; index < payloadVariants.length; index += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const payload = payloadVariants[index]
      const response = await httpClient.post(endpoint, payload, requestConfig)
      return {
        response,
        payload,
        compatibilityFallbackUsed: index > 0,
      }
    } catch (error) {
      lastError = error
      const canRetry =
        index + 1 < payloadVariants.length &&
        shouldRetryWithCompatibilityVariant(error)
      if (!canRetry) {
        throw error
      }
    }
  }
  throw lastError || new Error('OpenAI request failed')
}

function buildOpenAiFastModeMeta({
  promptOptions = {},
  payload = {},
  responseData = {},
  compatibilityFallbackUsed = false,
}) {
  const requestedServiceTier = String(
    promptOptions.openAiServiceTier || ''
  ).trim()
  const requestedReasoningEffort = String(
    promptOptions.openAiReasoningEffort || ''
  ).trim()

  if (!requestedServiceTier && !requestedReasoningEffort) {
    return null
  }

  const missingRequestedParameters = []

  if (requestedServiceTier && !payload.service_tier) {
    missingRequestedParameters.push('service_tier')
  }

  if (requestedReasoningEffort && !payload.reasoning_effort) {
    missingRequestedParameters.push('reasoning_effort')
  }

  const appliedServiceTier = String(responseData.service_tier || '')
    .trim()
    .toLowerCase()

  return {
    requested: true,
    requestedServiceTier: requestedServiceTier || null,
    requestedReasoningEffort: requestedReasoningEffort || null,
    appliedServiceTier: appliedServiceTier || null,
    compatibilityFallbackUsed:
      compatibilityFallbackUsed || missingRequestedParameters.length > 0,
    missingRequestedParameters,
    priorityDowngraded:
      requestedServiceTier === 'priority' &&
      Boolean(appliedServiceTier) &&
      appliedServiceTier !== 'priority',
  }
}

async function callOpenAi({
  httpClient,
  apiKey,
  model,
  flip,
  prompt,
  systemPrompt,
  profile,
  providerConfig,
  promptOptions = {},
}) {
  const endpoint = resolveOpenAiEndpoint(providerConfig)
  const images = (
    Array.isArray(flip && flip.images) && flip.images.length
      ? flip.images
      : [flip && flip.leftImage, flip && flip.rightImage]
  ).filter(Boolean)

  const {response, payload, compatibilityFallbackUsed} =
    await postWithCompatibilityFallback({
      httpClient,
      endpoint,
      payloadVariants: buildOpenAiPayloadVariants({
        model,
        prompt,
        systemPrompt,
        images,
        profile,
        promptOptions,
        providerConfig,
      }),
      requestConfig: {
        timeout: profile.requestTimeoutMs,
        headers: createAuthHeaders(apiKey, providerConfig),
      },
    })

  const responseData = response && response.data
  const choices = responseData && responseData.choices
  const message = Array.isArray(choices) && choices.length && choices[0].message
  // Reasoning is not a final answer; an interrupted DeepSeek completion must
  // not be mistaken for a finished decision or story.
  const rawText = extractOpenAiRawText(
    new URL(endpoint).hostname === 'api.deepseek.com' && message
      ? {...message, reasoning_content: ''}
      : message
  )
  const providerMeta = extractOpenAiProviderMeta(responseData)
  const responseServiceTier = String(responseData?.service_tier || '')
    .trim()
    .toLowerCase()
  const fastMode = buildOpenAiFastModeMeta({
    promptOptions,
    payload,
    responseData,
    compatibilityFallbackUsed,
  })

  return {
    rawText,
    usage: normalizeOpenAiUsage(responseData && responseData.usage),
    providerMeta: {
      ...providerMeta,
      serviceTier: responseServiceTier || null,
      fastMode,
    },
  }
}

async function testOpenAiProvider({
  httpClient,
  apiKey,
  model,
  profile,
  providerConfig,
}) {
  const endpoint = resolveOpenAiEndpoint(providerConfig)
  const requestTimeoutMs = Math.max(
    Number(profile && profile.requestTimeoutMs) || 0,
    45 * 1000
  )
  await httpClient.post(
    endpoint,
    normalizeModelPayload(
      {
        model,
        messages: [{role: 'user', content: 'Reply with text: ok'}],
        ...(/^gpt-6-astra(?:-|$)/u.test(model)
          ? {max_completion_tokens: 512}
          : {}),
      },
      providerConfig
    ),
    {
      timeout: requestTimeoutMs,
      headers: createAuthHeaders(apiKey, providerConfig),
    }
  )
}

async function testOpenAiFastMode({
  httpClient,
  apiKey,
  model,
  profile,
  providerConfig,
  serviceTier = 'priority',
  reasoningEffort = 'low',
}) {
  const endpoint = resolveOpenAiEndpoint(providerConfig)
  const requestTimeoutMs = Math.max(
    Number(profile && profile.requestTimeoutMs) || 0,
    45 * 1000
  )
  const response = await httpClient.post(
    endpoint,
    normalizeModelPayload(
      {
        model,
        messages: [
          {
            role: 'user',
            content: 'Reply with the single lowercase word ok.',
          },
        ],
        max_completion_tokens: /^gpt-6-(?:astra|sol)(?:-|$)/u.test(model)
          ? 256
          : 16,
        service_tier: serviceTier,
        reasoning_effort: reasoningEffort,
      },
      providerConfig
    ),
    {
      timeout: requestTimeoutMs,
      headers: createAuthHeaders(apiKey, providerConfig),
    }
  )
  const responseData = response && response.data
  const appliedServiceTier = String(
    (responseData && responseData.service_tier) || ''
  )
    .trim()
    .toLowerCase()

  return {
    requestedServiceTier: serviceTier,
    requestedReasoningEffort: reasoningEffort,
    appliedServiceTier: appliedServiceTier || null,
    priorityDowngraded:
      serviceTier === 'priority' &&
      Boolean(appliedServiceTier) &&
      appliedServiceTier !== 'priority',
  }
}

async function listOpenAiModels({httpClient, apiKey, profile, providerConfig}) {
  const endpoint = resolveOpenAiModelsEndpoint(providerConfig)
  const response = await httpClient.get(endpoint, {
    timeout: profile.requestTimeoutMs,
    headers: createAuthHeaders(apiKey, providerConfig),
  })

  return normalizeOpenAiModelList(response && response.data)
}

function toDataUrlFromBuffer(buffer, mimeType = 'image/png') {
  const encoded = Buffer.from(buffer).toString('base64')
  return `data:${mimeType};base64,${encoded}`
}

async function callOpenAiImage({
  httpClient,
  apiKey,
  model,
  prompt,
  profile,
  providerConfig,
  size = '1024x1024',
  quality = '',
  style = '',
}) {
  const endpoint = resolveOpenAiImagesEndpoint(providerConfig)
  const payload = {
    model,
    prompt,
    size,
    n: 1,
  }

  if (String(quality || '').trim()) {
    payload.quality = String(quality).trim()
  }
  if (String(style || '').trim()) {
    payload.style = String(style).trim()
  }

  const response = await httpClient.post(endpoint, payload, {
    timeout: profile.requestTimeoutMs,
    headers: createAuthHeaders(apiKey, providerConfig),
  })

  const first =
    Array.isArray(response && response.data && response.data.data) &&
    response.data.data.length
      ? response.data.data[0]
      : null

  if (!first) {
    throw new Error('Image generation returned no image data')
  }

  if (first.b64_json) {
    const mimeType =
      String(first.mime_type || 'image/png').trim() || 'image/png'
    return {
      imageDataUrl: `data:${mimeType};base64,${first.b64_json}`,
      revisedPrompt: String(first.revised_prompt || '').trim(),
      usage: normalizeOpenAiUsage(
        response && response.data && response.data.usage
      ),
    }
  }

  if (first.url) {
    const imageUrl = parseRemoteUrl(String(first.url), {
      allowLoopbackHttp: false,
    }).toString()
    const imageResponse = await httpClient.get(imageUrl, {
      responseType: 'arraybuffer',
      timeout: profile.requestTimeoutMs,
      redirect: 'error',
      maxResponseBytes: 20 * 1024 * 1024,
    })

    const mimeType = String(
      (imageResponse &&
        imageResponse.headers &&
        (imageResponse.headers['content-type'] ||
          imageResponse.headers['Content-Type'])) ||
        'image/png'
    )
      .trim()
      .toLowerCase()
      .split(';')[0]

    if (!mimeType.startsWith('image/')) {
      throw new Error('Image generation URL returned a non-image payload')
    }

    return {
      imageDataUrl: toDataUrlFromBuffer(
        imageResponse.data,
        mimeType || 'image/png'
      ),
      revisedPrompt: String(first.revised_prompt || '').trim(),
      usage: normalizeOpenAiUsage(
        response && response.data && response.data.usage
      ),
    }
  }

  throw new Error('Image generation payload did not include b64_json or url')
}

module.exports = {
  callOpenAi,
  callOpenAiImage,
  testOpenAiProvider,
  testOpenAiFastMode,
  listOpenAiModels,
}
