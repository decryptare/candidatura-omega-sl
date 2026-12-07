const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  Events,
  MessageFlags,
  PresenceUpdateStatus,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SlashCommandBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { fetchTextChannel } = require('../utils/helpers');

const STAFF_ACTIVITY_LOG_CHANNEL_ID = '1575527695561785384';
const ALERT_LOG_CHANNEL_ID = config.logChannelId || '1574875269485957201';
const MONITOR_ALLOWED_ROLE_ID = '1416736736595148812';

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const STATS_FILE = path.join(DATA_DIR, 'staff-stats.json');

const IDS = {
  refresh: 'staffmon:refresh:',
  filterAll: 'staffmon:all:',
  filterActive: 'staffmon:active:',
  filterAlerts: 'staffmon:alerts:',
  filterTop: 'staffmon:top:',
};

const STAFF_ROLES = [
  { key: 'manager', label: 'Manager', badge: '👑', id: '1572258309619187865', rank: 9 },
  { key: 'senior_admin', label: 'Senior Admin', badge: '⚡', id: '1572258312643412009', rank: 8 },
  { key: 'admin', label: 'Admin', badge: '🛡️', id: '1572258320281116692', rank: 7 },
  { key: 'senior_mod', label: 'Senior Mod', badge: '⚔️', id: '1572258322210361375', rank: 6 },
  { key: 'mod_plus', label: 'Mod+', badge: '🔷', id: '1572258328829104179', rank: 5 },
  { key: 'mod', label: 'Mod', badge: '🔹', id: '1572258330431459381', rank: 4 },
  { key: 'sr_helper', label: 'Sr.Helper', badge: '🌟', id: '1572258331895140352', rank: 3 },
  { key: 'helper', label: 'Helper', badge: '🎧', id: '1572258334579630180', rank: 2 },
  { key: 'trainee', label: 'Trainee', badge: '🌱', id: '1572258336483713024', rank: 1 },
];

const loadStats = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
    if (raw && typeof raw === 'object') return raw;
  } catch {
    return {};
  }
  return {};
};

const saveStats = (stats) => {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2));
  } catch (error) {
    logger.warn('Impossibile salvare statistiche staff:', error.message);
  }
};

let staffStats = loadStats();
const recentTicketMsgLog = new Map();

const getHighestStaffRole = (member) => {
  if (!member?.roles?.cache) return null;
  for (const roleDef of STAFF_ROLES) {
    if (member.roles.cache.has(roleDef.id)) return roleDef;
  }
  return null;
};

const ensureUserStats = (userId, tag) => {
  if (!staffStats[userId]) {
    staffStats[userId] = {
      tag: tag || userId,
      ticketMessages: 0,
      ticketsClaimed: 0,
      chatMessages: 0,
      modActions: 0,
      alerts: 0,
      lastActiveAt: null,
    };
  }
  if (tag) staffStats[userId].tag = tag;
  return staffStats[userId];
};

const recordActivity = (user, field) => {
  if (!user || user.bot) return;
  const entry = ensureUserStats(user.id, user.tag);
  entry[field] = (entry[field] || 0) + 1;
  entry.lastActiveAt = Date.now();
  saveStats(staffStats);
};

