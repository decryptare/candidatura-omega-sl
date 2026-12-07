const config = require('../config');
const logger = require('../utils/logger');

const resolveRole = async (guild, roleId) => {
  if (!roleId) return null;
  return guild.roles.cache.get(roleId) || (await guild.roles.fetch(roleId).catch(() => null));
};

const applyVerification = async (guild, userId) => {
  let member;
  try {
    member = await guild.members.fetch(userId);
  } catch (error) {
    if (error.code === 10007) return { status: 'not_member' };
    throw error;
  }

  const verifiedRole = await resolveRole(guild, config.verification.verifiedRoleId);
  const memberRole = await resolveRole(guild, config.verification.memberRoleId);
  const unverifiedRole = await resolveRole(guild, config.verification.unverifiedRoleId);

  if (!verifiedRole || !memberRole) {
    logger.error('Ruoli di verifica non trovati nel server');
    return { status: 'misconfigured', member };
  }

  if (!verifiedRole.editable || !memberRole.editable) {
    logger.error('I ruoli di verifica sono sopra al ruolo del bot');
    return { status: 'unmanageable', member };
  }

  const toAdd = [verifiedRole.id, memberRole.id].filter((id) => !member.roles.cache.has(id));
  const removed = [];

  if (!toAdd.length && !(unverifiedRole && member.roles.cache.has(unverifiedRole.id))) {
    return { status: 'already', member, added: [], removed };
  }

  if (toAdd.length) await member.roles.add(toAdd, 'Verifica completata');

  if (unverifiedRole && unverifiedRole.editable && member.roles.cache.has(unverifiedRole.id)) {
    await member.roles.remove(unverifiedRole, 'Verifica completata');
    removed.push(unverifiedRole.id);
  }

  const refreshed = await guild.members.fetch({ user: userId, force: true }).catch(() => member);
  return { status: 'ok', member: refreshed, added: toAdd, removed };
};

module.exports = { applyVerification };
