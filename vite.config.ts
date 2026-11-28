import { defineConfig } from "vite";

// base 設成相對路徑，打包後的網頁放在 GitHub Pages 的子路徑也能正常載入
export default defineConfig({
  base: "./",
});
