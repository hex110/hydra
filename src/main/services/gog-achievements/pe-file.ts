import fs from "node:fs";

/**
 * A small reader for Windows PE files (DLLs and executables): the machine
 * type, the version resource's file version and ProductName, and the names of
 * the exported functions. It reads only what Hydra needs to tell an original
 * GOG Galaxy DLL from a replacement and to compare export tables.
 */

export type PeMachine = "x64" | "x86" | "other";

export interface PeFileInfo {
  machine: PeMachine;
  /** VS_FIXEDFILEINFO's file version, e.g. "1.148.3.0". */
  fileVersion: string | null;
  productName: string | null;
  exports: string[];
}

interface PeSection {
  virtualAddress: number;
  virtualSize: number;
  rawOffset: number;
  rawSize: number;
}

const IMAGE_FILE_MACHINE_I386 = 0x14c;
const IMAGE_FILE_MACHINE_AMD64 = 0x8664;
const PE32_MAGIC = 0x10b;
const PE32_PLUS_MAGIC = 0x20b;
const EXPORT_DIRECTORY_INDEX = 0;
const RESOURCE_DIRECTORY_INDEX = 2;
const MAX_EXPORTS = 65_536;
const MAX_EXPORT_NAME_LENGTH = 1024;

const VS_VERSION_INFO_KEY = Buffer.from("VS_VERSION_INFO\0", "utf16le");
const PRODUCT_NAME_KEY = Buffer.from("ProductName\0", "utf16le");
const FIXED_FILE_INFO_SIGNATURE = 0xfeef04bd;
const FIXED_FILE_INFO_SEARCH_WINDOW = 64;
const MAX_STRING_VALUE_LENGTH = 256;

const EMPTY_INFO: PeFileInfo = {
  machine: "other",
  fileVersion: null,
  productName: null,
  exports: [],
};

const fits = (buffer: Buffer, offset: number, length: number) =>
  offset >= 0 && offset + length <= buffer.length;

const readSections = (
  buffer: Buffer,
  peOffset: number,
  sectionCount: number,
  optionalHeaderSize: number
) => {
  const sections: PeSection[] = [];
  const tableOffset = peOffset + 24 + optionalHeaderSize;

  for (let index = 0; index < sectionCount; index++) {
    const offset = tableOffset + index * 40;
    if (!fits(buffer, offset, 40)) break;

    sections.push({
      virtualSize: buffer.readUInt32LE(offset + 8),
      virtualAddress: buffer.readUInt32LE(offset + 12),
      rawSize: buffer.readUInt32LE(offset + 16),
      rawOffset: buffer.readUInt32LE(offset + 20),
    });
  }

  return sections;
};

const rvaToOffset = (sections: PeSection[], rva: number) => {
  for (const section of sections) {
    const size = Math.max(section.virtualSize, section.rawSize);
    if (rva >= section.virtualAddress && rva < section.virtualAddress + size) {
      return rva - section.virtualAddress + section.rawOffset;
    }
  }
  return null;
};

const readAsciiZ = (buffer: Buffer, offset: number) => {
  const end = buffer.indexOf(0, offset);
  if (end === -1 || end - offset > MAX_EXPORT_NAME_LENGTH) return null;
  return buffer.toString("latin1", offset, end);
};

const readExportNames = (
  buffer: Buffer,
  sections: PeSection[],
  directoryRva: number
) => {
  if (!directoryRva) return [];
  const directoryOffset = rvaToOffset(sections, directoryRva);
  if (directoryOffset === null || !fits(buffer, directoryOffset, 40)) return [];

  const nameCount = Math.min(
    buffer.readUInt32LE(directoryOffset + 24),
    MAX_EXPORTS
  );
  const namesOffset = rvaToOffset(
    sections,
    buffer.readUInt32LE(directoryOffset + 32)
  );
  if (namesOffset === null) return [];

  const names: string[] = [];
  for (let index = 0; index < nameCount; index++) {
    const pointerOffset = namesOffset + index * 4;
    if (!fits(buffer, pointerOffset, 4)) break;
    const nameOffset = rvaToOffset(
      sections,
      buffer.readUInt32LE(pointerOffset)
    );
    const name = nameOffset === null ? null : readAsciiZ(buffer, nameOffset);
    if (name) names.push(name);
  }
  return names;
};

