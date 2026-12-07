const fs = require('fs');
const path = require('path');
const {
  ChannelType,
  ContainerBuilder,
  EmbedBuilder,
  Events,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SlashCommandBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { getBranding, getBanner } = require('../utils/branding');
const { fetchTextChannel } = require('../utils/helpers');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const PANELS_FILE = path.join(DATA_DIR, 'reaction-autoroles.json');

const AUTOROLE_ITEMS = [
  {
    key: 'spoiler',
    label: 'Spoiler',
    emoji: '👀',
    description: 'Sblocca l’accesso e il ping per anticipazioni, leak e novità in anteprima.',
    roleId: '1572258356305993899',
  },
  {
    key: 'eventi',
    label: 'Eventi',
    emoji: '🎉',
    description: 'Ricevi notifiche per tornei, eventi speciali, minigame e serate community.',
    roleId: '1575176370571575337',
  },
  {
    key: 'aggiornamenti',
    label: 'Aggiornamenti',
    emoji: '📢',
    description: 'Resta aggiornato su patch, modifiche al server e comunicazioni importanti.',
    roleId: '1575176322857308230',
  },
  {
    key: 'revive',
    label: 'Revive',
    emoji: '⚡',
    description: 'Ricevi il ping quando parte un revive per animare chat e canali vocali.',
    roleId: '1572258357354430494',
  },
];

const loadPanels = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(PANELS_FILE, 'utf8'));
    if (Array.isArray(raw)) return raw;
  } catch {
    return [];
  }
  return [];
};

const savePanels = (panels) => {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PANELS_FILE, JSON.stringify(panels, null, 2));
  } catch (error) {
    logger.warn('Impossibile salvare i pannelli reaction autorole:', error.message);
  }
};

let activePanels = loadPanels();

const normalizeEmoji = (reactionOrEmoji) => {
  if (!reactionOrEmoji) return '';
  if (typeof reactionOrEmoji === 'string') return reactionOrEmoji.trim();
  if (reactionOrEmoji.id) return String(reactionOrEmoji.id);
  return String(reactionOrEmoji.name || '').trim();
};

const findItemByEmoji = (reactionOrEmoji) => {
  const target = normalizeEmoji(reactionOrEmoji);
  if (!target) return null;
  return AUTOROLE_ITEMS.find((item) => item.emoji === target) || null;
};

const command = new SlashCommandBuilder()
  .setName('autorole')
  .setDescription('Invia il pannello con le reaction per scegliere i ruoli')
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addChannelOption((option) =>
    option
      .setName('canale')
      .setDescription('Canale in cui inviare il pannello (default: canale attuale)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false)
  );

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

const text = (content) => new TextDisplayBuilder().setContent(content);

const safeReply = async (interaction, payload) => {
  const data = { ...payload, flags: MessageFlags.Ephemeral };
  if (interaction.deferred) {
    const { flags, ...rest } = data;
    return interaction.editReply(rest);
  }
  if (interaction.replied) return interaction.followUp(data);
  return interaction.reply(data);
};

const notice = (description, color = config.colors?.danger ?? 0xe74c3c) => ({
  embeds: [new EmbedBuilder().setColor(color).setDescription(description)],
});

const buildPanel = (guild) => {
  const branding = typeof getBranding === 'function' ? getBranding(guild) : { files: [], imageUrl: null };
  const banner = typeof getBanner === 'function' ? getBanner() : { files: [], url: null };

  const files = [...(branding.files || [])];
  for (const file of banner.files || []) {
    if (!files.some((existing) => existing.name === file.name)) files.push(file);
  }

  const container = new ContainerBuilder().setAccentColor(config.colors?.brand ?? 0xf97316);

  if (banner.url) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(banner.url))
    );
    container.addSeparatorComponents(divider());
  }

  const header = new SectionBuilder().addTextDisplayComponents(
    text(
      [
        `## 🏷️ RUOLI • ${config.serverName.toUpperCase()}`,
        '> Scegli che tipo di notifiche vuoi avere.',
        '> Clicca sulle **reaction qui sotto** per attivarle o disattivarle.',
      ].join('\n')
    )
  );

  const headerImage = branding.imageUrl || guild?.iconURL?.({ size: 256 }) || banner.url;
  if (headerImage) {
    header.setThumbnailAccessory(new ThumbnailBuilder().setURL(headerImage));
  }
  container.addSectionComponents(header);

  container.addSeparatorComponents(divider());

  const rolesList = AUTOROLE_ITEMS.map(
    (item) =>
      `### ${item.emoji} ${item.label}\n> ${item.description}\n> **Ruolo:** <@&${item.roleId}>`
  ).join('\n\n');

  container.addTextDisplayComponents(text(rolesList));

  container.addSeparatorComponents(divider());

  container.addTextDisplayComponents(
    text(
      [
        '### 💡 Come funziona',
        '• **Aggiungi la reaction** sotto il pannello per ricevere subito il ruolo.',
        '• **Togli la reaction** quando vuoi per rimuoverlo.',
      ].join('\n')
    )
  );

  container.addTextDisplayComponents(text(`-# 🎮 ${config.serverName} • Ruoli`));

  return {
    components: [container],
    files,
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
};

