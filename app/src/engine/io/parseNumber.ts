// CSV の項目を数値として読む。text.slice(start, end) を作らずに判定する。
//
// 数値と認めるもの：1234、-12.5、1,234,567.89（3桁ごとの正しい桁区切り）、前後の空白
// 数値と認めないもの：先頭が0の複数桁（007、0120 など。コードや電話番号として扱う）、
//   .5、1.、1e5（指数の形はセルの入力と型の変換だけで読む。parseExponent）、¥1,200、桁区切りの位置が不正なもの（1,23）、
//   整数の部分が15桁を超えるもの（正確に持てず、はみ出した桁が 0 に変わってしまうため。番号やコードはテキストの列で持つ）、
//   有効数字が15桁を超えるもの（Float64 に入れても、必ず元の10進数に戻せるのは15桁まで。黙って丸めないため）。
//   通貨（currency = true）は、それに加えて小数の部分が10桁を超えるもの
// 有効数字は、書いたとおりの形で数える：先頭の0と、小数の末尾の0は数えない。整数の末尾の0は数える
// （1500 は4桁。とても大きな数は 1.5e20 のように指数の形で書く）。
// 認めないときは NaN を返す。ファイルを読むときは round = true で、桁の多い数を丸めて読む（numberParse.rounded で分かる）。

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

/** 通貨の小数の部分の桁数の上限（末尾の0は数えない）。為替（6桁）・暗号資産（8桁）まで収まる */
export const MAX_FRACTION_DIGITS = 10;

/** 有効数字の桁数の上限（先頭の0と、小数の末尾の0は数えない）。15桁までの10進数は、Float64 では近い値で持つことがあっても、15桁で書き出せば必ず元に戻る */
export const MAX_SIGNIFICANT_DIGITS = 15;

/** 指数の上限（1e300 まで・1e-300 まで）。Float64 の範囲（およそ 1e308）より少し内側にする */
export const MAX_EXPONENT = 300;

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

/**
 * 10進数の文字（-123.456 の形。桁区切りなし。指数の形 1.5e-11 も）を、有効数字 MAX_SIGNIFICANT_DIGITS 桁に四捨五入して数にする。
 * 2進数に直してから丸めると半端な位置でずれるので、文字のまま丸める
 */
export function roundSignificantText(s: string): number {
  const m = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m) return NaN;
  const all = (m[2] ?? "") + (m[3] ?? "");
  const lead = all.length - all.replace(/^0+/, "").length;
  const digits = all.slice(lead);
  if (digits.length <= MAX_SIGNIFICANT_DIGITS) return Number(s) || 0;
  // 小数点の位置（digits の先頭から何桁目の後ろか）
  let point = (m[2] ?? "").length - lead + Number(m[4] ?? 0);
  let units = BigInt(digits.slice(0, MAX_SIGNIFICANT_DIGITS));
  if (digits.charCodeAt(MAX_SIGNIFICANT_DIGITS) >= 0x35) units += 1n;
  let kept = units.toString();
  // 繰り上がりで桁が増えた（999… → 1000…）
  if (kept.length > MAX_SIGNIFICANT_DIGITS) {
    kept = kept.slice(0, MAX_SIGNIFICANT_DIGITS);
    point++;
  }
  const r = Number(`${m[1]}${kept}e${point - kept.length}`);
  return r === 0 ? 0 : r;
}

const POW10 = Array.from({ length: 23 }, (_, i) => 10 ** i);

/**
 * 足し算・引き算の結果 v を、元の数のうち大きいほう ref の有効数字15桁目の位で丸める。
 * 0.3 - 0.1 * 3 の -5.55e-17 のように、元の数より15桁以上小さい差は計算の誤差なので 0 にする（Excel も同じように扱う）。
 * 元の数が小さければ小さい数のまま残る（6.674e-11 - 6.67e-11 は 4e-14）
 */
