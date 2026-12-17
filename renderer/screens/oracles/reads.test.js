import {interpret} from 'xstate'
import {createViewVotingMachine, votingListMachine} from './machines'
import {VotingListFilter} from './types'
import {fetchLastOpenVotings, fetchVoting, fetchVotings} from './utils'
import {createSublevelDb, epochDb} from '../../shared/utils/db'

jest.mock('../../shared/api/api-client', () => ({
  apiUrl: (path) => new URL(path, 'https://indexer.example/api/'),
}))
jest.mock('../../shared/utils/db', () => ({
  createSublevelDb: jest.fn(),
  epochDb: jest.fn(),
  requestDb: jest.fn(),
}))

const address = '0x1111111111111111111111111111111111111111'
const otherAddress = '0x2222222222222222222222222222222222222222'
const timestamp = '2026-11-20T13:00:00.000Z'
const realFetch = global.fetch
const indexerResponse = (result) => ({
  ok: true,
  json: async () => ({result}),
})

function waitFor(actor, predicate) {
  return new Promise((resolve) => {
    actor.subscribe((state) => {
      if (predicate(state)) resolve(state)
    })
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = jest.fn()
})

afterEach(() => {
  global.fetch = realFetch
})

test.each([[[]], [null]])(
  'keeps the Todo list usable when the latest-open page returns %j',
  async (emptyResult) => {
    const votingDb = {
      get: jest.fn().mockResolvedValue(timestamp),
      put: jest.fn(),
    }
    createSublevelDb.mockReturnValue(votingDb)
    epochDb.mockReturnValue({batchPut: jest.fn()})
    global.fetch
      .mockResolvedValueOnce(indexerResponse([]))
      .mockResolvedValueOnce(indexerResponse(emptyResult))

    const result = await votingListMachine.options.services.loadVotings({
      address,
      filter: VotingListFilter.Todo,
      statuses: [],
    })

    expect(result.votings).toEqual([])
    expect(votingDb.put).not.toHaveBeenCalled()
  }
)

test.each([true, false])(
  'reads stored filters with JSON encoding (serialized: %s)',
  async (serialized) => {
    const filter = {filter: VotingListFilter.Closed, statuses: []}
    const get = jest
      .fn()
      .mockResolvedValue(serialized ? JSON.stringify(filter) : filter)
    createSublevelDb.mockReturnValue({get})
    await expect(votingListMachine.options.services.preload()).resolves.toEqual(
      filter
    )
    expect(createSublevelDb).toHaveBeenCalledWith(undefined, 'votings', {
      valueEncoding: 'json',
    })
  }
)

test('reloads a hydrated identity and clears the old pagination cursor', async () => {
  const loadVotings = jest.fn().mockResolvedValue({
    votings: [],
    continuationToken: 'next',
  })
  const actor = interpret(
    votingListMachine.withConfig({
      services: {preload: async () => ({}), loadVotings},
    })
  ).start()

  try {
    await waitFor(actor, (state) => state.matches('loaded'))
    const second = waitFor(
      actor,
      (state) => state.matches('loaded') && state.context.address === address
    )
    actor.send('UPDATE_SCOPE', {address, epoch: 244})
    await second
    expect(loadVotings.mock.calls[1][0]).toMatchObject({
      address,
      epoch: 244,
      continuationToken: null,
    })

    const third = waitFor(
      actor,
      (state) =>
        state.matches('loaded') && state.context.address === otherAddress
    )
    actor.send('UPDATE_SCOPE', {address: otherAddress, epoch: 245})
    await third
    expect(loadVotings.mock.calls[2][0]).toMatchObject({
      address: otherAddress,
      epoch: 245,
      continuationToken: null,
    })
  } finally {
    actor.stop()
  }
})

test('does not request the My votings route before an identity is available', async () => {
  await expect(fetchVotings({own: true})).resolves.toEqual({
    result: [],
    continuationToken: null,
  })
  expect(global.fetch).not.toHaveBeenCalled()
})

test('asks the indexer to sort latest-open results by timestamp', async () => {
  global.fetch.mockResolvedValue(indexerResponse(null))
  await expect(fetchLastOpenVotings({oracle: address})).resolves.toEqual([])
  const [url] = global.fetch.mock.calls[0]
  expect(url.searchParams.get('sortby')).toBe('timestamp')
  expect(url.searchParams.get('oracle')).toBe(address)
})

test('does not send an undefined oracle and reports a missing detail record', async () => {
  global.fetch.mockResolvedValue(indexerResponse(null))
  await expect(fetchVoting({id: address})).rejects.toThrow('was not found')
  const [url] = global.fetch.mock.calls[0]
  expect(url.pathname).toBe(`/api/OracleVotingContract/${address}`)
  expect(url.searchParams.has('oracle')).toBe(false)
})

test('detail errors carry an actionable message and a reload invokes the reader', async () => {
  const loadVoting = jest
    .fn()
    .mockRejectedValueOnce(new Error('Indexer unavailable'))
    .mockRejectedValueOnce(new Error('Oracle voting was not found'))
  const actor = interpret(
    createViewVotingMachine(address, 244, otherAddress).withConfig({
      services: {loadVoting},
    })
  ).start()
  try {
    const failed = await waitFor(actor, (state) => state.matches('invalid'))
    expect(failed.context.errorMessage).toBe('Indexer unavailable')
    const retried = waitFor(
      actor,
      (state) =>
        state.matches('invalid') &&
        state.context.errorMessage === 'Oracle voting was not found'
    )
    actor.send('RELOAD', {id: address, epoch: 244, address: otherAddress})
    await retried
    expect(loadVoting).toHaveBeenCalledTimes(2)
  } finally {
    actor.stop()
  }
})
