// The chosen sidekick: the LED matrix dither blob, without the drips, with the agent layer on top.
Roamie.register(Roamie.ditherKit({
  id: 'sidekick', label: 'Sidekick', matrix: true, pixel: 1.3, glow: 0.55, speed: 80,
  pal: [[2, 8, 16], [12, 62, 98], [26, 168, 214], [96, 234, 255], [228, 251, 255]],
  plugin: (kit) => Roamie.agentPlugin?.(kit) ?? null,
}));
