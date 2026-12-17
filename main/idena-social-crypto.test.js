/** @jest-environment node */

const crypto = require('crypto')
const {decrypt} = require('eciesjs')
const {keccak_256: keccak256, sha3_256: sha3256} = require('js-sha3')
const {encodePrivateMessage} = require('./idena-social-v7-bundle')
const {
  ProtoCallContractAttachment,
} = require('../renderer/shared/models/proto/models_pb')
const {
  SOCIAL_CONTRACT_ADDRESS,
  createIdenaSocialCryptoService,
  decryptExportedPrivateKey,
  validateSocialCryptoRequest,
} = require('./idena-social-crypto')
const {
  privateKeyToAddress,
  privateKeyToPublicKey,
} = require('./utils/idena-crypto')

function randomPrivateKey() {
  for (;;) {
    const candidate = crypto.randomBytes(32)
    try {
      privateKeyToPublicKey(candidate)
      return candidate
    } catch {
      candidate.fill(0)
    }
  }
}

function encryptExportedKey(privateKey, password) {
  const key = Buffer.from(sha3256.arrayBuffer(password))
  const nonce = crypto.randomBytes(12)
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce)
    const ciphertext = Buffer.concat([
      cipher.update(privateKey),
      cipher.final(),
    ])
    return Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString(
      'hex'
    )
  } finally {
    key.fill(0)
  }
}

function utf8EventArg(value) {
  return `0x${Buffer.from(value, 'utf8').toString('hex')}`
}

function createRpcHarness(privateKey) {
  const address = privateKeyToAddress(privateKey).toLowerCase()
  let receipt = null
  let transaction = null
  const calls = []

  const rpcCall = jest.fn(async ({method, params}) => {
    calls.push({method, params})
    if (method === 'dna_getCoinbaseAddr') return {result: address}
    if (method === 'dna_exportKey') {
      return {result: encryptExportedKey(privateKey, params[0])}
    }
    if (method === 'bcn_txReceipt') return {result: receipt}
    if (method === 'bcn_transaction') return {result: transaction}
    return {error: {message: 'unexpected_rpc_method'}}
  })

  return {
    address,
    calls,
    rpcCall,
    setTransaction(value) {
      transaction = value
    },
    setReceipt(nextReceipt) {
      receipt = nextReceipt
    },
  }
}

