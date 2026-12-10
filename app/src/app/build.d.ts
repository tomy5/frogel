/** ビルドしたときに vite.config.ts の define で埋める、アプリのバージョン（ヘルプの「Version」に出す） */
declare const __APP_BUILD__: {
  /** package.json の version（区切りのときだけ上げる。push では上げない） */
  version: string;
  /** 区切りの版そのもののビルドか（コミットにタグ v{version} が付いている）。false なら、そのあとの変更を含むビルド */
  released: boolean;
  /** ビルドしたコミット（短い形。git がなければ空） */
  commit: string;
  /** ビルドした日（ISO の形 2026-12-10） */
  date: string;
};
