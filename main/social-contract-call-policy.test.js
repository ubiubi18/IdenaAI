const {
  SOCIAL_PROFILE_CONTRACT_ADDRESS,
  SOCIAL_PROFILE_PICTURE_MAX_RESPONSE_BYTES,
  decimalToAtoms,
  socialContractCallRequiresConfirmation,
  validateSocialContractCall,
  validateSocialContractEstimate,
  validateSocialCidRequest,
  validateSocialStoreEstimateRequest,
  validateSocialProfileCall,
  validateSocialProfilePictureCid,
  validateSocialProfileReadMap,
} = require('./social-contract-call-policy')

function makeCall(overrides = {}) {
  const method = overrides.method || 'makePost'
  let defaultArgument = {}
  if (method === 'sendTip')
    defaultArgument = {postId: '1', tipAmount: '2500000000000000000'}
  if (method === 'makePost') defaultArgument = {message: 'hello'}
  const argument = overrides.argument || defaultArgument
  const args = [{format: 'string', index: 0, value: JSON.stringify(argument)}]
  if (['sendMessage', 'sendPublicMessage'].includes(method))
    args.push({
      format: 'hex',
      index: 1,
      value: method === 'sendMessage' ? '0x0101aabb' : '0x01007b7d',
    })
  return {
    from: '0x0000000000000000000000000000000000000001',
    contract: '0x4f6b6EcC66d23Ae91ff8074A56E840E9623e5CE6',
    method,
    amount: overrides.amount ?? (method === 'sendTip' ? '2.5' : '0'),
    args,
    maxFee: '0.1',
  }
}