const readFixedFileVersion = (buffer: Buffer, versionInfoOffset: number) => {
  const searchStart = versionInfoOffset + VS_VERSION_INFO_KEY.length;
  const searchEnd = Math.min(
    buffer.length - 16,
    searchStart + FIXED_FILE_INFO_SEARCH_WINDOW
  );

  for (let offset = searchStart; offset <= searchEnd; offset += 2) {
    if (buffer.readUInt32LE(offset) !== FIXED_FILE_INFO_SIGNATURE) continue;

    const versionHigh = buffer.readUInt32LE(offset + 8);
    const versionLow = buffer.readUInt32LE(offset + 12);
    return [
      versionHigh >>> 16,
      versionHigh & 0xffff,
      versionLow >>> 16,
      versionLow & 0xffff,
    ].join(".");
  }
  return null;
};

const readUtf16Value = (buffer: Buffer, start: number) => {
  let offset = start;
  // Padding to the next 32-bit boundary sits between a key and its value.
  while (offset + 1 < buffer.length && buffer.readUInt16LE(offset) === 0) {
    offset += 2;
  }
  const end = Math.min(buffer.length - 1, offset + MAX_STRING_VALUE_LENGTH * 2);
  let valueEnd = offset;
  while (valueEnd < end && buffer.readUInt16LE(valueEnd) !== 0) valueEnd += 2;

  return buffer.toString("utf16le", offset, valueEnd).trim() || null;
};

const readVersionResource = (
  buffer: Buffer,
  sections: PeSection[],
  resourceRva: number
) => {
  // Search the resource section only, so a string elsewhere in the file
  // cannot pose as the version resource.
  const resourceSection = sections.find(
    (section) =>
      resourceRva >= section.virtualAddress &&
      resourceRva <
        section.virtualAddress + Math.max(section.virtualSize, section.rawSize)
  );
  const start = resourceSection?.rawOffset ?? 0;
  const end = resourceSection
    ? Math.min(
        buffer.length,
        resourceSection.rawOffset + resourceSection.rawSize
      )
    : buffer.length;
  const area = buffer.subarray(start, end);

  const versionInfoIndex = area.lastIndexOf(VS_VERSION_INFO_KEY);
  if (versionInfoIndex === -1) return { fileVersion: null, productName: null };

  const versionInfoOffset = start + versionInfoIndex;
  const productNameIndex = area.indexOf(PRODUCT_NAME_KEY, versionInfoIndex);

  return {
    fileVersion: readFixedFileVersion(buffer, versionInfoOffset),
    productName:
      productNameIndex === -1
        ? null
        : readUtf16Value(
            buffer,
            start + productNameIndex + PRODUCT_NAME_KEY.length
          ),
  };
};

export const readPeFile = (buffer: Buffer): PeFileInfo => {
  if (!fits(buffer, 0, 64) || buffer.toString("latin1", 0, 2) !== "MZ") {
    return EMPTY_INFO;
  }
  const peOffset = buffer.readUInt32LE(0x3c);
  if (!fits(buffer, peOffset, 24) || buffer.readUInt32LE(peOffset) !== 0x4550)
    return EMPTY_INFO;

  const machineValue = buffer.readUInt16LE(peOffset + 4);
  const sectionCount = buffer.readUInt16LE(peOffset + 6);
  const optionalHeaderSize = buffer.readUInt16LE(peOffset + 20);
  const optionalOffset = peOffset + 24;
  if (!fits(buffer, optionalOffset, 2)) return EMPTY_INFO;

  const magic = buffer.readUInt16LE(optionalOffset);
  const directoriesOffset =
    magic === PE32_PLUS_MAGIC
      ? optionalOffset + 112
      : magic === PE32_MAGIC
        ? optionalOffset + 96
        : null;

  const machine: PeMachine =
    machineValue === IMAGE_FILE_MACHINE_AMD64
      ? "x64"
      : machineValue === IMAGE_FILE_MACHINE_I386
        ? "x86"
        : "other";

  const sections = readSections(
    buffer,
    peOffset,
    sectionCount,
    optionalHeaderSize
  );
  const directoryRva = (index: number) => {
    if (directoriesOffset === null) return 0;
    const offset = directoriesOffset + index * 8;
    return fits(buffer, offset, 8) ? buffer.readUInt32LE(offset) : 0;
  };

  return {
    machine,
    ...readVersionResource(
      buffer,
      sections,
      directoryRva(RESOURCE_DIRECTORY_INDEX)
    ),
    exports: readExportNames(
      buffer,
      sections,
      directoryRva(EXPORT_DIRECTORY_INDEX)
    ),
  };
};

