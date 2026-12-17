const SOCIAL_CONTRACT_ADDRESS = '0x4f6b6ecc66d23ae91ff8074a56e840e9623e5ce6'
const SOCIAL_CONTRACT_METHODS = new Set([
  'makePost',
  'sendMessage',
  'sendPublicMessage',
  'sendTip',
  'deletePost',
  'like',
  'unlike',
])
const SOCIAL_PROFILE_CONTRACT_ADDRESS =
  '0xd558483330925f169bbe692d8ea15b2faa83c17f'
const SOCIAL_MODERATION_CONTRACT_ADDRESS =
  '0x8a44ba305c09375f6a1f553920e49dae4875a5e5'
const SOCIAL_PROFILE_METHODS = new Set(['claimName', 'dropName', 'setProfile'])
const SOCIAL_PROFILE_ADDRESS_MAPS = new Set([
  'a:',
  'b:',
  'p:',
  'i:',
  'v:',
  'r:',
])
const SOCIAL_PROFILE_NAME_MAPS = new Set(['n:', 'x:'])
// A 32 KiB picture is hex encoded in JSON, so 128 KiB leaves ample envelope room.
const SOCIAL_PROFILE_PICTURE_MAX_RESPONSE_BYTES = 128 * 1024
const IDNA_SCALE = 10n ** 18n
const SOCIAL_MAX_TIP_AMOUNT = 1000n * IDNA_SCALE
const SOCIAL_MAX_FEE = 10n * IDNA_SCALE
const SOCIAL_MESSAGE_MAX_FEE = 20n * IDNA_SCALE
const SOCIAL_MODERATION_REPORT_MAX_FEE = 5n * IDNA_SCALE
const SOCIAL_MODERATION_ACTION_MAX_FEE = 20n * IDNA_SCALE
const SOCIAL_MODERATION_BATCH_MAX_FEE = 40n * IDNA_SCALE
const SOCIAL_MODERATION_MAX_ARGUMENT_BYTES = 16 * 1024
const SOCIAL_MODERATION_MAX_REASON_BYTES = 280
const SOCIAL_MAX_ARGUMENT_BYTES = 1024 * 1024
const SOCIAL_MAX_TEXT_BYTES = 256 * 1024
const SOCIAL_MAX_MEDIA_ITEMS = 5
const SOCIAL_MAX_MEDIA_BYTES = 900_000
const SOCIAL_ALLOWED_MEDIA_TYPES = new Set([
  'image/apng',
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/svg+xml',
  'image/webp',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/ogg',
  'audio/webm',
  'video/mp4',
  'video/webm',
  'video/ogg',
])

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(value, allowedKeys) {
  return Object.keys(value).every((key) => allowedKeys.has(key))
}

function hasExactKeys(value, keys) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  )
}

function isBoundedString(value, maxBytes, {allowEmpty = false} = {}) {
  return (
    typeof value === 'string' &&
    (allowEmpty || value.length > 0) &&
    Buffer.byteLength(value) <= maxBytes
  )
}

function isOptionalBoundedString(value, maxBytes) {
  return value === undefined || isBoundedString(value, maxBytes)
}

function isBoundedBase64(value, maxBytes) {
  return (
    isBoundedString(value, Math.ceil((maxBytes * 4) / 3) + 4) &&
    value.length % 4 === 0 &&
    /^[A-Za-z0-9+/]*={0,2}$/u.test(value)
  )
}

