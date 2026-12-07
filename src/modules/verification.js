const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { getBranding } = require('../utils/branding');
const { applyVerification } = require('./verificationCore');
const { sendVerificationLog } = require('./verificationLog');

const BUTTON_ID = 'friendmc:verify';
const cooldowns = new Map();

const command = new SlashCommandBuilder()
  .setName('verifica')
  .setDescription('Invia il pannello di verifica')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setDMPermission(false)
  .addChannelOption((option) =>
    option
      .setName('canale')
      .setDescription('Canale in cui inviare il pannello')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
  );

const loginUrl = () => `${config.oauth.publicUrl}/login`;

const buildPanel = (guild) => {
  const { files, imageUrl } = getBranding(guild);
  const lines = [`Per accedere a tutti i canali di **${config.serverName}** devi completare la verifica.`, ''];

  if (config.oauth.enabled) {
    lines.push(
      'Clicca sul pulsante qui sotto: Discord ti chiederà di autorizzare il bot a vedere il tuo profilo. Dopo aver accettato, la verifica è completata.'
    );
  } else {
    lines.push('Clicca sul pulsante qui sotto per confermare di aver letto e accettato le regole del server.');
  }

  const embed = new EmbedBuilder()
    .setColor(config.colors.primary)
    .setTitle('✅ Verifica il tuo account')
    .setDescription(lines.join('\n'))
    .setFooter({ text: config.serverName });

  if (imageUrl) embed.setThumbnail(imageUrl);

  const button = new ButtonBuilder().setLabel('Clicca per verificare').setEmoji('✅');
  if (config.oauth.enabled) button.setStyle(ButtonStyle.Link).setURL(loginUrl());
  else button.setCustomId(BUTTON_ID).setStyle(ButtonStyle.Success);

  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(button)], files };
};

const replyEphemeral = async (interaction, content) => {
  const payload = { content, flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) {
    return interaction.followUp(payload);
  }
  return interaction.reply(payload);
};

const handleCommand = async (interaction) => {
  try {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await replyEphemeral(interaction, 'Non hai i permessi per usare questo comando.');
      return;
    }

    const target =
      interaction.options.getChannel('canale') ||
      (config.welcome.verifyChannelId
        ? await interaction.client.channels.fetch(config.welcome.verifyChannelId).catch(() => null)
        : null) ||
      interaction.channel;

    if (!target || !target.isTextBased()) {
      await replyEphemeral(interaction, 'Canale non valido.');
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await target.send(buildPanel(interaction.guild));
    await interaction.editReply({ content: `Pannello inviato in ${target}.` });
  } catch (error) {
    logger.error('Comando /verifica fallito:', error);
    await replyEphemeral(interaction, 'Impossibile inviare il pannello. Controlla i permessi del bot nel canale.').catch(() => {});
  }
};

const replyWithLoginLink = (interaction) =>
  interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(config.colors.brand)
        .setTitle('Completa la verifica')
        .setDescription('Clicca il pulsante qui sotto: Discord ti chiederà di autorizzare il bot, poi la verifica è completata.'),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Autorizza e verificati').setEmoji('🔐').setStyle(ButtonStyle.Link).setURL(loginUrl())
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });

const handleButton = async (interaction) => {
  try {
    const { guild, user } = interaction;
    if (!guild) return;

    if (config.oauth.enabled) {
      await replyWithLoginLink(interaction);
      return;
    }

    const last = cooldowns.get(user.id) || 0;
    if (Date.now() - last < config.verification.clickCooldownMs) {
      await replyEphemeral(interaction, 'Attendi qualche secondo prima di riprovare.');
      return;
    }
    cooldowns.set(user.id, Date.now());

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const result = await applyVerification(guild, user.id);

    if (result.status === 'misconfigured') {
      await interaction.editReply({ content: 'Configurazione non valida. Contatta lo staff.' });
      return;
    }
    if (result.status === 'unmanageable') {
      await interaction.editReply({ content: 'Il bot non può assegnare i ruoli. Contatta lo staff.' });
      return;
    }
    if (result.status === 'already' || result.status === 'not_member') {
      await interaction.editReply({ content: 'Sei già verificato.' });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(config.colors.primary)
      .setTitle('Verifica completata')
      .setDescription(`Benvenuto in **${config.serverName}**! Ora hai accesso a tutto il server.`);

    await interaction.editReply({ embeds: [embed] });

    await sendVerificationLog({
      client: interaction.client,
      member: result.member,
      added: result.added,
      removed: result.removed,
      method: 'button',
      panelUrl: interaction.message?.url,
    });
  } catch (error) {
    logger.error('Verifica utente fallita:', error);
    await replyEphemeral(interaction, 'Si è verificato un errore. Riprova tra poco o contatta lo staff.').catch(() => {});
  }
};

const handleInteraction = async (interaction) => {
  if (interaction.isChatInputCommand() && interaction.commandName === command.name) {
    await handleCommand(interaction);
    return true;
  }
  if (interaction.isButton() && interaction.customId === BUTTON_ID) {
    await handleButton(interaction);
    return true;
  }
  return false;
};

setInterval(() => {
  const limit = Date.now() - config.verification.clickCooldownMs * 4;
  for (const [id, time] of cooldowns) {
    if (time < limit) cooldowns.delete(id);
  }
}, 60_000).unref();

module.exports = { command, handleInteraction };
