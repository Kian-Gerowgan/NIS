const v = (n) => `rgb(var(--${n}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'), card: v('card'), sel: v('sel'), inset: v('inset'),
        line: v('line'), line2: v('line2'), edge: v('edge'), dash: v('dash'),
        ink: v('ink'), muted: v('muted'), soft: v('soft'), note: v('note'), pos: v('pos'), earn: v('earn'), 'earn-strong': v('earnstrong'), nfi: v('nfi'), nx: v('nx'), 'nx-text': v('nxtext'), danger: v('danger'), warn: v('warn'),
        biz: v('biz'), 'biz-text': v('biztext'), 'biz-strong': v('bizstrong'), 'biz-tint': v('biztint'), 'biz-edge': v('bizedge'), 'biz-row': v('bizrow'),
        priv: v('priv'), 'priv-text': v('privtext'), 'priv-strong': v('privstrong'),
      },
      borderRadius: { md: '3px', lg: '4px', xl: '6px', '2xl': '8px' },
      // The smallest text size is 13px, so side notes and table headings stay easy to read.
      fontSize: { xs: ['13px', '18px'] },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      boxShadow: {
        lift: '0 12px 36px rgb(0 0 0 / .35)',
      },
    },
  },
};
