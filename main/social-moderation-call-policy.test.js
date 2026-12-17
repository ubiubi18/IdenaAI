const {
  SOCIAL_MODERATION_CONTRACT_ADDRESS,
  socialContractCallRequiresConfirmation,
  validateSocialModerationCall,
  validateSocialModerationReadMap,
  validateSocialModerationIterateMap,
} = require('./social-contract-call-policy')
const {
  validateSocialRpcRequest,
} = require('../renderer/shared/components/social-desktop-rpc-policy')

const from = '0x0000000000000000000000000000000000000001'
const address = '0x0000000000000000000000000000000000000002'
const hash = `0x${'ab'.repeat(32)}`
const otherHash = `0x${'cd'.repeat(32)}`
const argument = (value) => [
  {format: 'string', index: 0, value: JSON.stringify(value)},
]
const call = (method, value, maxFee = '4') => ({
  from,
  contract: SOCIAL_MODERATION_CONTRACT_ADDRESS,
  method,
  amount: 0,
  args: argument(value),
  maxFee,
})
const acceptsCall = (value) => {
  expect(validateSocialModerationCall(value)).toBeNull()
  const rendererError = validateSocialRpcRequest(
    'moderation',
    'contract_call',
    [value]
  )
  if (rendererError)
    throw new Error(`${value.method} ${value.args[0].value}: ${rendererError}`)
  expect(socialContractCallRequiresConfirmation(value)).toBe(true)
  expect(
    validateSocialRpcRequest('moderation-estimate', 'contract_estimateCall', [
      value,
    ])
  ).toBe('invalid_social_contract_call')
}
const rejectsCall = (value) => {
  expect(validateSocialModerationCall(value)).toBe(
    'invalid_social_contract_call'
  )
  expect(validateSocialRpcRequest('moderation', 'contract_call', [value])).toBe(
    'invalid_social_contract_call'
  )
}

describe('desktop moderation contract boundary', () => {
  it('allows only exact moderation map keys and result formats', () => {
    for (const [map, key, format] of [
      ['b:', address, 'string'],
      ['t:', hash, 'string'],
      ['m:', address, 'hex'],
      ['v:', address, 'hex'],
      ['s:', address, 'hex'],
    ]) {
      const params = [
        SOCIAL_MODERATION_CONTRACT_ADDRESS,
        map,
        `0x${Buffer.from(key).toString('hex')}`,
        format,
      ]
      expect(validateSocialModerationReadMap(params)).toBeNull()
      expect(
        validateSocialRpcRequest('moderation-map', 'contract_readMap', params)
      ).toBeNull()
      for (const invalid of [
        [...params.slice(0, 3), format === 'hex' ? 'string' : 'hex'],
        [params[0], map, params[2].toUpperCase(), format],
        [...params, 'extra'],
        ['0x0000000000000000000000000000000000000003', ...params.slice(1)],
      ]) {
        expect(validateSocialModerationReadMap(invalid)).toBe(
          'invalid_rpc_params'
        )
        expect(
          validateSocialRpcRequest(
            'moderation-map',
            'contract_readMap',
            invalid
          )
        ).toBe('invalid_rpc_params')
      }
    }
  })

  it('allows reviewed zero-value methods with method-specific arguments and fees', () => {
    const examples = [
      call('ban', {address, epochs: 0, reason: 'spam', _gasLimit: 2_500_000}),
      call('unban', {address, reason: '', _gasLimit: 2_500_000}),
      call('banTransaction', {hash, reason: '', _gasLimit: 2_500_000}),
      call('unbanTransaction', {hash, reason: '', _gasLimit: 2_500_000}),
      call('banTransactions', {hashes: [hash, otherHash], reason: ''}, '12'),
      call(
        'banTransactions',
        {hashes: [hash, otherHash], reason: 'spam', _gasLimit: 3_728_000},
        '12'
      ),
      call('report', {address, reason: 'spam'}),
      call('reportTransaction', {hash, reason: 'spam'}),
      call('vouch', {address, _gasLimit: 2_500_000}),
      call('withdrawVouch', {address}),
      call('revokeVouches', {address, _gasLimit: 2_800_000}),
    ]
    for (const example of examples) acceptsCall(example)
  })

  it('rejects altered targets, hidden arguments, overspending and oversized batches', () => {
    const valid = call('ban', {
      address,
      epochs: 1,
      reason: 'spam',
      _gasLimit: 2_500_000,
    })
    for (const invalid of [
      {...valid, amount: '0.00001'},
      {...valid, maxFee: '20.000000000000000001'},
      {...valid, contract: '0x0000000000000000000000000000000000000003'},
      {...valid, method: 'terminate'},
      {
        ...valid,
        args: argument({
          address,
          epochs: 1,
          reason: 'spam',
          _gasLimit: 2_500_000,
          extra: true,
        }),
      },
      {
        ...valid,
        args: argument({
          address,
          epochs: 1,
          reason: 'x'.repeat(281),
          _gasLimit: 2_500_000,
        }),
      },
      {
        ...valid,
        args: argument({address, epochs: 1, reason: '', _gasLimit: 4_000_000}),
      },
      call('report', {address, reason: ''}),
      call('report', {address, reason: 'spam'}, '5.000000000000000001'),
      call('banTransactions', {hashes: [hash, hash], reason: ''}),
      call(
        'banTransactions',
        {
          hashes: Array.from(
            {length: 11},
            (_, i) => `0x${i.toString(16).padStart(64, '0')}`
          ),
          reason: '',
        },
        '30'
      ),
      call(
        'banTransactions',
        {hashes: [hash], reason: '', _gasLimit: 2_500_000},
        '12'
      ),
      call(
        'banTransactions',
        {hashes: [hash], reason: ''},
        '40.000000000000000001'
      ),
    ])
      rejectsCall(invalid)
  })
})

it('bounds v17 moderation map iteration to pinned maps and canonical continuation keys', () => {
  const make = (map, token = null, limit = 20) => [
    SOCIAL_MODERATION_CONTRACT_ADDRESS,
    map,
    token,
    'string',
    ['b:', 't:'].includes(map) ? 'string' : 'hex',
    limit,
  ]
  const hex = (text) => `0x${Buffer.from(text).toString('hex')}`
  const valid = [
    make('b:'),
    make('t:'),
    make('m:'),
    make('h:', hex('h:000011692747')),
    make('r:', hex('r:000011692747')),
    make('b:', hex(`b:${address}`), 100),
    make('t:', hex(`t:${hash}`)),
  ]
  for (const params of valid) {
    expect(validateSocialModerationIterateMap(params)).toBeNull()
    expect(
      validateSocialRpcRequest('maps', 'contract_iterateMap', params)
    ).toBeNull()
  }
  const invalid = [
    make('unknown'),
    make('h:', hex('r:000011692747')),
    make('b:', '0xabc'),
    make('m:', null, 101),
    make('h:', null, 21),
    make('b:', null, 0),
    [address, ...make('b:').slice(1)],
    [...make('b:'), 'extra'],
  ]
  for (const params of invalid) {
    expect(validateSocialModerationIterateMap(params)).toBe(
      'invalid_rpc_params'
    )
    expect(
      validateSocialRpcRequest('maps', 'contract_iterateMap', params)
    ).toBe('invalid_rpc_params')
  }
})
