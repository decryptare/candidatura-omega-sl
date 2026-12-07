const { Events, PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');

const JOIN_AUTOROLE_ID = '1572258361846538370';

const bindEvents = (client) => {
  client.on(Events.GuildMemberAdd, async (member) => {
    try {
      if (!member?.guild || member.user?.bot) return;

      const role =
        member.guild.roles.cache.get(JOIN_AUTOROLE_ID) ||
        (await member.guild.roles.fetch(JOIN_AUTOROLE_ID).catch(() => null));

      if (!role) {
        logger.warn(`Autorole all'ingresso non trovato: ruolo ${JOIN_AUTOROLE_ID}`);
        return;
      }

      const botMember =
        member.guild.members.me ||
        (await member.guild.members.fetch(client.user.id).catch(() => null));

      if (!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)) {
        logger.warn('Autorole all\'ingresso fallito: al bot manca il permesso ManageRoles.');
        return;
      }

      if (botMember.roles.highest.comparePositionTo(role) <= 0) {
        logger.warn(
          `Autorole all'ingresso fallito: il ruolo più alto del bot è inferiore o uguale a ${role.name} (${role.id}).`
        );
        return;
      }

      await member.roles.add(role, 'Autorole automatico all\'ingresso nel server');
    } catch (error) {
      logger.error('Errore assegnazione autorole all\'ingresso:', error);
    }
  });
};

module.exports = {
  JOIN_AUTOROLE_ID,
  bindEvents,
};