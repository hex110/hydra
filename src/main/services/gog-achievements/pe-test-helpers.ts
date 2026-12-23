/**
 * Builds small but well-formed PE files for tests: a version resource with
 * strings, an export table and an import table, in two sections.
 */

const align = (value: number, to: number) => Math.ceil(value / to) * to;

const utf16z = (value: string) => Buffer.from(`${value}\0`, "utf16le");

const pad4 = (buffer: Buffer) =>
  Buffer.concat([
    buffer,
    Buffer.alloc(align(buffer.length, 4) - buffer.length),
  ]);

const versionResource = (
  strings: Record<string, string>,
  fileVersion: number[]
) => {
  const fixed = Buffer.alloc(52);
  fixed.writeUInt32LE(0xfeef04bd, 0);
  fixed.writeUInt32LE(0x00010000, 4);
  fixed.writeUInt32LE(((fileVersion[0] << 16) | fileVersion[1]) >>> 0, 8);
  fixed.writeUInt32LE(((fileVersion[2] << 16) | fileVersion[3]) >>> 0, 12);

  const header = (key: string, valueLength: number, type: number) => {
    const head = Buffer.alloc(6);
    head.writeUInt16LE(valueLength, 2);
    head.writeUInt16LE(type, 4);
    return pad4(Buffer.concat([head, utf16z(key)]));
  };

  const entries = Object.entries(strings).map(([key, text]) => {
    const value = utf16z(text);
    return pad4(Buffer.concat([header(key, value.length / 2, 1), value]));
  });
  const stringTable = pad4(
    Buffer.concat([header("040904b0", 0, 1), ...entries])
  );
  const stringFileInfo = pad4(
    Buffer.concat([header("StringFileInfo", 0, 1), stringTable])
  );

  return Buffer.concat([
    header("VS_VERSION_INFO", fixed.length, 0),
    fixed,
    stringFileInfo,
  ]);
};

export interface PeFixtureOptions {
  machine?: "x64" | "x86";
  productName?: string;
  /** Other version strings, e.g. CompanyName. */
  versionStrings?: Record<string, string>;
  fileVersion?: [number, number, number, number];
  exports?: string[];
  imports?: Record<string, string[]>;
  /** Extra bytes in the data section, e.g. strings a binary contains. */
  extraData?: string;
}

export const buildPeFile = ({
  machine = "x64",
  productName = "GOG Galaxy",
  versionStrings = {},
  fileVersion = [1, 148, 3, 0],
  exports = [],
  imports = {},
  extraData = "",
}: PeFixtureOptions = {}) => {
  const is64 = machine === "x64";
  const fileAlignment = 0x200;
  const sectionAlignment = 0x1000;
  const dataRva = 0x1000;

  // The data section: export directory, import descriptors and strings.
  const data: Buffer[] = [];
  let dataLength = 0;
  const put = (buffer: Buffer) => {
    const offset = dataLength;
    data.push(buffer);
    dataLength += buffer.length;
    return dataRva + offset;
  };
  const putString = (value: string) => put(Buffer.from(`${value}\0`, "latin1"));

  let exportDirectoryRva = 0;
  if (exports.length) {
    const nameRvas = exports.map(putString);
    const namesTable = Buffer.alloc(nameRvas.length * 4);
    nameRvas.forEach((rva, index) => namesTable.writeUInt32LE(rva, index * 4));
    const namesTableRva = put(namesTable);
    const directory = Buffer.alloc(40);
    directory.writeUInt32LE(exports.length, 20);
    directory.writeUInt32LE(exports.length, 24);
    directory.writeUInt32LE(namesTableRva, 32);
    exportDirectoryRva = put(directory);
  }

  let importDirectoryRva = 0;
  const importEntries = Object.entries(imports);
  if (importEntries.length) {
    const descriptors = Buffer.alloc((importEntries.length + 1) * 20);
    importEntries.forEach(([dll, functions], index) => {
      const nameRva = putString(dll);
      const thunkSize = is64 ? 8 : 4;
      const thunks = Buffer.alloc((functions.length + 1) * thunkSize);
      functions.forEach((name, thunkIndex) => {
        const hintName = Buffer.concat([
          Buffer.alloc(2),
          Buffer.from(`${name}\0`, "latin1"),
        ]);
        const hintRva = put(hintName);
        thunks.writeUInt32LE(hintRva, thunkIndex * thunkSize);
      });
      const thunksRva = put(thunks);
      descriptors.writeUInt32LE(thunksRva, index * 20);
      descriptors.writeUInt32LE(nameRva, index * 20 + 12);
      descriptors.writeUInt32LE(thunksRva, index * 20 + 16);
    });
    importDirectoryRva = put(descriptors);
  }
  if (extraData) putString(extraData);

  const dataSection = Buffer.concat(data);
  const resourceSection = versionResource(
    { ...versionStrings, ProductName: productName },
    fileVersion
  );
  const resourceRva = align(
    dataRva + Math.max(dataSection.length, 1),
    sectionAlignment
  );

  const optionalHeaderSize = is64 ? 240 : 224;
  const headersSize = align(
    0x80 + 24 + optionalHeaderSize + 2 * 40,
    fileAlignment
  );
  const dataRawOffset = headersSize;
  const dataRawSize = align(Math.max(dataSection.length, 1), fileAlignment);
  const resourceRawOffset = dataRawOffset + dataRawSize;
  const resourceRawSize = align(resourceSection.length, fileAlignment);

  const file = Buffer.alloc(resourceRawOffset + resourceRawSize);
  file.write("MZ", 0, "latin1");
  file.writeUInt32LE(0x80, 0x3c);
  const pe = 0x80;
  file.writeUInt32LE(0x4550, pe);
  file.writeUInt16LE(is64 ? 0x8664 : 0x14c, pe + 4);
  file.writeUInt16LE(2, pe + 6);
  file.writeUInt16LE(optionalHeaderSize, pe + 20);
  const optional = pe + 24;
  file.writeUInt16LE(is64 ? 0x20b : 0x10b, optional);
  const directories = optional + (is64 ? 112 : 96);
  file.writeUInt32LE(exportDirectoryRva, directories);
  file.writeUInt32LE(importDirectoryRva, directories + 8);
  file.writeUInt32LE(resourceRva, directories + 16);

  const sections = optional + optionalHeaderSize;
  const writeSection = (
    index: number,
    name: string,
    rva: number,
    size: number,
    rawOffset: number,
    rawSize: number
  ) => {
    const offset = sections + index * 40;
    file.write(name, offset, "latin1");
    file.writeUInt32LE(size, offset + 8);
    file.writeUInt32LE(rva, offset + 12);
    file.writeUInt32LE(rawSize, offset + 16);
    file.writeUInt32LE(rawOffset, offset + 20);
  };
  writeSection(
    0,
    ".rdata",
    dataRva,
    dataSection.length,
    dataRawOffset,
    dataRawSize
  );
  writeSection(
    1,
    ".rsrc",
    resourceRva,
    resourceSection.length,
    resourceRawOffset,
    resourceRawSize
  );

  dataSection.copy(file, dataRawOffset);
  resourceSection.copy(file, resourceRawOffset);
  return file;
};
