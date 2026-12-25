/* PRO SECURITY — centralized theme runtime.
 * All extension surfaces receive the same complete theme token set.
 * Theme customization overrides were intentionally removed: themes are
 * fixed design-system palettes and cannot be altered with custom colors.
 */
(() => {
  const THEMES = {
    gold: {
      bg: '#0D0D0D', base: '#C59B27', highlight: '#FCE38A', shadow: '#4A3505',
      text: '#FFF8E7', textMuted: '#C8BEA8', textAccent: '#FCE38A', accent: '#D4AF37', onAccent: '#171000',
      gradient: 'linear-gradient(145deg, #4A3505, #C59B27 30%, #FCE38A 55%, #C59B27 80%, #2D1F02)',
      glow: 'rgba(212, 175, 55, 0.3)', light: false
    },
    midnight: {
      bg: '#0A111F', base: '#1C3B6B', highlight: '#5B9DF0', shadow: '#050C17',
      text: '#F4F8FF', textMuted: '#B7C6DA', textAccent: '#7BB2FF', accent: '#3B82F6', onAccent: '#071225',
      gradient: 'linear-gradient(145deg, #050C17, #1C3B6B 30%, #5B9DF0 55%, #1C3B6B 80%, #030810)',
      glow: 'rgba(43, 98, 186, 0.4)', light: false
    },
    cybergreen: {
      bg: '#0A0F0A', base: '#00CC33', highlight: '#7DFFA8', shadow: '#001A05',
      text: '#E8FFEE', textMuted: '#B2C7B8', textAccent: '#66FFA6', accent: '#00E676', onAccent: '#001A0A',
      gradient: 'linear-gradient(145deg, #001A05, #00CC33 30%, #7DFFA8 55%, #00CC33 80%, #000D02)',
      glow: 'rgba(0, 255, 65, 0.25)', light: false
    },
    purple: {
      bg: '#12081F', base: '#6A2B9A', highlight: '#C084FC', shadow: '#17042B',
      text: '#FAF7FF', textMuted: '#C7BEDB', textAccent: '#C4A6FF', accent: '#8B5CF6', onAccent: '#170A2D',
      gradient: 'linear-gradient(145deg, #17042B, #6A2B9A 30%, #C084FC 55%, #6A2B9A 80%, #0D021A)',
      glow: 'rgba(106, 43, 154, 0.5)', light: false
    },
    red: {
      bg: '#140303', base: '#CC0011', highlight: '#FF6B7A', shadow: '#330004',
      text: '#FFF7F7', textMuted: '#C8B8B8', textAccent: '#F87171', accent: '#DC2626', onAccent: '#FFFFFF',
      gradient: 'linear-gradient(145deg, #330004, #CC0011 30%, #FF6B7A 55%, #CC0011 80%, #1A0002)',
      glow: 'rgba(204, 0, 17, 0.6)', light: false
    },
    lightgold: {
      bg: '#FBF8F0', base: '#D4AF37', highlight: '#FDF2A9', shadow: '#8A6A10',
      text: '#18202A', textMuted: '#596575', textAccent: '#B8941C', accent: '#B8952C', onAccent: '#111827',
      gradient: 'linear-gradient(145deg, #8A6A10, #D4AF37 30%, #FDF2A9 55%, #D4AF37 80%, #6F520B)',
      glow: 'rgba(184, 148, 28, 0.25)', light: true
    },
    orange: {
      bg: '#FFF9F2', base: '#D97A2A', highlight: '#FFC796', shadow: '#6B3508',
      text: '#2A1D14', textMuted: '#65584C', textAccent: '#E8501A', accent: '#FF5A1F', onAccent: '#241207',
      gradient: 'linear-gradient(145deg, #6B3508, #D97A2A 30%, #FFC796 55%, #D97A2A 80%, #4D2505)',
      glow: 'rgba(217, 122, 42, 0.3)', light: true
    },
    silver: {
      bg: '#F2F4F8', base: '#A5B0BC', highlight: '#F2F6FA', shadow: '#555F6A',
      text: '#1F2328', textMuted: '#59616B', textAccent: '#6B7280', accent: '#6B7280', onAccent: '#111827',
      gradient: 'linear-gradient(145deg, #555F6A, #A5B0BC 30%, #F2F6FA 55%, #A5B0BC 80%, #414A54)',
      glow: 'rgba(85, 95, 106, 0.2)', light: true
    }
  };

  const FALLBACK = 'lightgold';

  const apply = (name) => {
    const theme = THEMES[name] ? name : FALLBACK;
    const cfg = THEMES[theme];
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    if (document.body) document.body.setAttribute('data-theme', theme);
    root.style.colorScheme = cfg.light ? 'light' : 'dark';
    if (document.body) document.body.style.colorScheme = root.style.colorScheme;

    const card = `color-mix(in srgb, ${cfg.bg} 88%, ${cfg.base} 12%)`;
    const cardHigh = `color-mix(in srgb, ${cfg.bg} 78%, ${cfg.base} 22%)`;
    const border = `color-mix(in srgb, ${cfg.shadow} 55%, ${cfg.base} 45%)`;
    const textSecondary = `color-mix(in srgb, ${cfg.text} 62%, ${cfg.base} 38%)`;
    const rgbMatch = /^#(..)(..)(..)$/.exec(cfg.accent);
    const rgb = rgbMatch ? rgbMatch.slice(1).map(x => parseInt(x, 16)).join(', ') : '212, 175, 55';

    const vars = {
      '--theme-bg': cfg.bg, '--theme-base': cfg.base, '--theme-highlight': cfg.highlight,
      '--theme-shadow': cfg.shadow, '--theme-gradient': cfg.gradient, '--theme-glow': cfg.glow,
      '--bg': cfg.bg, '--bg-color': cfg.bg, '--bg-lowest': cfg.bg,
      '--card': card, '--card-bg': card, '--card-high': cardHigh,
      '--gold': cfg.accent, '--accent': cfg.accent, '--accent-rgb': rgb,
      '--gold-light': cfg.highlight, '--accent-hover': cfg.highlight,
      '--text': cfg.text, '--text-main': cfg.text, '--text-secondary': cfg.textMuted || textSecondary,
      '--text-muted': cfg.textMuted || textSecondary,
      '--text-heading': cfg.text, '--text-subheading': cfg.text,
      '--text-subtitle': cfg.textMuted || textSecondary,
      '--text-description': cfg.textMuted || textSecondary,
      '--border': border, '--card-border': border,
      '--input-bg': cfg.bg, '--on-gold': cfg.onAccent || (cfg.light ? '#1E1A0B' : '#FFFFFF'),
      '--on-accent': cfg.onAccent || (cfg.light ? '#1E1A0B' : '#FFFFFF'),
      '--metal-accent': cfg.accent, '--metal-card': card, '--metal-border': border
    };
    Object.entries(vars).forEach(([key, value]) => root.style.setProperty(key, value));

    document.dispatchEvent(new CustomEvent('pvl-theme-applied', { detail: { theme, config: cfg } }));
  };

  const applyDensity = (density) => {
    document.documentElement.setAttribute('data-density', density === 'compact' ? 'compact' : 'comfortable');
  };

  const read = () => {
    chrome.storage.local.get(['dashboardTheme', 'uiDensity'], (r) => {
      apply(r.dashboardTheme);
      applyDensity(r.uiDensity);
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', read, { once: true });
  } else read();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.dashboardTheme) apply(changes.dashboardTheme.newValue);
    if (changes.uiDensity) applyDensity(changes.uiDensity.newValue);
  });
})();
