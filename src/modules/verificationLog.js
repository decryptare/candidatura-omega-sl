const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { unix, formatDuration, fetchTextChannel } = require('../utils/helpers');

const DAY = 86_400_000;

const assessAccount = (ageMs) => {
  if (ageMs < DAY) return { color: config.colors.danger, text: '🔴 Account nuovissimo (meno di 24 ore)' };
  if (ageMs < 7 * DAY) return { color: config.colors.warning, text: '🟡 Account recente (meno di 7 giorni)' };
  if (ageMs < 30 * DAY) return { color: config.colors.primary, text: '🟢 Account di poche settimane' };
  return { color: config.colors.primary, text: '🟢 Account consolidato' };
};

const roleList = (ids) => (ids.length ? ids.map((id) => `<@&${id}>`).join(' ') : '—');

const dateBlock = (timestamp) => `<t:${Math.floor(timestamp / 1000)}:F>\n<t:${Math.floor(timestamp / 1000)}:R>`;

const methodLabel = (method, panelUrl) => {
  if (method === 'oauth') return '🔐 Login con Discord (OAuth2)';
  return panelUrl ? `[Pannello di verifica](${panelUrl})` : 'Pannello di verifica';
};

const sendVerificationLog = async ({ client, member, added, removed, method = 'button', panelUrl = null }) => {
  try {
    const channel = await fetchTextChannel(client, config.verification.logChannelId);
    if (!channel) {
      logger.warn('Canale log verifica non raggiungibile');
      return;
    }

    const { user, guild } = member;
    const now = Date.now();
    const ageMs = now - user.createdTimestamp;
    const joinedMs = member.joinedTimestamp ? now - member.joinedTimestamp : null;
    const verdict = assessAccount(ageMs);
    const rolesCount = member.roles.cache.filter((role) => role.id !== guild.id).size;
    const avatarUrl = user.displayAvatarURL({ size: 256 });

    const embed = new EmbedBuilder()
      .setColor(verdict.color)
      .setAuthor({ name: user.username, iconURL: avatarUrl })
      .setTitle('✅ Nuova verifica completata')
      .setDescription(`${user} ha completato la verifica ed è entrato nella community.`)
      .setThumbnail(avatarUrl)
      .addFields(
        { name: '👤 Utente', value: `${user}\n\`${user.username}\``, inline: true },
        { name: '🆔 ID', value: `\`${user.id}\``, inline: true },
        { name: '🏷️ Nome visualizzato', value: member.displayName, inline: true },
        { name: '📅 Account creato', value: dateBlock(user.createdTimestamp), inline: true },
        {
          name: '📥 Entrato nel server',
          value: member.joinedTimestamp ? dateBlock(member.joinedTimestamp) : 'Non disponibile',
          inline: true,
        },
        {
          name: '⏱️ Tempo per verificarsi',
          value: joinedMs === null ? 'Non disponibile' : formatDuration(joinedMs),
          inline: true,
        },
        {
          name: '🔎 Controllo account',
          value: `${verdict.text}\nEtà dell'account: **${formatDuration(ageMs)}**`,
          inline: false,
        },
        { name: '➕ Ruoli assegnati', value: roleList(added), inline: true },
        { name: '➖ Ruoli rimossi', value: roleList(removed), inline: true },
        {
          name: '🎭 Ruoli attuali',
          value: `**${rolesCount}** • più alto: ${member.roles.highest}`,
          inline: true,
        },
        { name: '👥 Membri del server', value: `**${guild.memberCount.toLocaleString('it-IT')}**`, inline: true },
        { name: '🖼️ Avatar', value: user.avatar ? 'Personalizzato' : 'Predefinito', inline: true },
        { name: '🤖 Tipo account', value: user.bot ? 'Bot' : 'Utente', inline: true },
        {
          name: '🚀 Boost',
          value: member.premiumSince ? `Dal <t:${unix(member.premiumSince)}:D>` : 'Nessun boost',
          inline: true,
        },
        { name: '🕒 Verificato il', value: `<t:${Math.floor(now / 1000)}:F>`, inline: true },
        { name: '🔗 Metodo', value: methodLabel(method, panelUrl), inline: true }
      )
      .setFooter({ text: `${config.serverName} • Log verifica • ID ${user.id}` })
      .setTimestamp(now);

    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (error) {
    logger.error('Invio log verifica fallito:', error);
  }
};

module.exports = { sendVerificationLog };
