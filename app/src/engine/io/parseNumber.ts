// CSV の項目を数値として読む。text.slice(start, end) を作らずに判定する。
//
// 数値と認めるもの：1234、-12.5、1,234,567.89（3桁ごとの正しい桁区切り）、前後の空白
// 数値と認めないもの：先頭が0の複数桁（007、0120 など。コードや電話番号として扱う）、
//   .5、1.、1e5、¥1,200（通貨はフェーズ2で扱う）、桁区切りの位置が不正なもの（1,23）、
//   整数の部分が15桁を超えるもの（正確に持てず、はみ出した桁が 0 に変わってしまうため。番号やコードはテキストの列で持つ）、
//   小数の部分が10桁を超えるもの、整数と小数を合わせて15桁を超えるもの（事務で使う数には十分で、黙って丸めないため）
// 認めないときは NaN を返す。ファイルを読むときは round = true で、小数の桁の多い数を丸めて読む（numberParse.rounded で分かる）。

const ZERO = 0x30;
const NINE = 0x39;
const COMMA = 0x2c;
const DOT = 0x2e;
const MINUS = 0x2d;

/**
 * 数値・通貨の列に入れられる数の、整数の部分の桁数の上限（先頭の0は数えない）。
 * 値は64ビットの浮動小数点数で持つので、これより長いと下の桁が 0 に変わる（Excel と同じ15桁）
 */
export const MAX_INTEGER_DIGITS = 15;

/** 小数の部分の桁数の上限（末尾の0は数えない）。為替（6桁）・緯度経度（7桁）・暗号資産（8桁）まで収まる */
export const MAX_FRACTION_DIGITS = 10;

/** 整数と小数を合わせた桁数の上限（先頭の0と、小数の末尾の0は数えない）。これを超えると正確に持てない */
export const MAX_SIGNIFICANT_DIGITS = 15;

/** 直前の parseNumber（round = true）で、桁が多いため丸めたか */
export const numberParse = { rounded: false };

/**
 * 10進数の文字（-123.456 の形。桁区切りなし）を、小数 MAX_FRACTION_DIGITS 桁に四捨五入して数にする。
 * 2進数に直してから丸めると 0.12345678915 が …891 になるので、文字のまま丸める
 */
function roundDecimalText(s: string): number {
  const negative = s.startsWith("-");
  const body = negative ? s.slice(1) : s;
  const dot = body.indexOf(".");
  if (dot < 0 || body.length - dot - 1 <= MAX_FRACTION_DIGITS) return Number(s) || 0;
  const kept = body.slice(0, dot) + body.slice(dot + 1, dot + 1 + MAX_FRACTION_DIGITS);
  let units = BigInt(kept);
  if (body.charCodeAt(dot + 1 + MAX_FRACTION_DIGITS) >= 0x35) units += 1n;
  const digits = units.toString().padStart(MAX_FRACTION_DIGITS + 1, "0");
  const point = digits.length - MAX_FRACTION_DIGITS;
  const r = Number(`${negative ? "-" : ""}${digits.slice(0, point)}.${digits.slice(point)}`);
  return r === 0 ? 0 : r;
}

/** 数を小数 MAX_FRACTION_DIGITS 桁に四捨五入する（計算の結果に使う）。先に有効数字15桁にして、計算の誤差で丸めがずれないようにする */
export function roundFraction(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return n;
  return roundDecimalText(plainNumber(Number(n.toPrecision(MAX_SIGNIFICANT_DIGITS))));
}

export function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x3000;
}

export function trimRange(text: string, start: number, end: number): [number, number] {
  while (start < end && isSpace(text.charCodeAt(start))) start++;
  while (end > start && isSpace(text.charCodeAt(end - 1))) end--;
  return [start, end];
}

/**
 * 前後の空白を除いた範囲（start < end）を数値として読む。
 * allowLeadingZeros：数値の列へ人が入力した値は、007 も 7 として受け付ける（CSV の型の推定では受け付けない）
 */
export function parseNumber(text: string, start: number, end: number, allowLeadingZeros = false, round = false): number {
  numberParse.rounded = false;
  let i = start;
  let negative = false;
  if (text.charCodeAt(i) === MINUS) {
    negative = true;
    i++;
  }
  const intStart = i;
  let digits = 0;
  let groupDigits = 0;
  let hasComma = false;
  let value = 0;
  // 先頭の0を除いた桁数（007 は1桁）
  let significant = 0;
  for (; i < end; i++) {
    const c = text.charCodeAt(i);
    if (c >= ZERO && c <= NINE) {
      value = value * 10 + (c - ZERO);
      digits++;
      if (significant > 0 || c !== ZERO) significant++;
      groupDigits++;
    } else if (c === COMMA) {
      // 最初の区切りの前は1〜3桁、以降は3桁ちょうど
      if (groupDigits === 0 || groupDigits > 3 || (hasComma && groupDigits !== 3)) return NaN;
      hasComma = true;
      groupDigits = 0;
    } else {
      break;
    }
  }
  if (digits === 0) return NaN;
  if (hasComma && groupDigits !== 3) return NaN;
  if (digits > 1 && text.charCodeAt(intStart) === ZERO && !allowLeadingZeros) return NaN;
  if (significant > MAX_INTEGER_DIGITS) return NaN;

  let hasFraction = false;
  // 小数の桁数（末尾の0を除く）と、そのうち先頭の0の数（0.0012 は 4桁のうち2つ）
  let fraction = 0;
  let fractionZeros = 0;
  if (i < end) {
    if (text.charCodeAt(i) !== DOT) return NaN;
    i++;
    const fracStart = i;
    let leading = true;
    for (; i < end; i++) {
      const c = text.charCodeAt(i);
      if (c < ZERO || c > NINE) return NaN;
      if (c !== ZERO) {
        fraction = i - fracStart + 1;
        leading = false;
      } else if (leading) fractionZeros++;
    }
    if (i === fracStart) return NaN;
    hasFraction = true;
  }

  if (!hasFraction && digits <= 15) return negative ? -value : value;
  // 小数や桁の多い数は、丸め誤差を避けるため Number に任せる
  const raw = text.slice(start, end);
  const n = Number(hasComma ? raw.replaceAll(",", "") : raw);
  const total = significant > 0 ? significant + fraction : fraction - fractionZeros;
  if (fraction <= MAX_FRACTION_DIGITS && total <= MAX_SIGNIFICANT_DIGITS) return n;
  if (!round) return NaN;
  numberParse.rounded = true;
  return roundDecimalText(hasComma ? raw.replaceAll(",", "") : raw);
}

/**
 * 数を、読み込み直せる普通の10進数の形にする（1e21 や 1e-7 のような指数表記にしない）。
 * 桁は String(n) と同じ（元の数に戻せる最短の桁）
 */
export function plainNumber(n: number): string {
  const s = String(n);
  const e = s.indexOf("e");
  if (e < 0) return s;
  const negative = s.startsWith("-");
  const mantissa = s.slice(negative ? 1 : 0, e);
  const exponent = Number(s.slice(e + 1));
  const dot = mantissa.indexOf(".");
  const digits = dot < 0 ? mantissa : mantissa.slice(0, dot) + mantissa.slice(dot + 1);
  // 小数点の位置（digits の先頭から何桁目の後ろか）
  const point = (dot < 0 ? mantissa.length : dot) + exponent;
  let body: string;
  if (point <= 0) body = `0.${"0".repeat(-point)}${digits}`;
  else if (point >= digits.length) body = digits + "0".repeat(point - digits.length);
  else body = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return negative ? `-${body}` : body;
}
