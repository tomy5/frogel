// CSV の項目を数値として読む。text.slice(start, end) を作らずに判定する。
//
// 数値と認めるもの：1234、-12.5、1,234,567.89（3桁ごとの正しい桁区切り）、前後の空白
// 数値と認めないもの：先頭が0の複数桁（007、0120 など。コードや電話番号として扱う）、
//   .5、1.、1e5、¥1,200（通貨はフェーズ2で扱う）、桁区切りの位置が不正なもの（1,23）
// 認めないときは NaN を返す。

const ZERO = 0x30;
const NINE = 0x39;
const COMMA = 0x2c;
const DOT = 0x2e;
const MINUS = 0x2d;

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
export function parseNumber(text: string, start: number, end: number, allowLeadingZeros = false): number {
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
  for (; i < end; i++) {
    const c = text.charCodeAt(i);
    if (c >= ZERO && c <= NINE) {
      value = value * 10 + (c - ZERO);
      digits++;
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

  let hasFraction = false;
  if (i < end) {
    if (text.charCodeAt(i) !== DOT) return NaN;
    i++;
    const fracStart = i;
    for (; i < end; i++) {
      const c = text.charCodeAt(i);
      if (c < ZERO || c > NINE) return NaN;
    }
    if (i === fracStart) return NaN;
    hasFraction = true;
  }

  if (!hasFraction && digits <= 15) return negative ? -value : value;
  // 小数や桁の多い数は、丸め誤差を避けるため Number に任せる
  const raw = text.slice(start, end);
  return Number(hasComma ? raw.replaceAll(",", "") : raw);
}
