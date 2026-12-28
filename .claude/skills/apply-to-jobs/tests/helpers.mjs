import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { makeDataDir as makeSharedDataDir } from "../../../../lib/tests/helpers.mts";

export const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "../scripts");
export const makeDataDir = () => makeSharedDataDir(SCRIPTS);