describe('social contract-call policy', () => {
  it('accepts up to five aligned post media references and rejects a sixth', () => {
    const cid =
      'ipfs://bafkreid2dh2cxo7bujvcz3xpctxtz27fm6v6zeq3aohwwvxgmaqv2juvou'
    const argument = {
      message: 'photos',
      media: Array(5).fill(cid),
      mediaType: Array(5).fill('image/webp'),
    }
    expect(validateSocialContractCall(makeCall({argument}))).toBeNull()
    expect(
      validateSocialContractCall(
        makeCall({
          argument: {
            ...argument,
            media: [...argument.media, cid],
            mediaType: [...argument.mediaType, 'image/webp'],
          },
        })
      )
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialContractCall(
        makeCall({argument: {...argument, media: ['ipfs://bad']}})
      )
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialContractCall(
        makeCall({argument: {...argument, mediaType: []}})
      )
    ).toBe('invalid_social_contract_call')
  })

  it('bounds read-only post cost requests and accepts fee estimates without maxFee', () => {
    const call = makeCall()
    const {maxFee, ...estimate} = call
    expect(validateSocialContractEstimate(estimate)).toBeNull()
    expect(
      validateSocialContractEstimate({
        ...estimate,
        contract: `0x${'1'.repeat(40)}`,
      })
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialContractEstimate({...call, maxFee: '10.000000000000000001'})
    ).toBe('invalid_social_contract_call')
    expect(validateSocialCidRequest(['0x1234'])).toBeNull()
    expect(validateSocialCidRequest(['0x123'])).toBe('invalid_rpc_params')
    expect(validateSocialCidRequest([`0x${'aa'.repeat(900001)}`])).toBe(
      'invalid_rpc_params'
    )

    const payload = `0x0a2401551220${'00'.repeat(32)}1002`
    const request = {type: 21, from: call.from, payload}
    expect(validateSocialStoreEstimateRequest([request])).toBeNull()
    expect(validateSocialStoreEstimateRequest([{...request, type: 16}])).toBe(
      'invalid_rpc_params'
    )
    expect(
      validateSocialStoreEstimateRequest([
        {...request, payload: payload.slice(0, -2)},
      ])
    ).toBe('invalid_rpc_params')
    expect(validateSocialStoreEstimateRequest([{...request, amount: 1}])).toBe(
      'invalid_rpc_params'
    )
  })

  it.each(['audio/webm', 'audio/x-m4a'])(
    'accepts %s from the v17 media composer',
    (mediaType) => {
      const call = makeCall({
        argument: {
          message: '',
          media: [Buffer.from('webm test media').toString('base64')],
          mediaType: [mediaType],
        },
      })
      expect(validateSocialContractCall(call)).toBeNull()
      expect(
        validateSocialContractCall({
          ...call,
          args: [
            {
              format: 'string',
              index: 0,
              value: JSON.stringify({
                ...JSON.parse(call.args[0].value),
                mediaType: ['text/html'],
              }),
            },
          ],
        })
      ).toBe('invalid_social_contract_call')
    }
  )

  it('accepts only the pinned contract and expected method payloads', () => {
    expect(validateSocialContractCall(makeCall())).toBeNull()
    expect(
      validateSocialContractCall(makeCall({method: 'sendMessage'}))
    ).toBeNull()
    expect(validateSocialContractCall(makeCall({method: 'sendTip'}))).toBeNull()
    expect(
      validateSocialContractCall({
        ...makeCall(),
        contract: '0x0000000000000000000000000000000000000002',
      })
    ).toBe('invalid_social_contract_call')
  })

  it('uses zero value and two arguments for both v7 message methods', () => {
    for (const method of ['sendMessage', 'sendPublicMessage']) {
      const call = makeCall({method})
      expect(validateSocialContractCall(call)).toBeNull()
      expect(validateSocialContractCall({...call, amount: '0.00002'})).toBe(
        'invalid_social_contract_call'
      )
      expect(
        validateSocialContractCall({...call, args: call.args.slice(0, 1)})
      ).toBe('invalid_social_contract_call')
      expect(
        validateSocialContractCall({
          ...call,
          args: [...call.args, call.args[1]],
        })
      ).toBe('invalid_social_contract_call')
      expect(validateSocialContractCall({...call, maxFee: '20'})).toBeNull()
      expect(
        validateSocialContractCall({...call, maxFee: '20.000000000000000001'})
      ).toBe('invalid_social_contract_call')
    }
  })

  it('rejects wrong visibility, legacy payloads, oversized content and hidden extra arguments', () => {
    const call = makeCall({method: 'sendMessage'})
    for (const value of [
      '0x01007b7d',
      '0x0201aabb',
      '0xabc',
      `0x0101${'ff'.repeat(1024 * 1024)}`,
    ]) {
      expect(
        validateSocialContractCall({
          ...call,
          args: [call.args[0], {...call.args[1], value}],
        })
      ).toBe('invalid_social_contract_call')
    }
    expect(
      validateSocialContractCall({
        ...call,
        args: [{...call.args[0], value: '{"encrypted":true}'}, call.args[1]],
      })
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialContractCall({
        ...call,
        args: [call.args[0], {...call.args[1], index: 2}],
      })
    ).toBe('invalid_social_contract_call')
  })

  it('accepts bounded v7 likes and deletes while refusing legacy IDs and old contracts', () => {
    for (const method of ['like', 'unlike']) {
      const call = {
        ...makeCall({method}),
        args: [{format: 'hex', index: 0, value: '0x0100000000000000'}],
      }
      expect(validateSocialContractCall(call)).toBeNull()
      expect(
        validateSocialContractCall({
          ...call,
          args: [{...call.args[0], value: '0x0000000000000000'}],
        })
      ).toBe('invalid_social_contract_call')
    }
    expect(
      validateSocialContractCall(
        makeCall({method: 'deletePost', argument: {postId: '1'}})
      )
    ).toBeNull()
    expect(
      validateSocialContractCall(
        makeCall({method: 'deletePost', argument: {postId: 'v6-1'}})
      )
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialContractCall({
        ...makeCall(),
        contract: '0x840e092e31e9656fF15E541505039ed77585338E',
      })
    ).toBe('invalid_social_contract_call')
  })

  it('rejects value and argument substitution', () => {
    expect(validateSocialContractCall(makeCall({amount: '1'}))).toBe(
      'invalid_social_contract_call'
    )
    expect(
      validateSocialContractCall(
        makeCall({
          method: 'sendTip',
          amount: '2.5',
          argument: {postId: '1', tipAmount: '3000000000000000000'},
        })
      )
    ).toBe('invalid_social_contract_call')
    expect(validateSocialContractCall({...makeCall(), maxFee: '1000000'})).toBe(
      'invalid_social_contract_call'
    )
    expect(
      validateSocialContractCall(
        makeCall({argument: {message: 'hello', unexpected: true}})
      )
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialContractCall(
        makeCall({
          method: 'sendMessage',
          argument: {
            message: ['not-base64', 'also-not-base64'],
            messageHash: '11'.repeat(32),
            encrypted: true,
          },
        })
      )
    ).toBe('invalid_social_contract_call')
  })

  it('uses exact 18-decimal integer conversion and confirms tips', () => {
    expect(
      socialContractCallRequiresConfirmation(
        makeCall({method: 'sendTip'}),
        'contract_estimateCall'
      )
    ).toBe(false)
    expect(decimalToAtoms('0.00001')).toBe(10000000000000n)
    expect(decimalToAtoms('1.000000000000000001')).toBe(1000000000000000001n)
    expect(decimalToAtoms('1e3')).toBeNull()
    expect(socialContractCallRequiresConfirmation(makeCall())).toBe(false)
    expect(
      socialContractCallRequiresConfirmation(makeCall({method: 'sendTip'}))
    ).toBe(true)
  })
})

function makeProfileCall(method, overrides = {}) {
  const argument =
    method === 'claimName'
      ? {name: 'alice_1', _gas: 3_000_000, _keepGas: 1_000_000}
      : {
          bio: 'Hello',
          picture:
            'ipfs://bafybeigdyrzt5z4jj7f26dx3e6nqoeqcn2xyv4lrfjltx3dyx47n56lcfi',
          _gas: 3_000_000,
          _keepGas: 1_000_000,
        }

  return {
    from: '0x0000000000000000000000000000000000000001',
    contract: SOCIAL_PROFILE_CONTRACT_ADDRESS,
    method,
    amount: 0,
    args:
      method === 'dropName'
        ? []
        : [{format: 'string', index: 0, value: JSON.stringify(argument)}],
    maxFee: '1.5',
    ...overrides,
  }
}

