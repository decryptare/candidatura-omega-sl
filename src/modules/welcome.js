const {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { fetchTextChannel } = require('../utils/helpers');
const { getBanner } = require('../utils/branding');

const formatNumber = (n) => n.toLocaleString('it-IT');

const line = (emoji, title, text) => `• ${emoji} **${title}:** ${text}`;

const buildSteps = () => {
  const { verifyChannelId, rulesChannelId, announcementsChannelId, supportChannelId } = config.welcome;

  return [
    line(
      '✅',
      'Verifica',
      verifyChannelId
        ? `Clicca il pulsante in <#${verifyChannelId}> per accedere al server.`
        : 'Clicca il pulsante di verifica per accedere al server.'
    ),
    line(
      '📜',
      'Regolamento',
      rulesChannelId
        ? `Leggilo in <#${rulesChannelId}> per evitare sanzioni o warn.`
        : 'Leggilo attentamente per evitare sanzioni o warn.'
    ),
    line(
      '📢',
      'Annunci',
      announcementsChannelId
        ? `Resta aggiornato in <#${announcementsChannelId}> su tutte le novità.`
        : 'Rimani sempre aggiornato su tutte le novità del server.'
    ),
    line(
      '🎫',
      'Supporto',
      supportChannelId
        ? `Hai dubbi o bisogno di aiuto? Apri un ticket in <#${supportChannelId}>.`
        : 'Hai dubbi o bisogno di aiuto? Apri un ticket nel canale assistenza.'
    ),
  ].join('\n');
};

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

const text = (content) => new TextDisplayBuilder().setContent(content);

const buildContainer = (member, bannerUrl) => {
  const { guild, user } = member;
  const container = new ContainerBuilder().setAccentColor(config.colors.brand);

  if (bannerUrl) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(bannerUrl))
    );
  }

  container.addSeparatorComponents(divider());

  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        text(
          [
            `## 👋 BENVENUTO SU ${config.serverName.toUpperCase()}!`,
            `> Ciao ${member}, siamo felici di averti tra noi!`,
            `> Sei il membro **#${formatNumber(guild.memberCount)}** della community.`,
          ].join('\n')
        )
      )
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(user.displayAvatarURL({ size: 256 })))
  );

  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(text(`### 🚀 Primi Passi nel Server:\n${buildSteps()}`));
  container.addTextDisplayComponents(text(`-# 🎮 ${config.serverName} • La tua avventura Minecraft inizia qui!`));

  return container;
};

const assignUnverifiedRole = async (member) => {
  const roleId = config.welcome.unverifiedRoleId;
  if (!roleId) return;
  try {
    const role = member.guild.roles.cache.get(roleId) || (await member.guild.roles.fetch(roleId));
    if (!role) {
      logger.warn(`Ruolo non verificato ${roleId} non trovato`);
      return;
    }
    if (!role.editable) {
      logger.warn('Il ruolo non verificato è sopra al ruolo del bot, impossibile assegnarlo');
      return;
    }
    await member.roles.add(role, 'Ingresso nel server');
  } catch (error) {
    logger.error('Assegnazione ruolo di ingresso fallita:', error);
  }
};

const handleJoin = async (member) => {
  try {
    await assignUnverifiedRole(member);

    const channel = await fetchTextChannel(member.client, config.welcome.channelId);
    if (!channel) {
      logger.warn('Canale di benvenuto non raggiungibile');
      return;
    }

    const banner = getBanner();

    await channel.send({
      components: [buildContainer(member, banner.url)],
      files: banner.files,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { users: [member.id] },
    });
  } catch (error) {
    logger.error('Invio messaggio di benvenuto fallito:', error);
  }
};

module.exports = { handleJoin };
