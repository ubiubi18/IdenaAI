import apiClient from '../../shared/api/api-client'
import {
  authenticate,
  dnaLinkMethod,
  extractQueryParams,
  isValidDnaSignInUrls,
  isValidDnaUrl,
  signNonce,
  signInWithDna,
  startSession,
} from './utils'

jest.mock('../../shared/api/api-client', () => jest.fn())
jest.mock('../../shared/api/dna', () => ({sendTransaction: jest.fn()}))
jest.mock('../../shared/utils/string', () => ({bufferToHex: jest.fn()}))

const validUrls = {
  callbackUrl: 'https://login.example.test/callback',
  nonceEndpoint: 'https://login.example.test:443/nonce',
  authenticationEndpoint: 'https://login.example.test/authenticate',
}

function signInLink(
  {callbackUrl, nonceEndpoint, authenticationEndpoint},
  scheme = 'dna://signin/v1'
) {
  const link = new URL(scheme)
  link.searchParams.set('token', 'synthetic-session-token')
  if (callbackUrl !== undefined)
    link.searchParams.set('callback_url', callbackUrl)
  if (nonceEndpoint !== undefined)
    link.searchParams.set('nonce_endpoint', nonceEndpoint)
  if (authenticationEndpoint !== undefined)
    link.searchParams.set('authentication_endpoint', authenticationEndpoint)
  return link.href
}

function jsonResponse(data) {
  return {
    ok: true,
    text: async () => JSON.stringify(data),
  }
}

describe('DNA sign-in URL boundary', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.clearAllMocks()
  })

  it('accepts a valid HTTPS sign-in with three same-origin URLs', () => {
    expect(isValidDnaSignInUrls(validUrls)).toBe(true)
    expect(isValidDnaUrl(signInLink(validUrls))).toBe(true)
    expect(dnaLinkMethod(signInLink(validUrls))).toBe('signin')
    expect(
      isValidDnaUrl(signInLink(validUrls, 'dna://request//signin/v1'))
    ).toBe(true)
    expect(dnaLinkMethod('dna://send/v1?amount=1')).toBe('send')
    expect(dnaLinkMethod('dna:////vote/v1')).toBe('vote')
  })

  it('rejects missing or ambiguous sign-in fields and unsupported URL versions', () => {
    const link = new URL(signInLink(validUrls))
    link.searchParams.append('nonce_endpoint', validUrls.nonceEndpoint)
    expect(isValidDnaUrl(link)).toBe(false)
    link.searchParams.delete('nonce_endpoint')
    link.searchParams.set('nonce_endpoint', validUrls.nonceEndpoint)
    link.searchParams.delete('token')
    expect(isValidDnaUrl(link)).toBe(false)
    expect(isValidDnaUrl(signInLink(validUrls, 'dna://signin/v2'))).toBe(false)
    expect(isValidDnaUrl(signInLink(validUrls, 'https://signin/v1'))).toBe(
      false
    )
  })

  it('keeps URL-encoded characters inside the website callback', () => {
    const callbackUrl = 'https://login.example.test/callback?next=%2Fwelcome'
    const link = signInLink({...validUrls, callbackUrl})
    expect(extractQueryParams(link, {decodeAgain: false}).callback_url).toBe(
      callbackUrl
    )
  })

  it.each([
    ['nonce on another origin', {nonceEndpoint: 'https://evil.example/nonce'}],
    [
      'authentication on another origin',
      {authenticationEndpoint: 'https://evil.example/authenticate'},
    ],
    ['HTTP callback', {callbackUrl: 'http://login.example.test/callback'}],
    ['HTTP nonce', {nonceEndpoint: 'http://login.example.test/nonce'}],
    [
      'HTTP authentication',
      {authenticationEndpoint: 'http://login.example.test/authenticate'},
    ],
    ['missing callback', {callbackUrl: undefined}],
    ['malformed callback', {callbackUrl: 'https://%'}],
    ['callback credentials', {callbackUrl: 'https://user@login.example.test/'}],
  ])('rejects %s before opening the sign-in dialog', (_, change) => {
    const urls = {...validUrls, ...change}
    expect(isValidDnaSignInUrls(urls)).toBe(false)
    expect(isValidDnaUrl(signInLink(urls))).toBe(false)
  })

  it('posts both sign-in requests without following redirects', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({data: {nonce: 'signin-example'}}))
      .mockResolvedValueOnce(jsonResponse({data: {authenticated: true}}))

    await expect(
      startSession(validUrls.nonceEndpoint, {
        token: 'test-token',
        address: 'test-address',
      })
    ).resolves.toBe('signin-example')
    await expect(
      authenticate(validUrls.authenticationEndpoint, {
        token: 'test-token',
        signature: 'test-signature',
      })
    ).resolves.toBe(true)

    expect(global.fetch).toHaveBeenNthCalledWith(
      1,
      new URL(validUrls.nonceEndpoint).toString(),
      expect.objectContaining({method: 'POST', redirect: 'error'})
    )
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      validUrls.authenticationEndpoint,
      expect.objectContaining({method: 'POST', redirect: 'error'})
    )
  })

  const request = {
    ...validUrls,
    token: 'test-token',
    address: `0x${'a'.repeat(40)}`,
  }
  const signature = `0x${'b'.repeat(130)}`

  it('rejects a host-bound challenge for a different website before signing', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({data: {nonce: 'signin-other.example/synthetic'}})
      )
    await expect(signInWithDna(request)).rejects.toThrow('does not match')
    expect(apiClient).not.toHaveBeenCalled()
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('signs and submits a same-host challenge only once per wallet process', async () => {
    const nonce = 'signin-login.example.test/synthetic-one'
    const post = jest.fn().mockResolvedValue({data: {result: signature}})
    apiClient.mockReturnValue({post})
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({data: {nonce}}))
      .mockResolvedValueOnce(jsonResponse({data: {authenticated: true}}))
      .mockResolvedValueOnce(jsonResponse({data: {nonce}}))

    await expect(signInWithDna(request)).resolves.toBeUndefined()
    await expect(
      signInWithDna({...request, token: 'new-token'})
    ).rejects.toThrow('already used')
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(
      '/',
      expect.objectContaining({method: 'dna_sign', params: [nonce]})
    )
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      validUrls.authenticationEndpoint,
      expect.objectContaining({
        body: JSON.stringify({token: request.token, signature}),
        redirect: 'error',
      })
    )
  })

  it('retains the standard opaque nonce flow', async () => {
    const nonce = 'signin-0652c409-17ef-4ad6-b580-3faaefcc204d'
    const post = jest.fn().mockResolvedValue({data: {result: signature}})
    apiClient.mockReturnValue({post})
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({data: {nonce}}))
      .mockResolvedValueOnce(jsonResponse({data: {authenticated: true}}))
    await expect(signInWithDna(request)).resolves.toBeUndefined()
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('does not sign a nonce when a synthetic redirect is rejected', async () => {
    global.fetch = jest.fn((_, {redirect}) => {
      if (redirect === 'error')
        return Promise.reject(new TypeError('Redirect blocked'))
      return Promise.resolve(jsonResponse({data: {nonce: 'signin-example'}}))
    })

    await expect(
      startSession(validUrls.nonceEndpoint, {
        token: 'test-token',
        address: 'test-address',
      }).then(signNonce)
    ).rejects.toThrow('Redirect blocked')

    expect(apiClient).not.toHaveBeenCalled()
  })
})
