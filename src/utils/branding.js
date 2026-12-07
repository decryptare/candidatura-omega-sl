const fs = require('fs');
const { AttachmentBuilder } = require('discord.js');
const config = require('../config');

const localLogoAvailable = fs.existsSync(config.logo.path);
const localBannerAvailable = fs.existsSync(config.banner.path);

const getBranding = (guild) => {
  const files = [];
  let imageUrl = config.serverImageUrl;

  if (!imageUrl && localLogoAvailable) {
    files.push(new AttachmentBuilder(config.logo.path, { name: config.logo.name }));
    imageUrl = `attachment://${config.logo.name}`;
  }

  if (!imageUrl) imageUrl = guild.iconURL({ size: 512 }) || undefined;

  return { files, imageUrl };
};

const getBanner = () => {
  if (config.serverImageUrl) return { files: [], url: config.serverImageUrl };

  if (localBannerAvailable) {
    return {
      files: [new AttachmentBuilder(config.banner.path, { name: config.banner.name })],
      url: `attachment://${config.banner.name}`,
    };
  }

  if (localLogoAvailable) {
    return {
      files: [new AttachmentBuilder(config.logo.path, { name: config.logo.name })],
      url: `attachment://${config.logo.name}`,
    };
  }

  return { files: [], url: null };
};

module.exports = { getBranding, getBanner };
