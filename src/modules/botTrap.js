const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');

const STATS_FILE = path.join(__dirname, '..', 'data', 'botTrapStats.json');
const TRAP_COLOR = 0xf5b800;

const TEXTS = {
  panelTitle: '🪤 NON SCRIVERE IN QUESTO CANALE • DO NOT WRITE HERE 🪤',
  panelDescription: [
    'Questo canale serve a bloccare **account compromessi**, **bot** e **raid**. Scrivere qui porta a un **Kick immediato** dal server.',
    '',
    'This channel catches **compromised accounts**, **bots**, and **raids**. Posting here triggers an **instant Kick** from the server.',
  ].join('\n'),
  counterBadge: (count) => `🪤 Kicked: ${count}`,
  kickReason: 'Bot Trap triggered (message posted in trap channel)',
  noContent: '[Nessun testo / No text / Attachment]',
  kickSuccess: '✅ **Kick eseguito / Kicked**',
  kickHigherRole: '⚠️ **Log inviato (ruolo superiore al bot / non kickabile)**',
  kickError: (msg) => `❌ **Errore / Error:** \`${msg}\``,
  memberMissing: '❌ **Membro non trovato / Not found**',
  logTitle: '🪤 Bot Trap Attivata / Triggered',
  fieldUser: '👤 Utente / User',
  fieldId: '🆔 ID',
  fieldAction: '⚡ Azione / Action',
  fieldChannelTime: '📍 Canale / Channel',
  fieldMessage: '💬 Messaggio / Message',
  logFooter: `${config.serverName} • Bot Trap`,
};

const loadStats = () => {
  try {
    if (!fs.existsSync(STATS_FILE)) return { trappedCount: 0 };
    const raw = fs.readFileSync(STATS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return { trappedCount: Number(parsed?.trappedCount) || 0 };
  } catch {
    return { trappedCount: 0 };
  }
};

const saveStats = (stats) => {
  try {
    fs.mkdirSync(path.dirname(STATS_FILE), { recursive: true });
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2), 'utf8');
  } catch (err) {
    logger.warn?.('Impossibile salvare statistiche Bot Trap:', err.message);
  }
};

let stats = loadStats();

const buildPanelEmbed = () =>
  new EmbedBuilder()
    .setTitle(TEXTS.panelTitle)
    .setDescription(`${TEXTS.panelDescription}\n\n\`${TEXTS.counterBadge(stats.trappedCount)}\``)
    .setColor(TRAP_COLOR);

const postTrapPanel = async (client) => {
  const trapChannelId = config.antiRaid.trapChannelId;
  if (!trapChannelId) return;

  const channel = await client.channels.fetch(trapChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return;

  const recent = await channel.messages.fetch({ limit: 10 }).catch(() => null);
  if (recent) {
    const botMsgs = recent.filter((m) => m.author.id === client.user.id);
    for (const msg of botMsgs.values()) {
      await msg.delete().catch(() => {});
    }
  }

  await channel.send({ embeds: [buildPanelEmbed()] }).catch((err) => {
    logger.warn?.('Impossibile inviare il pannello Bot Trap:', err.message);
  });
};

const refreshPanelCounter = async (guild) => {
  const trapChannelId = config.antiRaid.trapChannelId;
  if (!trapChannelId || !guild) return;

  const channel =
    guild.channels.cache.get(trapChannelId) ||
    (await guild.channels.fetch(trapChannelId).catch(() => null));
  if (!channel || !channel.isTextBased()) return;

  const recent = await channel.messages.fetch({ limit: 10 }).catch(() => null);
  const botMsg = recent?.find((m) => m.author.id === guild.client.user.id);
  if (botMsg) {
    await botMsg.edit({ embeds: [buildPanelEmbed()] }).catch(() => {});
  }
};

const handleMessage = async (message) => {
  if (!config.antiRaid.enabled || !config.antiRaid.trapChannelId) return false;
  if (message.author.bot || !message.guild) return false;
  if (message.channel.id !== config.antiRaid.trapChannelId) return false;

  const rawContent = message.content ? message.content.slice(0, 900) : TEXTS.noContent;
  await message.delete().catch(() => {});

  let statusText = TEXTS.kickSuccess;
  let embedColor = config.colors?.danger || 0xe74c3c;
  let kicked = false;

  if (message.member) {
    if (!message.member.kickable) {
      statusText = TEXTS.kickHigherRole;
      embedColor = config.colors?.warning || 0xf39c12;
    } else {
      try {
        await message.member.kick(TEXTS.kickReason);
        kicked = true;
      } catch (err) {
        statusText = TEXTS.kickError(err.message);
        embedColor = config.colors?.warning || 0xf39c12;
      }
    }
  } else {
    statusText = TEXTS.memberMissing;
    embedColor = config.colors?.warning || 0xf39c12;
  }

  if (kicked) {
    stats.trappedCount += 1;
    saveStats(stats);
    await refreshPanelCounter(message.guild);
  }

  const logChannelId =
    config.antiRaid.trapLogChannelId || config.antiRaid.staffChannelId || config.logs.channelId;
  const logChannel = logChannelId
    ? message.guild.channels.cache.get(logChannelId) ||
      (await message.guild.channels.fetch(logChannelId).catch(() => null))
    : null;

  if (logChannel && logChannel.isTextBased()) {
    const logEmbed = new EmbedBuilder()
      .setTitle(TEXTS.logTitle)
      .setThumbnail(message.author.displayAvatarURL({ dynamic: true }))
      .setColor(embedColor)
      .addFields(
        {
          name: TEXTS.fieldUser,
          value: `${message.author} (\`${message.author.tag}\`)`,
          inline: true,
        },
        {
          name: TEXTS.fieldId,
          value: `\`${message.author.id}\``,
          inline: true,
        },
        {
          name: TEXTS.fieldAction,
          value: statusText,
          inline: false,
        },
        {
          name: TEXTS.fieldChannelTime,
          value: `${message.channel} • <t:${Math.floor(Date.now() / 1000)}:R>`,
          inline: false,
        },
        {
          name: TEXTS.fieldMessage,
          value: `\`\`\`\n${rawContent}\n\`\`\``,
          inline: false,
        }
      )
      .setFooter({ text: TEXTS.logFooter })
      .setTimestamp();

    await logChannel.send({ embeds: [logEmbed] }).catch(() => {});
  }

  return true;
};

const bindEvents = (client) => {
  if (!config.antiRaid.enabled || !config.antiRaid.trapChannelId) return;

  client.once('ready', async () => {
    await postTrapPanel(client);
  });
};

module.exports = { bindEvents, handleMessage, postTrapPanel };