const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  EmbedBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SlashCommandBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThumbnailBuilder,
} = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { getBranding, getBanner } = require('../utils/branding');
const schedule = require('../utils/schedule');
const assistant = require('./assistant');
const { unix, sleep, fetchTextChannel } = require('../utils/helpers');

const cfg = config.tickets;

const IDS = {
  open: 'ticket:open:',
  create: 'ticket:create:',
  confirm: 'ticket:confirm:',
  wait: 'ticket:wait',
  claim: 'ticket:claim',
  close: 'ticket:close',
  closeModal: 'ticket:closemodal',
};

const STATUS_PREFIX = '📊 **Stato:**';
const COUNTER_FILE = path.join(__dirname, '..', '..', 'data', 'ticket-counter.json');
const MAX_TRANSCRIPT_BYTES = 9 * 1024 * 1024;

const cooldowns = new Map();
const replyCounts = new Map();
const timers = new Map();
const busy = new Set();
const closing = new Set();
const SILENCED_FILE = path.join(__dirname, '..', '..', 'data', 'silenced-tickets.json');

const loadSilenced = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(SILENCED_FILE, 'utf8'));
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
};

const silenced = loadSilenced();

const persistSilenced = () => {
  try {
    fs.mkdirSync(path.dirname(SILENCED_FILE), { recursive: true });
    fs.writeFileSync(SILENCED_FILE, JSON.stringify([...silenced]));
  } catch (error) {
    logger.warn('Impossibile salvare i ticket silenziati:', error.message);
  }
};
let counter = null;

const command = new SlashCommandBuilder()
  .setName('ticket')
  .setDescription('Gestione del sistema ticket')
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName('pannello')
      .setDescription('Invia il pannello per aprire i ticket')
      .addChannelOption((option) =>
        option
          .setName('canale')
          .setDescription('Canale in cui inviare il pannello')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('aggiungi')
      .setDescription('Aggiunge un utente al ticket corrente')
      .addUserOption((option) => option.setName('utente').setDescription('Utente da aggiungere').setRequired(true))
  )
  .addSubcommand((sub) =>
    sub
      .setName('rimuovi')
      .setDescription('Rimuove un utente dal ticket corrente')
      .addUserOption((option) => option.setName('utente').setDescription('Utente da rimuovere').setRequired(true))
  );

const iaCommand = new SlashCommandBuilder()
  .setName('ia')
  .setDescription("Gestisci l'assistente automatico in questo ticket")
  .setDMPermission(false)
  .addSubcommand((sub) => sub.setName('stop').setDescription("Ferma l'assistente in questo ticket"))
  .addSubcommand((sub) => sub.setName('attiva').setDescription("Riattiva l'assistente in questo ticket"))
  .addSubcommand((sub) => sub.setName('stato').setDescription("Mostra se l'assistente è attivo in questo ticket"));

const pad = (n) => String(n).padStart(4, '0');

const formatDuration = (ms) => {
  const totalMinutes = Math.floor(ms / 60000);
  if (totalMinutes < 1) return 'meno di un minuto';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  return [days && `${days}g`, hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean).join(' ');
};

const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const getCategory = (key) => cfg.categories.find((category) => category.key === key);

const formatTopic = ({ number, ownerId, category, claimedBy }) =>
  `🎫 Ticket #${pad(number)} | owner:${ownerId} | cat:${category} | claim:${claimedBy || 0}`;

const parseTopic = (topic) => {
  if (!topic) return null;
  const match = /Ticket #(\d+) \| owner:(\d+) \| cat:(\w+) \| claim:(\d+)/.exec(topic);
  if (!match) return null;
  return {
    number: Number.parseInt(match[1], 10),
    ownerId: match[2],
    category: match[3],
    claimedBy: match[4] !== '0' ? match[4] : null,
  };
};

const isStaff = (member) =>
  Boolean(member && member.roles.cache.some((role) => cfg.staffRoleIds.includes(role.id)));

const persistCounter = () => {
  try {
    fs.mkdirSync(path.dirname(COUNTER_FILE), { recursive: true });
    fs.writeFileSync(COUNTER_FILE, JSON.stringify({ last: counter }));
  } catch (error) {
    logger.warn('Impossibile salvare il contatore ticket:', error.message);
  }
};

const loadCounter = () => {
  try {
    const stored = JSON.parse(fs.readFileSync(COUNTER_FILE, 'utf8'));
    if (Number.isInteger(stored.last) && stored.last >= 0) return stored.last;
  } catch {
    return 0;
  }
  return 0;
};

