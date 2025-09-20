/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}"
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef4ff',
          100: '#dbe7ff',
          200: '#b6ceff',
          300: '#8db2ff',
          400: '#5f90ff',
          500: '#3a6cff',
          600: '#2c54d6',
          700: '#2241a8',
          800: '#1c3886',
          900: '#152a62'
        }
      }
    },
  },
  plugins: [],
};