describe('pinned social profile RPC policy', () => {
  it('limits map reads to the official contract, known maps, and canonical keys', () => {
    const address = '0x0000000000000000000000000000000000000001'
    const addressKey = `0x${Buffer.from(address).toString('hex')}`
    const nameKey = `0x${Buffer.from('alice_1').toString('hex')}`

    for (const map of ['a:', 'b:', 'p:', 'i:', 'v:', 'r:']) {
      expect(
        validateSocialProfileReadMap([
          SOCIAL_PROFILE_CONTRACT_ADDRESS,
          map,
          addressKey,
          'string',
        ])
      ).toBeNull()
    }
    for (const map of ['n:', 'x:']) {
      expect(
        validateSocialProfileReadMap([
          SOCIAL_PROFILE_CONTRACT_ADDRESS,
          map,
          nameKey,
          'string',
        ])
      ).toBeNull()
    }

    for (const invalid of [
      [
        '0x0000000000000000000000000000000000000002',
        'a:',
        addressKey,
        'string',
      ],
      [SOCIAL_PROFILE_CONTRACT_ADDRESS, 'owner:', addressKey, 'string'],
      [SOCIAL_PROFILE_CONTRACT_ADDRESS, 'a:', nameKey, 'string'],
      [SOCIAL_PROFILE_CONTRACT_ADDRESS, 'n:', addressKey, 'string'],
      [SOCIAL_PROFILE_CONTRACT_ADDRESS, 'a:', addressKey, 'hex'],
      [
        SOCIAL_PROFILE_CONTRACT_ADDRESS,
        'a:',
        addressKey.toUpperCase(),
        'string',
      ],
      [SOCIAL_PROFILE_CONTRACT_ADDRESS, 'a:', addressKey, 'string', 'extra'],
    ]) {
      expect(validateSocialProfileReadMap(invalid)).toBe('invalid_rpc_params')
    }
  })

  it('accepts only zero-value profile writes with bounded exact arguments', () => {
    for (const method of ['claimName', 'dropName', 'setProfile']) {
      const call = makeProfileCall(method)
      expect(validateSocialProfileCall(call)).toBeNull()
      expect(socialContractCallRequiresConfirmation(call)).toBe(true)
      expect(validateSocialProfileCall({...call, amount: '0.000001'})).toBe(
        'invalid_social_contract_call'
      )
      expect(
        validateSocialProfileCall({...call, maxFee: '10.000000000000000001'})
      ).toBe('invalid_social_contract_call')
      expect(validateSocialProfileCall({...call, method: 'terminate'})).toBe(
        'invalid_social_contract_call'
      )
      expect(
        validateSocialProfileCall({...call, contract: makeCall().contract})
      ).toBe('invalid_social_contract_call')
    }

    expect(
      validateSocialProfileCall(makeProfileCall('dropName', {args: [{}]}))
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialProfileCall(
        makeProfileCall('claimName', {
          args: [
            {
              format: 'string',
              index: 0,
              value: JSON.stringify({
                name: 'Alice',
                _gas: 3_000_000,
                _keepGas: 1_000_000,
              }),
            },
          ],
        })
      )
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialProfileCall(
        makeProfileCall('claimName', {
          args: [
            {
              format: 'string',
              index: 0,
              value: JSON.stringify({
                name: 123,
                _gas: 3_000_000,
                _keepGas: 1_000_000,
              }),
            },
          ],
        })
      )
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialProfileCall(
        makeProfileCall('setProfile', {
          args: [
            {
              format: 'string',
              index: 0,
              value: JSON.stringify({
                bio: 'x'.repeat(161),
                picture: '',
                _gas: 3_000_000,
                _keepGas: 1_000_000,
              }),
            },
          ],
        })
      )
    ).toBe('invalid_social_contract_call')
    expect(
      validateSocialProfileCall(
        makeProfileCall('setProfile', {
          args: [
            {
              format: 'string',
              index: 0,
              value: JSON.stringify({
                bio: '',
                picture: 'https://example.test/image',
                _gas: 3_000_000,
                _keepGas: 1_000_000,
              }),
            },
          ],
        })
      )
    ).toBe('invalid_social_contract_call')
  })

  it('bounds the dedicated profile picture request', () => {
    expect(SOCIAL_PROFILE_PICTURE_MAX_RESPONSE_BYTES).toBe(128 * 1024)
    expect(
      validateSocialProfilePictureCid([
        'bafybeigdyrzt5z4jj7f26dx3e6nqoeqcn2xyv4lrfjltx3dyx47n56lcfi',
      ])
    ).toBeNull()
    for (const params of [
      [],
      ['short'],
      ['cid/../other'],
      ['b'.repeat(121)],
      ['b'.repeat(59), 'extra'],
    ]) {
      expect(validateSocialProfilePictureCid(params)).toBe('invalid_rpc_params')
    }
  })
})