const nextNumber = (guild) => {
  if (counter === null) counter = loadCounter();
  const known = guild.channels.cache.map((channel) => parseTopic(channel.topic)?.number || 0);
  counter = Math.max(counter, ...known) + 1;
  persistCounter();
  return counter;
};

const findUserTickets = (guild, userId) =>
  guild.channels.cache.filter(
    (channel) => channel.type === ChannelType.GuildText && parseTopic(channel.topic)?.ownerId === userId
  );

const safeReply = async (interaction, payload) => {
  const data = { ...payload, flags: MessageFlags.Ephemeral };
  if (interaction.deferred) {
    const { flags, ...rest } = data;
    return interaction.editReply(rest);
  }
  if (interaction.replied) return interaction.followUp(data);
  return interaction.reply(data);
};

const notice = (text, color = config.colors.danger) =>
  ({ embeds: [new EmbedBuilder().setColor(color).setDescription(text)] });

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

const text = (content) => new TextDisplayBuilder().setContent(content);

const buildHoursText = () => {
  const sched = config.tickets.schedule;
  const busy = [...sched.blockRanges, ...sched.warnRanges].flatMap(([start, end]) =>
    start < end ? [[start, end]] : [[start, 24], [0, end]].filter(([from, to]) => from < to)
  );
  const freeRanges = [];
  let cursor = 0;
  for (const [start, end] of [...busy].sort((x, y) => x[0] - y[0])) {
    if (start > cursor) freeRanges.push([cursor, start]);
    cursor = Math.max(cursor, end);
  }
  if (cursor < 24) freeRanges.push([cursor, 24]);

  const lines = [];
  if (freeRanges.length) lines.push(`🟢 **${schedule.describeRanges(freeRanges)}** • Staff attivo`);
  if (sched.warnRanges.length || sched.warnOnHolidays) {
    const parts = [];
    if (sched.warnRanges.length) parts.push(schedule.describeRanges(sched.warnRanges));
    if (sched.warnOnHolidays) parts.push('giorni festivi');
    lines.push(`🟡 **${parts.join(' e ')}** • Presenza ridotta, i tempi di risposta possono allungarsi`);
  }
  if (sched.blockRanges.length) {
    lines.push(`🔴 **${schedule.describeRanges(sched.blockRanges)}** • Apertura ticket non disponibile`);
  }
  return `### 🕒 Orari del supporto\n${lines.join('\n')}`;
};

const buildPanel = (guild) => {
  const branding = getBranding(guild);
  const banner = getBanner();
  const files = [...branding.files];
  for (const file of banner.files) {
    if (!files.some((existing) => existing.name === file.name)) files.push(file);
  }

  const container = new ContainerBuilder().setAccentColor(config.colors.brand);

  if (banner.url) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(banner.url))
    );
    container.addSeparatorComponents(divider());
  }

  const header = new SectionBuilder().addTextDisplayComponents(
    text(
      [
        `## 🎫 CENTRO ASSISTENZA ${config.serverName.toUpperCase()}`,
        '> Hai bisogno di aiuto? Scegli la categoria più adatta e premi **Apri**.',
        '> Verrà creato un canale privato visibile solo a te e allo staff.',
      ].join('\n')
    )
  );
  const headerImage = branding.imageUrl || guild.iconURL({ size: 256 }) || banner.url;
  if (headerImage) header.setThumbnailAccessory(new ThumbnailBuilder().setURL(headerImage));
  container.addSectionComponents(header);

  container.addSeparatorComponents(divider());

  for (const category of cfg.categories) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(text(`### ${category.emoji} ${category.label}\n${category.description}`))
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(`${IDS.open}${category.key}`)
            .setLabel('Apri')
            .setEmoji(category.emoji)
            .setStyle(ButtonStyle.Success)
        )
    );
  }

  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(text(buildHoursText()));
  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(
    text(
      [
        '### 📌 Prima di aprire un ticket',
        '• Apri un solo ticket per ogni problema.',
        '• Descrivi la situazione con più dettagli possibili.',
        '• Non taggare lo staff: ti risponderemo appena possibile.',
        `• Puoi avere al massimo **${cfg.maxPerUser}** ticket aperti contemporaneamente.`,
      ].join('\n')
    )
  );
  container.addTextDisplayComponents(text(`-# 🎮 ${config.serverName} • Supporto ufficiale`));

  return { components: [container], files, flags: MessageFlags.IsComponentsV2 };
};