/** "1.148.3.0" to "1.148.3"; the Galaxy SDK's fourth number is always 0. */
export const toSdkVersion = (fileVersion: string | null) => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\.\d+)?$/.exec(fileVersion ?? "");
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
};

const IDENTIFIER_BYTES = new Uint8Array(256);
for (const range of ["AZ", "az", "09", "__"]) {
  for (let code = range.charCodeAt(0); code <= range.charCodeAt(1); code++) {
    IDENTIFIER_BYTES[code] = 1;
  }
}
const MIN_IDENTIFIER_LENGTH = 4;

/**
 * Identifier-like ASCII strings in a binary, such as the method names the
 * Galaxy SDK writes into its log messages.
 */
export const readIdentifierStrings = (buffer: Buffer) => {
  const identifiers = new Set<string>();
  let start = -1;

  for (let offset = 0; offset <= buffer.length; offset++) {
    const isIdentifier =
      offset < buffer.length && IDENTIFIER_BYTES[buffer[offset]] === 1;
    if (isIdentifier) {
      if (start === -1) start = offset;
      continue;
    }
    if (start !== -1 && offset - start >= MIN_IDENTIFIER_LENGTH) {
      identifiers.add(buffer.toString("latin1", start, offset));
    }
    start = -1;
  }

  return identifiers;
};

/** Random access to a PE file, so a large executable is not read whole. */
export interface PeByteSource {
  read(offset: number, length: number): Promise<Buffer>;
}

export const bufferSource = (buffer: Buffer): PeByteSource => ({
  read: async (offset, length) =>
    buffer.subarray(
      Math.max(0, offset),
      Math.min(buffer.length, offset + length)
    ),
});

/** Opens a file as a byte source; the caller closes it. */
export const openFileSource = async (filePath: string) => {
  const handle = await fs.promises.open(filePath, "r");
  const source: PeByteSource = {
    read: async (offset, length) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    },
  };
  return { source, close: () => handle.close() };
};

const IMPORT_DIRECTORY_INDEX = 1;
const DELAY_IMPORT_DIRECTORY_INDEX = 13;
const MAX_IMPORT_DESCRIPTORS = 4096;
const MAX_IMPORTS_PER_DLL = 65_536;
const HEADER_READ_LENGTH = 4096;
const MAX_RESOURCE_SECTION_LENGTH = 16 * 1024 * 1024;

const readAsciiZAt = async (source: PeByteSource, offset: number) => {
  const chunk = await source.read(offset, MAX_EXPORT_NAME_LENGTH);
  const end = chunk.indexOf(0);
  return end === -1 ? null : chunk.toString("latin1", 0, end);
};

const readThunkNames = async (
  source: PeByteSource,
  sections: PeSection[],
  tableRva: number,
  is64: boolean
) => {
  const names: string[] = [];
  const tableOffset = rvaToOffset(sections, tableRva);
  if (tableOffset === null) return names;
  const entrySize = is64 ? 8 : 4;

  for (let index = 0; index < MAX_IMPORTS_PER_DLL; index++) {
    const entry = await source.read(tableOffset + index * entrySize, entrySize);
    if (entry.length < entrySize) break;
    const low = entry.readUInt32LE(0);
    const high = is64 ? entry.readUInt32LE(4) : 0;
    if (low === 0 && high === 0) break;

    const byOrdinal = is64
      ? (high & 0x80000000) !== 0
      : (low & 0x80000000) !== 0;
    if (byOrdinal) {
      names.push(`#${low & 0xffff}`);
      continue;
    }
    const nameOffset = rvaToOffset(sections, low & 0x7fffffff);
    const name =
      nameOffset === null ? null : await readAsciiZAt(source, nameOffset + 2);
    if (name) names.push(name);
  }
  return names;
};