const sendToChannel = async (client, channelId, embed) => {
  try {
    const channel = await fetchTextChannel(client, channelId);
    if (!channel) return;
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (error) {
    logger.warn(`Errore invio log su canale ${channelId}:`, error.message);
  }
};

const sendActivityLog = async (client, { title, color = 0x3498db, member, roleDef, description, channelMention }) => {
  const fields = [];
  if (member) {
    fields.push({ name: '👤 Staffer', value: `${member} (\`${member.user.tag}\`)`, inline: true });
  }
  if (roleDef) {
    fields.push({ name: '🎖️ Ruolo', value: `${roleDef.label} (<@&${roleDef.id}>)`, inline: true });
  }
  if (channelMention) {
    fields.push({ name: '📍 Canale', value: channelMention, inline: true });
  }

  const embed = {
    color,
    title,
    description,
    fields,
    footer: { text: `${config.serverName || 'FriendMC'} • Log Attività Staff` },
    timestamp: new Date().toISOString(),
  };

  await sendToChannel(client, STAFF_ACTIVITY_LOG_CHANNEL_ID, embed);
};

const sendAlert = async (client, embed) => {
  await sendToChannel(client, ALERT_LOG_CHANNEL_ID, embed);
  await sendToChannel(client, STAFF_ACTIVITY_LOG_CHANNEL_ID, embed);
};

const fetchRecentAuditEntry = async (guild, type, targetId) => {
  try {
    const fetched = await guild.fetchAuditLogs({ limit: 5, type });
    return (
      fetched.entries.find(
        (entry) =>
          (!targetId || entry.target?.id === targetId) &&
          Date.now() - entry.createdTimestamp < 6000
      ) || null
    );
  } catch {
    return null;
  }
};

const resolveStaffExecutor = async (guild, executorUser) => {
  if (!executorUser || executorUser.bot) return null;
  const member =
    guild.members.cache.get(executorUser.id) ||
    (await guild.members.fetch(executorUser.id).catch(() => null));
  if (!member) return null;
  const roleDef = getHighestStaffRole(member);
  if (!roleDef) return null;
  return { member, roleDef };
};

const reportAlert = async (client, { title, color = 0xe74c3c, staffMember, roleDef, action, detail, reason }) => {
  recordActivity(staffMember.user, 'alerts');

  const embed = {
    color,
    title,
    fields: [
      { name: '👤 Staffer', value: `${staffMember} (\`${staffMember.user.tag}\`)`, inline: true },
      { name: '🎖️ Grado', value: `${roleDef.label} (<@&${roleDef.id}>)`, inline: true },
      { name: '⚡ Azione', value: action, inline: true },
      { name: '📋 Dettaglio', value: detail },
      { name: '📝 Motivo inserito', value: reason ? `\`${reason}\`` : '⚠️ *Nessun motivo specificato*' },
    ],
    footer: { text: `${config.serverName || 'FriendMC'} • Controllo Regolamento Staff` },
    timestamp: new Date().toISOString(),
  };

  await sendAlert(client, embed);
};

const getScore = (s) =>
  (s.ticketsClaimed || 0) * 5 +
  (s.ticketMessages || 0) * 2 +
  (s.modActions || 0) * 3 +
  (s.chatMessages || 0) * 0.5 -
  (s.alerts || 0) * 4;

const hasAnyActivity = (s) =>
  Boolean(
    (s.ticketMessages || 0) > 0 ||
      (s.ticketsClaimed || 0) > 0 ||
      (s.chatMessages || 0) > 0 ||
      (s.modActions || 0) > 0 ||
      (s.alerts || 0) > 0
  );

const isOnlineMember = (member) => {
  const status = member?.presence?.status;
  return status && status !== PresenceUpdateStatus.Offline && status !== 'offline';
};

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const text = (content) => new TextDisplayBuilder().setContent(content);

const formatStaffLine = (member, stats, extraPrefix = '') => {
  const dot = isOnlineMember(member) ? '🟢' : '⚫';
  const alertTag = (stats.alerts || 0) > 0 ? ` • 🚨 **${stats.alerts}**` : '';
  const last = stats.lastActiveAt ? `<t:${Math.floor(stats.lastActiveAt / 1000)}:R>` : '*mai*';

  return (
    `${extraPrefix}${dot} ${member}` +
    ` — 🎫 \`${stats.ticketMessages || 0}\` · 🙋 \`${stats.ticketsClaimed || 0}\` · ` +
    `💬 \`${stats.chatMessages || 0}\` · 🛡️ \`${stats.modActions || 0}\`${alertTag} · 🕒 ${last}`
  );
};

const buildMonitorPanel = async (guild, filter = 'all', targetUserId = null) => {
  await guild.members.fetch().catch(() => {});

  const accent =
    filter === 'alerts'
      ? 0xef4444
      : filter === 'top'
      ? 0xf59e0b
      : config.colors?.brand ?? 0x6366f1;

  const container = new ContainerBuilder().setAccentColor(accent);

  const filterTitle =
    filter === 'active'
      ? '⚡ STAFF ATTIVI'
      : filter === 'alerts'
      ? '🚨 SEGNALAZIONI & ALERT'
      : filter === 'top'
      ? '🏆 CLASSIFICA TOP STAFF'
      : '🎛️ CENTRO CONTROLLO STAFF';

  const headerSection = new SectionBuilder().addTextDisplayComponents(
    text(
      [
        `## ${filterTitle} • ${(config.serverName || 'FRIENDMC').toUpperCase()}`,
        `> Aggiornato <t:${Math.floor(Date.now() / 1000)}:R> • 🟢 Online / ⚫ Offline`,
        '> 🎫 Msg Ticket · 🙋 Claim · 💬 Msg Chat · 🛡️ Azioni Mod · 🚨 Alert',
      ].join('\n')
    )
  );

  const iconUrl = guild.iconURL({ size: 256 });
  if (iconUrl) {
    headerSection.setThumbnailAccessory(new ThumbnailBuilder().setURL(iconUrl));
  }
  container.addSectionComponents(headerSection);
  container.addSeparatorComponents(divider());

  const entries = [];
  let totalTicketMsgs = 0;
  let totalClaims = 0;
  let totalChatMsgs = 0;
  let totalModActions = 0;
  let totalAlerts = 0;
  let onlineStaffCount = 0;

  for (const roleDef of STAFF_ROLES) {
    const membersWithRole = guild.members.cache.filter(
      (m) =>
        !m.user.bot &&
        getHighestStaffRole(m)?.id === roleDef.id &&
        (!targetUserId || m.id === targetUserId)
    );

    for (const member of membersWithRole.values()) {
      const s = staffStats[member.id] || {};
      totalTicketMsgs += s.ticketMessages || 0;
      totalClaims += s.ticketsClaimed || 0;
      totalChatMsgs += s.chatMessages || 0;
      totalModActions += s.modActions || 0;
      totalAlerts += s.alerts || 0;
      if (isOnlineMember(member)) onlineStaffCount += 1;

      entries.push({ member, roleDef, stats: s });
    }
  }

  const totalStaffCount = entries.length;

  container.addTextDisplayComponents(
    text(
      [
        `### 📌 Panoramica Rapida`,
        `👥 **Staff:** \`${totalStaffCount}\` (*${onlineStaffCount} online*)   •   ` +
          `🎫 **Ticket:** \`${totalTicketMsgs}\` msg / \`${totalClaims}\` claim   •   ` +
          `💬 **Chat:** \`${totalChatMsgs}\`   •   🛡️ **Mod:** \`${totalModActions}\`   •   🚨 **Alert:** \`${totalAlerts}\``,
      ].join('\n')
    )
  );
  container.addSeparatorComponents(divider());

  if (filter === 'top') {
    const ranked = [...entries]
      .filter((e) => hasAnyActivity(e.stats))
      .sort((a, b) => getScore(b.stats) - getScore(a.stats))
      .slice(0, 10);

    if (!ranked.length) {
      container.addTextDisplayComponents(text('*Nessuna attività registrata al momento per la classifica.*'));
    } else {
      const medals = ['🥇', '🥈', '🥉'];
      const topLines = ranked.map((item, idx) => {
        const prefix = `${medals[idx] || `**#${idx + 1}**`} `;
        return `${formatStaffLine(item.member, item.stats, prefix)} *(${item.roleDef.label})*`;
      });
      container.addTextDisplayComponents(text(`### 🏆 Top 10 Più Attivi\n${topLines.join('\n')}`));
    }
    container.addSeparatorComponents(divider());
  } else {
    let displayed = 0;

    for (const roleDef of STAFF_ROLES) {
      const roleEntries = entries
        .filter((e) => e.roleDef.id === roleDef.id)
        .filter((e) => {
          if (filter === 'active') return hasAnyActivity(e.stats);
          if (filter === 'alerts') return (e.stats.alerts || 0) > 0;
          return true;
        });

      if (!roleEntries.length) continue;
      displayed += roleEntries.length;

      const lines = roleEntries.map((e) => formatStaffLine(e.member, e.stats, '▸ '));
      container.addTextDisplayComponents(
        text(`### ${roleDef.badge} ${roleDef.label} \`${roleEntries.length}\`\n${lines.join('\n')}`)
      );
      container.addSeparatorComponents(divider());
    }

    if (displayed === 0) {
      container.addTextDisplayComponents(
        text('*Nessun membro dello staff corrisponde al filtro attivo.*')
      );
      container.addSeparatorComponents(divider());
    }
  }

  const ownerScope = targetUserId || 'guild';
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${IDS.refresh}${filter}:${ownerScope}`)
        .setLabel('Aggiorna')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`${IDS.filterAll}${ownerScope}`)
        .setLabel('Tutti')
        .setStyle(filter === 'all' ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`${IDS.filterActive}${ownerScope}`)
        .setLabel('Attivi')
        .setStyle(filter === 'active' ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`${IDS.filterTop}${ownerScope}`)
        .setLabel('Top Staff')
        .setEmoji('🏆')
        .setStyle(filter === 'top' ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`${IDS.filterAlerts}${ownerScope}`)
        .setLabel('Alert')
        .setEmoji('🚨')
        .setStyle(filter === 'alerts' ? ButtonStyle.Danger : ButtonStyle.Secondary)
    )
  );

  container.addTextDisplayComponents(
    text(`-# ✨ ${config.serverName || 'FriendMC'} • Staff Monitor Console`)
  );

  return { components: [container], flags: MessageFlags.IsComponentsV2 };
};

