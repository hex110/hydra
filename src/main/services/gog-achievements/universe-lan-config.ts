import { randomBytes } from "node:crypto";

/**
 * UniverseLAN's configuration files, derived from the templates in every
 * release zip. Only the values Hydra relies on are set; everything else keeps
 * UniverseLAN's defaults.
 */

const escapeRegExp = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

const keyLinePattern = (key: string) =>
  new RegExp(String.raw`^([ \t]*${escapeRegExp(key)}[ \t]*=)[^\r\n]*`, "m");

export const readIniValue = (content: string, key: string) => {
  const match = keyLinePattern(key).exec(content);
  if (!match) return null;
  return match[0].slice(match[1].length).trim() || null;
};

/** Replaces the first `key = value` line, or appends one when it is missing. */
export const setIniValue = (content: string, key: string, value: string) => {
  const pattern = keyLinePattern(key);
  if (pattern.test(content)) {
    return content.replace(
      pattern,
      (_line, prefix: string) => `${prefix} ${value}`
    );
  }
  const separator = content.length && !content.endsWith("\n") ? "\n" : "";
  return `${content}${separator}${key} = ${value}\n`;
};

export const AUTHENTICATION_KEY_NAME = "Key";

/** The key the client and server share; not encryption, just admission. */
export const generateAuthenticationKey = () =>
  randomBytes(64).toString("base64");

/** `UniverseLAN.ini`, read by both the game's DLL and the server. */
export const buildBootFile = (template: string, authenticationKey: string) =>
  setIniValue(template, AUTHENTICATION_KEY_NAME, authenticationKey);

/**
 * The game's `UniverseLANData/Config.ini`: no console window, achievements
 * saved, signed in, and DLC answered from `DLC.ini` (which Hydra fills with
 * the DLC installed in the game folder) instead of "all DLC".
 */
export const buildClientConfig = (template: string) => {
  let config = setIniValue(template, "EnableConsole", "0");
  config = setIniValue(config, "SaveAchievementsAndStats", "1");
  config = setIniValue(config, "SignedIn", "1");
  config = setIniValue(config, "ServerAddress", "127.0.0.1");
  config = setIniValue(config, "EnableAllDLC", "0");
  return config;
};

/** The server's `UniverseLANServerData/Config.ini`, reachable only locally. */
export const buildServerConfig = (template: string) =>
  setIniValue(template, "BindAddress", "127.0.0.1");

const DLC_SECTION = "[DLC]";

/**
 * Marks the DLC installed in the game folder as owned in `DLC.ini`, the way
 * GOG's own SDK reports installed DLC. Other lines are kept.
 */
export const buildDlcFile = (
  existing: string | null,
  installedIds: string[]
) => {
  const lines = (existing ?? `${DLC_SECTION}\n`).split(/\r?\n/);
  if (!lines.some((line) => line.trim() === DLC_SECTION)) {
    lines.unshift(DLC_SECTION);
  }
  for (const id of installedIds) {
    const index = lines.findIndex((line) =>
      new RegExp(String.raw`^\s*${escapeRegExp(id)}\s*=`).test(line)
    );
    if (index === -1) {
      const sectionIndex = lines.findIndex(
        (line) => line.trim() === DLC_SECTION
      );
      lines.splice(sectionIndex + 1, 0, `${id} = 1`);
    } else {
      lines[index] = `${id} = 1`;
    }
  }
  const text = lines.join("\n");
  return text.endsWith("\n") ? text : `${text}\n`;
};
