const path = require('path');
require('dotenv').config();

const list = (value) =>
  (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const toBool = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
};

const toAction = (value, fallback) => {
  const normalized = (value || '').toLowerCase();
  return ['alert', 'kick', 'ban'].includes(normalized) ? normalized : fallback;
};

const toRanges = (value, fallback) => {
  const source = value === undefined ? fallback : list(value);
  return source
    .map((item) => /^(\d{1,2})-(\d{1,2})$/.exec(item))
    .filter(Boolean)
    .map((match) => [Number(match[1]), Number(match[2])])
    .filter(([start, end]) => start >= 0 && start <= 24 && end >= 0 && end <= 24 && start !== end);
};

const toPatterns = (value, fallback) => {
  const source = value === undefined ? fallback : list(value);
  return source
    .map((pattern) => {
      try {
        return new RegExp(pattern, 'i');
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

const assistantKey = process.env.ASSISTANT_API_KEY || '';
const assistantModelEnv = process.env.ASSISTANT_MODEL || '';
const assistantProvider = (() => {
  const declared = (process.env.ASSISTANT_PROVIDER || '').trim().toLowerCase();
  if (declared === 'gemini' || declared === 'anthropic') return declared;
  if (/^gemini/i.test(assistantModelEnv) || /^(AIza|AQ\.)/.test(assistantKey.trim())) return 'gemini';
  return 'anthropic';
})();

const defaultFallbacks =
  assistantProvider === 'gemini'
    ? ['gemini-2.5-flash-lite', 'gemini-2.0-flash']
    : ['claude-haiku-4-5'];

const config = {
  token: process.env.DISCORD_TOKEN,
  guildId: process.env.GUILD_ID || '1346843854782861312',
  serverName: process.env.SERVER_NAME || 'FriendMC',
  serverImageUrl: process.env.SERVER_IMAGE_URL || null,

  colors: {
    primary: 0x2ecc71,
    accent: 0x1abc9c,
    brand: 0xf97316,
    danger: 0xe74c3c,
    warning: 0xf39c12,
  },

  logo: {
    path: path.join(__dirname, '..', 'assets', 'logo.png'),
    name: 'logo.png',
  },

  banner: {
    path: path.join(__dirname, '..', 'assets', 'banner.png'),
    name: 'banner.png',
  },

  welcome: {
    channelId: process.env.WELCOME_CHANNEL_ID || '1572258519288127528',
    verifyChannelId: process.env.VERIFY_CHANNEL_ID || '1572258536795406446',
    unverifiedRoleId: process.env.UNVERIFIED_ROLE_ID || '1572258361846538370',
    rulesChannelId: process.env.RULES_CHANNEL_ID || '1572258396432764940',
    announcementsChannelId: process.env.ANNOUNCEMENTS_CHANNEL_ID || '1561297259843555388',
    supportChannelId: process.env.SUPPORT_CHANNEL_ID || null,
  },

  verification: {
    verifiedRoleId: process.env.VERIFIED_ROLE_ID || '1572258360676319312',
    memberRoleId: process.env.MEMBER_ROLE_ID || '1572258358839480361',
    unverifiedRoleId: process.env.UNVERIFIED_ROLE_ID || '1572258361846538370',
    logChannelId: process.env.VERIFY_LOG_CHANNEL_ID || '1572258554889506968',
    clickCooldownMs: 5000,
  },

  oauth: {
    clientId: process.env.DISCORD_CLIENT_ID || null,
    clientSecret: process.env.DISCORD_CLIENT_SECRET || null,
    publicUrl: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
    port: toInt(process.env.WEB_PORT || process.env.SERVER_PORT || process.env.PORT, 3000),
    scopes: ['identify', 'email'],
    enabled: false,
  },

  tickets: {
    categoryId: process.env.TICKET_CATEGORY_ID || '1572258387897483376',
    logChannelId: process.env.TICKET_LOG_CHANNEL_ID || '1572258495993085982',
    interviewsChannelId: process.env.INTERVIEWS_CHANNEL_ID || '1574878637684166716',
    partnershipChannelId: process.env.PARTNERSHIP_CHANNEL_ID || '1572258531262865448',
    staffRoleIds: list(process.env.TICKET_STAFF_ROLE_IDS || '1572258341898682479,1572258340220698794'),
    maxPerUser: Math.max(1, toInt(process.env.TICKET_MAX_PER_USER, 2)),
    transcripts: toBool(process.env.TICKET_TRANSCRIPTS, true),
    schedule: {
      blockRanges: toRanges(process.env.TICKET_BLOCK_HOURS, []),
      warnRanges: toRanges(process.env.TICKET_WARN_HOURS, ['21-12']),
      warnOnHolidays: toBool(process.env.TICKET_WARN_HOLIDAYS, true),
    },
    assistant: {
      apiKey: process.env.ASSISTANT_API_KEY || null,
      provider: assistantProvider,
      model:
        process.env.ASSISTANT_MODEL ||
        (assistantProvider === 'gemini' ? 'gemini-3.5-flash-lite' : 'claude-haiku-4-5'),
      fallbackModels: list(process.env.ASSISTANT_FALLBACK_MODELS).length
        ? list(process.env.ASSISTANT_FALLBACK_MODELS)
        : defaultFallbacks,
      enabled: Boolean(process.env.ASSISTANT_API_KEY) && toBool(process.env.ASSISTANT_ENABLED, true),
      maxReplies: Math.max(1, toInt(process.env.ASSISTANT_MAX_REPLIES, 50)),
      debounceMs: 0,
    },
    openCooldownMs: 15000,
    closeDelaySeconds: 10,
    categories: [
      { key: 'assistenza', label: 'Assistenza', emoji: '🛠️', description: 'Problemi generici o domande sul server.' },
      { key: 'segnalazione', label: 'Segnalazione', emoji: '🚨', description: 'Segnala un giocatore o un comportamento scorretto.' },
      { key: 'acquisti', label: 'Acquisti', emoji: '🛒', description: 'Problemi con store, rank o donazioni.' },
      { key: 'partnership', label: 'Partnership', emoji: '🤝', description: 'Proposte di collaborazione con il server.' },
      {
        key: 'colloquio',
        emoji: '🎙️',
        label: 'Fissa colloquio staff',
        description: 'Prenota data e ora precisa per il colloquio orale dello staff',
      },
      { key: 'altro', label: 'Altro', emoji: '💬', description: 'Qualsiasi richiesta che non rientra nelle altre.' },
    ],
  },

  logs: {
    enabled: toBool(process.env.LOGS_ENABLED, true),
    channelId: process.env.LOG_CHANNEL_ID || '1574875269485957201',
  },

  antiRaid: {
    enabled: toBool(process.env.ANTIRAID_ENABLED, true),
    trapChannelId: process.env.TRAP_CHANNEL_ID || null,
    trapLogChannelId: process.env.TRAP_LOG_CHANNEL_ID || null,
    trapLanguage: (process.env.TRAP_LANGUAGE || 'it').toLowerCase(),
    staffChannelId: process.env.STAFF_CHANNEL_ID || '1572258541866061875',
    staffRoleIds: list(process.env.STAFF_ROLE_IDS || '1572258340220698794,1572258341898682479'),
    whitelistUserIds: list(process.env.WHITELIST_USER_IDS),
    minAccountAgeHours: toInt(process.env.MIN_ACCOUNT_AGE_HOURS, 24),
    youngAccountAction: toAction(process.env.YOUNG_ACCOUNT_ACTION, 'kick'),
    nameAction: toAction(process.env.NAME_ACTION || process.env.RAID_ACTION, 'kick'),
    botAction: toAction(process.env.BOT_ACTION, 'kick'),
    blockUnauthorizedBots: toBool(process.env.BLOCK_UNAUTHORIZED_BOTS, true),
    actionDelayMs: toInt(process.env.ACTION_DELAY_MS, 1200),
    reportDelayMs: toInt(process.env.REPORT_DELAY_MS, 4000),
    namePatterns: toPatterns(process.env.SUSPICIOUS_NAME_PATTERNS, [
      'discord\\.gg',
      'free\\s?nitro',
      'https?:\\/\\/',
    ]),
  },
};

config.oauth.enabled = Boolean(
  config.oauth.clientId &&
    config.oauth.clientSecret &&
    config.oauth.publicUrl.startsWith('http')
);

const validate = () => {
  const required = {
    DISCORD_TOKEN: config.token,
    GUILD_ID: config.guildId,
    WELCOME_CHANNEL_ID: config.welcome.channelId,
    STAFF_CHANNEL_ID: config.antiRaid.staffChannelId,
  };
  return Object.entries(required)
    .filter(([, value]) => !value)
    .map(([key]) => key);
};

module.exports = config;
module.exports.validate = validate;