const buildBlockedNotice = (verdict) => {
  const sched = config.tickets.schedule;
  const reopen = schedule.hourLabel(verdict.reopenHour);
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(config.colors.danger)
        .setTitle('🔴 Ticket non disponibili')
        .setDescription(
          `In questo momento lo staff non è attivo e non è possibile aprire nuovi ticket.\nPotrai farlo di nuovo dalle **${reopen}** (orario italiano).`
        )
        .addFields({ name: '🕒 Fascia senza supporto', value: schedule.describeRanges(sched.blockRanges) })
        .setFooter({ text: `${config.serverName} • Supporto` }),
    ],
  };
};

const buildWarnNotice = (category, verdict) => {
  const why =
    verdict.reason === 'holiday'
      ? `Oggi è un giorno festivo${verdict.holiday ? ` (${verdict.holiday})` : ''}`
      : 'Siamo in una fascia oraria a presenza ridotta';
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(config.colors.warning)
        .setTitle('⚠️ Sei sicuro di voler aprire il ticket?')
        .setDescription(
          `${why}: lo staff potrebbe non essere molto presente e la risposta potrebbe arrivare con ritardo.\n\nVuoi aprire comunque il ticket **${category.label}** oppure preferisci aspettare?`
        )
        .setFooter({ text: `${config.serverName} • Supporto` }),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${IDS.confirm}${category.key}`)
          .setLabel('Apri comunque')
          .setEmoji('✅')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(IDS.wait).setLabel('Aspetta').setEmoji('⏳').setStyle(ButtonStyle.Secondary)
      ),
    ],
  };
};

const statusText = (claimedBy) =>
  `${STATUS_PREFIX} ${claimedBy ? `🟡 In carico a <@${claimedBy}>` : '🟢 In attesa di uno staffer'}`;

const buildTicketMessage = ({ user, category, number, subject, description, mentions }) => {
  const container = new ContainerBuilder().setAccentColor(config.colors.primary);

  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        text(
          [
            `## 🎫 TICKET #${pad(number)} • ${category.label.toUpperCase()}`,
            `> Ciao ${user}, grazie per averci contattato!`,
            '> Un membro dello staff ti risponderà il prima possibile.',
          ].join('\n')
        )
      )
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(user.displayAvatarURL({ size: 256 })))
  );

  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(
    text(
      [
        `**👤 Aperto da:** ${user} (\`${user.username}\`)`,
        `**📂 Categoria:** ${category.emoji} ${category.label}`,
        `**🕒 Apertura:** <t:${unix(new Date())}:F> (<t:${unix(new Date())}:R>)`,
      ].join('\n')
    )
  );

  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(text(`### 📌 Oggetto\n>>> ${subject}`));
  container.addTextDisplayComponents(text(`### 📝 Descrizione\n>>> ${description}`));

  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(text(statusText(null)));
  container.addActionRowComponents(buildTicketButtons(false));
  container.addTextDisplayComponents(text(`-# 🎮 ${config.serverName} • Ticket #${pad(number)}`));

  return { components: [text(mentions), container], flags: MessageFlags.IsComponentsV2 };
};

const buildTicketButtons = (claimed) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(IDS.claim)
      .setLabel(claimed ? 'Preso in carico' : 'Prendi in carico')
      .setEmoji('🙋')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(claimed),
    new ButtonBuilder().setCustomId(IDS.close).setLabel('Chiudi ticket').setEmoji('🔒').setStyle(ButtonStyle.Danger)
  );

const patchClaimed = (node, userId) => {
  if (node.type === 10 && typeof node.content === 'string' && node.content.startsWith(STATUS_PREFIX)) {
    return { ...node, content: statusText(userId) };
  }
  if (node.type === 2 && node.custom_id === IDS.claim) {
    return { ...node, label: 'Preso in carico', disabled: true };
  }
  if (Array.isArray(node.components)) {
    return { ...node, components: node.components.map((child) => patchClaimed(child, userId)) };
  }
  return node;
};

const buildOverwrites = (guild, user) => {
  const memberAllow = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.EmbedLinks,
  ];
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: user.id, allow: memberAllow },
    {
      id: guild.members.me.id,
      allow: [...memberAllow, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages],
    },
  ];
  for (const roleId of cfg.staffRoleIds) {
    if (guild.roles.cache.has(roleId)) {
      overwrites.push({ id: roleId, allow: [...memberAllow, PermissionFlagsBits.ManageMessages] });
    }
  }
  return overwrites;
};

