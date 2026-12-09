/** ビルドしたときに vite.config.ts の define で埋める、アプリの版（ヘルプの「INOSHIKA について」に出す） */
declare const __APP_BUILD__: {
  /** package.json の version（v0.1.0 を出すまでは 0.1.0-dev） */
  version: string;
  /** ビルドしたコミット（短い形。git がなければ空） */
  commit: string;
  /** ビルドした日（ISO の形 2026-12-10） */
  date: string;
};
