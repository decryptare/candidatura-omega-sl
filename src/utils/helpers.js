const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const createQueue = (delayMs) => {
  let chain = Promise.resolve();
  return (task) => {
    const run = chain.then(async () => {
      try {
        return await task();
      } finally {
        await sleep(delayMs);
      }
    });
    chain = run.catch(() => {});
    return run;
  };
};

const unix = (date) => Math.floor(date.getTime() / 1000);

const formatDuration = (ms) => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const parts = [days && `${days}g`, hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean);
  return parts.slice(0, 2).join(' ');
};

const fetchTextChannel = async (client, channelId) => {
  if (!channelId) return null;
  try {
    const channel = await client.channels.fetch(channelId);
    return channel && channel.isTextBased() ? channel : null;
  } catch {
    return null;
  }
};

module.exports = { sleep, createQueue, unix, formatDuration, fetchTextChannel };