const buildModal = (category) =>
  new ModalBuilder()
    .setCustomId(`${IDS.create}${category.key}`)
    .setTitle(`Nuovo ticket • ${category.label}`.slice(0, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('subject')
          .setLabel('Oggetto')
          .setPlaceholder('Riassumi il problema in poche parole')
          .setStyle(TextInputStyle.Short)
          .setMinLength(3)
          .setMaxLength(80)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('description')
          .setLabel('Descrizione')
          .setPlaceholder('Spiega la situazione con più dettagli possibili')
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(10)
          .setMaxLength(1000)
          .setRequired(true)
      )
    );

const buildCloseModal = () =>
  new ModalBuilder()
    .setCustomId(IDS.closeModal)
    .setTitle('Chiusura ticket')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('reason')
          .setLabel('Motivo della chiusura (facoltativo)')
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(500)
          .setRequired(false)
      )
    );

const fetchAllMessages = async (channel, limit = 2000) => {
  const collected = [];
  let before;
  while (collected.length < limit) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    if (!batch.size) break;
    collected.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  return collected.reverse();
};

const renderTranscript = (messages, info, category, channel) => {
  const rows = messages
    .map((message) => {
      const name = escapeHtml(message.member?.displayName || message.author.username);
      const avatar = escapeHtml(message.author.displayAvatarURL({ size: 64, extension: 'png' }));
      const time = escapeHtml(message.createdAt.toLocaleString('it-IT', { timeZone: 'Europe/Rome' }));
      const text = escapeHtml(message.content).replace(/\n/g, '<br>');
      const attachments = [...message.attachments.values()]
        .map((file) => `<div class="attachment">📎 <a href="${escapeHtml(file.url)}">${escapeHtml(file.name)}</a></div>`)
        .join('');
      const embeds = message.embeds
        .map((embed) => {
          const summary = escapeHtml((embed.title || embed.description || 'Embed').slice(0, 300));
          return `<div class="embed">${summary}</div>`;
        })
        .join('');
      return `<div class="message"><img src="${avatar}" alt=""><div><div class="meta"><span class="name">${name}</span><span class="time">${time}</span></div><div class="content">${text}</div>${attachments}${embeds}</div></div>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<title>Ticket #${pad(info.number)} • ${escapeHtml(config.serverName)}</title>
<style>
body{margin:0;background:#313338;color:#dbdee1;font-family:Arial,Helvetica,sans-serif}
header{background:#2b2d31;padding:24px 32px;border-bottom:1px solid #1e1f22}
header h1{margin:0 0 6px;font-size:22px;color:#fff}
header p{margin:0;color:#949ba4;font-size:14px}
main{padding:16px 32px}
.message{display:flex;gap:14px;padding:8px 0}
.message img{width:40px;height:40px;border-radius:50%}
.meta{margin-bottom:2px}
.name{font-weight:bold;color:#fff;margin-right:8px}
.time{font-size:12px;color:#949ba4}
.content{line-height:1.4;word-break:break-word}
.attachment{margin-top:4px;font-size:14px}
.attachment a{color:#00a8fc}
.embed{margin-top:6px;padding:8px 12px;border-left:4px solid #2ecc71;background:#2b2d31;font-size:14px}
</style>
</head>
<body>
<header>
<h1>Ticket #${pad(info.number)} • ${escapeHtml(category ? category.label : info.category)}</h1>
<p>${escapeHtml(config.serverName)} • #${escapeHtml(channel.name)} • ${messages.length} messaggi</p>
</header>
<main>
${rows}
</main>
</body>
</html>`;
};

const buildTranscript = async (channel, info) => {
  if (!cfg.transcripts) return null;
  try {
    const messages = await fetchAllMessages(channel);
    const html = renderTranscript(messages, info, getCategory(info.category), channel);
    const buffer = Buffer.from(html, 'utf8');
    if (buffer.length > MAX_TRANSCRIPT_BYTES) {
      logger.warn(`Trascrizione ticket #${info.number} troppo grande, non allegata`);
      return null;
    }
    return { buffer, name: `trascrizione-ticket-${pad(info.number)}.html` };
  } catch (error) {
    logger.error('Creazione trascrizione fallita:', error);
    return null;
  }
};

const toAttachment = (transcript) =>
  transcript ? [new AttachmentBuilder(transcript.buffer, { name: transcript.name })] : [];

const sendLog = async (client, payload) => {
  if (!cfg.logChannelId) return;
  try {
    const channel = await fetchTextChannel(client, cfg.logChannelId);
    if (!channel) {
      logger.warn('Canale log ticket non raggiungibile');
      return;
    }
    await channel.send({ ...payload, allowedMentions: { parse: [] } });
  } catch (error) {
    logger.error('Invio log ticket fallito:', error);
  }
};

const handlePanelCommand = async (interaction) => {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await safeReply(interaction, notice('Non hai i permessi per usare questo comando.'));
    return;
  }

  const target = interaction.options.getChannel('canale') || interaction.channel;
  if (!target || !target.isTextBased()) {
    await safeReply(interaction, notice('Canale non valido.'));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await target.send(buildPanel(interaction.guild));
  await interaction.editReply(notice(`Pannello ticket inviato in ${target}.`, config.colors.primary));
};

const handleMemberCommand = async (interaction, mode) => {
  const info = parseTopic(interaction.channel?.topic);
  if (!info) {
    await safeReply(interaction, notice('Questo comando funziona solo dentro un ticket.'));
    return;
  }
  if (!isStaff(interaction.member)) {
    await safeReply(interaction, notice('Solo lo staff può usare questo comando.'));
    return;
  }

  const user = interaction.options.getUser('utente', true);

  if (mode === 'aggiungi') {
    await interaction.channel.permissionOverwrites.edit(user.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      AttachFiles: true,
      EmbedLinks: true,
    });
    await interaction.reply({
      ...notice(`✅ ${user} è stato aggiunto al ticket da ${interaction.user}.`, config.colors.primary),
      allowedMentions: { users: [user.id] },
    });
    return;
  }

  if (user.id === info.ownerId) {
    await safeReply(interaction, notice('Non puoi rimuovere chi ha aperto il ticket.'));
    return;
  }
  await interaction.channel.permissionOverwrites.delete(user.id);
  await interaction.reply({
    ...notice(`➖ ${user} è stato rimosso dal ticket da ${interaction.user}.`, config.colors.warning),
    allowedMentions: { parse: [] },
  });
};

const handleCommand = async (interaction) => {
  const sub = interaction.options.getSubcommand();
  if (sub === 'pannello') return handlePanelCommand(interaction);
  return handleMemberCommand(interaction, sub);
};

const handleOpenButton = async (interaction, prefix = IDS.open) => {
  const category = getCategory(interaction.customId.slice(prefix.length));
  if (!category) {
    await safeReply(interaction, notice('Categoria non valida.'));
    return;
  }

  const last = cooldowns.get(interaction.user.id) || 0;
  const remaining = cfg.openCooldownMs - (Date.now() - last);
  if (remaining > 0) {
    await safeReply(interaction, notice(`Attendi ${Math.ceil(remaining / 1000)} secondi prima di aprire un nuovo ticket.`));
    return;
  }

  const existing = findUserTickets(interaction.guild, interaction.user.id);
  if (existing.size >= cfg.maxPerUser) {
    const list = existing.map((channel) => `• ${channel}`).join('\n');
    await safeReply(
      interaction,
      notice(`Hai già raggiunto il limite di **${cfg.maxPerUser}** ticket aperti:\n${list}`)
    );
    return;
  }

  const verdict = schedule.evaluate();

  if (verdict.mode === 'block') {
    await safeReply(interaction, buildBlockedNotice(verdict));
    return;
  }

  if (verdict.mode === 'warn' && prefix === IDS.open) {
    await safeReply(interaction, buildWarnNotice(category, verdict));
    return;
  }

  await interaction.showModal(buildModal(category));
};

const handleWait = async (interaction) => {
  await interaction.update({
    embeds: [
      new EmbedBuilder()
        .setColor(config.colors.primary)
        .setDescription('⏳ Va bene, aspetta pure. Potrai aprire un ticket quando lo staff sarà più presente.'),
    ],
    components: [],
  });
};

const handleCreate = async (interaction) => {
  const category = getCategory(interaction.customId.slice(IDS.create.length));
  if (!category) {
    await safeReply(interaction, notice('Categoria non valida.'));
    return;
  }

  const verdict = schedule.evaluate();
  if (verdict.mode === 'block') {
    await safeReply(interaction, buildBlockedNotice(verdict));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { guild, user, client } = interaction;

  if (findUserTickets(guild, user.id).size >= cfg.maxPerUser) {
    await interaction.editReply(notice(`Hai già raggiunto il limite di **${cfg.maxPerUser}** ticket aperti.`));
    return;
  }

  const subject = interaction.fields.getTextInputValue('subject').trim();
  const description = interaction.fields.getTextInputValue('description').trim();
  const number = nextNumber(guild);

  let channel;
  try {
    channel = await guild.channels.create({
      name: `${category.key}-${pad(number)}`,
      type: ChannelType.GuildText,
      parent: cfg.categoryId || undefined,
      topic: formatTopic({ number, ownerId: user.id, category: category.key, claimedBy: null }),
      permissionOverwrites: buildOverwrites(guild, user),
      reason: `Ticket #${pad(number)} aperto da ${user.username}`,
    });
  } catch (error) {
    logger.error('Creazione canale ticket fallita:', error);
    await interaction.editReply(
      notice('Non è stato possibile creare il ticket. Contatta lo staff: il bot potrebbe non avere i permessi necessari.')
    );
    return;
  }

  cooldowns.set(user.id, Date.now());

  try {
    const mentions = [...cfg.staffRoleIds.map((id) => `<@&${id}>`), `${user}`].join(' ');
    await channel.send({
      ...buildTicketMessage({ user, category, number, subject, description, mentions }),
      allowedMentions: { users: [user.id], roles: cfg.staffRoleIds },
    });
    if (assistant.enabled) scheduleResponse(channel);
  } catch (error) {
    logger.error('Invio messaggio iniziale del ticket fallito:', error);
  }

  await interaction.editReply(notice(`✅ Il tuo ticket è pronto: ${channel}`, config.colors.primary));

  await sendLog(client, {
    embeds: [
      new EmbedBuilder()
        .setColor(config.colors.primary)
        .setTitle(`📥 Ticket #${pad(number)} aperto`)
        .addFields(
          { name: 'Utente', value: `${user} (\`${user.id}\`)`, inline: true },
          { name: 'Categoria', value: `${category.emoji} ${category.label}`, inline: true },
          { name: 'Canale', value: `${channel}`, inline: true },
          { name: 'Oggetto', value: subject }
        )
        .setTimestamp(),
    ],
  });
};

const handleClaim = async (interaction) => {
  const info = parseTopic(interaction.channel?.topic);
  if (!info) {
    await safeReply(interaction, notice('Ticket non riconosciuto.'));
    return;
  }
  if (!isStaff(interaction.member)) {
    await safeReply(interaction, notice('Solo lo staff può prendere in carico un ticket.'));
    return;
  }
  if (info.claimedBy) {
    await safeReply(interaction, notice(`Il ticket è già stato preso in carico da <@${info.claimedBy}>.`));
    return;
  }

  const components = interaction.message.components.map((component) =>
    patchClaimed(component.toJSON(), interaction.user.id)
  );

  await interaction.update({ components, flags: MessageFlags.IsComponentsV2 });

  await interaction.channel
    .setTopic(formatTopic({ ...info, claimedBy: interaction.user.id }))
    .catch((error) => logger.error('Aggiornamento topic ticket fallito:', error));

  await interaction.channel.send({
    ...notice(`🙋 ${interaction.user} ha preso in carico il ticket.`, config.colors.warning),
    allowedMentions: { parse: [] },
  });
};

const handleCloseButton = async (interaction) => {
  const info = parseTopic(interaction.channel?.topic);
  if (!info) {
    await safeReply(interaction, notice('Ticket non riconosciuto.'));
    return;
  }
  if (!isStaff(interaction.member)) {
    await safeReply(interaction, notice('Solo lo staff può chiudere un ticket.'));
    return;
  }
  await interaction.showModal(buildCloseModal());
};

const closeTicket = async (interaction) => {
  const { channel, user, client, guild } = interaction;
  const info = parseTopic(channel?.topic);

  if (!info) {
    await safeReply(interaction, notice('Ticket non riconosciuto.'));
    return;
  }
  if (!isStaff(interaction.member)) {
    await safeReply(interaction, notice('Solo lo staff può chiudere un ticket.'));
    return;
  }
  if (closing.has(channel.id)) {
    await safeReply(interaction, notice('Il ticket è già in fase di chiusura.'));
    return;
  }

  closing.add(channel.id);

  try {
    const reason = interaction.fields.getTextInputValue('reason').trim() || 'Nessun motivo indicato';
    const category = getCategory(info.category);

    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(config.colors.danger)
          .setTitle('🔒 Ticket in chiusura')
          .setDescription(
            `Il ticket è stato chiuso da ${user}.\nIl canale verrà eliminato tra **${cfg.closeDelaySeconds} secondi**.`
          )
          .addFields({ name: 'Motivo', value: reason })
          .setTimestamp(),
      ],
      allowedMentions: { parse: [] },
    });

    const transcript = await buildTranscript(channel, info);
    const duration = formatDuration(Date.now() - channel.createdTimestamp);
    const categoryLabel = category ? `${category.emoji} ${category.label}` : info.category;

    await sendLog(client, {
      embeds: [
        new EmbedBuilder()
          .setColor(config.colors.danger)
          .setTitle(`📤 Ticket #${pad(info.number)} chiuso`)
          .addFields(
            { name: 'Aperto da', value: `<@${info.ownerId}>`, inline: true },
            { name: 'Chiuso da', value: `${user}`, inline: true },
            { name: 'Preso in carico da', value: info.claimedBy ? `<@${info.claimedBy}>` : 'Nessuno', inline: true },
            { name: 'Categoria', value: categoryLabel, inline: true },
            { name: 'Durata', value: duration, inline: true },
            { name: 'Motivo', value: reason }
          )
          .setTimestamp(),
      ],
      files: toAttachment(transcript),
    });

    const owner = await client.users.fetch(info.ownerId).catch(() => null);
    if (owner) {
      await owner
        .send({
          embeds: [
            new EmbedBuilder()
              .setColor(config.colors.primary)
              .setTitle(`🎫 Il tuo ticket #${pad(info.number)} è stato chiuso`)
              .setDescription(`Grazie per aver contattato lo staff di **${config.serverName}**.`)
              .addFields(
                { name: 'Categoria', value: categoryLabel, inline: true },
                { name: 'Durata', value: duration, inline: true },
                { name: 'Motivo', value: reason }
              )
              .setTimestamp(),
          ],
          files: toAttachment(transcript),
        })
        .catch(() => logger.warn(`Messaggio privato non consegnato a ${info.ownerId}`));
    }

    await sleep(cfg.closeDelaySeconds * 1000);
    await channel.delete(`Ticket #${pad(info.number)} chiuso da ${user.username}`);
  } catch (error) {
    logger.error('Chiusura ticket fallita:', error);
    await safeReply(interaction, notice('Si è verificato un errore durante la chiusura del ticket.')).catch(() => {});
  } finally {
    closing.delete(channel.id);
  }
};

