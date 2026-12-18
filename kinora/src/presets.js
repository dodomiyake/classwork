// Camera-motion presets.
// Each preset has:
//   - prompt:  text appended to the user's prompt for AI models, so they move the camera that way
//   - motion:  zoompan expressions used by the local ffmpeg engine
//              (D = total frames, on = current output frame; substituted at render time)

export const PRESETS = [
  {
    id: 'auto',
    name: 'Auto',
    emoji: '✨',
    description: 'Let the model decide the camera.',
    prompt: '',
    motion: { z: '1+0.08*on/D', x: 'iw/2-(iw/zoom/2)', y: 'ih/2-(ih/zoom/2)' },
  },
  {
    id: 'dolly-in',
    name: 'Dolly In',
    emoji: '🎯',
    description: 'Smooth push toward the subject.',
    prompt: 'Smooth cinematic dolly-in camera move, slowly pushing toward the subject.',
    motion: { z: '1+0.45*on/D', x: 'iw/2-(iw/zoom/2)', y: 'ih/2-(ih/zoom/2)' },
  },
  {
    id: 'dolly-out',
    name: 'Dolly Out',
    emoji: '🔭',
    description: 'Pull back to reveal the scene.',
    prompt: 'Slow cinematic dolly-out, camera pulling back to reveal the wider scene.',
    motion: { z: '1.45-0.45*on/D', x: 'iw/2-(iw/zoom/2)', y: 'ih/2-(ih/zoom/2)' },
  },
  {
    id: 'crash-zoom',
    name: 'Crash Zoom',
    emoji: '💥',
    description: 'Calm, then a sudden punch-in.',
    prompt: 'Dramatic crash zoom: the camera holds, then rapidly snaps in on the subject.',
    motion: {
      z: 'if(lt(on,0.6*D),1+0.05*on/D,1.03+1.6*pow((on-0.6*D)/(0.4*D),2))',
      x: 'iw/2-(iw/zoom/2)',
      y: 'ih/2-(ih/zoom/2)',
    },
  },
  {
    id: 'pan-left',
    name: 'Pan Left',
    emoji: '⬅️',
    description: 'Lateral sweep to the left.',
    prompt: 'Smooth lateral tracking shot, camera panning to the left.',
    motion: { z: '1.3', x: '(iw-iw/zoom)*(1-on/D)', y: 'ih/2-(ih/zoom/2)' },
  },
  {
    id: 'pan-right',
    name: 'Pan Right',
    emoji: '➡️',
    description: 'Lateral sweep to the right.',
    prompt: 'Smooth lateral tracking shot, camera panning to the right.',
    motion: { z: '1.3', x: '(iw-iw/zoom)*on/D', y: 'ih/2-(ih/zoom/2)' },
  },
  {
    id: 'crane-up',
    name: 'Crane Up',
    emoji: '🏗️',
    description: 'Rise upward over the scene.',
    prompt: 'Crane shot, camera rising smoothly upward over the scene.',
    motion: { z: '1.3', x: 'iw/2-(iw/zoom/2)', y: '(ih-ih/zoom)*(1-on/D)' },
  },
  {
    id: 'orbit',
    name: 'Orbit',
    emoji: '🪐',
    description: 'Circle around the subject.',
    prompt: 'Camera orbiting around the subject in a smooth 360-degree arc, parallax in the background.',
    motion: {
      z: '1.35',
      x: '(iw-iw/zoom)/2+(iw-iw/zoom)/2*sin(2*PI*on/D)',
      y: '(ih-ih/zoom)/2+(ih-ih/zoom)/4*cos(2*PI*on/D)',
    },
  },
  {
    id: 'handheld',
    name: 'Handheld',
    emoji: '📹',
    description: 'Organic, documentary shake.',
    prompt: 'Handheld documentary camera with subtle natural shake and micro-movements.',
    motion: {
      z: '1.15',
      x: '(iw-iw/zoom)/2+(iw-iw/zoom)/2*(0.6*sin(on/3.1)+0.4*sin(on/1.7))',
      y: '(ih-ih/zoom)/2+(ih-ih/zoom)/2*(0.6*cos(on/2.7)+0.4*sin(on/1.3))',
    },
  },
  {
    id: 'dutch-push',
    name: 'Dramatic Push',
    emoji: '🎬',
    description: 'Slow, tense push from low angle.',
    prompt: 'Slow tense push-in from a low angle, moody cinematic lighting, shallow depth of field.',
    motion: { z: '1.05+0.3*on/D', x: 'iw/2-(iw/zoom/2)', y: '(ih-ih/zoom)*(0.8-0.3*on/D)' },
  },
];

export const STYLES = [
  { id: 'none', name: 'None', prompt: '' },
  { id: 'cinematic', name: 'Cinematic', prompt: 'Cinematic film look, anamorphic lens, rich color grade, 35mm film grain.' },
  { id: 'anime', name: 'Anime', prompt: 'Vibrant anime style, cel shading, expressive motion.' },
  { id: 'commercial', name: 'Commercial', prompt: 'Polished product commercial, studio lighting, clean background, premium feel.' },
  { id: 'vintage', name: 'Vintage', prompt: 'Vintage 1970s film footage, warm faded colors, light leaks.' },
  { id: 'noir', name: 'Noir', prompt: 'Black and white film noir, hard shadows, high contrast.' },
  { id: 'dreamy', name: 'Dreamy', prompt: 'Soft dreamy atmosphere, glowing highlights, gentle bloom, pastel tones.' },
];

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS[0];
}

export function getStyle(id) {
  return STYLES.find((s) => s.id === id) || STYLES[0];
}

/** Build the final prompt sent to an AI model. */
export function buildPrompt({ prompt, presetId, styleId }) {
  const parts = [prompt?.trim(), getPreset(presetId).prompt, getStyle(styleId).prompt].filter(Boolean);
  return parts.join(' ');
}
