// Loaded by the import benchmark in each new CLI process.
process.on('exit', () =>
  console.error(JSON.stringify({ peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024) })),
);