const handleInteraction = async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === command.name) {
      await handleCommand(interaction);
      return true;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === iaCommand.name) {
      await handleIa(interaction);
      return true;
    }

    if (interaction.isButton()) {
      if (interaction.customId.startsWith(IDS.open)) {
        await handleOpenButton(interaction);
        return true;
      }
      if (interaction.customId.startsWith(IDS.confirm)) {
        await handleOpenButton(interaction, IDS.confirm);
        return true;
      }
      if (interaction.customId === IDS.wait) {
        await handleWait(interaction);
        return true;
      }
      if (interaction.customId === IDS.claim) {
        await handleClaim(interaction);
        return true;
      }
      if (interaction.customId === IDS.close) {
        await handleCloseButton(interaction);
        return true;
      }
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith(IDS.create)) {
        await handleCreate(interaction);
        return true;
      }
      if (interaction.customId === IDS.closeModal) {
        await closeTicket(interaction);
        return true;
      }
    }
  } catch (error) {
    logger.error('Gestione ticket fallita:', error);
    await safeReply(interaction, notice('Si è verificato un errore. Riprova tra poco o contatta lo staff.')).catch(() => {});
    return true;
  }
  return false;
};

setInterval(() => {
  const limit = Date.now() - cfg.openCooldownMs * 4;
  for (const [id, time] of cooldowns) {
    if (time < limit) cooldowns.delete(id);
  }
}, 60_000).unref();