export function roundAgainst(v: number, ref: number): number {
  // 整数（15桁まで）は誤差がないのでそのまま（ほとんどの値はここで返る）
  if ((Math.floor(v) === v && v < 1e15 && v > -1e15) || !Number.isFinite(v) || !Number.isFinite(ref) || ref === 0) return v;
  const k = MAX_SIGNIFICANT_DIGITS - 1 - Math.floor(Math.log10(Math.abs(ref)));
  // 10の累乗は 1e22 までしか正確に表せないが、そこから先のずれは結果を15桁に丸めるとき（roundSignificant）に消える
  const p = k >= 0 && k <= 22 ? POW10[k]! : 10 ** Math.abs(k);
  const r = k >= 0 ? Math.round(v * p) / p : Math.round(v / p) * p;
  return r === 0 || !Number.isFinite(r) ? (r === 0 ? 0 : v) : r;
}

/**
 * 数を有効数字 MAX_SIGNIFICANT_DIGITS 桁に丸める（計算の結果に使う。0.1 + 0.2 は 0.3、1/3 は 0.333333333333333）。
 * 100万行の計算列で呼ぶので、ふつうの大きさの数は文字にせず、10の累乗を掛けて丸める
 */
export function roundSignificant(n: number): number {
  // 整数（15桁まで）・無限・NaN はそのまま（Number.isInteger より Math.floor のほうが速い）
  if ((Math.floor(n) === n && n < 1e15 && n > -1e15) || n !== n || n === Infinity || n === -Infinity) return n;
  const a = n < 0 ? -n : n;
  // 10の累乗が正確に表せる（1e22 まで）範囲は、文字にせずに丸める
  if (a >= 1e-8 && a < 1e15) {
    // 丸めたあとの整数がちょうど15桁になる位まで、小数点をずらす（桁の位置は Math.log10 より速い比べ算で求める）
    let e: number;
    if (a >= 1) {
      e = 0;
      while (e < 14 && a >= POW10[e + 1]!) e++;
    } else {
      e = -1;
      while (e > -8 && a * POW10[-e]! < 1) e--;
    }
    const k = MAX_SIGNIFICANT_DIGITS - 1 - e;
    const r = Math.round(a * POW10[k]!) / POW10[k]!;
    return n < 0 ? -r : r;
  }
  const r = Number(n.toPrecision(MAX_SIGNIFICANT_DIGITS));
  return r === 0 ? 0 : r;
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
export function parseNumber(text: string, start: number, end: number, allowLeadingZeros = false, round = false, currency = false): number {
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
  if (total <= MAX_SIGNIFICANT_DIGITS && (!currency || fraction <= MAX_FRACTION_DIGITS)) return n;
  if (!round) return NaN;
  numberParse.rounded = true;
  const plain = hasComma ? raw.replaceAll(",", "") : raw;
  // 通貨は小数10桁に、数値は有効数字15桁に丸める。通貨は小数10桁に丸めても15桁を超えることがあるので、続けて15桁に丸める
  return currency ? roundSignificantText(plainNumber(roundDecimalText(plain))) : roundSignificantText(plain);
}

const EXPONENT_FORM = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d{1,4})$/;

/**
 * 指数の形（6.674e-11、1.5E+20、-2e3）を読む。セルの入力と、型を数値に変えるときだけ使う
 * （CSV では部品番号などを数に化けさせないよう読まない）。指数の形でなければ undefined。
 * 読めなければ NaN（有効数字が15桁を超える、指数が ±MAX_EXPONENT を超える）。round = true なら15桁に丸める
 */
export function parseExponent(s: string, round = false): number | undefined {
  const m = EXPONENT_FORM.exec(s);
  if (!m) return undefined;
  numberParse.rounded = false;
  const significant = ((m[2] ?? "") + (m[3] ?? "").replace(/0+$/, "")).replace(/^0+/, "").length;
  const n = Number(s);
  if (!Number.isFinite(n)) return NaN;
  if (n !== 0) {
    const exponent = Math.floor(Math.log10(Math.abs(n)));
    if (exponent > MAX_EXPONENT || exponent < -MAX_EXPONENT) return NaN;
  }
  if (significant <= MAX_SIGNIFICANT_DIGITS) return n === 0 ? 0 : n;
  if (!round) return NaN;
  numberParse.rounded = true;
  return roundSignificantText(s);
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