const readPeHeaders = async (source: PeByteSource) => {
  const header = await source.read(0, HEADER_READ_LENGTH);
  if (header.length < 64 || header.toString("latin1", 0, 2) !== "MZ")
    return null;
  const peOffset = header.readUInt32LE(0x3c);
  const peHeader = await source.read(peOffset, HEADER_READ_LENGTH);
  if (peHeader.length < 26 || peHeader.readUInt32LE(0) !== 0x4550) return null;

  const sectionCount = peHeader.readUInt16LE(6);
  const optionalHeaderSize = peHeader.readUInt16LE(20);
  const magic = peHeader.readUInt16LE(24);
  const is64 = magic === PE32_PLUS_MAGIC;
  if (!is64 && magic !== PE32_MAGIC) return null;

  const sectionTable = await source.read(
    peOffset + 24 + optionalHeaderSize,
    sectionCount * 40
  );
  const sections = readSections(
    Buffer.concat([Buffer.alloc(24 + optionalHeaderSize), sectionTable]),
    0,
    sectionCount,
    optionalHeaderSize
  );
  const directoriesOffset = 24 + (is64 ? 112 : 96);
  const directoryRva = (index: number) => {
    const offset = directoriesOffset + index * 8;
    return offset + 4 <= peHeader.length ? peHeader.readUInt32LE(offset) : 0;
  };

  return { sections, is64, directoryRva };
};

/**
 * Strings of a file's version resource, such as CompanyName and
 * ProductVersion. Only the resource section is read, so this is cheap for an
 * installer of several gigabytes.
 */
export const readPeVersionStrings = async <Key extends string>(
  source: PeByteSource,
  keys: readonly Key[]
): Promise<Record<Key, string | null>> => {
  const values = Object.fromEntries(keys.map((key) => [key, null])) as Record<
    Key,
    string | null
  >;
  const headers = await readPeHeaders(source);
  const resourceRva = headers?.directoryRva(RESOURCE_DIRECTORY_INDEX);
  const section =
    resourceRva &&
    headers?.sections.find(
      ({ virtualAddress, virtualSize, rawSize }) =>
        resourceRva >= virtualAddress &&
        resourceRva < virtualAddress + Math.max(virtualSize, rawSize)
    );
  if (!section) return values;

  const area = await source.read(
    section.rawOffset,
    Math.min(section.rawSize, MAX_RESOURCE_SECTION_LENGTH)
  );
  const versionInfoIndex = area.lastIndexOf(VS_VERSION_INFO_KEY);
  if (versionInfoIndex === -1) return values;

  for (const key of keys) {
    const encodedKey = Buffer.from(`${key}\0`, "utf16le");
    const index = area.indexOf(encodedKey, versionInfoIndex);
    if (index !== -1)
      values[key] = readUtf16Value(area, index + encodedKey.length);
  }
  return values;
};

/**
 * The functions a PE file imports from one DLL, through its import table and
 * its delay-load table. Ordinal imports are listed as "#<ordinal>".
 */
export const readPeImports = async (
  source: PeByteSource,
  dllName: string
): Promise<string[]> => {
  const headers = await readPeHeaders(source);
  if (!headers) return [];
  const { sections, is64, directoryRva } = headers;

  const wanted = dllName.toLowerCase();
  const imports: string[] = [];

  const scanDescriptors = async (
    directoryIndex: number,
    descriptorSize: number,
    nameField: number,
    tableFields: number[]
  ) => {
    const rva = directoryRva(directoryIndex);
    const offset = rva ? rvaToOffset(sections, rva) : null;
    if (offset === null) return;

    for (let index = 0; index < MAX_IMPORT_DESCRIPTORS; index++) {
      const descriptor = await source.read(
        offset + index * descriptorSize,
        descriptorSize
      );
      if (descriptor.length < descriptorSize) break;
      const nameRva = descriptor.readUInt32LE(nameField);
      if (!nameRva) break;
      const nameOffset = rvaToOffset(sections, nameRva);
      const name =
        nameOffset === null ? null : await readAsciiZAt(source, nameOffset);
      if (name?.toLowerCase() !== wanted) continue;

      for (const field of tableFields) {
        const tableRva = descriptor.readUInt32LE(field);
        if (!tableRva) continue;
        imports.push(
          ...(await readThunkNames(source, sections, tableRva, is64))
        );
        break;
      }
    }
  };

  // Import descriptors: name at +12, lookup table at +0 or the IAT at +16.
  await scanDescriptors(IMPORT_DIRECTORY_INDEX, 20, 12, [0, 16]);
  // Delay-load descriptors: name at +4, name table at +16.
  await scanDescriptors(DELAY_IMPORT_DIRECTORY_INDEX, 32, 4, [16]);

  return [...new Set(imports)];
};
