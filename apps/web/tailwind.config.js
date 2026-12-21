/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['Manrope', 'Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        canvas: 'var(--bg-canvas)',
        card: 'var(--bg-card)',
        elevated: 'var(--bg-elevated)',
        pitch: 'var(--bg-pitch)',
        selected: 'var(--bg-selected)',
        edge: 'var(--border-subtle)',
        ink: {
          primary: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
        },
        green: {
          DEFAULT: 'var(--accent-green)',
          fg: 'var(--accent-green-fg)',
        },
        teal: {
          DEFAULT: 'var(--accent-teal)',
          fg: 'var(--accent-teal-fg)',
        },
        amber: {
          DEFAULT: 'var(--semantic-amber)',
        },
        red: {
          DEFAULT: 'var(--semantic-red)',
        },
      },
      boxShadow: {
        card: 'var(--shadow-card)',
      },
    },
  },
  plugins: [],
};