const registerPanelMessage = (message) => {
  const exists = activePanels.some((p) => p.messageId === message.id);
  if (!exists) {
    activePanels.push({
      guildId: message.guildId,
      channelId: message.channelId,
      messageId: message.id,
    });
    savePanels(activePanels);
  }
};

const applyReactionsToMessage = async (message) => {
  for (const item of AUTOROLE_ITEMS) {
    try {
      await message.react(item.emoji);
    } catch (error) {
      logger.warn(`Impossibile aggiungere reaction ${item.emoji} al pannello autorole:`, error.message);
    }
  }
};

const handlePanelCommand = async (interaction) => {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await safeReply(interaction, notice('Solo gli amministratori possono inviare questo pannello.'));
    return true;
  }

  const chosen = interaction.options.getChannel('canale') || interaction.channel;
  if (!chosen || !chosen.isTextBased()) {
    await safeReply(interaction, notice('Canale non valido.'));
    return true;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const targetChannel = await fetchTextChannel(interaction.client, chosen.id);
  if (!targetChannel) {
    await safeReply(interaction, notice('Non riesco ad accedere al canale selezionato.'));
    return true;
  }

  const sentMessage = await targetChannel.send(buildPanel(interaction.guild));

  registerPanelMessage(sentMessage);
  await applyReactionsToMessage(sentMessage);

  await interaction.editReply(
    notice(`✅ Pannello inviato in ${targetChannel}.`, config.colors?.primary ?? 0x2ecc71)
  );
  return true;
};

const handleInteraction = async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === command.name) {
      return await handlePanelCommand(interaction);
    }
  } catch (error) {
    logger.error('Errore comando /autorole:', error);
    await safeReply(interaction, notice('Si è verificato un errore durante l’invio del pannello.')).catch(
      () => {}
    );
    return true;
  }
  return false;
};

const resolveReactionContext = async (reaction, user) => {
  if (!user || user.bot) return null;

  if (reaction.partial) {
    try {
      await reaction.fetch();
    } catch {
      return null;
    }
  }
  if (reaction.message?.partial) {
    try {
      await reaction.message.fetch();
    } catch {
      return null;
    }
  }

  const isTrackedPanel = activePanels.some((p) => p.messageId === reaction.message?.id);
  if (!isTrackedPanel) return null;

  const item = findItemByEmoji(reaction.emoji);
  if (!item) return null;

  const guild = reaction.message.guild;
  if (!guild) return null;

  const role =
    guild.roles.cache.get(item.roleId) || (await guild.roles.fetch(item.roleId).catch(() => null));
  if (!role) return null;

  const botMember = guild.members.me || (await guild.members.fetchMe().catch(() => null));
  if (botMember && role.position >= botMember.roles.highest.position) {
    logger.warn(`Ruolo ${role.name} sopra il ruolo del bot: impossibile gestire autorole`);
    return null;
  }

  const member =
    guild.members.cache.get(user.id) || (await guild.members.fetch(user.id).catch(() => null));
  if (!member) return null;

  return { item, role, member };
};

const handleReactionAdd = async (reaction, user) => {
  try {
    const ctx = await resolveReactionContext(reaction, user);
    if (!ctx) return;
    if (!ctx.member.roles.cache.has(ctx.role.id)) {
      await ctx.member.roles.add(ctx.role, `Reaction autorole (${ctx.item.label})`);
    }
  } catch (error) {
    logger.error('Errore assegnazione ruolo da reaction:', error);
  }
};

const handleReactionRemove = async (reaction, user) => {
  try {
    const ctx = await resolveReactionContext(reaction, user);
    if (!ctx) return;
    if (ctx.member.roles.cache.has(ctx.role.id)) {
      await ctx.member.roles.remove(ctx.role, `Rimozione reaction autorole (${ctx.item.label})`);
    }
  } catch (error) {
    logger.error('Errore rimozione ruolo da reaction:', error);
  }
};

const ensurePanelsReady = async (client) => {
  for (const panel of [...activePanels]) {
    try {
      const channel = await fetchTextChannel(client, panel.channelId);
      if (!channel) continue;
      const message = await channel.messages.fetch(panel.messageId).catch(() => null);
      if (!message) continue;
      await applyReactionsToMessage(message);
    } catch {
      // ignora pannelli non più accessibili
    }
  }
};

const bindEvents = (client) => {
  client.on(Events.MessageReactionAdd, handleReactionAdd);
  client.on(Events.MessageReactionRemove, handleReactionRemove);
};

module.exports = {
  command,
  handleInteraction,
  handleReactionAdd,
  handleReactionRemove,
  ensurePanelsReady,
  bindEvents,
};