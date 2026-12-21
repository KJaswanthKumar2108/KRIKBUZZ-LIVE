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
        pitch: {
          950: '#070B14',
          900: '#0E1525',
          800: '#151E32',
          700: '#1E2942',
        },
      },
    },
  },
  plugins: [],
};