describe('idena.social host message crypto', () => {
  let privateKey
  let recipientPrivateKey

  beforeEach(() => {
    privateKey = randomPrivateKey()
    recipientPrivateKey = randomPrivateKey()
  })

  afterEach(() => {
    privateKey.fill(0)
    recipientPrivateKey.fill(0)
  })

  it('decrypts the exact key-export format without retaining the password', () => {
    const password = crypto.randomBytes(32).toString('base64url')
    const encrypted = encryptExportedKey(privateKey, password)
    const decrypted = decryptExportedPrivateKey(encrypted, password)

    expect(decrypted.equals(privateKey)).toBe(true)
    decrypted.fill(0)
  })

  it('encrypts for both sender and recipient without returning key material', async () => {
    const harness = createRpcHarness(privateKey)
    const service = createIdenaSocialCryptoService({rpcCall: harness.rpcCall})
    const plaintext = JSON.stringify([
      [harness.address, privateKeyToAddress(recipientPrivateKey)],
      '',
      'hello',
      '',
      '',
      [],
      [],
      '',
      [],
    ])

    const response = await service({
      operation: 'encrypt-message',
      address: harness.address,
      recipientPublicKey:
        privateKeyToPublicKey(recipientPrivateKey).toString('hex'),
      plaintext,
    })

    expect(response.error).toBeUndefined()
    expect(Object.keys(response.result).sort()).toEqual([
      'recipientCiphertext',
      'senderCiphertext',
      'version',
    ])
    expect(
      Buffer.from(
        decrypt(
          Uint8Array.from(privateKey),
          Uint8Array.from(
            Buffer.from(response.result.senderCiphertext, 'base64')
          )
        )
      ).toString('utf8')
    ).toBe(plaintext)
    expect(
      Buffer.from(
        decrypt(
          Uint8Array.from(recipientPrivateKey),
          Uint8Array.from(
            Buffer.from(response.result.recipientCiphertext, 'base64')
          )
        )
      ).toString('utf8')
    ).toBe(plaintext)
  })

  it('decrypts only a receipt-bound message for the connected participant', async () => {
    const harness = createRpcHarness(privateKey)
    const service = createIdenaSocialCryptoService({rpcCall: harness.rpcCall})
    const recipient = privateKeyToAddress(recipientPrivateKey).toLowerCase()
    const plaintext = JSON.stringify([
      [harness.address, recipient],
      '',
      'receipt-bound message',
      '',
      '',
      [],
      [],
      '',
      [],
    ])
    const encrypted = await service({
      operation: 'encrypt-message',
      address: harness.address,
      recipientPublicKey:
        privateKeyToPublicKey(recipientPrivateKey).toString('hex'),
      plaintext,
    })
    const txHash = `0x${crypto.randomBytes(32).toString('hex')}`
    const messageHash = keccak256(plaintext)
    const pair = `${encrypted.result.senderCiphertext},${encrypted.result.recipientCiphertext}`
    harness.setReceipt({
      success: true,
      contract: SOCIAL_CONTRACT_ADDRESS,
      method: 'sendMessage',
      txHash,
      events: [
        {
          contract: SOCIAL_CONTRACT_ADDRESS,
          event: 'sendMessage',
          args: [
            harness.address,
            '0x01',
            utf8EventArg(pair),
            utf8EventArg(messageHash),
            utf8EventArg('true'),
          ],
        },
      ],
    })

    const response = await service({
      operation: 'decrypt-message',
      address: harness.address,
      txHash,
      messageHash,
      senderCiphertext: encrypted.result.senderCiphertext,
      recipientCiphertext: encrypted.result.recipientCiphertext,
    })

    expect(response).toEqual({
      result: {
        plaintext,
        role: 'sender',
        ciphertextIndexes: [0],
        version: 'host-v1',
      },
    })
    expect(harness.calls.some(({method}) => method === 'bcn_txReceipt')).toBe(
      true
    )
  })

  it('decrypts a receipt-bound group message only at the matching participant index', async () => {
    const thirdPrivateKey = randomPrivateKey()

    try {
      const senderHarness = createRpcHarness(privateKey)
      const senderService = createIdenaSocialCryptoService({
        rpcCall: senderHarness.rpcCall,
      })
      const firstRecipient =
        privateKeyToAddress(recipientPrivateKey).toLowerCase()
      const secondRecipient = privateKeyToAddress(thirdPrivateKey).toLowerCase()
      const plaintext = JSON.stringify([
        [senderHarness.address, firstRecipient, secondRecipient],
        '',
        'receipt-bound group message',
        '',
        '',
        [],
        [],
        '',
        [],
      ])
      const firstEncryption = await senderService({
        operation: 'encrypt-message',
        address: senderHarness.address,
        recipientPublicKey:
          privateKeyToPublicKey(recipientPrivateKey).toString('hex'),
        plaintext,
      })
      const secondEncryption = await senderService({
        operation: 'encrypt-message',
        address: senderHarness.address,
        recipientPublicKey:
          privateKeyToPublicKey(thirdPrivateKey).toString('hex'),
        plaintext,
      })
      const ciphertexts = [
        firstEncryption.result.senderCiphertext,
        firstEncryption.result.recipientCiphertext,
        secondEncryption.result.recipientCiphertext,
      ]
      const txHash = `0x${crypto.randomBytes(32).toString('hex')}`
      const messageHash = keccak256(plaintext)
      const receipt = {
        success: true,
        contract: SOCIAL_CONTRACT_ADDRESS,
        method: 'sendMessage',
        txHash,
        events: [
          {
            contract: SOCIAL_CONTRACT_ADDRESS,
            event: 'sendMessage',
            args: [
              senderHarness.address,
              '0x01',
              utf8EventArg(ciphertexts.join(',')),
              utf8EventArg(messageHash),
              utf8EventArg('true'),
            ],
          },
        ],
      }
      const recipientHarness = createRpcHarness(thirdPrivateKey)
      recipientHarness.setReceipt(receipt)
      const recipientService = createIdenaSocialCryptoService({
        rpcCall: recipientHarness.rpcCall,
      })

      const response = await recipientService({
        operation: 'decrypt-message',
        address: recipientHarness.address,
        txHash,
        messageHash,
        senderCiphertext: ciphertexts[0],
        recipientCiphertext: ciphertexts[1],
        ciphertexts,
      })

      expect(response).toEqual({
        result: {
          plaintext,
          role: 'recipient',
          ciphertextIndexes: [2],
          version: 'host-v1',
        },
      })
    } finally {
      thirdPrivateKey.fill(0)
    }
  })

  it('rejects ciphertext that is not present in the confirmed event', async () => {
    const harness = createRpcHarness(privateKey)
    const service = createIdenaSocialCryptoService({rpcCall: harness.rpcCall})
    const txHash = `0x${crypto.randomBytes(32).toString('hex')}`
    harness.setReceipt({
      success: true,
      contract: SOCIAL_CONTRACT_ADDRESS,
      method: 'sendMessage',
      txHash,
      events: [],
    })

    const response = await service({
      operation: 'decrypt-message',
      address: harness.address,
      txHash,
      messageHash: keccak256('unknown'),
      senderCiphertext: Buffer.from('not a message').toString('base64'),
      recipientCiphertext: Buffer.from('not a message').toString('base64'),
    })

    expect(response).toEqual({error: {message: 'unverified_message_event'}})
    expect(harness.calls.some(({method}) => method === 'dna_exportKey')).toBe(
      false
    )
  })

  it('rejects malformed requests before invoking node RPC', async () => {
    const harness = createRpcHarness(privateKey)
    const service = createIdenaSocialCryptoService({rpcCall: harness.rpcCall})

    expect(
      validateSocialCryptoRequest({
        operation: 'encrypt-message',
        address: harness.address,
        recipientPublicKey: 'not-a-key',
        plaintext: 'hello',
      })
    ).toBe('invalid_recipient_public_key')

    await expect(
      service({operation: 'status', address: 'not-an-address'})
    ).resolves.toEqual({error: {message: 'invalid_crypto_address'}})
    expect(harness.rpcCall).not.toHaveBeenCalled()
  })
})

