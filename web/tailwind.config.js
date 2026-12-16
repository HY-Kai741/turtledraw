/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        night: "#1a202c",
        mist: "#f7fafc",
        indigo: { DEFAULT: "#6366f1", deep: "#4f46e5" },
        heart: "#ec4899",
        trust: "#10b981",
        magenta: "#d948bb",
      },
      fontFamily: {
        serif: ['Lora', '"Noto Serif SC"', '"Songti SC"', '"STSong"', 'Georgia', 'serif'],
        sans: ['Inter', '"Noto Sans SC"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        dialogue: "0 8px 32px rgba(0,0,0,.5)",
        nameplate: "0 4px 10px rgba(99,102,241,.3)",
        card: "0 6px 20px rgba(0,0,0,.3)",
      },
      borderRadius: { card: "12px", btn: "8px", plate: "6px" },
    },
  },
  plugins: [],
};