const command = new SlashCommandBuilder()
  .setName('staff')
  .setDescription('Monitoraggio e statistiche dello staff')
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName('monitor')
      .setDescription('Invia il pannello con tutte le attività e statistiche dello staff')
      .addUserOption((option) =>
        option
          .setName('utente')
          .setDescription('Filtra il pannello su un singolo membro dello staff (facoltativo)')
          .setRequired(false)
      )
  );

const hasMonitorPermission = (member) =>
  Boolean(member?.roles?.cache?.has(MONITOR_ALLOWED_ROLE_ID));

const handleMonitorCommand = async (interaction) => {
  if (!hasMonitorPermission(interaction.member)) {
    await interaction.reply({
      content: '❌ Non hai il ruolo richiesto per usare `/staff monitor`.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  await interaction.deferReply();
  const targetUser = interaction.options.getUser('utente');
  const panel = await buildMonitorPanel(interaction.guild, 'all', targetUser?.id || null);
  await interaction.editReply(panel);
  return true;
};

const handleButtonInteraction = async (interaction) => {
  if (!interaction.isButton()) return false;
  const id = interaction.customId;

  const isKnown =
    id.startsWith(IDS.refresh) ||
    id.startsWith(IDS.filterAll) ||
    id.startsWith(IDS.filterActive) ||
    id.startsWith(IDS.filterTop) ||
    id.startsWith(IDS.filterAlerts);

  if (!isKnown) return false;

  if (!hasMonitorPermission(interaction.member)) {
    await interaction.reply({
      content: '❌ Non hai il permesso per interagire con questo pannello.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  await interaction.deferUpdate();

  let filter = 'all';
  let scope = 'guild';

  if (id.startsWith(IDS.refresh)) {
    const rest = id.slice(IDS.refresh.length);
    const [f, s] = rest.split(':');
    filter = f || 'all';
    scope = s || 'guild';
  } else if (id.startsWith(IDS.filterAll)) {
    filter = 'all';
    scope = id.slice(IDS.filterAll.length) || 'guild';
  } else if (id.startsWith(IDS.filterActive)) {
    filter = 'active';
    scope = id.slice(IDS.filterActive.length) || 'guild';
  } else if (id.startsWith(IDS.filterTop)) {
    filter = 'top';
    scope = id.slice(IDS.filterTop.length) || 'guild';
  } else if (id.startsWith(IDS.filterAlerts)) {
    filter = 'alerts';
    scope = id.slice(IDS.filterAlerts.length) || 'guild';
  }

  const targetUserId = scope !== 'guild' ? scope : null;
  const panel = await buildMonitorPanel(interaction.guild, filter, targetUserId);
  await interaction.editReply(panel);
  return true;
};

const handleInteraction = async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === command.name) {
      if (interaction.options.getSubcommand() === 'monitor') {
        return await handleMonitorCommand(interaction);
      }
    }
    if (interaction.isButton()) {
      return await handleButtonInteraction(interaction);
    }
  } catch (error) {
    logger.error('Errore gestione /staff monitor:', error);
    return true;
  }
  return false;
};

const bindEvents = (client) => {
  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.author.bot || !message.member) return;
    const roleDef = getHighestStaffRole(message.member);
    if (!roleDef) return;

    const isTicket =
      typeof message.channel?.topic === 'string' && message.channel.topic.includes('Ticket #');

    if (isTicket) {
      recordActivity(message.author, 'ticketMessages');
      const now = Date.now();
      const key = `${message.author.id}:${message.channel.id}`;
      const lastLogged = recentTicketMsgLog.get(key) || 0;
      if (now - lastLogged > 60000) {
        recentTicketMsgLog.set(key, now);
        const preview = message.content?.trim()
          ? message.content.trim().slice(0, 120)
          : '[Allegato / Contenuto]';
        await sendActivityLog(client, {
          title: '🎫 Attività Staff • Risposta in Ticket',
          color: 0x2ecc71,
          member: message.member,
          roleDef,
          channelMention: `${message.channel}`,
          description: `Ha scritto in un ticket: \`${preview}\``,
        });
      }
    } else {
      recordActivity(message.author, 'chatMessages');
    }
  });

  client.on(Events.ChannelUpdate, async (oldChannel, newChannel) => {
    if (!newChannel.guild || typeof newChannel.topic !== 'string') return;
    if (!newChannel.topic.includes('Ticket #')) return;

    const oldMatch = /claim:(\d+)/.exec(oldChannel.topic || '');
    const newMatch = /claim:(\d+)/.exec(newChannel.topic || '');
    const oldClaim = oldMatch?.[1] || '0';
    const newClaim = newMatch?.[1] || '0';

    if (newClaim !== '0' && newClaim !== oldClaim) {
      const member =
        newChannel.guild.members.cache.get(newClaim) ||
        (await newChannel.guild.members.fetch(newClaim).catch(() => null));
      const roleDef = member ? getHighestStaffRole(member) : null;
      const userObj = member?.user || { id: newClaim, tag: newClaim, bot: false };

      recordActivity(userObj, 'ticketsClaimed');

      await sendActivityLog(client, {
        title: '🙋 Attività Staff • Ticket Preso in Carico',
        color: 0xf1c40f,
        member: member || null,
        roleDef,
        channelMention: `${newChannel}`,
        description: `${member || `<@${newClaim}>`} ha preso in carico il ticket **#${newChannel.name}**.`,
      });
    }
  });

  client.on(Events.GuildBanAdd, async (ban) => {
    const entry = await fetchRecentAuditEntry(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    if (!entry?.executor) return;

    const staff = await resolveStaffExecutor(ban.guild, entry.executor);
    if (!staff) return;

    recordActivity(staff.member.user, 'modActions');
    const reason = (entry.reason || ban.reason || '').trim();

    await sendActivityLog(client, {
      title: '🔨 Attività Staff • Ban',
      color: 0xe67e22,
      member: staff.member,
      roleDef: staff.roleDef,
      description: `Ha bannato **${ban.user.tag}** (\`${ban.user.id}\`) — Motivo: ${reason ? `\`${reason}\`` : '*Nessun motivo*'}.`,
    });

    if (staff.roleDef.rank < 7) {
      await reportAlert(client, {
        title: '🚨 Violazione Ruolo Staff • Ban Non Autorizzato',
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Ban Permanente',
        detail: `Ha bannato **${ban.user.tag}** (\`${ban.user.id}\`), non consentito per **${staff.roleDef.label}** (i Mod non decidono ban permanenti in autonomia).`,
        reason,
      });
      return;
    }

    if (!reason) {
      await reportAlert(client, {
        title: '⚠️ Sanzione Senza Motivo • Ban',
        color: 0xf39c12,
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Ban senza motivazione',
        detail: `Ha bannato **${ban.user.tag}** (\`${ban.user.id}\`) senza annotare motivo e prove.`,
        reason: '',
      });
    }
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    const entry = await fetchRecentAuditEntry(member.guild, AuditLogEvent.MemberKick, member.id);
    if (!entry?.executor) return;

    const staff = await resolveStaffExecutor(member.guild, entry.executor);
    if (!staff) return;

    recordActivity(staff.member.user, 'modActions');
    const reason = (entry.reason || '').trim();

    await sendActivityLog(client, {
      title: '👢 Attività Staff • Kick',
      color: 0xe67e22,
      member: staff.member,
      roleDef: staff.roleDef,
      description: `Ha espulso **${member.user.tag}** (\`${member.id}\`) — Motivo: ${reason ? `\`${reason}\`` : '*Nessun motivo*'}.`,
    });

    if (staff.roleDef.rank < 4) {
      await reportAlert(client, {
        title: '🚨 Violazione Ruolo Staff • Kick Non Autorizzato',
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Espulsione (Kick)',
        detail: `Ha espulso **${member.user.tag}** (\`${member.id}\`), non consentito per **${staff.roleDef.label}**.`,
        reason,
      });
      return;
    }

    if (!reason) {
      await reportAlert(client, {
        title: '⚠️ Sanzione Senza Motivo • Kick',
        color: 0xf39c12,
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Kick senza motivazione',
        detail: `Ha espulso **${member.user.tag}** (\`${member.id}\`) senza annotare motivo e prove.`,
        reason: '',
      });
    }
  });

  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    const oldTimeout = oldMember.communicationDisabledUntilTimestamp || 0;
    const newTimeout = newMember.communicationDisabledUntilTimestamp || 0;
    if (newTimeout <= oldTimeout || newTimeout <= Date.now()) return;

    const entry = await fetchRecentAuditEntry(newMember.guild, AuditLogEvent.MemberUpdate, newMember.id);
    if (!entry?.executor) return;

    const staff = await resolveStaffExecutor(newMember.guild, entry.executor);
    if (!staff) return;

    recordActivity(staff.member.user, 'modActions');
    const reason = (entry.reason || '').trim();

    await sendActivityLog(client, {
      title: '🔇 Attività Staff • Timeout',
      color: 0xe67e22,
      member: staff.member,
      roleDef: staff.roleDef,
      description: `Ha messo in timeout **${newMember.user.tag}** (\`${newMember.id}\`) — Motivo: ${reason ? `\`${reason}\`` : '*Nessun motivo*'}.`,
    });

    if (staff.roleDef.rank < 4) {
      await reportAlert(client, {
        title: '🚨 Violazione Ruolo Staff • Timeout Non Autorizzato',
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Timeout / Mute',
        detail: `Ha messo in timeout **${newMember.user.tag}** (\`${newMember.id}\`), non consentito per **${staff.roleDef.label}**.`,
        reason,
      });
      return;
    }

    if (!reason) {
      await reportAlert(client, {
        title: '⚠️ Sanzione Senza Motivo • Timeout',
        color: 0xf39c12,
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Timeout senza motivazione',
        detail: `Ha messo in timeout **${newMember.user.tag}** (\`${newMember.id}\`) senza annotare motivo e prove.`,
        reason: '',
      });
    }
  });

  client.on(Events.MessageDelete, async (message) => {
    if (!message.guild || message.author?.bot) return;
    const entry = await fetchRecentAuditEntry(message.guild, AuditLogEvent.MessageDelete, message.author?.id);
    if (!entry?.executor || entry.executor.id === message.author?.id) return;

    const staff = await resolveStaffExecutor(message.guild, entry.executor);
    if (!staff) return;

    recordActivity(staff.member.user, 'modActions');

    await sendActivityLog(client, {
      title: '🗑️ Attività Staff • Messaggio Eliminato',
      color: 0x95a5a6,
      member: staff.member,
      roleDef: staff.roleDef,
      channelMention: message.channel ? `${message.channel}` : undefined,
      description: `Ha eliminato un messaggio di ${message.author || 'un utente'}.`,
    });

    if (staff.roleDef.rank < 3) {
      await reportAlert(client, {
        title: '🚨 Azione Disciplinare Fuori Compito • Eliminazione Messaggio',
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Eliminazione messaggio altrui',
        detail: `Ha eliminato un messaggio di ${message.author || 'un utente'} in ${message.channel} senza avere un ruolo di moderazione sanzionatoria (**${staff.roleDef.label}**).`,
        reason: entry.reason || '',
      });
    }
  });

  client.on(Events.RoleUpdate, async (oldRole, newRole) => {
    if (oldRole.name === newRole.name && oldRole.permissions.bitfield === newRole.permissions.bitfield) return;
    const entry = await fetchRecentAuditEntry(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);
    if (!entry?.executor) return;

    const staff = await resolveStaffExecutor(newRole.guild, entry.executor);
    if (!staff) return;

    await sendActivityLog(client, {
      title: '🛡️ Attività Staff • Modifica Ruolo',
      color: 0x3498db,
      member: staff.member,
      roleDef: staff.roleDef,
      description: `Ha modificato il ruolo **${newRole.name}** (\`${newRole.id}\`).`,
    });

    if (staff.roleDef.rank < 7 || staff.roleDef.key === 'manager') {
      await reportAlert(client, {
        title: '🚨 Modifica Ruolo Da Verificare',
        color: 0xf39c12,
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Modifica ruolo server',
        detail: `Ha modificato il ruolo **${newRole.name}** (\`${newRole.id}\`) — verificare autorizzazione della direzione.`,
        reason: entry.reason || '',
      });
    }
  });

  client.on(Events.ChannelCreate, async (channel) => {
    if (!channel.guild || channel.name?.startsWith(config.tickets?.channelPrefix || 'ticket-')) return;
    const entry = await fetchRecentAuditEntry(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    if (!entry?.executor) return;

    const staff = await resolveStaffExecutor(channel.guild, entry.executor);
    if (!staff) return;

    await sendActivityLog(client, {
      title: '📁 Attività Staff • Creazione Canale',
      color: 0x3498db,
      member: staff.member,
      roleDef: staff.roleDef,
      channelMention: `${channel}`,
      description: `Ha creato il canale **#${channel.name}** (\`${channel.id}\`).`,
    });

    if (staff.roleDef.rank < 7 || staff.roleDef.key === 'manager') {
      await reportAlert(client, {
        title: '🚨 Creazione Canale Da Verificare',
        color: 0xf39c12,
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Creazione canale',
        detail: `Ha creato il canale ${channel} (\`${channel.name}\`) — verificare autorizzazione.`,
        reason: entry.reason || '',
      });
    }
  });

  client.on(Events.ChannelDelete, async (channel) => {
    if (!channel.guild || channel.name?.startsWith(config.tickets?.channelPrefix || 'ticket-')) return;
    const entry = await fetchRecentAuditEntry(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    if (!entry?.executor) return;

    const staff = await resolveStaffExecutor(channel.guild, entry.executor);
    if (!staff) return;

    await sendActivityLog(client, {
      title: '🗑️ Attività Staff • Eliminazione Canale',
      color: 0xe67e22,
      member: staff.member,
      roleDef: staff.roleDef,
      description: `Ha eliminato il canale **#${channel.name}** (\`${channel.id}\`).`,
    });

    if (staff.roleDef.rank < 7 || staff.roleDef.key === 'manager') {
      await reportAlert(client, {
        title: '🚨 Eliminazione Canale Da Verificare',
        staffMember: staff.member,
        roleDef: staff.roleDef,
        action: 'Eliminazione canale',
        detail: `Ha eliminato il canale **#${channel.name}** (\`${channel.id}\`) — verificare autorizzazione.`,
        reason: entry.reason || '',
      });
    }
  });
};

module.exports = {
  command,
  handleInteraction,
  bindEvents,
};