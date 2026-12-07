const {
  AuditLogEvent,
  EmbedBuilder,
  Events,
} = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { fetchTextChannel } = require('../utils/helpers');

const LOG_CHANNEL_ID = config.logChannelId || '1574875269485957201';

const sendLog = async (client, embed) => {
  try {
    const channel = await fetchTextChannel(client, LOG_CHANNEL_ID);
    if (!channel) return;
    await channel.send({ embeds: [embed] });
  } catch (error) {
    logger.warn('Errore invio log nel canale:', error.message);
  }
};

const fetchExecutor = async (guild, type, targetId) => {
  try {
    const fetched = await guild.fetchAuditLogs({ limit: 3, type });
    const entry = fetched.entries.find(
      (e) => (!targetId || e.target?.id === targetId) && Date.now() - e.createdTimestamp < 5000
    );
    return entry?.executor || null;
  } catch {
    return null;
  }
};

const truncate = (str, max = 1000) => {
  if (!str) return '*Nessun testo*';
  return str.length > max ? `${str.slice(0, max - 3)}...` : str;
};

const bindEvents = (client) => {
  // 1. Messaggio eliminato
  client.on(Events.MessageDelete, async (message) => {
    if (!message.guild || message.author?.bot) return;
    if (message.channelId === LOG_CHANNEL_ID) return;

    const executor = await fetchExecutor(message.guild, AuditLogEvent.MessageDelete, message.author?.id);
    const content = message.partial ? '*Contenuto non in cache*' : truncate(message.content);
    const attachments = message.attachments?.size
      ? `\n**Allegati:** ${message.attachments.map((a) => a.url).join('\n')}`
      : '';

    const embed = new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle('🗑️ Messaggio Eliminato')
      .addFields(
        { name: 'Autore', value: message.author ? `${message.author} (\`${message.author.id}\`)` : 'Sconosciuto', inline: true },
        { name: 'Canale', value: `${message.channel}`, inline: true },
        ...(executor && executor.id !== message.author?.id
          ? [{ name: 'Eliminato da', value: `${executor}`, inline: true }]
          : []),
        { name: 'Contenuto', value: `${content}${attachments}` }
      )
      .setTimestamp();

    await sendLog(client, embed);
  });

  // 2. Messaggio modificato
  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    if (!newMessage.guild || newMessage.author?.bot) return;
    if (newMessage.channelId === LOG_CHANNEL_ID) return;
    if (oldMessage.content === newMessage.content) return;

    const embed = new EmbedBuilder()
      .setColor(0xf39c12)
      .setTitle('✏️ Messaggio Modificato')
      .setURL(newMessage.url)
      .addFields(
        { name: 'Autore', value: `${newMessage.author} (\`${newMessage.author.id}\`)`, inline: true },
        { name: 'Canale', value: `${newMessage.channel}`, inline: true },
        { name: 'Prima', value: oldMessage.partial ? '*Non in cache*' : truncate(oldMessage.content) },
        { name: 'Dopo', value: truncate(newMessage.content) }
      )
      .setTimestamp();

    await sendLog(client, embed);
  });

  // 3. Membro entrato
  client.on(Events.GuildMemberAdd, async (member) => {
    const createdTimestamp = Math.floor(member.user.createdTimestamp / 1000);
    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle('📥 Membro Entrato')
      .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
      .addFields(
        { name: 'Utente', value: `${member} (\`${member.user.tag}\`)`, inline: true },
        { name: 'ID', value: `\`${member.id}\``, inline: true },
        { name: 'Account creato', value: `<t:${createdTimestamp}:R>`, inline: true },
        { name: 'Membri totali', value: `${member.guild.memberCount}`, inline: true }
      )
      .setTimestamp();

    await sendLog(client, embed);
  });

  // 4. Membro uscito / Kickato
  client.on(Events.GuildMemberRemove, async (member) => {
    const kickExecutor = await fetchExecutor(member.guild, AuditLogEvent.MemberKick, member.id);
    const embed = new EmbedBuilder()
      .setColor(0xe67e22)
      .setTitle(kickExecutor ? '👢 Membro Espulso (Kick)' : '📤 Membro Uscito')
      .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
      .addFields(
        { name: 'Utente', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
        ...(kickExecutor ? [{ name: 'Espulso da', value: `${kickExecutor}`, inline: true }] : []),
        { name: 'Membri totali', value: `${member.guild.memberCount}`, inline: true }
      )
      .setTimestamp();

    await sendLog(client, embed);
  });

  // 5. Ban e Unban
  client.on(Events.GuildBanAdd, async (ban) => {
    const executor = await fetchExecutor(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    const embed = new EmbedBuilder()
      .setColor(0x992d22)
      .setTitle('🔨 Utente Bannato')
      .addFields(
        { name: 'Utente', value: `${ban.user.tag} (\`${ban.user.id}\`)`, inline: true },
        ...(executor ? [{ name: 'Bannato da', value: `${executor}`, inline: true }] : []),
        { name: 'Motivo', value: ban.reason || '*Nessun motivo specificato*' }
      )
      .setTimestamp();

    await sendLog(client, embed);
  });

  client.on(Events.GuildBanRemove, async (ban) => {
    const executor = await fetchExecutor(ban.guild, AuditLogEvent.MemberBanRemove, ban.user.id);
    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle('🔓 Ban Rimosso')
      .addFields(
        { name: 'Utente', value: `${ban.user.tag} (\`${ban.user.id}\`)`, inline: true },
        ...(executor ? [{ name: 'Sbannato da', value: `${executor}`, inline: true }] : [])
      )
      .setTimestamp();

    await sendLog(client, embed);
  });

  // 6. Cambio ruoli o nickname
  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    if (oldMember.nickname !== newMember.nickname) {
      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle('📝 Nickname Modificato')
        .addFields(
          { name: 'Utente', value: `${newMember} (\`${newMember.id}\`)` },
          { name: 'Prima', value: oldMember.nickname || '*Nessuno*', inline: true },
          { name: 'Dopo', value: newMember.nickname || '*Nessuno*', inline: true }
        )
        .setTimestamp();
      await sendLog(client, embed);
    }

    const addedRoles = newMember.roles.cache.filter((r) => !oldMember.roles.cache.has(r.id));
    const removedRoles = oldMember.roles.cache.filter((r) => !newMember.roles.cache.has(r.id));

    if (addedRoles.size || removedRoles.size) {
      const executor = await fetchExecutor(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
      const embed = new EmbedBuilder()
        .setColor(0x9b59b6)
        .setTitle('🎭 Ruoli Aggiornati')
        .addFields(
          { name: 'Utente', value: `${newMember} (\`${newMember.id}\`)`, inline: true },
          ...(executor ? [{ name: 'Modificato da', value: `${executor}`, inline: true }] : []),
          ...(addedRoles.size ? [{ name: '➕ Aggiunti', value: addedRoles.map((r) => `${r}`).join(', ') }] : []),
          ...(removedRoles.size ? [{ name: '➖ Rimossi', value: removedRoles.map((r) => `${r}`).join(', ') }] : [])
        )
        .setTimestamp();
      await sendLog(client, embed);
    }
  });

  // 7. Canali creati / eliminati
  client.on(Events.ChannelCreate, async (channel) => {
    if (!channel.guild) return;
    const executor = await fetchExecutor(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle('📁 Canale Creato')
      .addFields(
        { name: 'Canale', value: `${channel} (\`${channel.name}\`)`, inline: true },
        ...(executor ? [{ name: 'Creato da', value: `${executor}`, inline: true }] : [])
      )
      .setTimestamp();
    await sendLog(client, embed);
  });

  client.on(Events.ChannelDelete, async (channel) => {
    if (!channel.guild) return;
    const executor = await fetchExecutor(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    const embed = new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle('🗑️ Canale Eliminato')
      .addFields(
        { name: 'Nome', value: `\`#${channel.name}\` (\`${channel.id}\`)`, inline: true },
        ...(executor ? [{ name: 'Eliminato da', value: `${executor}`, inline: true }] : [])
      )
      .setTimestamp();
    await sendLog(client, embed);
  });

  // 8. Attività canali vocali
  client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;

    if (!oldState.channelId && newState.channelId) {
      const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('🔊 Entrato in Vocale')
        .addFields(
          { name: 'Utente', value: `${member} (\`${member.id}\`)`, inline: true },
          { name: 'Canale', value: `${newState.channel}`, inline: true }
        )
        .setTimestamp();
      await sendLog(client, embed);
    } else if (oldState.channelId && !newState.channelId) {
      const embed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle('🔇 Uscito dalla Vocale')
        .addFields(
          { name: 'Utente', value: `${member} (\`${member.id}\`)`, inline: true },
          { name: 'Canale', value: `${oldState.channel}`, inline: true }
        )
        .setTimestamp();
      await sendLog(client, embed);
    } else if (oldState.channelId !== newState.channelId) {
      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle('🔁 Spostato di Vocale')
        .addFields(
          { name: 'Utente', value: `${member} (\`${member.id}\`)` },
          { name: 'Da', value: `${oldState.channel}`, inline: true },
          { name: 'A', value: `${newState.channel}`, inline: true }
        )
        .setTimestamp();
      await sendLog(client, embed);
    }
  });
};

module.exports = { bindEvents, sendLog };