function isSocialMediaReference(value) {
  return (
    (typeof value === 'string' &&
      /^ipfs:\/\/(?:b[a-z2-7]{20,119}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/u.test(
        value
      )) ||
    isBoundedBase64(value, SOCIAL_MAX_MEDIA_BYTES)
  )
}

function validateSocialCidRequest(params) {
  return Array.isArray(params) &&
    params.length === 1 &&
    typeof params[0] === 'string' &&
    /^0x(?:[0-9a-fA-F]{2})+$/u.test(params[0]) &&
    (params[0].length - 2) / 2 <= SOCIAL_MAX_MEDIA_BYTES
    ? null
    : 'invalid_rpc_params'
}

function validateSocialStoreEstimateRequest(params) {
  if (
    !Array.isArray(params) ||
    params.length !== 1 ||
    !isPlainObject(params[0]) ||
    !hasExactKeys(params[0], ['type', 'from', 'payload']) ||
    params[0].type !== 21 ||
    !/^0x[0-9a-fA-F]{40}$/u.test(String(params[0].from || '')) ||
    typeof params[0].payload !== 'string' ||
    !/^0x(?:[0-9a-fA-F]{2})+$/u.test(params[0].payload) ||
    params[0].payload.length > 256
  ) {
    return 'invalid_rpc_params'
  }

  const bytes = Buffer.from(params[0].payload.slice(2), 'hex')
  const cidLength = bytes[1]
  if (
    bytes[0] !== 0x0a ||
    cidLength !== 36 ||
    bytes.length < 2 + cidLength + 2 ||
    bytes[2] !== 0x01 ||
    ![0x55, 0x70].includes(bytes[3]) ||
    bytes[4] !== 0x12 ||
    bytes[5] !== 0x20 ||
    bytes[2 + cidLength] !== 0x10
  ) {
    return 'invalid_rpc_params'
  }

  let size = 0
  let index = 3 + cidLength
  let shift = 0
  while (index < bytes.length && shift <= 14) {
    const byte = bytes[index]
    index += 1
    size += (byte % 128) * 2 ** shift
    if (byte < 128) {
      return index === bytes.length &&
        size >= 1 &&
        size <= SOCIAL_MAX_MEDIA_BYTES
        ? null
        : 'invalid_rpc_params'
    }
    shift += 7
  }
  return 'invalid_rpc_params'
}

function decimalToAtoms(value) {
  const text = String(value ?? '').trim()
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,18}))?$/u.exec(text)
  if (!match) return null

  const whole = global.BigInt(match[1])
  const fraction = global.BigInt((match[2] || '').padEnd(18, '0') || '0')
  return whole * IDNA_SCALE + fraction
}

