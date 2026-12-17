import apiClient from '../../shared/api/api-client'
import {sendTransaction} from '../../shared/api/dna'
import {bufferToHex} from '../../shared/utils/string'
import {postJson} from '../../shared/utils/http-client'

export const DNA_LINK_VERSION = `v1`
export const DNA_NONCE_PREFIX = 'signin-'

const SIGN_IN_TIMEOUT_MS = 20000
const MAX_SIGNED_CHALLENGES = 4096
const signedChallenges = new Set()

const CHALLENGE_HOST =
  /^(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d+)?$|^\[[0-9a-f:.]+\](?::\d+)?$/i

export const DNA_SEND_CONFIRM_TRESHOLD = 0.05

export function isValidUrl(string) {
  try {
    return ['https:', 'http:', 'dna:'].includes(new URL(string).protocol)
  } catch (_) {
    global.logger.error('Invalid URL', string)
    return false
  }
}

const isValidDnaSignInToken = (token) =>
  typeof token === 'string' && token.length > 0 && token.length <= 2048

export function isValidDnaUrl(url) {
  try {
    const parsedUrl = new URL(url)
    const endsWithVersion = /v\d{1,3}$/.test(parsedUrl.pathname)
    if (parsedUrl.protocol !== 'dna:' || !endsWithVersion) return false

    if (dnaLinkMethod(parsedUrl) === 'signin') {
      if (
        !(
          parsedUrl.pathname === '/v1' || parsedUrl.pathname === '//signin/v1'
        ) ||
        parsedUrl.username ||
        parsedUrl.password ||
        parsedUrl.port ||
        parsedUrl.hash
      )
        return false

      const {
        token,
        callback_url: callbackUrl,
        nonce_endpoint: nonceEndpoint,
        authentication_endpoint: authenticationEndpoint,
      } = extractQueryParams(parsedUrl, {decodeAgain: false})

      const required = [
        'token',
        'callback_url',
        'nonce_endpoint',
        'authentication_endpoint',
      ]
      if (
        !isValidDnaSignInToken(token) ||
        !required.every(
          (key) => parsedUrl.searchParams.getAll(key).length === 1
        )
      )
        return false

      return isValidDnaSignInUrls({
        callbackUrl,
        nonceEndpoint,
        authenticationEndpoint,
      })
    }

    return true
  } catch {
    return false
  }
}

export function isValidDnaSignInUrls({
  callbackUrl,
  nonceEndpoint,
  authenticationEndpoint,
}) {
  try {
    const [callback, nonce, authentication] = [
      callbackUrl,
      nonceEndpoint,
      authenticationEndpoint,
    ].map((url) => new URL(url))

    return (
      [callback, nonce, authentication].every(
        (url) => url.protocol === 'https:' && !url.username && !url.password
      ) &&
      callback.origin === nonce.origin &&
      callback.origin === authentication.origin
    )
  } catch {
    return false
  }
}

export function dnaLinkMethod(dnaUrl) {
  const {hostname, pathname} = new URL(dnaUrl)
  // Modern URL parsers put the method in the host for dna://<method>/v1.
  // Keep the older path form used by previous desktop clients.
  return pathname.startsWith('//')
    ? pathname.slice(2).split('/')[0]
    : hostname.toLowerCase()
}

export function extractQueryParams(url, {decodeAgain = true} = {}) {
  const {searchParams} = typeof url === 'string' ? new URL(url) : url

  return Array.from(searchParams).reduce(
    (acc, [k, v]) => ({...acc, [k]: decodeAgain ? decodeURIComponent(v) : v}),
    {}
  )
}

export async function startSession(nonceEndpoint, {token, address}) {
  const {data} = await postJson(
    nonceEndpoint,
    {token, address},
    {redirect: 'error', timeout: SIGN_IN_TIMEOUT_MS}
  )

  const {error} = data

  if (error) throw new Error(error)

  const {
    data: {nonce},
  } = data

  if (
    typeof nonce === 'string' &&
    nonce.startsWith(DNA_NONCE_PREFIX) &&
    nonce.length > DNA_NONCE_PREFIX.length &&
    nonce.length <= 2048
  )
    return nonce

  throw new Error('Invalid sign-in challenge')
}