describe('v7 encrypted message bridge interoperability', () => {
  // Upstream uses WebCrypto; Jest's Node sandbox does not install this global.
  beforeAll(() => {
    global.crypto = crypto.webcrypto
  })

  async function fixture(kind = 'private') {
    const senderKey = randomPrivateKey()
    const readerKey = randomPrivateKey()
    const sender = privateKeyToAddress(senderKey).toLowerCase()
    const harness = createRpcHarness(readerKey)
    const participants = [senderKey, readerKey].map((key) => ({
      address: privateKeyToAddress(key).toLowerCase(),
      pubkey: privateKeyToPublicKey(key).toString('hex'),
    }))
    const body = {
      text: 'Local v7 interoperability fixture',
      replyToMessageId: '1',
    }
    const content = await encodePrivateMessage(kind, participants, body)
    const txHash = `0x${'ab'.repeat(32)}`
    const contract = '0x4f6b6ecc66d23ae91ff8074a56e840e9623e5ce6'
    const attachment = new ProtoCallContractAttachment()
    attachment.setMethod('sendMessage')
    attachment.setArgsList([Buffer.from('{}'), content])
    const transaction = {
      hash: txHash,
      type: 'callContract',
      from: sender,
      to: contract,
      payload: `0x${Buffer.from(attachment.serializeBinary()).toString('hex')}`,
    }
    const receipt = {
      txHash,
      contract,
      method: 'sendMessage',
      success: true,
      events: [
        {
          contract,
          event: 'sendMessage',
          args: [sender, '0x01000000000000000000000000000000'],
        },
      ],
    }
    harness.setTransaction(transaction)
    harness.setReceipt(receipt)
    return {
      harness,
      transaction,
      receipt,
      body,
      participants,
      request: {
        operation: 'decrypt-message-v7',
        address: harness.address,
        sender,
        txHash,
        contentHex: `0x${Buffer.from(content).toString('hex')}`,
      },
      dispose() {
        senderKey.fill(0)
        readerKey.fill(0)
      },
    }
  }

  it.each(['private', 'clear'])(
    'opens %s v7 content only through the verified node transaction',
    async (kind) => {
      const f = await fixture(kind)
      try {
        const service = createIdenaSocialCryptoService({
          rpcCall: f.harness.rpcCall,
        })
        await expect(service(f.request)).resolves.toEqual({
          result: {
            version: 'host-v7',
            message: {
              kind,
              participants: f.participants.map((p) => p.address),
              body: f.body,
            },
          },
        })
        const status = await service({
          operation: 'status',
          address: f.harness.address,
        })
        expect(status.result).toEqual({
          available: true,
          version: 'host-v7',
          pubkey: `0x${f.participants[1].pubkey}`,
        })
      } finally {
        f.dispose()
      }
    }
  )

  it('refuses substituted sender, payload, receipt and transaction before accessing the identity key', async () => {
    const f = await fixture()
    try {
      const service = createIdenaSocialCryptoService({
        rpcCall: f.harness.rpcCall,
      })
      const other = `0x${'cd'.repeat(20)}`
      const mutations = [
        () => ({
          ...f.request,
          contentHex: `0x02${f.request.contentHex.slice(4)}`,
        }),
        () => ({...f.request, sender: other}),
        () => {
          f.harness.setReceipt({...f.receipt, success: false})
          return f.request
        },
        () => {
          f.harness.setReceipt({...f.receipt, contract: other})
          return f.request
        },
        () => {
          f.harness.setTransaction({
            ...f.transaction,
            hash: `0x${'ef'.repeat(32)}`,
          })
          return f.request
        },
        () => {
          f.harness.setTransaction({...f.transaction, from: other})
          return f.request
        },
        () => {
          f.harness.setTransaction({...f.transaction, to: other})
          return f.request
        },
      ]
      for (const mutate of mutations) {
        f.harness.setReceipt(f.receipt)
        f.harness.setTransaction(f.transaction)
        const response = await service(mutate())
        expect(response.error).toBeDefined()
      }
      expect(
        f.harness.calls.some((call) => call.method === 'dna_exportKey')
      ).toBe(false)
    } finally {
      f.dispose()
    }
  })
})
