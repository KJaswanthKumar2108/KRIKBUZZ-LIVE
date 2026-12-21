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
        stadium: '#07130F',
        pavilion: '#0D1E18',
        pitch: '#142A22',
        forest: '#1D382D',
        edge: '#263B31',
        boundary: '#C7F36B',
        teal: '#43D6B5',
        amber: '#F2B95F',
        coral: '#F0786A',
        ink: {
          primary: '#F3F6EF',
          secondary: '#A9B8AE',
          onLime: '#102016',
          onTeal: '#07130F',
        },
      },
    },
  },
  plugins: [],
};