function parseContractArgument(call) {
  if (
    !Array.isArray(call.args) ||
    call.args.length !== 1 ||
    !isPlainObject(call.args[0]) ||
    !hasOnlyKeys(call.args[0], new Set(['format', 'index', 'value'])) ||
    call.args[0].format !== 'string' ||
    call.args[0].index !== 0 ||
    typeof call.args[0].value !== 'string' ||
    Buffer.byteLength(call.args[0].value) > SOCIAL_MAX_ARGUMENT_BYTES
  ) {
    return null
  }

  try {
    const parsed = JSON.parse(call.args[0].value)
    return isPlainObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function validateSocialProfileReadMap(params) {
  if (
    !Array.isArray(params) ||
    params.length !== 4 ||
    params[0] !== SOCIAL_PROFILE_CONTRACT_ADDRESS ||
    params[3] !== 'string' ||
    typeof params[2] !== 'string' ||
    params[2].length > 86 ||
    !/^0x(?:[0-9a-f]{2})+$/u.test(params[2])
  ) {
    return 'invalid_rpc_params'
  }

  const key = Buffer.from(params[2].slice(2), 'hex').toString('utf8')
  if (`0x${Buffer.from(key, 'utf8').toString('hex')}` !== params[2]) {
    return 'invalid_rpc_params'
  }

  return (SOCIAL_PROFILE_ADDRESS_MAPS.has(params[1]) &&
    /^0x[0-9a-f]{40}$/u.test(key)) ||
    (SOCIAL_PROFILE_NAME_MAPS.has(params[1]) && /^[a-z0-9_]{3,20}$/u.test(key))
    ? null
    : 'invalid_rpc_params'
}

function validateSocialModerationReadMap(params) {
  if (
    !Array.isArray(params) ||
    params.length !== 4 ||
    params[0] !== SOCIAL_MODERATION_CONTRACT_ADDRESS ||
    typeof params[2] !== 'string' ||
    !/^0x[0-9a-f]+$/u.test(params[2])
  )
    return 'invalid_rpc_params'

  const map = params[1]
  const expectedFormat = map === 'b:' || map === 't:' ? 'string' : 'hex'
  if (
    !['b:', 't:', 'm:', 'v:', 's:'].includes(map) ||
    params[3] !== expectedFormat
  ) {
    return 'invalid_rpc_params'
  }
  const keyLength = map === 't:' ? 64 : 40
  if (params[2].length !== 2 + (keyLength + 2) * 2) return 'invalid_rpc_params'
  const key = Buffer.from(params[2].slice(2), 'hex').toString('utf8')
  const keyPattern = map === 't:' ? /^0x[0-9a-f]{64}$/u : /^0x[0-9a-f]{40}$/u
  return keyPattern.test(key) &&
    `0x${Buffer.from(key, 'utf8').toString('hex')}` === params[2]
    ? null
    : 'invalid_rpc_params'
}

function validateSocialModerationIterateMap(params) {
  if (
    !Array.isArray(params) ||
    params.length !== 6 ||
    params[0] !== SOCIAL_MODERATION_CONTRACT_ADDRESS ||
    !['b:', 't:', 'm:', 'h:', 'r:'].includes(params[1]) ||
    params[3] !== 'string' ||
    params[4] !== (['b:', 't:'].includes(params[1]) ? 'string' : 'hex') ||
    !Number.isInteger(params[5]) ||
    params[5] < 1 ||
    params[5] > (['h:', 'r:'].includes(params[1]) ? 20 : 100)
  )
    return 'invalid_rpc_params'
  if (params[2] === null) return null
  if (
    typeof params[2] !== 'string' ||
    !/^0x(?:[0-9a-f]{2})+$/u.test(params[2]) ||
    params[2].length > 138
  )
    return 'invalid_rpc_params'
  const key = Buffer.from(params[2].slice(2), 'hex').toString('utf8')
  const suffix = key.slice(2)
  const valid = ['h:', 'r:'].includes(params[1])
    ? /^\d{12}$/u.test(suffix)
    : (params[1] === 't:' ? /^0x[0-9a-f]{64}$/u : /^0x[0-9a-f]{40}$/u).test(
        suffix
      )
  return key.startsWith(params[1]) && valid ? null : 'invalid_rpc_params'
}

function validateSocialProfilePictureCid(params) {
  return Array.isArray(params) &&
    params.length === 1 &&
    typeof params[0] === 'string' &&
    /^[a-zA-Z0-9]{10,120}$/u.test(params[0])
    ? null
    : 'invalid_rpc_params'
}

function validateSocialProfileCall(call) {
  if (
    !isPlainObject(call) ||
    !hasOnlyKeys(
      call,
      new Set(['from', 'contract', 'method', 'amount', 'args', 'maxFee'])
    ) ||
    !/^0x[0-9a-fA-F]{40}$/u.test(call.from) ||
    call.contract !== SOCIAL_PROFILE_CONTRACT_ADDRESS ||
    !SOCIAL_PROFILE_METHODS.has(call.method) ||
    decimalToAtoms(call.amount) !== 0n
  ) {
    return 'invalid_social_contract_call'
  }

  const maxFee = decimalToAtoms(call.maxFee)
  if (maxFee === null || maxFee <= 0n || maxFee > SOCIAL_MAX_FEE) {
    return 'invalid_social_contract_call'
  }

  if (call.method === 'dropName') {
    return Array.isArray(call.args) && call.args.length === 0
      ? null
      : 'invalid_social_contract_call'
  }

  if (
    !Array.isArray(call.args) ||
    call.args.length !== 1 ||
    !isPlainObject(call.args[0]) ||
    typeof call.args[0].value !== 'string' ||
    Buffer.byteLength(call.args[0].value) > 1024
  ) {
    return 'invalid_social_contract_call'
  }

  const argument = parseContractArgument(call)
  if (
    !argument ||
    argument._gas !== 3_000_000 ||
    argument._keepGas !== 1_000_000
  ) {
    return 'invalid_social_contract_call'
  }

  if (call.method === 'claimName') {
    return hasOnlyKeys(argument, new Set(['name', '_gas', '_keepGas'])) &&
      typeof argument.name === 'string' &&
      /^[a-z0-9_]{3,20}$/u.test(argument.name)
      ? null
      : 'invalid_social_contract_call'
  }

  return hasOnlyKeys(
    argument,
    new Set(['bio', 'picture', '_gas', '_keepGas'])
  ) &&
    typeof argument.bio === 'string' &&
    argument.bio.length <= 160 &&
    Buffer.byteLength(argument.bio) <= 640 &&
    typeof argument.picture === 'string' &&
    (argument.picture === '' ||
      (argument.picture.length <= 120 &&
        /^ipfs:\/\/[a-zA-Z0-9]{10,}$/u.test(argument.picture)))
    ? null
    : 'invalid_social_contract_call'
}

function validateSocialModerationCall(call) {
  if (
    !isPlainObject(call) ||
    !hasExactKeys(call, [
      'from',
      'contract',
      'method',
      'amount',
      'args',
      'maxFee',
    ]) ||
    !/^0x[0-9a-fA-F]{40}$/u.test(call.from) ||
    call.contract !== SOCIAL_MODERATION_CONTRACT_ADDRESS ||
    decimalToAtoms(call.amount) !== 0n ||
    !Array.isArray(call.args) ||
    call.args.length !== 1 ||
    !isPlainObject(call.args[0]) ||
    !hasExactKeys(call.args[0], ['format', 'index', 'value']) ||
    call.args[0].format !== 'string' ||
    call.args[0].index !== 0 ||
    !isBoundedString(call.args[0].value, SOCIAL_MODERATION_MAX_ARGUMENT_BYTES)
  )
    return 'invalid_social_contract_call'

  const maxFee = decimalToAtoms(call.maxFee)
  let feeLimit = SOCIAL_MODERATION_ACTION_MAX_FEE
  if (call.method === 'banTransactions') {
    feeLimit = SOCIAL_MODERATION_BATCH_MAX_FEE
  } else if (call.method === 'report' || call.method === 'reportTransaction') {
    feeLimit = SOCIAL_MODERATION_REPORT_MAX_FEE
  }
  if (maxFee === null || maxFee <= 0n || maxFee > feeLimit) {
    return 'invalid_social_contract_call'
  }

  let argument
  try {
    argument = JSON.parse(call.args[0].value)
  } catch {
    return 'invalid_social_contract_call'
  }
  if (!isPlainObject(argument)) return 'invalid_social_contract_call'

  const address = (value) =>
    typeof value === 'string' && /^0x[0-9a-f]{40}$/u.test(value)
  const hash = (value) =>
    typeof value === 'string' && /^0x[0-9a-f]{64}$/u.test(value)
  const reason = () =>
    typeof argument.reason === 'string' &&
    Buffer.byteLength(argument.reason) <= SOCIAL_MODERATION_MAX_REASON_BYTES
  const standardGas = () => argument._gasLimit === 2_500_000
  const targetAndReason = (target, validator) =>
    validator(argument[target]) && reason()

  switch (call.method) {
    case 'ban':
      return hasExactKeys(argument, [
        'address',
        'epochs',
        'reason',
        '_gasLimit',
      ]) &&
        targetAndReason('address', address) &&
        Number.isInteger(argument.epochs) &&
        argument.epochs >= 0 &&
        argument.epochs <= 65_535 &&
        standardGas()
        ? null
        : 'invalid_social_contract_call'
    case 'unban':
      return hasExactKeys(argument, ['address', 'reason', '_gasLimit']) &&
        targetAndReason('address', address) &&
        standardGas()
        ? null
        : 'invalid_social_contract_call'
    case 'banTransaction':
    case 'unbanTransaction':
      return hasExactKeys(argument, ['hash', 'reason', '_gasLimit']) &&
        targetAndReason('hash', hash) &&
        standardGas()
        ? null
        : 'invalid_social_contract_call'
    case 'banTransactions': {
      if (
        !Array.isArray(argument.hashes) ||
        argument.hashes.length < 1 ||
        argument.hashes.length > 10 ||
        !argument.hashes.every(hash) ||
        new Set(argument.hashes).size !== argument.hashes.length ||
        !reason()
      ) {
        return 'invalid_social_contract_call'
      }
      const stakerGas =
        2_500_000 +
        argument.hashes.length *
          (600_000 + 3_500 * Buffer.byteLength(argument.reason))
      return hasExactKeys(argument, ['hashes', 'reason']) ||
        (hasExactKeys(argument, ['hashes', 'reason', '_gasLimit']) &&
          argument._gasLimit === stakerGas)
        ? null
        : 'invalid_social_contract_call'
    }
    case 'report':
    case 'reportTransaction': {
      const target = call.method === 'report' ? 'address' : 'hash'
      return hasExactKeys(argument, [target, 'reason']) &&
        targetAndReason(target, target === 'address' ? address : hash) &&
        argument.reason.trim().length > 0
        ? null
        : 'invalid_social_contract_call'
    }
    case 'vouch':
    case 'revokeVouches':
      return hasExactKeys(argument, ['address', '_gasLimit']) &&
        address(argument.address) &&
        Number.isInteger(argument._gasLimit) &&
        argument._gasLimit >= 2_500_000 &&
        argument._gasLimit <= 2_800_000 &&
        (argument._gasLimit - 2_500_000) % 60_000 === 0
        ? null
        : 'invalid_social_contract_call'
    case 'withdrawVouch':
      return hasExactKeys(argument, ['address']) && address(argument.address)
        ? null
        : 'invalid_social_contract_call'
    default:
      return 'invalid_social_contract_call'
  }
}

function isSocialPostId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/u.test(value)
}

function validateMethodArgument(method, argument, amountAtoms) {
  if (method === 'makePost') {
    const media = argument.media === undefined ? [] : argument.media
    const mediaType = argument.mediaType === undefined ? [] : argument.mediaType
    return amountAtoms === 0n &&
      hasOnlyKeys(
        argument,
        new Set([
          'message',
          'replyToPostId',
          'channelId',
          'media',
          'mediaType',
          'tags',
        ])
      ) &&
      isBoundedString(argument.message, SOCIAL_MAX_TEXT_BYTES, {
        allowEmpty: true,
      }) &&
      (argument.replyToPostId === undefined ||
        isSocialPostId(argument.replyToPostId)) &&
      isOptionalBoundedString(argument.channelId, 256) &&
      (argument.tags === undefined ||
        (Array.isArray(argument.tags) &&
          argument.tags.length <= 20 &&
          argument.tags.every((tag) => isBoundedString(tag, 256)))) &&
      Array.isArray(media) &&
      Array.isArray(mediaType) &&
      media.length <= SOCIAL_MAX_MEDIA_ITEMS &&
      media.length === mediaType.length &&
      media.every(isSocialMediaReference) &&
      mediaType.every((value) => SOCIAL_ALLOWED_MEDIA_TYPES.has(value)) &&
      (argument.message.length > 0 || media.length > 0)
      ? null
      : 'invalid_social_contract_call'
  }
  if (method === 'deletePost') {
    return amountAtoms === 0n &&
      hasExactKeys(argument, ['postId']) &&
      isSocialPostId(argument.postId)
      ? null
      : 'invalid_social_contract_call'
  }
  if (method === 'sendTip') {
    return hasExactKeys(argument, ['postId', 'tipAmount']) &&
      isSocialPostId(argument.postId) &&
      typeof argument.tipAmount === 'string' &&
      /^[1-9]\d{0,29}$/u.test(argument.tipAmount) &&
      amountAtoms > 0n &&
      amountAtoms <= SOCIAL_MAX_TIP_AMOUNT &&
      global.BigInt(argument.tipAmount) === amountAtoms
      ? null
      : 'invalid_social_contract_call'
  }
  return 'invalid_social_contract_call'
}

function validateSocialContractCall(call) {
  if (
    !isPlainObject(call) ||
    !hasOnlyKeys(
      call,
      new Set(['from', 'contract', 'method', 'amount', 'args', 'maxFee'])
    ) ||
    !/^0x[0-9a-fA-F]{40}$/u.test(String(call.from || '')) ||
    String(call.contract || '').toLowerCase() !== SOCIAL_CONTRACT_ADDRESS ||
    !SOCIAL_CONTRACT_METHODS.has(call.method)
  )
    return 'invalid_social_contract_call'

  const amountAtoms = decimalToAtoms(call.amount)
  const maxFeeAtoms = decimalToAtoms(call.maxFee)
  const isMessage = ['sendMessage', 'sendPublicMessage'].includes(call.method)
  if (
    amountAtoms === null ||
    maxFeeAtoms === null ||
    maxFeeAtoms > (isMessage ? SOCIAL_MESSAGE_MAX_FEE : SOCIAL_MAX_FEE)
  )
    return 'invalid_social_contract_call'

  if (call.method === 'like' || call.method === 'unlike') {
    const arg = call.args?.[0]
    return amountAtoms === 0n &&
      Array.isArray(call.args) &&
      call.args.length === 1 &&
      isPlainObject(arg) &&
      hasExactKeys(arg, ['format', 'index', 'value']) &&
      arg.format === 'hex' &&
      arg.index === 0 &&
      /^0x[0-9a-fA-F]{16}$/u.test(arg.value) &&
      !/^0x0{16}$/u.test(arg.value)
      ? null
      : 'invalid_social_contract_call'
  }
  if (isMessage) {
    if (!Array.isArray(call.args) || call.args.length !== 2)
      return 'invalid_social_contract_call'
    const messageArgument = parseContractArgument({
      ...call,
      args: [call.args[0]],
    })
    const content = call.args[1]
    if (
      amountAtoms !== 0n ||
      !messageArgument ||
      !hasOnlyKeys(messageArgument, new Set(['_gasLimit'])) ||
      (messageArgument._gasLimit !== undefined &&
        (!Number.isInteger(messageArgument._gasLimit) ||
          messageArgument._gasLimit < 0 ||
          messageArgument._gasLimit > 20_000_000)) ||
      !isPlainObject(content) ||
      !hasExactKeys(content, ['format', 'index', 'value']) ||
      content.format !== 'hex' ||
      content.index !== 1 ||
      typeof content.value !== 'string' ||
      !/^0x(?:[0-9a-fA-F]{2})+$/u.test(content.value) ||
      content.value.length > 2 + SOCIAL_MAX_ARGUMENT_BYTES * 2
    )
      return 'invalid_social_contract_call'
    const bytes = Buffer.from(content.value.slice(2), 'hex')
    return bytes[0] === 1 &&
      (call.method === 'sendPublicMessage'
        ? bytes[1] === 0
        : [1, 2].includes(bytes[1]))
      ? null
      : 'invalid_social_contract_call'
  }
  const argument = parseContractArgument(call)
  return argument
    ? validateMethodArgument(call.method, argument, amountAtoms)
    : 'invalid_social_contract_call'
}

function validateSocialContractEstimate(call) {
  if (
    !isPlainObject(call) ||
    !hasOnlyKeys(
      call,
      new Set(['from', 'contract', 'method', 'amount', 'args', 'maxFee'])
    )
  ) {
    return 'invalid_social_contract_call'
  }
  return validateSocialContractCall({
    ...call,
    maxFee: call.maxFee === undefined ? '0.1' : call.maxFee,
  })
}

function socialContractCallRequiresConfirmation(
  call,
  rpcMethod = 'contract_call'
) {
  return Boolean(
    rpcMethod === 'contract_call' &&
      call &&
      (call.method === 'sendTip' ||
        (call.contract === SOCIAL_MODERATION_CONTRACT_ADDRESS &&
          validateSocialModerationCall(call) === null) ||
        (call.contract === SOCIAL_PROFILE_CONTRACT_ADDRESS &&
          SOCIAL_PROFILE_METHODS.has(call.method)))
  )
}

module.exports = {
  SOCIAL_CONTRACT_ADDRESS,
  SOCIAL_PROFILE_CONTRACT_ADDRESS,
  SOCIAL_MODERATION_CONTRACT_ADDRESS,
  SOCIAL_PROFILE_PICTURE_MAX_RESPONSE_BYTES,
  decimalToAtoms,
  parseContractArgument,
  socialContractCallRequiresConfirmation,
  validateSocialContractCall,
  validateSocialContractEstimate,
  validateSocialCidRequest,
  validateSocialStoreEstimateRequest,
  validateSocialProfileCall,
  validateSocialProfilePictureCid,
  validateSocialProfileReadMap,
  validateSocialModerationCall,
  validateSocialModerationReadMap,
  validateSocialModerationIterateMap,
}
