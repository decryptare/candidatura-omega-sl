const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');
const { createQueue, sleep, fetchTextChannel } = require('../utils/helpers');

const cfg = config.antiRaid;
const enqueue = createQueue(cfg.actionDelayMs);

const reportBuffer = [];
let reportTimer = null;

const isWhitelisted = (userId) => cfg.whitelistUserIds.includes(userId);

const accountAgeHours = (user) => (Date.now() - user.createdTimestamp) / 3_600_000;

const hasSuspiciousName = (user) => {
  const names = [user.username, user.globalName].filter(Boolean);
  return names.some((name) => cfg.namePatterns.some((pattern) => pattern.test(name)));
};

const classify = (member) => {
  const { user } = member;
  const reasons = [];
  let action = null;

  if (user.bot && cfg.blockUnauthorizedBots) {
    reasons.push('Bot non autorizzato');
    action = cfg.botAction;
  }

  const ageHours = accountAgeHours(user);
  if (ageHours < cfg.minAccountAgeHours) {
    reasons.push(`Account creato da ${ageHours.toFixed(1)} ore`);
    action = action || cfg.youngAccountAction;
  }

  if (hasSuspiciousName(user)) {
    reasons.push('Nome utente sospetto');
    action = action || cfg.nameAction;
  }

  return { reasons, action };
};

const flushReport = async (client) => {
  reportTimer = null;
  if (!reportBuffer.length) return;
  const entries = reportBuffer.splice(0, reportBuffer.length);

  try {
    const channel = await fetchTextChannel(client, cfg.staffChannelId);
    if (!channel) {
      logger.warn('Canale staff non raggiungibile per il report anti-raid');
      return;
    }

    const lines = entries.slice(0, 20).map((entry) => {
      const status = entry.ok ? entry.action.toUpperCase() : `${entry.action.toUpperCase()} FALLITO`;
      return `• \`${entry.tag}\` (${entry.id}) — **${status}**\n   ${entry.reasons.join(', ')}`;
    });
    if (entries.length > 20) lines.push(`… e altri ${entries.length - 20} utenti`);

    const embed = new EmbedBuilder()
      .setColor(config.colors.warning)
      .setTitle('⚠️ Ingressi sospetti bloccati')
      .setDescription(lines.join('\n').slice(0, 4000))
      .addFields({ name: 'Utenti coinvolti', value: String(entries.length), inline: true })
      .setTimestamp();

    const mentions = cfg.staffRoleIds.map((id) => `<@&${id}>`).join(' ');
    await channel.send({
      content: mentions || undefined,
      embeds: [embed],
      allowedMentions: { roles: cfg.staffRoleIds },
    });
  } catch (error) {
    logger.error('Invio report anti-raid fallito:', error);
  }
};

const scheduleReport = (client) => {
  if (reportTimer) return;
  reportTimer = setTimeout(() => flushReport(client), cfg.reportDelayMs);
};

const canModerate = (guild, member, action) => {
  const me = guild.members.me;
  if (!me) return false;
  const perm = action === 'ban' ? PermissionFlagsBits.BanMembers : PermissionFlagsBits.KickMembers;
  if (!me.permissions.has(perm)) return false;
  if (member.id === guild.ownerId) return false;
  return member.manageable || member.kickable || member.bannable;
};

const punish = (member, action, reasons) =>
  enqueue(async () => {
    const reason = `Anti-raid: ${reasons.join(' | ')}`.slice(0, 500);
    const { guild } = member;

    if (action === 'alert') return true;
    if (!canModerate(guild, member, action)) {
      logger.warn(`Permessi insufficienti per ${action} su ${member.user.tag}`);
      return false;
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        if (action === 'ban') await guild.members.ban(member.id, { reason, deleteMessageSeconds: 0 });
        else await member.kick(reason);
        return true;
      } catch (error) {
        if (error.status === 429 || error.code === 'RateLimited') {
          await sleep((error.retryAfter || 2) * 1000);
          continue;
        }
        logger.error(`Azione ${action} fallita su ${member.user.tag}:`, error);
        return false;
      }
    }
    return false;
  });

const registerReport = (client, member, action, reasons, ok) => {
  reportBuffer.push({ id: member.id, tag: member.user.tag, action, reasons, ok });
  scheduleReport(client);
};

const inspect = async (member) => {
  if (!cfg.enabled) return false;

  try {
    const { client, user } = member;
    if (isWhitelisted(user.id)) return false;

    const verdict = classify(member);
    if (!verdict.action) return false;

    const ok = await punish(member, verdict.action, verdict.reasons);
    registerReport(client, member, verdict.action, verdict.reasons, ok);

    return verdict.action !== 'alert' && ok;
  } catch (error) {
    logger.error('Controllo anti-raid fallito:', error);
    return false;
  }
};

module.exports = { inspect };
