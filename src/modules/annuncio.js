const {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { fetchTextChannel } = require('../utils/helpers');

const REQUIRED_ROLE_ID = '1416736736595148812';

const command = new SlashCommandBuilder()
  .setName('annuncio')
  .setDescription('Pubblica un annuncio scritto da te')
  .setDMPermission(false)
  .addStringOption((option) =>
    option
      .setName('testo')
      .setDescription('Scrivi il testo dell’annuncio (usa \\n per andare a capo)')
      .setMaxLength(1900)
      .setRequired(true)
  )
  .addChannelOption((option) =>
    option
      .setName('canale')
      .setDescription('Canale dove pubblicare l’annuncio (default: canale attuale)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false)
  )
  .addStringOption((option) =>
    option
      .setName('ping')
      .setDescription('Ping opzionale (es. @everyone, @here oppure <@&ID_RUOLO>)')
      .setMaxLength(120)
      .setRequired(false)
  );

const canUseAnnuncio = (interaction) => {
  if (!interaction.member) return false;
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  return interaction.member.roles.cache.has(REQUIRED_ROLE_ID);
};

const safeReply = async (interaction, payload) => {
  const data = { ...payload, flags: MessageFlags.Ephemeral };
  if (interaction.deferred) {
    const { flags, ...rest } = data;
    return interaction.editReply(rest);
  }
  if (interaction.replied) return interaction.followUp(data);
  return interaction.reply(data);
};

const notice = (text, color = config.colors?.danger ?? 0xed4245) => ({
  embeds: [new EmbedBuilder().setColor(color).setDescription(text)],
});

const handleInteraction = async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== command.name) {
    return false;
  }

  try {
    if (!canUseAnnuncio(interaction)) {
      await safeReply(
        interaction,
        notice(`Non hai il permesso per usare questo comando (richiesto ruolo <@&${REQUIRED_ROLE_ID}>).`)
      );
      return true;
    }

    const rawText = interaction.options.getString('testo', true);
    const pingInput = (interaction.options.getString('ping') || '').trim();
    const chosenChannel = interaction.options.getChannel('canale') || interaction.channel;

    if (!chosenChannel || !chosenChannel.isTextBased()) {
      await safeReply(interaction, notice('Canale non valido per inviare l’annuncio.'));
      return true;
    }

    const targetChannel = await fetchTextChannel(interaction.client, chosenChannel.id);
    if (!targetChannel) {
      await safeReply(interaction, notice('Non riesco ad accedere al canale selezionato.'));
      return true;
    }

    const bodyText = rawText.replace(/\\n/g, '\n').trim();
    const finalContent = pingInput ? `${pingInput}\n\n${bodyText}` : bodyText;

    if (!finalContent) {
      await safeReply(interaction, notice('Il testo dell’annuncio non può essere vuoto.'));
      return true;
    }

    const allowEveryone = /\B@(?:everyone|here)\b/.test(finalContent);
    const roleIds = [...new Set([...finalContent.matchAll(/<@&(\d+)>/g)].map((m) => m[1]))];
    const userIds = [...new Set([...finalContent.matchAll(/<@!?(\d+)>/g)].map((m) => m[1]))];

    const parseTypes = allowEveryone ? ['everyone'] : [];

    await targetChannel.send({
      content: finalContent.slice(0, 2000),
      allowedMentions: {
        parse: parseTypes,
        users: userIds,
        roles: roleIds,
      },
    });

    await safeReply(
      interaction,
      notice(`✅ Annuncio pubblicato in ${targetChannel}.`, config.colors?.primary ?? 0x57f287)
    );
  } catch (error) {
    logger.error('Errore durante l’invio di /annuncio:', error);
    await safeReply(
      interaction,
      notice('Si è verificato un errore durante la pubblicazione dell’annuncio.')
    ).catch(() => {});
  }

  return true;
};

module.exports = { command, handleInteraction };