const respondInTicket = async (channel) => {
  if (busy.has(channel.id)) return;
  const info = parseTopic(channel.topic);
  if (!info || info.claimedBy || silenced.has(channel.id) || closing.has(channel.id)) {
    logger.info(`Assistente: nessuna risposta in #${channel.name} (ticket preso in carico o assistente fermato)`);
    return;
  }

  busy.add(channel.id);
  try {
    const count = replyCounts.get(channel.id) || 0;
    if (count >= cfg.assistant.maxReplies) return;

    await channel.sendTyping().catch(() => {});
    const result = await assistant.answer(channel, channel.client.user.id, {
      ownerId: info.ownerId,
      category: info.category,
      staffRoleIds: cfg.staffRoleIds,
    });
    if (!result) return;

    const current = parseTopic(channel.topic);
    if (!current || current.claimedBy || silenced.has(channel.id)) {
      logger.info(`Assistente: risposta scartata in #${channel.name} perché il ticket è stato preso in carico o fermato`);
      return;
    }

    if (result.stopAssistant) {
      silenced.add(channel.id);
      persistSilenced();
      const target = result.lastSenderId ? `<@${result.lastSenderId}>` : '';
      await channel.send({
        content: `Ok ${target}, da qui in poi ci pensi tu: smetto di rispondere in questo ticket. Puoi riattivarmi con \`/ia attiva\`.`.replace('  ', ' '),
        allowedMentions: { users: result.lastSenderId ? [result.lastSenderId] : [] },
      });
      return;
    }

    const chunks = result.chunks || [];
    if (!chunks.length && !result.interviewBooking && !result.callStaff) {
      logger.warn(`Assistente: nessun testo da inviare in #${channel.name}`);
      return;
    }

    replyCounts.set(channel.id, count + 1);
    for (const chunk of chunks) {
      await channel.send({ content: chunk, allowedMentions: { parse: ['users'] } });
    }

    if (result.interviewBooking) await postInterviewBooking(channel, current, result.interviewBooking);

    if (result.callStaff) {
      const mentions = cfg.staffRoleIds.map((id) => `<@&${id}>`).join(' ');
      await channel.send({
        content: `🔔 ${mentions} • Richiesta di intervento nel ticket di <@${current.ownerId}>`,
        allowedMentions: { roles: cfg.staffRoleIds, users: [current.ownerId] },
      });
    }
  } catch (error) {
    if (error.code !== 10003) logger.error('Risposta automatica nel ticket fallita:', error);
  } finally {
    busy.delete(channel.id);
  }
};

