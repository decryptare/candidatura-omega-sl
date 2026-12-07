const fs = require('fs');
const path = require('path');
const {
  ContainerBuilder,
  EmbedBuilder,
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
const { fetchTextChannel } = require('../utils/helpers');

const PEX_ALLOWED_ROLE_ID = '1572258314262417598';
const LOG_CHANNEL_ID = '1575527695561785384';

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'pex-history.json');

const loadHistory = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
};

const appendHistory = (entry) => {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const history = loadHistory();
    history.push(entry);
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(-1000), null, 2));
  } catch (error) {
    logger.warn('Impossibile salvare storico pex/depex:', error.message);
  }
};

const hasPexPermission = (member) =>
  Boolean(member?.roles?.cache?.has(PEX_ALLOWED_ROLE_ID));

const pexCommand = new SlashCommandBuilder()
  .setName('pex')
  .setDescription('Promuove o assegna un ruolo con annuncio pubblico')
  .setDMPermission(false)
  .addUserOption((option) =>
    option
      .setName('utente')
      .setDescription('Utente a cui assegnare il ruolo')
      .setRequired(true)
  )
  .addRoleOption((option) =>
    option
      .setName('ruolo')
      .setDescription('Ruolo assegnato')
      .setRequired(true)
  )
  .addStringOption((option) =>
    option
      .setName('motivo')
      .setDescription('Motivo della promozione / assegnazione')
      .setMaxLength(400)
      .setRequired(false)
  );

const depexCommand = new SlashCommandBuilder()
  .setName('depex')
  .setDescription('Rimuove un ruolo con annuncio pubblico')
  .setDMPermission(false)
  .addUserOption((option) =>
    option
      .setName('utente')
      .setDescription('Utente a cui rimuovere il ruolo')
      .setRequired(true)
  )
  .addRoleOption((option) =>
    option
      .setName('ruolo')
      .setDescription('Ruolo rimosso')
      .setRequired(true)
  )
  .addStringOption((option) =>
    option
      .setName('motivo')
      .setDescription('Motivo della rimozione')
      .setMaxLength(400)
      .setRequired(false)
  );

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const text = (content) => new TextDisplayBuilder().setContent(content);

const buildAnnouncementPayload = ({ mode, executor, targetMember, role, reason }) => {
  const isAdd = mode === 'pex';
  const serverName = (config.serverName || 'FRIENDMC').toUpperCase();
  const container = new ContainerBuilder().setAccentColor(isAdd ? 0x10b981 : 0xef4444);

  const headerSection = new SectionBuilder()
    .addTextDisplayComponents(
      text(
        isAdd
          ? [
              `## 🎉 ANNUNCIO PROMOZIONE • ${serverName}`,
              `> Complimenti a ${targetMember} per il nuovo traguardo nel team!`,
            ].join('\n')
          : [
              `## ⚠️ AGGIORNAMENTO RUOLO • ${serverName}`,
              `> Comunicazione ufficiale relativa a ${targetMember}.`,
            ].join('\n')
      )
    )
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(targetMember.user.displayAvatarURL({ size: 256 })));

  container.addSectionComponents(headerSection);
  container.addSeparatorComponents(divider());

  container.addTextDisplayComponents(
    text(
      [
        `**👤 Membro:** ${targetMember} (\`${targetMember.user.username}\`)`,
        isAdd ? `**🎖️ Nuovo Ruolo:** ${role}` : `**🎖️ Ruolo Rimosso:** ${role}`,
        `**🛡️ Promosso da:** ${executor}` ,
        `**📅 Data:** <t:${Math.floor(Date.now() / 1000)}:F>`,
      ].join('\n')
    )
  );

  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(
    text(
      [
        isAdd ? '### ✨ Motivazione della Promozione' : '### 📋 Motivazione del Provvedimento',
        `> ${reason || '*Impegno dimostrato e supporto costante alla community.*'}`,
      ].join('\n')
    )
  );

  container.addTextDisplayComponents(
    text(`-# 🎮 ${config.serverName || 'FriendMC'} • Annuncio Ufficiale Staff`)
  );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [targetMember.id] },
  };
};

