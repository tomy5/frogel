// frogel-macro-api: 1
// ブックの表と列の型です。表や列を変えたら npm run macro -- types で作り直してください。書き換えないでください。

declare module "frogel" {
  interface Tables {
    "売上": {
      "伝票番号": string;
      "日付": DateText;
      "顧客": string;
      "支店": "東京" | "大阪" | "福岡";
      "金額": number;
      "税込": number;
      "状態": "未入金" | "入金済み";
      "期日": DateText;
      "電話番号": string;
    };
    "督促リスト": {
      "顧客": string;
      "金額": number;
      "期日": DateText;
      "電話番号": string;
    };
    "支店別": {
      "支店": "東京" | "大阪" | "福岡";
      "件数": number;
      "合計": number;
    };
  }
}
