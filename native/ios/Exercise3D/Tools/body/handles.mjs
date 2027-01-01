// Handle radii in mm, measured perpendicular to the shaft. Plate edges,
// straps and open palms don't define a cylindrical handle.
const wide = new Set([
  'lat-pulldown',
  'machine-leg-press',
  'calf-press',
  'parallel-bar-dips',
  'assisted-dip',
  'single-leg-extension',
  'seated-leg-curl',
  'machine-seated-calf-raise',
  'ab-wheel-rollout',
  'machine-plate-loaded-front-military-press',
  'selectorized-overhead-press-machine',
  'trap-bar-carry',
  'trap-bar-deadlift',
  'incline-machine-chest-press',
  'band-chest-press',
  'kettlebell-swing',
  'kettlebell-deadlift',
  'kettlebell-front-squat',
  'kettlebell-single-arm-row',
  'kettlebell-suitcase-carry',
  'single-arm-kettlebell-military-press-to-side',
  'front-rack-carry',
  'overhead-carry',
  'renegade-row',
  'dumbbell-romanian-deadlift',
  'dumbbell-standing-calf-raise',
  'dumbbell-split-squat',
  'standing-calf-raise-machine',
  'ez-bar-skullcrusher',
  'ez-bar-preacher-curl',
  'standing-cable-leg-curl',
  'cable-rope-face-pulls',
])
export function handle(id, rig) {
  if (rig.includes('-palm-') || /^(barbell-|smith-machine-|front-squat|sumo-deadlift|good-mornings|cable-bar-)/.test(id))
    return 14
  if (wide.has(id)) return id === 'parallel-bar-dips' ? 19 : 18
  return 16
}
export function gripRig(id, rig) {
  const radius = handle(id, rig)
  return radius === 14 ? rig : rig.replace(/-(male|female)$/, radius > 16 ? '-wide-$1' : '-medium-$1')
}
