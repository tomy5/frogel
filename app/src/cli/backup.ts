// 1手ずつ動かすときの、動かす前の写し（同じフォルダの「<名前>.before.frogel」）。コマンドと VS Code の拡張の両方が使う

import { existsSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

/** 写しの場所。book は、リンクをたどった本当の場所で渡す */
export const backupOf = (book: string): string => join(dirname(book), `${basename(book, extname(book))}.before.frogel`);

export const hasBackup = (book: string): boolean => existsSync(backupOf(book));

/** 写しでブックを置き換えて、動かす前に戻す（写しはなくなる） */
export const restoreBackup = (book: string): void => renameSync(backupOf(book), book);

/** ブックは今のままにして、写しを消す */
export const dropBackup = (book: string): void => rmSync(backupOf(book), { force: true });