export async function signNonce(nonce) {
  const {
    data: {result, error},
  } = await apiClient().post('/', {
    method: 'dna_sign',
    params: [nonce],
    id: 1,
  })
  if (error) throw new Error(error.message)
  return result
}

export async function authenticate(authenticationEndpoint, {token, signature}) {
  const {data} = await postJson(
    authenticationEndpoint,
    {token, signature},
    {redirect: 'error', timeout: SIGN_IN_TIMEOUT_MS}
  )

  const {error} = data

  if (error) throw new Error(error)

  const {
    data: {authenticated},
  } = data

  if (authenticated) return true

  throw new Error('Error authenticating identity')
}

// Felix's Desktop fork recognizes an optional signin-<host>/<challenge> form.
// Keep compatibility with the standard's older opaque nonces; only a website
// can enforce single use across wallet restarts or different wallet clients.
function assertChallengeSite(nonce, authenticationEndpoint) {
  const challenge = nonce.slice(DNA_NONCE_PREFIX.length)
  const slash = challenge.indexOf('/')
  if (slash < 0) return
  const namedHost = challenge.slice(0, slash).toLowerCase()
  const expectedHost = new URL(authenticationEndpoint).host
  const namesHost =
    namedHost === expectedHost ||
    namedHost === 'localhost' ||
    (CHALLENGE_HOST.test(namedHost) && /[.:]/.test(namedHost))
  if (
    namesHost &&
    (namedHost !== expectedHost || slash === challenge.length - 1)
  )
    throw new Error('Sign-in challenge does not match the website')
}

export async function signInWithDna({
  address,
  token,
  callbackUrl,
  nonceEndpoint,
  authenticationEndpoint,
}) {
  if (
    !/^0x[0-9a-f]{40}$/i.test(address || '') ||
    !isValidDnaSignInToken(token) ||
    !isValidDnaSignInUrls({callbackUrl, nonceEndpoint, authenticationEndpoint})
  )
    throw new Error('Invalid sign-in request')

  const nonce = await startSession(nonceEndpoint, {token, address})
  assertChallengeSite(nonce, authenticationEndpoint)

  // Reserve before signing, including simultaneous confirmations and uncertain
  // failures. A retry must obtain a fresh challenge from the requesting site.
  const key = `${address.toLowerCase()}:${nonce}`
  if (signedChallenges.has(key))
    throw new Error('Sign-in challenge already used')
  if (signedChallenges.size >= MAX_SIGNED_CHALLENGES)
    throw new Error('Sign-in challenge limit reached; restart IdenaAI')
  signedChallenges.add(key)

  const signature = await signNonce(nonce)
  if (typeof signature !== 'string' || !/^0x[0-9a-f]{130}$/i.test(signature))
    throw new Error('Invalid sign-in signature')
  await authenticate(authenticationEndpoint, {token, signature})
}

export async function sendDna({from, to, amount, comment}) {
  const {result, error} = await sendTransaction(
    from,
    to,
    amount,
    bufferToHex(new TextEncoder().encode(comment))
  )

  if (error) throw new Error(error.message)

  return result
}

export function appendTxHash(url, hash) {
  const txUrl = new URL(url)
  txUrl.searchParams.append('tx', hash)
  return txUrl
}

export async function handleCallbackUrl(
  callbackUrl,
  callbackFormat,
  {onJson, onHtml}
) {
  switch (callbackFormat) {
    case 'json': {
      return onJson(
        await (
          await fetch(callbackUrl, {
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
          })
        ).json()
      )
    }
    default:
      return onHtml({
        url: typeof callbackUrl === 'string' ? callbackUrl : callbackUrl.href,
      })
  }
}
