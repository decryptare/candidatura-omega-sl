const {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
} = require('discord.js');
const config = require('./config');
const logger = require('./utils/logger');
const tickets = require('./modules/tickets');
const annuncio = require('./modules/annuncio');
const autorole = require('./modules/autorole');
const joinAutorole = require('./modules/joinAutorole');
const welcome = require('./modules/welcome');
const antiraid = require('./modules/antiraid');
const botTrap = require('./modules/botTrap');
const verification = require('./modules/verification');
const logs = require('./modules/logs');
const staffMonitor = require('./modules/staffMonitor');
const pex = require('./modules/pex');

const safeRequire = (paths, label) => {
  for (const modPath of paths) {
    try {
      return require(modPath);
    } catch (err) {
      if (err.code !== 'MODULE_NOT_FOUND' || !err.message.includes(modPath)) {
        throw err;
      }
    }
  }
  logger.warn?.(`Modulo opzionale ${label} non trovato (${paths.join(', ')})`);
  return null;
};

const assistant = safeRequire(['./modules/assisant', './modules/assistant'], 'assistant');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildVoiceStates,
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
});

const safeBindEvents = (mod, name) => {
  if (!mod) return;
  if (typeof mod?.bindEvents === 'function') {
    mod.bindEvents(client);
  } else if (typeof mod?.init === 'function') {
    mod.init(client);
  } else {
    logger.debug?.(`Modulo ${name} senza bindEvents/init`);
  }
};

autorole.bindEvents(client);
joinAutorole.bindEvents(client);
logs.bindEvents(client);
staffMonitor.bindEvents(client);
safeBindEvents(antiraid, 'antiraid');
safeBindEvents(botTrap, 'botTrap');
safeBindEvents(assistant, 'assisant');
safeBindEvents(verification, 'verification');

client.on(Events.GuildMemberAdd, async (member) => {
  const blocked = await antiraid.inspect(member);
  if (blocked) return;
  await welcome.handleJoin(member);
});

const commandBuilders = [
  ['tickets.command', tickets.command],
  ['tickets.iaCommand', tickets.iaCommand],
  ['annuncio.command', annuncio.command],
  ['autorole.command', autorole.command],
  ['verification.command', verification.command],
  ['staffMonitor.command', staffMonitor.command],
  ['pex.pexCommand', pex.pexCommand],
  ['pex.depexCommand', pex.depexCommand],
];

const slashCommands = commandBuilders
  .filter(([name, builder]) => {
    if (builder && typeof builder.toJSON === 'function') return true;
    logger.warn(`Comando slash non disponibile, ignorato: ${name}`);
    return false;
  })
  .map(([, builder]) => builder.toJSON());

const registerSlashCommands = async () => {
  if (!config.token || !client.user?.id) {
    logger.warn('Token o ID bot mancante: impossibile registrare i comandi slash.');
    return;
  }

  const rest = new REST({ version: '10' }).setToken(config.token);

  if (config.guildId) {
    await rest.put(Routes.applicationGuildCommands(client.user.id, config.guildId), {
      body: slashCommands,
    });
    logger.info(`Comandi slash registrati sul server ${config.guildId}`);
    return;
  }

  await rest.put(Routes.applicationCommands(client.user.id), {
    body: slashCommands,
  });
  logger.info('Comandi slash registrati a livello globale');
};

client.once(Events.ClientReady, async (readyClient) => {
  logger.info(`Bot avviato come ${readyClient.user.tag}`);
  try {
    await registerSlashCommands();
    await autorole.ensurePanelsReady(readyClient);
  } catch (error) {
    logger.error('Registrazione comandi slash fallita:', error);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (await verification.handleInteraction(interaction)) return;
  if (await pex.handleInteraction(interaction)) return;
  if (await staffMonitor.handleInteraction(interaction)) return;
  if (await autorole.handleInteraction(interaction)) return;
  if (await annuncio.handleInteraction(interaction)) return;
  if (await tickets.handleInteraction(interaction)) return;
});

client.on(Events.MessageCreate, async (message) => {
  if (await botTrap.handleMessage(message)) return;
  await tickets.handleMessage(message);
});

client.on('error', (error) => {
  logger.error('Errore client Discord:', error);
});

process.on('unhandledRejection', (error) => {
  logger.error('Unhandled rejection:', error);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception:', error);
});

if (!config.token) {
  logger.error('Token Discord mancante in config.');
  process.exit(1);
}

client.login(config.token);