const postInterviewBooking = async (channel, info, booking) => {
  const target = cfg.interviewsChannelId
    ? await fetchTextChannel(channel.client, cfg.interviewsChannelId)
    : null;
  if (!target) {
    logger.warn('Canale colloqui non raggiungibile: prenotazione non inviata');
    return;
  }
  const embed = new EmbedBuilder()
    .setColor(config.colors.brand)
    .setTitle('🎙️ Nuovo colloquio prenotato')
    .addFields(
      { name: '👤 Nome / Nick', value: booking.nome || 'Non indicato', inline: true },
      { name: '📅 Data', value: booking.data || 'Non indicata', inline: true },
      { name: '🕒 Ora', value: booking.ora || 'Non indicata', inline: true },
      { name: '📝 Note', value: booking.note || 'Nessuna' },
      { name: '🎫 Ticket', value: `${channel} • <@${info.ownerId}>` }
    )
    .setFooter({ text: `${config.serverName} • Colloqui` })
    .setTimestamp();
  const mentions = cfg.staffRoleIds.map((id) => `<@&${id}>`).join(' ');
  await target.send({
    content: mentions || undefined,
    embeds: [embed],
    allowedMentions: { roles: cfg.staffRoleIds },
  });
};

const handleIa = async (interaction) => {
  const info = parseTopic(interaction.channel?.topic);
  if (!info) {
    await interaction.reply({ content: '❌ Questo comando si usa solo dentro un ticket.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!isStaff(interaction.member)) {
    await interaction.reply({ content: '❌ Solo lo staff può usare questo comando.', flags: MessageFlags.Ephemeral });
    return;
  }

  const sub = interaction.options.getSubcommand();
  const id = interaction.channel.id;

  if (sub === 'stop') {
    silenced.add(id);
    persistSilenced();
    clearTimeout(timers.get(id));
    timers.delete(id);
    await interaction.reply({ content: "⏸️ L'assistente non risponderà più in questo ticket.", flags: MessageFlags.Ephemeral });
    return;
  }

  if (sub === 'attiva') {
    silenced.delete(id);
    persistSilenced();
    await interaction.reply({ content: "▶️ L'assistente è di nuovo attivo in questo ticket.", flags: MessageFlags.Ephemeral });
    return;
  }

  const active = assistant.enabled && !silenced.has(id) && !info.claimedBy;
  await interaction.reply({
    content: active
      ? "🟢 L'assistente è attivo in questo ticket."
      : "🔴 L'assistente non è attivo in questo ticket (spento, fermato o ticket preso in carico).",
    flags: MessageFlags.Ephemeral,
  });
};

const scheduleResponse = (channel) => {
  clearTimeout(timers.get(channel.id));
  timers.set(
    channel.id,
    setTimeout(() => {
      timers.delete(channel.id);
      respondInTicket(channel);
    }, cfg.assistant.debounceMs)
  );
};

const handleMessage = async (message) => {
  if (!assistant.enabled) return;
  if (!message.guild || message.author.bot || message.system) return;
  if (message.channel.type !== ChannelType.GuildText) return;

  const info = parseTopic(message.channel.topic);
  if (!info || info.claimedBy || silenced.has(message.channel.id)) return;

  scheduleResponse(message.channel);
};

module.exports = { command, iaCommand, handleInteraction, handleMessage };