const sendPexLog = async (client, { mode, executor, targetMember, role, reason }) => {
  try {
    const channel = await fetchTextChannel(client, LOG_CHANNEL_ID);
    if (!channel) return;

    const isAdd = mode === 'pex';
    const embed = new EmbedBuilder()
      .setColor(isAdd ? 0x10b981 : 0xef4444)
      .setTitle(
        isAdd
          ? '🟢 Registro Ruoli • Annuncio /pex'
          : '🔴 Registro Ruoli • Annuncio /depex'
      )
      .setThumbnail(targetMember.user.displayAvatarURL({ size: 256 }))
      .addFields(
        { name: '🎯 Membro', value: `${targetMember} (\`${targetMember.id}\`)`, inline: true },
        { name: '🎖️ Ruolo', value: `${role} (\`${role.id}\`)`, inline: true },
        { name: '🛡️ Operatore', value: `${executor} (\`${executor.id}\`)`, inline: true },
        { name: '📋 Motivazione', value: reason ? `\`${reason}\`` : '*Motivazione predefinita*' }
      )
      .setFooter({ text: `${config.serverName || 'FriendMC'} • Log Gestione Ruoli` })
      .setTimestamp();

    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (error) {
    logger.warn('Errore invio log pex/depex:', error.message);
  }
};

const handleRoleChange = async (interaction, mode) => {
  if (!hasPexPermission(interaction.member)) {
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle('⛔ Accesso Negato')
          .setDescription(`Non possiedi il ruolo autorizzato per eseguire \`/${mode}\`.`),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const targetUser = interaction.options.getUser('utente', true);
  const role = interaction.options.getRole('ruolo', true);
  const reason = (interaction.options.getString('motivo') || '').trim();

  if (role.id === interaction.guild.roles.everyone.id || role.managed) {
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle('⚠️ Ruolo Non Gestibile')
          .setDescription('Questo ruolo non può essere assegnato o rimosso tramite comando.'),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const botMember =
    interaction.guild.members.me ||
    (await interaction.guild.members.fetch(interaction.client.user.id).catch(() => null));

  if (!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)) {
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle('🔧 Permesso Mancante')
          .setDescription('Al bot manca il permesso **Gestire i ruoli**.'),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  if (botMember.roles.highest.comparePositionTo(role) <= 0) {
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle('📐 Gerarchia Ruoli')
          .setDescription(`Il ruolo più alto del bot è inferiore o uguale a ${role}: non posso modificarlo.`),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const targetMember =
    interaction.guild.members.cache.get(targetUser.id) ||
    (await interaction.guild.members.fetch(targetUser.id).catch(() => null));

  if (!targetMember) {
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle('🔍 Membro Non Trovato')
          .setDescription('L’utente selezionato non risulta presente nel server.'),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const hasRole = targetMember.roles.cache.has(role.id);
  const auditReason = `[/${mode}] ${interaction.user.tag}${reason ? `: ${reason}` : ''}`;

  if (mode === 'pex') {
    if (hasRole) {
      await interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xf59e0b)
            .setTitle('ℹ️ Ruolo Già Presente')
            .setDescription(`${targetMember} possiede già il ruolo ${role}.`),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    await targetMember.roles.add(role, auditReason);
  } else {
    if (!hasRole) {
      await interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xf59e0b)
            .setTitle('ℹ️ Ruolo Assente')
            .setDescription(`${targetMember} non possiede il ruolo ${role}.`),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    await targetMember.roles.remove(role, auditReason);
  }

  appendHistory({
    timestamp: Date.now(),
    action: mode,
    executorId: interaction.user.id,
    executorTag: interaction.user.tag,
    targetId: targetMember.id,
    targetTag: targetMember.user.tag,
    roleId: role.id,
    roleName: role.name,
    reason: reason || null,
  });

  await sendPexLog(interaction.client, {
    mode,
    executor: interaction.member,
    targetMember,
    role,
    reason,
  });

  await interaction.reply(
    buildAnnouncementPayload({
      mode,
      executor: interaction.member,
      targetMember,
      role,
      reason,
    })
  );

  return true;
};

const handleInteraction = async (interaction) => {
  try {
    if (!interaction.isChatInputCommand()) return false;
    if (interaction.commandName === pexCommand.name) {
      return await handleRoleChange(interaction, 'pex');
    }
    if (interaction.commandName === depexCommand.name) {
      return await handleRoleChange(interaction, 'depex');
    }
  } catch (error) {
    logger.error('Errore gestione comando /pex o /depex:', error);
    const payload = {
      embeds: [
        new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle('❌ Errore Operazione')
          .setDescription('Si è verificato un errore durante la modifica del ruolo.'),
      ],
      flags: MessageFlags.Ephemeral,
    };
    if (interaction.deferred) {
      const { flags, ...rest } = payload;
      await interaction.editReply(rest).catch(() => {});
    } else if (interaction.replied) {
      await interaction.followUp(payload).catch(() => {});
    } else {
      await interaction.reply(payload).catch(() => {});
    }
    return true;
  }
  return false;
};

module.exports = {
  commands: [pexCommand, depexCommand],
  pexCommand,
  depexCommand,
  handleInteraction,
};